import { describe, expect, it } from 'vitest'
import { MAX_DELAY_MS, createMemoryPushStore, handlePush, isPushEndpoint, sendDue, type PushDeps } from './push.ts'
import { b64url, encryptPayload, fromB64url, generateVapidKeys, vapidAuthorization, type PushSubscriptionJson } from './webpush.ts'

const enc = new TextEncoder()
const dec = new TextDecoder()

async function hmac(key: Uint8Array<ArrayBuffer>, data: Uint8Array<ArrayBuffer>) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data))
}
const cat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

/** 브라우저 쪽 구독 키를 만든다. 받는 쪽(브라우저)이 되어 복호화해 보려고 개인 키도 돌려준다. */
async function browserSubscription(endpoint = 'https://fcm.googleapis.com/fcm/send/abc') {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ])) as CryptoKeyPair
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
  const auth = crypto.getRandomValues(new Uint8Array(16))
  const sub: PushSubscriptionJson = { endpoint, keys: { p256dh: b64url(pub), auth: b64url(auth) } }
  return { sub, pair, pub, auth }
}

/** RFC 8291대로 브라우저가 하는 복호화 */
async function decrypt(body: Uint8Array, ua: Awaited<ReturnType<typeof browserSubscription>>) {
  const salt = body.slice(0, 16)
  const rs = new DataView(body.buffer, body.byteOffset).getUint32(16)
  const idlen = body[20]
  const asPublic = body.slice(21, 21 + idlen)
  const cipher = body.slice(21 + idlen)
  expect(rs).toBe(4096)
  const asKey = await crypto.subtle.importKey('raw', asPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, [])
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey }, ua.pair.privateKey, 256))
  const prkKey = await hmac(ua.auth, ecdh)
  const ikm = (await hmac(prkKey, cat(enc.encode('WebPush: info\0'), ua.pub, asPublic, new Uint8Array([1])))).slice(0, 32)
  const prk = await hmac(salt, ikm)
  const cek = (await hmac(prk, cat(enc.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([1])))).slice(0, 16)
  const nonce = (await hmac(prk, cat(enc.encode('Content-Encoding: nonce\0'), new Uint8Array([1])))).slice(0, 12)
  const key = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['decrypt'])
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, cipher))
  expect(plain.at(-1)).toBe(2)
  return dec.decode(plain.slice(0, -1))
}

describe('Web Push 암호화와 서명', () => {
  it('브라우저가 자기 키로 풀 수 있게 암호화한다(RFC 8291)', async () => {
    const ua = await browserSubscription()
    const body = await encryptPayload(ua.sub, enc.encode('{"title":"휴식 끝"}'))
    expect(await decrypt(body, ua)).toBe('{"title":"휴식 끝"}')
  })

  it('VAPID 서명은 공개 키로 검증되고, aud는 푸시 서비스의 origin이다', async () => {
    const keys = await generateVapidKeys()
    const now = Date.UTC(2026, 11, 3)
    const header = await vapidAuthorization(keys, 'https://fcm.googleapis.com/fcm/send/abc', 'https://health.example', now)
    const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header)
    expect(m).not.toBeNull()
    const [, h, p, sig, k] = m!
    expect(k).toBe(keys.publicKey)
    const claims = JSON.parse(dec.decode(fromB64url(p)))
    expect(claims).toEqual({ aud: 'https://fcm.googleapis.com', exp: now / 1000 + 12 * 3600, sub: 'https://health.example' })
    const pub = await crypto.subtle.importKey('raw', fromB64url(k), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
    const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, fromB64url(sig), enc.encode(`${h}.${p}`))
    expect(ok).toBe(true)
  })
})

describe('푸시 주소 검사', () => {
  it('알려진 푸시 서비스의 https 주소만 받는다', () => {
    expect(isPushEndpoint('https://fcm.googleapis.com/fcm/send/x')).toBe(true)
    expect(isPushEndpoint('https://web.push.apple.com/QO')).toBe(true)
    expect(isPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/x')).toBe(true)
    expect(isPushEndpoint('https://wns2-par02p.notify.windows.com/w/?token=x')).toBe(true)
    expect(isPushEndpoint('http://fcm.googleapis.com/x')).toBe(false)
    expect(isPushEndpoint('https://fcm.googleapis.com:8443/x')).toBe(false)
    expect(isPushEndpoint('https://evil.example/fcm.googleapis.com')).toBe(false)
    expect(isPushEndpoint('https://fcm.googleapis.com.evil.example/x')).toBe(false)
    expect(isPushEndpoint(42)).toBe(false)
  })
})

describe('알림 맡기기와 보내기', () => {
  const ORIGIN = 'https://health.example'
  const setup = () => {
    let now = 1_000_000
    let alarm: number | null = null
    const sent: Request[] = []
    const store = createMemoryPushStore()
    const deps: PushDeps = {
      now: () => now,
      setAlarm: async (at) => {
        alarm = at
      },
      send: async (r) => {
        sent.push(r)
        return new Response(null, { status: 201 })
      },
    }
    const call = (path: string, body?: object) =>
      handlePush(
        new Request(`${ORIGIN}/api/push/${path}`, body ? { method: 'POST', body: JSON.stringify(body) } : {}),
        store,
        deps,
      )
    return {
      store,
      deps,
      sent,
      call,
      alarm: () => alarm,
      advance: (ms: number) => {
        now += ms
      },
      now: () => now,
    }
  }

  it('공개 키는 처음 부를 때 만들고 그 뒤로는 같은 것을 준다', async () => {
    const t = setup()
    const a = await (await t.call('key')).json()
    const b = await (await t.call('key')).json()
    expect(a.publicKey).toBe(b.publicKey)
    expect(fromB64url(a.publicKey)).toHaveLength(65)
  })

  it('맡긴 시각에 알람을 맞추고, 그때 암호화한 알림을 보낸 뒤 지운다', async () => {
    const t = setup()
    const ua = await browserSubscription()
    const res = await t.call('schedule', { subscription: ua.sub, fireAt: t.now() + 90_000, title: '휴식 끝', body: '스쿼트 2세트' })
    expect(res.status).toBe(200)
    expect(t.alarm()).toBe(t.now() + 90_000)

    // 아직 시각이 안 됐으면 보내지 않는다.
    expect(await sendDue(t.store, t.deps)).toBe(0)
    t.advance(90_000)
    expect(await sendDue(t.store, t.deps)).toBe(1)
    expect(t.sent).toHaveLength(1)
    const req = t.sent[0]
    expect(req.url).toBe(ua.sub.endpoint)
    expect(req.headers.get('Content-Encoding')).toBe('aes128gcm')
    expect(req.headers.get('Authorization')).toMatch(/^vapid t=/)
    const payload = JSON.parse(await decrypt(new Uint8Array(await req.arrayBuffer()), ua))
    expect(payload).toEqual({ title: '휴식 끝', body: '스쿼트 2세트', kind: 'rest' })
    expect(await t.store.all()).toEqual([])
    expect(t.alarm()).toBeNull()
  })

  it('같은 구독으로 다시 맡기면 덮어쓰고, 거두면 보내지 않는다', async () => {
    const t = setup()
    const ua = await browserSubscription()
    await t.call('schedule', { subscription: ua.sub, fireAt: t.now() + 60_000 })
    await t.call('schedule', { subscription: ua.sub, fireAt: t.now() + 120_000 })
    expect(await t.store.all()).toHaveLength(1)
    expect(t.alarm()).toBe(t.now() + 120_000)
    expect((await t.call('cancel', { endpoint: ua.sub.endpoint })).status).toBe(200)
    expect(t.alarm()).toBeNull()
    t.advance(200_000)
    expect(await sendDue(t.store, t.deps)).toBe(0)
  })

  it('이상한 요청은 받지 않는다', async () => {
    const t = setup()
    const ua = await browserSubscription()
    const bad = [
      { subscription: { ...ua.sub, endpoint: 'https://evil.example/x' }, fireAt: t.now() },
      { subscription: { ...ua.sub, keys: { p256dh: 'x', auth: ua.sub.keys.auth } }, fireAt: t.now() },
      { subscription: ua.sub, fireAt: t.now() + MAX_DELAY_MS.rest + 1 },
      { subscription: ua.sub, fireAt: 'soon' },
    ]
    for (const body of bad) expect((await t.call('schedule', body)).status).toBe(400)
    expect((await t.call('cancel', { endpoint: 'https://evil.example/x' })).status).toBe(400)
    expect((await t.call('schedule', { subscription: ua.sub, fireAt: t.now(), kind: 'other' })).status).toBe(400)
    expect((await t.call('schedule', { subscription: ua.sub, fireAt: t.now(), repeatMs: 1000 })).status).toBe(400)
    expect((await t.call('nope')).status).toBe(404)
    expect(await t.store.all()).toEqual([])
  })

  it('체중 알림은 휴식 알림과 따로 두고, 보낸 뒤 1주 뒤로 다시 맞춘다', async () => {
    const t = setup()
    const ua = await browserSubscription()
    const WEEK = 7 * 24 * 60 * 60_000
    const at = t.now() + 3 * 24 * 60 * 60_000
    await t.call('schedule', { subscription: ua.sub, fireAt: at, kind: 'weight', repeatMs: WEEK })
    await t.call('schedule', { subscription: ua.sub, fireAt: t.now() + 60_000 })
    expect(await t.store.all()).toHaveLength(2)
    // 휴식 알림을 거둬도 체중 알림은 남는다.
    await t.call('cancel', { endpoint: ua.sub.endpoint })
    expect((await t.store.all()).map((p) => p.kind)).toEqual(['weight'])
    expect(t.alarm()).toBe(at)

    t.advance(3 * 24 * 60 * 60_000 + 5_000)
    expect(await sendDue(t.store, t.deps)).toBe(1)
    const payload = JSON.parse(await decrypt(new Uint8Array(await t.sent[0].arrayBuffer()), ua))
    expect(payload).toEqual({ title: '체중 적기', body: '이번 주 체중을 적어 주세요', kind: 'weight' })
    const [left] = await t.store.all()
    expect(left.fireAt).toBe(at + WEEK)
    expect(t.alarm()).toBe(at + WEEK)

    await t.call('cancel', { endpoint: ua.sub.endpoint, kind: 'weight' })
    expect(await t.store.all()).toEqual([])
  })

  it('구독이 없어졌다는 답(410)이면 되풀이 알림도 지운다', async () => {
    const t = setup()
    t.deps.send = async () => new Response(null, { status: 410 })
    const ua = await browserSubscription()
    await t.call('schedule', { subscription: ua.sub, fireAt: t.now(), kind: 'weight', repeatMs: 7 * 24 * 60 * 60_000 })
    expect(await sendDue(t.store, t.deps)).toBe(0)
    expect(await t.store.all()).toEqual([])
  })
})
