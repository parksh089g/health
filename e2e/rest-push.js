// 화면이 꺼져도 휴식 끝 알림: 설정에서 켜기(알림 권한, 푸시 구독), 쉬는 중에 앱이 화면 뒤로 가면 끝나는 시각을 서버에 맡기고
// 앞으로 돌아오면 거두기, 시험 알림, 끄기까지 본다.
//
// 서버는 실제 규칙(worker/push.ts의 handlePush)을 메모리 저장소에 돌린다. 점검용 브라우저에는 푸시 서비스가 없어서
// 브라우저의 푸시 구독(PushManager.subscribe)만 가짜 구독을 돌려주게 바꾼다. 맡긴 알림을 실제로 보내는 부분
// (암호화와 VAPID 서명)은 worker/push.test.ts가 본다.
import { createMemoryPushStore, handlePush, sendDue } from '../worker/push.ts'

export const title = '푸시 알림 (휴식 끝: 켜기, 화면 뒤로 가면 맡기기, 돌아오면 거두기, 시험 알림, 끄기 / 체중 적기 알림)'

/** 가짜 구독. 키는 모양만 맞춘다(서버는 보낼 때만 키를 쓴다). */
const FAKE_SUB = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/e2e-test',
  keys: {
    p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
    auth: 'tBHItJI5svbpez7KI4CCXg',
  },
}

/** 점검용 폰의 시간대(Asia/Seoul)로 본 '요일 시:분'. 예: '1 8:0' */
const kst = (ms) => {
  const d = new Date(ms + 9 * 60 * 60 * 1000)
  return `${d.getUTCDay()} ${d.getUTCHours()}:${d.getUTCMinutes()}`
}

export async function run(phone) {
  const { page, context, step, check, visible, count, eventually } = phone
  const { open, shot, noOverflow, fill, card } = phone
  const store = createMemoryPushStore()
  let alarm = null
  const deps = {
    now: () => Date.now(),
    setAlarm: async (at) => {
      alarm = at
    },
    send: async () => new Response(null, { status: 201 }),
  }
  const seen = []
  await context.route('**/api/push/**', async (route) => {
    const request = route.request()
    const body = request.postDataBuffer()
    const response = await handlePush(
      new Request(request.url(), { method: request.method(), headers: { 'content-type': 'application/json' }, body }),
      store,
      deps,
    )
    seen.push({ path: new URL(request.url()).pathname, status: response.status, body: body?.toString() ?? '' })
    await route.fulfill({
      status: response.status,
      headers: Object.fromEntries(response.headers),
      body: Buffer.from(await response.arrayBuffer()),
    })
  })
  await context.grantPermissions(['notifications'])
  // 점검용 브라우저에는 푸시 서비스가 없으니 구독만 가짜로 만든다. 화면이 뒤로 가는 것도 흉내 낸다.
  await context.addInitScript((sub) => {
    let current = null
    PushManager.prototype.subscribe = async function () {
      current = { toJSON: () => sub, unsubscribe: async () => ((current = null), true) }
      return current
    }
    PushManager.prototype.getSubscription = async () => current
    let hidden = false
    Object.defineProperty(document, 'visibilityState', { get: () => (hidden ? 'hidden' : 'visible') })
    Object.defineProperty(document, 'hidden', { get: () => hidden })
    window.__setHidden = (v) => {
      hidden = v
      document.dispatchEvent(new Event('visibilitychange'))
    }
  }, FAKE_SUB)
  const posts = (name) => seen.filter((s) => s.path === `/api/push/${name}`)

  step('설정에서 켜기')
  await open('/settings')
  await page.reload()
  const toggle = page.getByRole('switch', { name: '화면이 꺼져도 휴식 끝 알림' })
  await visible(toggle, '휴식 시간 칸에 알림 스위치')
  check((await toggle.getAttribute('aria-checked')) === 'false', '처음에는 꺼짐')
  await toggle.tap()
  await eventually(() => toggle.getAttribute('aria-checked'), 'true', '켜짐')
  check(posts('key').length === 1, '서버의 공개 키를 받아 구독')
  await noOverflow('설정 알림')
  await shot('01-settings-on', { of: page.getByRole('region', { name: '휴식 시간' }) })

  step('시험 알림')
  await page.getByRole('button', { name: '시험 알림 보내기' }).tap()
  await eventually(async () => posts('schedule').length, 1, '시험 알림을 맡김')
  check(JSON.parse(posts('schedule')[0].body).subscription.endpoint === FAKE_SUB.endpoint, '이 폰의 구독으로 맡김')
  await eventually(async () => (await store.all()).length, 1, '서버에 맡겨 둔 알림 하나')
  await new Promise((r) => setTimeout(r, 5200))
  check((await sendDue(store, deps)) === 1, '시각이 되면 보냄')
  check(alarm === null, '보낸 뒤 알람이 비워짐')

  step('쉬는 중에 화면 뒤로 가면 맡기고, 돌아오면 거둔다')
  await open('/')
  await page.getByRole('button', { name: '운동 시작' }).tap()
  await page.getByRole('button', { name: '종목 추가', exact: true }).tap()
  await page.getByLabel('종목 이름으로 찾기').fill('벤치프레스')
  await page.getByRole('button', { name: /^벤치프레스/ }).first().tap()
  await page.getByRole('button', { name: /개 추가$/ }).tap()
  const bench = card('벤치프레스')
  await fill(bench.getByLabel('1세트 무게', { exact: true }), 60)
  await fill(bench.getByLabel('1세트 횟수', { exact: true }), 8)
  await bench.getByRole('button', { name: '1세트 완료' }).tap()
  await visible(phone.restTimer, '휴식 타이머')
  const before = posts('schedule').length
  check(before === 1, '앱이 앞에 있는 동안은 맡기지 않음')
  await page.evaluate(() => window.__setHidden(true))
  await eventually(async () => posts('schedule').length, before + 1, '화면 뒤로 가면 끝나는 시각을 맡김')
  const req = JSON.parse(posts('schedule').at(-1).body)
  const left = req.fireAt - Date.now()
  check(left > 60_000 && left <= 91_000, `끝나는 시각이 휴식 끝(남은 ${Math.round(left / 1000)}초)`)
  check(req.title === '휴식 끝', '알림 제목 "휴식 끝"')
  check(alarm === req.fireAt, '서버가 그 시각에 깨도록 알람을 맞춤')
  await page.evaluate(() => window.__setHidden(false))
  await eventually(async () => posts('cancel').length, 1, '앞으로 돌아오면 거둠')
  await eventually(async () => (await store.all()).length, 0, '서버에 남은 알림 없음')

  step('휴식이 없을 때는 맡기지 않는다')
  await phone.skipRest()
  const n = posts('schedule').length
  await page.evaluate(() => window.__setHidden(true))
  await page.waitForTimeout(500)
  await page.evaluate(() => window.__setHidden(false))
  await page.waitForTimeout(300)
  check(posts('schedule').length === n, '쉬는 중이 아니면 화면 뒤로 가도 맡기지 않음')

  step('끄기')
  await open('/settings')
  await toggle.tap()
  await eventually(() => toggle.getAttribute('aria-checked'), 'false', '꺼짐')
  await count(page.getByRole('button', { name: '시험 알림 보내기' }), 0, '끄면 시험 버튼이 사라짐')

  step('체중 적기 알림')
  const weightSwitch = page.getByRole('switch', { name: '체중 적기 알림' })
  await visible(weightSwitch, '체중 알림 스위치')
  const before2 = posts('schedule').length
  await weightSwitch.tap()
  await eventually(() => weightSwitch.getAttribute('aria-checked'), 'true', '켜짐(휴식 알림을 꺼 둔 채로도)')
  await eventually(async () => posts('schedule').length, before2 + 1, '서버에 맡김')
  const w = JSON.parse(posts('schedule').at(-1).body)
  check(w.kind === 'weight' && w.repeatMs === 7 * 24 * 60 * 60 * 1000, '체중 알림을 1주 되풀이로 맡김')
  check(kst(w.fireAt) === '1 8:0', `기본은 월요일 오전 8시 (${kst(w.fireAt)})`)
  check(w.fireAt > Date.now() && w.fireAt <= Date.now() + 7 * 24 * 60 * 60 * 1000, '다음 월요일 8시')
  await noOverflow('체중 알림')
  await shot('02-weight-reminder', { of: page.getByRole('region', { name: '체중 적기 알림' }) })

  // 요일과 시각을 바꾸면 다시 맡긴다.
  const weightRegion = page.getByRole('region', { name: '체중 적기 알림' })
  await weightRegion.getByRole('button', { name: '토', exact: true }).tap()
  await eventually(async () => kst(JSON.parse(posts('schedule').at(-1).body).fireAt).split(' ')[0], '6', '토요일로 바꿔 다시 맡김')
  await weightRegion.getByLabel('체중 알림 시각').fill('21:30')
  await eventually(async () => kst(JSON.parse(posts('schedule').at(-1).body).fireAt), '6 21:30', '토요일 21:30으로 맡김')
  const kept = await store.all()
  check(kept.length === 1 && kept[0].kind === 'weight', '서버에는 체중 알림 하나만(덮어씀)')

  // 앱을 다시 열면 다음 시각을 다시 맡긴다.
  const beforeReload = posts('schedule').length
  await page.reload()
  await eventually(async () => posts('schedule').length, beforeReload + 1, '앱을 열 때 다시 맡김')

  await weightSwitch.tap()
  await eventually(() => weightSwitch.getAttribute('aria-checked'), 'false', '끄면 꺼짐')
  await eventually(async () => (await store.all()).length, 0, '서버의 체중 알림도 거둠')
}
