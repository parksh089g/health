// 운동 중 손이 덜 가게 하는 것들: 종목 선택의 "자주 한 종목", 1세트 무게를 고치면 아래 세트가 따라오는 것,
// 지운 세트와 종목의 되돌리기, 홈의 최근 운동 "다시", 순서 창에서 끌어서 종목 순서 바꾸기.
// 샘플 기록(약 10주)을 복원한 뒤 본다.
import { touchTargets } from './lib/layout.js'

export const title = '편의 기능 (자주 한 종목, 아래 세트 따라 바꾸기, 되돌리기, 최근 운동 다시, 끌어서 순서 바꾸기)'

export async function run(phone) {
  const { page, step, check, visible, hidden, text, count, eventually } = phone
  const { open, shot, noOverflow, fill, card, restoreSample } = phone
  const undoToast = page.getByRole('status', { name: '되돌리기 알림' })
  const cardNames = () => page.locator('main section[aria-label]').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')))
  const weights = (c) => c.getByLabel(/^\d+세트 무게$/).evaluateAll((els) => els.map((el) => el.value))

  step('샘플 기록 복원')
  await restoreSample()

  // ───────── 홈의 최근 운동 "다시"
  step('홈: 최근 운동 다시 하기')
  await open('/')
  const recent = page.getByRole('region', { name: '최근 운동' })
  const again = recent.getByRole('button', { name: /운동 다시 하기$/ })
  await count(again, 3, '최근 운동 세 줄마다 "다시" 버튼')
  const firstNames = (await recent.locator('a[href*="/history/"]').first().locator('p').nth(1).innerText()).trim()
  await noOverflow('홈 최근 운동')
  await touchTargets(phone, '최근 운동 줄', recent.locator('div.grid'))
  await shot('01-home-again')
  await again.first().tap()
  await visible(page.getByRole('heading', { name: '운동 중' }), '"다시"를 누르면 바로 운동 화면')
  const names = await cardNames()
  check(firstNames.startsWith(names.slice(0, 3).join(', ')), `최근 운동과 같은 종목으로 시작 (${names.join(', ')})`)
  const firstCard = card(names[0])
  const prefilled = await weights(firstCard)
  check(prefilled.some((w) => w !== ''), '지난번 무게가 채워져 있음')

  // ───────── 아래 세트 따라 바꾸기
  step('1세트 무게를 고치면 아래 세트도')
  const squat = card('스쿼트')
  await visible(squat, '스쿼트 카드')
  const before = await weights(squat)
  const top = before[0]
  const raised = String(Number(top) + 5)
  await fill(squat.getByLabel('1세트 무게', { exact: true }), raised)
  const expected = before.map((w, i) => (i === 0 || w === top ? raised : w))
  await eventually(() => weights(squat), expected, `같은 무게(${top}kg)였던 아래 세트가 ${raised}kg로 따라옴`)
  // 끝낸 세트는 따라오지 않는다
  await squat.getByRole('button', { name: '1세트 완료' }).tap()
  await phone.skipRest()
  await squat.getByRole('button', { name: '2세트 완료' }).tap()
  await phone.skipRest()
  await fill(squat.getByLabel('2세트 무게', { exact: true }), String(Number(raised) + 5))
  await eventually(
    async () => (await weights(squat))[2],
    expected[2] === raised ? String(Number(raised) + 5) : expected[2],
    '완료한 2세트를 고쳐도 아래 안 한 세트는 같은 규칙',
  )
  check((await weights(squat))[0] === raised, '위 세트(1세트)는 그대로')

  // ───────── 되돌리기
  step('세트 지우고 되돌리기')
  const setCount = (await weights(squat)).length
  await squat.getByRole('button', { name: /^1세트 설정/ }).tap()
  await page.getByRole('dialog', { name: '1세트 설정' }).getByRole('button', { name: '세트 삭제' }).tap()
  await eventually(async () => (await weights(squat)).length, setCount - 1, '완료한 세트도 묻지 않고 지움')
  await visible(undoToast, '되돌리기 알림')
  await noOverflow('되돌리기 알림')
  await shot('02-undo-toast')
  await undoToast.getByRole('button', { name: '되돌리기' }).tap()
  await eventually(async () => (await weights(squat))[0], raised, '1세트가 제자리로 돌아옴')
  await hidden(undoToast, '알림이 닫힘')

  // ───────── 끌어서 순서 바꾸기
  step('순서 창에서 끌어서 옮기기')
  const order0 = await cardNames()
  await page.getByRole('button', { name: '순서', exact: true }).tap()
  const sheet = page.getByRole('dialog', { name: '종목 순서 바꾸기' })
  await visible(sheet, '순서 창')
  await noOverflow('순서 창')
  await shot('03-reorder')
  const handle = sheet.getByRole('button', { name: `${order0[0]} 끌어서 옮기기` })
  const last = sheet.getByRole('listitem').last()
  const from = await handle.boundingBox()
  const to = await last.boundingBox()
  // 손가락으로 끄는 것처럼 조금씩 내려간다.
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  const steps = 24
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2 + ((to.y + to.height - from.y) * i) / steps)
    await page.waitForTimeout(40)
  }
  await page.waitForTimeout(200)
  await page.mouse.up()
  const expectedOrder = [...order0.slice(1), order0[0]]
  await eventually(
    () => sheet.getByRole('listitem').locator('span.font-semibold').allInnerTexts(),
    expectedOrder,
    '첫 종목을 맨 아래로 끌어 옮김',
  )
  await sheet.getByRole('button', { name: '완료' }).tap()
  await hidden(sheet, '순서 창 닫힘')
  await eventually(cardNames, expectedOrder, '운동 화면의 카드 순서도 바뀜')

  step('종목 빼고 되돌리기')
  const target = expectedOrder[1]
  await card(target).getByRole('button', { name: '빼기' }).tap()
  await hidden(card(target), '묻지 않고 바로 빠짐')
  await text(undoToast, `${target}`, '알림에 종목 이름')
  await undoToast.getByRole('button', { name: '되돌리기' }).tap()
  await eventually(cardNames, expectedOrder, '되돌리면 같은 자리로 돌아옴')

  // ───────── 자주 한 종목
  step('종목 선택: 자주 한 종목')
  await page.getByRole('button', { name: '종목 추가', exact: true }).tap()
  const frequent = page.getByRole('region', { name: '자주 한 종목' })
  await visible(frequent, '맨 위에 자주 한 종목')
  const freqNames = await frequent.locator('li span.font-semibold').allInnerTexts()
  check(freqNames.length > 0 && freqNames.length <= 8, `자주 한 종목 ${freqNames.length}개 (8개까지)`)
  check(freqNames.includes('스쿼트'), '샘플에서 자주 한 스쿼트가 들어 있음')
  await visible(page.getByRole('heading', { name: '모든 종목' }), '아래에 모든 종목')
  await count(page.getByRole('button', { name: /^스쿼트/ }), 1, '스쿼트가 두 번 나오지 않음')
  await noOverflow('종목 선택')
  await shot('04-picker-frequent')
  await page.getByRole('button', { name: '가슴', exact: true }).tap()
  const chestFreq = await frequent.locator('li span.font-semibold').allInnerTexts().catch(() => [])
  check(!chestFreq.includes('스쿼트'), '부위로 거르면 자주 한 종목도 그 부위만')
  await page.getByLabel('종목 이름으로 찾기').fill('스쿼트')
  await hidden(frequent, '이름으로 찾을 때는 나누지 않음')
}
