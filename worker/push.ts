// 휴식 끝 알림 서버의 규칙. 앱이 화면 뒤로 가면(화면을 끄거나 다른 앱으로 가면) 휴식이 끝나는 시각을 맡겨 두고,
// 그 시각에 Web Push로 폰에 알림을 보낸다. 앱이 다시 앞으로 오면 맡긴 것을 거둔다.
// 웹 표준 API만 쓰고 지워지는 타입 문법만 쓴다. 그래서 Worker와 vitest가 같은 파일을 그대로 돌린다.
//
//   GET  /api/push/key       이 서버의 VAPID 공개 키(처음 부르면 만든다)
//   POST /api/push/schedule  { subscription, fireAt, title, body } 그 시각에 알림을 보내 달라(같은 구독은 덮어쓴다)
//   POST /api/push/cancel    { endpoint } 맡긴 알림을 거둔다
//
// 기록은 오가지 않는다. 서버가 아는 것은 폰의 푸시 주소와 알림 글, 보낼 시각뿐이고 보내고 나면 지운다.
import { buildPushRequest, generateVapidKeys, type PushSubscriptionJson, type VapidKeys } from './webpush.ts'

import { PUSH_PREFIX } from './pushWire.ts'

export { PUSH_PREFIX }

/** 맡길 수 있는 가장 먼 시각(지금부터). 휴식은 길어야 몇 분이다. */
export const MAX_DELAY_MS = 30 * 60_000
/** 글의 최대 길이 */
export const MAX_TEXT = 120

/** 보낼 알림 하나. 구독(endpoint)마다 하나만 둔다. */
export interface PendingPush {
  subscription: PushSubscriptionJson
  fireAt: number
  title: string
  body: string
  /** VAPID의 연락처. 이 앱의 주소(https://...) */
  subject: string
}

/** 알림 서버의 저장소. Durable Object와 테스트용 메모리 구현이 있다. */
export interface PushStore {
  keys(): Promise<VapidKeys | null>
  saveKeys(keys: VapidKeys): Promise<void>
  put(p: PendingPush): Promise<void>
  remove(endpoint: string): Promise<void>
  all(): Promise<PendingPush[]>
}

export interface PushDeps {
  now: () => number
  /** 다음에 깨울 시각을 정한다(null이면 깨우지 않는다). */
  setAlarm: (at: number | null) => Promise<void>
  /** 푸시 서비스에 요청을 보낸다. */
  send: (request: Request) => Promise<Response>
}

const HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }
const json = (status: number, body: object) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...HEADERS, 'Content-Type': 'application/json; charset=utf-8' },
  })

/**
 * 알려진 브라우저 푸시 서비스의 주소인지. 아무 주소로나 요청을 보내는 데 쓰이지 않게 막는다.
 * Chrome(안드로이드 포함): fcm.googleapis.com, Safari(아이폰 홈 화면 앱 포함): *.push.apple.com,
 * Firefox: *.push.services.mozilla.com, Edge: *.notify.windows.com
 */
export function isPushEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== 'string' || endpoint.length > 1024) return false
  let url: URL
  try {
    url = new URL(endpoint)
  } catch {
    return false
  }
  if (url.protocol !== 'https:' || url.port !== '' || url.username || url.password) return false
  const host = url.hostname
  return (
    host === 'fcm.googleapis.com' ||
    host === 'web.push.apple.com' ||
    host.endsWith('.push.apple.com') ||
    host.endsWith('.push.services.mozilla.com') ||
    host.endsWith('.notify.windows.com')
  )
}

const B64URL = /^[A-Za-z0-9_-]+$/

function parseSubscription(v: unknown): PushSubscriptionJson | null {
  if (!v || typeof v !== 'object') return null
  const { endpoint, keys } = v as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }
  if (!isPushEndpoint(endpoint) || !keys || typeof keys !== 'object') return null
  const { p256dh, auth } = keys
  if (typeof p256dh !== 'string' || !B64URL.test(p256dh) || p256dh.length < 80 || p256dh.length > 100) return null
  if (typeof auth !== 'string' || !B64URL.test(auth) || auth.length < 16 || auth.length > 32) return null
  return { endpoint, keys: { p256dh, auth } }
}

const text = (v: unknown, fallback: string) =>
  typeof v === 'string' && v.trim() !== '' ? v.trim().slice(0, MAX_TEXT) : fallback

async function readJson(request: Request): Promise<unknown> {
  const raw = await request.text()
  if (raw.length > 4096) return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

async function keysOf(store: PushStore): Promise<VapidKeys> {
  const have = await store.keys()
  if (have) return have
  const made = await generateVapidKeys()
  await store.saveKeys(made)
  return made
}

/** 맡겨 둔 알림 가운데 가장 이른 시각에 깨우도록 맞춘다. */
async function rearm(store: PushStore, deps: PushDeps): Promise<void> {
  const all = await store.all()
  await deps.setAlarm(all.length === 0 ? null : Math.min(...all.map((p) => p.fireAt)))
}

export async function handlePush(request: Request, store: PushStore, deps: PushDeps): Promise<Response> {
  const { pathname } = new URL(request.url)
  const route = pathname.slice(PUSH_PREFIX.length)

  if (route === 'key' && request.method === 'GET') {
    return json(200, { publicKey: (await keysOf(store)).publicKey })
  }

  if (route === 'schedule' && request.method === 'POST') {
    const body = (await readJson(request)) as Record<string, unknown> | null
    const subscription = parseSubscription(body?.subscription)
    const fireAt = body?.fireAt
    const now = deps.now()
    if (!subscription || typeof fireAt !== 'number' || !Number.isFinite(fireAt) || fireAt > now + MAX_DELAY_MS) {
      return json(400, { error: 'bad_request' })
    }
    await store.put({
      subscription,
      // 이미 지난 시각이면 바로 보낸다.
      fireAt: Math.max(fireAt, now),
      title: text(body?.title, '휴식 끝'),
      body: text(body?.body, '다음 세트를 시작하세요'),
      subject: new URL(request.url).origin,
    })
    await rearm(store, deps)
    return json(200, { ok: true })
  }

  if (route === 'cancel' && request.method === 'POST') {
    const body = (await readJson(request)) as Record<string, unknown> | null
    if (!isPushEndpoint(body?.endpoint)) return json(400, { error: 'bad_request' })
    await store.remove(body.endpoint)
    await rearm(store, deps)
    return json(200, { ok: true })
  }

  return json(404, { error: 'not_found' })
}

/**
 * 깨어났을 때: 시각이 된 알림을 보내고 지운 뒤, 남은 것 가운데 가장 이른 시각으로 다시 깨우게 한다.
 * 보내기에 실패해도(구독이 끊겼거나 푸시 서비스가 거절) 다시 보내지 않는다. 늦은 "휴식 끝"은 쓸모없다.
 */
export async function sendDue(store: PushStore, deps: PushDeps): Promise<number> {
  const now = deps.now()
  const due = (await store.all()).filter((p) => p.fireAt <= now)
  let sent = 0
  if (due.length > 0) {
    const keys = await keysOf(store)
    for (const p of due) {
      await store.remove(p.subscription.endpoint)
      try {
        const req = await buildPushRequest(p.subscription, { title: p.title, body: p.body }, keys, p.subject, now)
        const res = await deps.send(req)
        if (res.ok) sent++
      } catch {
        // 한 건이 실패해도 나머지는 보낸다.
      }
    }
  }
  await rearm(store, deps)
  return sent
}

/** 테스트와 e2e가 쓰는 메모리 저장소 */
export function createMemoryPushStore(): PushStore {
  let keys: VapidKeys | null = null
  const pending = new Map<string, PendingPush>()
  return {
    keys: async () => keys,
    saveKeys: async (k) => {
      keys = k
    },
    put: async (p) => {
      pending.set(p.subscription.endpoint, p)
    },
    remove: async (endpoint) => {
      pending.delete(endpoint)
    },
    all: async () => [...pending.values()],
  }
}
