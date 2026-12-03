// Web Push 보내기: VAPID 서명(RFC 8292)과 내용 암호화(RFC 8291, aes128gcm).
// 웹 표준 API(WebCrypto)만 쓴다. 그래서 Worker와 vitest(Node)가 같은 파일을 그대로 돌린다.

/** 브라우저가 준 구독(PushSubscription.toJSON()의 모양) */
export interface PushSubscriptionJson {
  endpoint: string
  keys: { p256dh: string; auth: string }
}

/** 이 서버의 VAPID 키. 처음 쓸 때 만들어 저장해 두고 계속 쓴다. */
export interface VapidKeys {
  /** 공개 키(압축하지 않은 P-256 점 65바이트)의 base64url. 브라우저의 applicationServerKey */
  publicKey: string
  /** 개인 키(JWK) */
  privateJwk: JsonWebKey
}

const enc = new TextEncoder()

export function b64url(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function fromB64url(text: string): Uint8Array<ArrayBuffer> {
  const s = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4))
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

async function hmac(key: Uint8Array, data: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  const k = await crypto.subtle.importKey('raw', concat(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, concat(data)))
}

/** VAPID 키를 새로 만든다. */
export async function generateVapidKeys(): Promise<VapidKeys> {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
  return { publicKey: b64url(raw), privateJwk: await crypto.subtle.exportKey('jwk', pair.privateKey) }
}

/** VAPID 머리줄(Authorization: vapid t=..., k=...). aud는 푸시 서비스의 origin, sub는 연락처(https: 주소나 mailto:) */
export async function vapidAuthorization(keys: VapidKeys, endpoint: string, subject: string, now: number): Promise<string> {
  const header = b64url(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })))
  const claims = { aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 60 * 60, sub: subject }
  const body = b64url(enc.encode(JSON.stringify(claims)))
  const key = await crypto.subtle.importKey('jwk', keys.privateJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, [
    'sign',
  ])
  // WebCrypto의 ECDSA 서명은 r||s(64바이트)라서 JWS(ES256)에 그대로 쓴다.
  const sig = new Uint8Array(
    await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${header}.${body}`)),
  )
  return `vapid t=${header}.${body}.${b64url(sig)}, k=${keys.publicKey}`
}

/** 레코드 크기(aes128gcm 머리의 rs). 내용이 짧아 레코드 하나로 끝난다. */
const RECORD_SIZE = 4096

/**
 * 내용을 구독의 키로 암호화한다(RFC 8291). 돌려주는 바이트가 그대로 요청 본문이다.
 * salt와 보내는 쪽 키를 주면 그것을 쓴다(테스트용). 주지 않으면 새로 만든다.
 */
export async function encryptPayload(
  sub: PushSubscriptionJson,
  plaintext: Uint8Array,
  fixed?: { salt: Uint8Array; senderKeys: CryptoKeyPair },
): Promise<Uint8Array<ArrayBuffer>> {
  const uaPublic = fromB64url(sub.keys.p256dh)
  const authSecret = fromB64url(sub.keys.auth)
  const senderKeys =
    fixed?.senderKeys ??
    ((await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair)
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', senderKeys.publicKey))
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, [])
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, senderKeys.privateKey, 256),
  )

  // IKM = HKDF(auth, ecdh, "WebPush: info\0" || ua_public || as_public, 32)
  const prkKey = await hmac(authSecret, ecdhSecret)
  const keyInfo = concat(enc.encode('WebPush: info\0'), uaPublic, asPublic, new Uint8Array([1]))
  const ikm = (await hmac(prkKey, keyInfo)).slice(0, 32)

  const salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16))
  const prk = await hmac(salt, ikm)
  const cek = (await hmac(prk, concat(enc.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([1])))).slice(0, 16)
  const nonce = (await hmac(prk, concat(enc.encode('Content-Encoding: nonce\0'), new Uint8Array([1])))).slice(0, 12)

  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt'])
  // 마지막 레코드는 내용 뒤에 0x02를 붙인다.
  const record = concat(plaintext, new Uint8Array([2]))
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aesKey, record))

  const header = new Uint8Array(16 + 4 + 1 + asPublic.length)
  header.set(salt, 0)
  new DataView(header.buffer).setUint32(16, RECORD_SIZE)
  header[20] = asPublic.length
  header.set(asPublic, 21)
  return concat(header, cipher)
}

/** 푸시 서비스에 보낼 요청. ttlSeconds가 지나도록 폰에 닿지 못하면 버린다(늦게 온 "휴식 끝"은 쓸모없다). */
export async function buildPushRequest(
  sub: PushSubscriptionJson,
  payload: object,
  keys: VapidKeys,
  subject: string,
  now: number,
  ttlSeconds = 120,
): Promise<Request> {
  const body = await encryptPayload(sub, enc.encode(JSON.stringify(payload)))
  return new Request(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: await vapidAuthorization(keys, sub.endpoint, subject, now),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: String(ttlSeconds),
      Urgency: 'high',
    },
    body,
  })
}
