import { PUSH_PREFIX } from '../../worker/pushWire'
import { SETTING_KEYS, getSetting, setSetting } from './settings'

/**
 * 푸시 알림: 휴식 끝 알림과 체중 적기 알림. 둘은 폰의 푸시 구독 하나를 같이 쓴다.
 *
 * 휴식 끝 알림: 화면을 끄거나 다른 앱으로 가 있어도 휴식이 끝나면 폰에 알림이 오게 한다.
 * 앱이 화면 뒤로 가는 순간 휴식이 끝나는 시각을 서버(worker/push.ts)에 맡기고, 다시 앞으로 오면 거둔다.
 * 앱이 앞에 있을 때는 지금처럼 앱 안에서 소리와 진동으로 알린다(알림이 두 번 오지 않게).
 * 이 앱을 올려 둔 Cloudflare Worker가 있어야 하고, 아이폰은 홈 화면에 추가한 앱(iOS 16.4 이상)에서만 된다.
 */

/** 브라우저가 준 구독(PushSubscription.toJSON()) */
export interface SavedSubscription {
  endpoint: string
  keys: { p256dh: string; auth: string }
}

export type EnableResult =
  | { ok: true }
  /** 이 브라우저는 푸시 알림을 못 쓴다(아이폰 Safari 탭 등) */
  | { ok: false; reason: 'unsupported' }
  /** 알림 권한을 주지 않았다 */
  | { ok: false; reason: 'denied' }
  /** 알림 서버가 없다(개발 서버나 다른 호스팅), 또는 인터넷이 끊겼다 */
  | { ok: false; reason: 'unavailable' }

export function pushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  )
}

/** 아이폰이나 아이패드의 브라우저 탭(홈 화면 앱이 아님)인지. 이때는 홈 화면에 추가하라고 안내한다. */
export function isIosBrowserTab(): boolean {
  if (typeof navigator === 'undefined') return false
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent)
  const standalone =
    (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches)
  return ios && !standalone
}

export async function getPushSubscription(): Promise<SavedSubscription | null> {
  const v = await getSetting<unknown>(SETTING_KEYS.pushSubscription, null)
  if (!v || typeof v !== 'object') return null
  const s = v as SavedSubscription
  return typeof s.endpoint === 'string' && s.keys && typeof s.keys.p256dh === 'string' && typeof s.keys.auth === 'string'
    ? s
    : null
}

function toBytes(b64url: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64url.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64url.length % 4)) % 4))
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

async function serverKey(): Promise<string | null> {
  try {
    const res = await fetch(`${PUSH_PREFIX}key`, { cache: 'no-store' })
    if (!res.ok || !(res.headers.get('Content-Type') ?? '').includes('application/json')) return null
    const body = (await res.json()) as { publicKey?: unknown }
    return typeof body.publicKey === 'string' ? body.publicKey : null
  } catch {
    return null
  }
}

/** 서비스 워커가 준비될 때까지 기다린다. 오래 걸리면 없는 것으로 본다. */
async function swRegistration(timeoutMs = 5000): Promise<ServiceWorkerRegistration | null> {
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
  ])
}

/** 알림 권한을 묻고 푸시 구독을 만들어 이 폰에 저장한다. 이미 있으면 그대로 쓴다. */
async function ensureSubscription(): Promise<EnableResult> {
  if (!pushSupported()) return { ok: false, reason: 'unsupported' }
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') return { ok: false, reason: 'denied' }
  const reg = await swRegistration()
  if (!reg) return { ok: false, reason: 'unavailable' }
  const saved = await getPushSubscription()
  try {
    const current = await reg.pushManager.getSubscription()
    if (saved && current && current.endpoint === saved.endpoint) return { ok: true }
  } catch {
    // 아래에서 새로 만든다.
  }
  const key = await serverKey()
  if (!key) return { ok: false, reason: 'unavailable' }
  try {
    // 예전에 다른 키로 만든 구독이 있으면 지우고 새로 만든다.
    const old = await reg.pushManager.getSubscription()
    if (old) await old.unsubscribe()
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toBytes(key) })
    const json = sub.toJSON() as SavedSubscription
    await setSetting(SETTING_KEYS.pushSubscription, { endpoint: json.endpoint, keys: json.keys })
    return { ok: true }
  } catch {
    return { ok: false, reason: 'unavailable' }
  }
}

/** 어느 알림도 쓰지 않게 되면 구독을 지운다. */
async function releaseIfUnused(): Promise<void> {
  const rest = await getSetting<unknown>(SETTING_KEYS.restPushEnabled, false)
  const weight = await getWeightReminder()
  if (rest === true || weight) return
  await setSetting(SETTING_KEYS.pushSubscription, null)
  try {
    const reg = pushSupported() ? await swRegistration(1000) : null
    const sub = await reg?.pushManager.getSubscription()
    await sub?.unsubscribe()
  } catch {
    // 구독을 못 지웠어도 이 폰에서 맡기지 않으니 알림은 오지 않는다.
  }
}

/** 휴식 끝 알림을 켠다. */
export async function enableRestPush(): Promise<EnableResult> {
  const result = await ensureSubscription()
  if (result.ok) await setSetting(SETTING_KEYS.restPushEnabled, true)
  return result
}

/** 휴식 끝 알림을 끈다. 맡겨 둔 알림도 거둔다. */
export async function disableRestPush(): Promise<void> {
  const saved = await getPushSubscription()
  await setSetting(SETTING_KEYS.restPushEnabled, false)
  if (saved) cancelRestPush(saved)
  await releaseIfUnused()
}

/** 휴식 끝 알림이 켜져 있으면 그 구독, 아니면 null */
export async function getRestPushSubscription(): Promise<SavedSubscription | null> {
  const on = await getSetting<unknown>(SETTING_KEYS.restPushEnabled, false)
  return on === true ? getPushSubscription() : null
}

/** 체중 적기 알림의 요일(0 일요일 ~ 6 토요일)과 시각 */
export interface WeightReminder {
  weekday: number
  hour: number
  minute: number
}

export const WEEK_MS = 7 * 24 * 60 * 60 * 1000

function isWeightReminder(v: unknown): v is WeightReminder {
  if (!v || typeof v !== 'object') return false
  const r = v as WeightReminder
  const int = (n: unknown, min: number, max: number) => Number.isInteger(n) && (n as number) >= min && (n as number) <= max
  return int(r.weekday, 0, 6) && int(r.hour, 0, 23) && int(r.minute, 0, 59)
}

export async function getWeightReminder(): Promise<WeightReminder | null> {
  const v = await getSetting<unknown>(SETTING_KEYS.weightReminder, null)
  return isWeightReminder(v) ? v : null
}

/** now 뒤에 오는 첫 그 요일, 그 시각(이 폰의 시간대). 바로 지금이면 다음 주 */
export function nextWeekly(now: number, r: WeightReminder): number {
  const d = new Date(now)
  const at = new Date(d.getFullYear(), d.getMonth(), d.getDate(), r.hour, r.minute, 0, 0)
  at.setDate(at.getDate() + ((r.weekday - at.getDay() + 7) % 7))
  if (at.getTime() <= now) at.setDate(at.getDate() + 7)
  return at.getTime()
}

/** 체중 알림을 정하거나 바꾼다. 서버에 다음 시각과 1주 되풀이를 맡긴다. */
export async function setWeightReminder(r: WeightReminder, now: number = Date.now()): Promise<EnableResult> {
  const result = await ensureSubscription()
  if (!result.ok) return result
  await setSetting(SETTING_KEYS.weightReminder, r)
  const sub = await getPushSubscription()
  if (sub) scheduleWeightPush(sub, nextWeekly(now, r))
  return result
}

/** 체중 알림을 끈다. */
export async function clearWeightReminder(): Promise<void> {
  const sub = await getPushSubscription()
  await setSetting(SETTING_KEYS.weightReminder, null)
  if (sub) post('cancel', { endpoint: sub.endpoint, kind: 'weight' })
  await releaseIfUnused()
}

/**
 * 앱을 열 때 체중 알림을 서버에 다시 맡긴다(서버가 잃어버렸거나, 서머타임으로 시각이 밀렸을 때를 바로잡는다).
 * 켜져 있지 않으면 아무것도 하지 않는다.
 */
export async function refreshWeightReminder(now: number = Date.now()): Promise<void> {
  const r = await getWeightReminder()
  const sub = await getPushSubscription()
  if (r && sub) scheduleWeightPush(sub, nextWeekly(now, r))
}

function scheduleWeightPush(sub: SavedSubscription, fireAt: number): void {
  post('schedule', {
    subscription: sub,
    kind: 'weight',
    fireAt,
    repeatMs: WEEK_MS,
    title: '체중 적기',
    body: '이번 주 체중을 적어 주세요',
  })
}

function post(path: string, body: object): void {
  // 화면 뒤로 가는 중에도 요청이 끝까지 가도록 keepalive로 보낸다. 실패해도 앱 안의 알림은 그대로다.
  void fetch(`${PUSH_PREFIX}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    keepalive: true,
  }).catch(() => undefined)
}

/** fireAt(ms)에 휴식 끝 알림을 보내 달라고 맡긴다. */
export function scheduleRestPush(sub: SavedSubscription, fireAt: number, body: string): void {
  post('schedule', { subscription: sub, fireAt, title: '휴식 끝', body })
}

export function cancelRestPush(sub: SavedSubscription): void {
  post('cancel', { endpoint: sub.endpoint })
}

/** 알림을 켜지 못했을 때 보여 줄 안내 */
export function pushFailText(reason: Extract<EnableResult, { ok: false }>['reason']): string {
  if (reason === 'unsupported') {
    return isIosBrowserTab()
      ? '아이폰은 Safari에서 "홈 화면에 추가"한 앱으로 열었을 때만 알림을 받을 수 있습니다(iOS 16.4 이상).'
      : '이 브라우저는 푸시 알림을 지원하지 않습니다.'
  }
  if (reason === 'denied') return '알림 권한이 꺼져 있습니다. 폰 설정에서 이 앱(또는 브라우저)의 알림을 허용해 주세요.'
  return '알림 서버에 연결하지 못했습니다. Cloudflare에 올린 주소에서, 인터넷이 연결된 채로 다시 시도해 주세요.'
}
