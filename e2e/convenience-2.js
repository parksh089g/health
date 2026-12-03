// 편의 기능 2: 키보드의 다음/완료로 세트 입력, 운동 완료 화면의 지난번과 비교, 기록 찾기,
// 루틴 편집의 끌어서 순서 바꾸기, 설정 화면의 바로 가기. 샘플 기록(약 10주)을 복원한 뒤 본다.

export const title = '편의 기능 2 (키보드로 세트 입력, 지난번과 비교, 기록 찾기, 루틴 끌어서 순서, 설정 바로 가기)'

/** 손잡이를 손가락처럼 조금씩 끌어 맨 아래 줄까지 내린다. */
async function dragToBottom(page, handle, lastRow) {
  const from = await handle.boundingBox()
  const to = await lastRow.boundingBox()
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  const steps = 24
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2 + ((to.y + to.height - from.y) * i) / steps)
    await page.waitForTimeout(40)
  }
  await page.waitForTimeout(200)
  await page.mouse.up()
}

export async function run(phone) {
  const { page, step, check, visible, hidden, count, eventually, attr } = phone
  const { open, shot, noOverflow, card, restoreSample, restTimer } = phone

  step('샘플 기록 복원')
  await restoreSample()

  // ───────── 기록 찾기
  step('기록 찾기')
  await open('/history')
  const search = page.getByRole('searchbox', { name: '기록 찾기' })
  await visible(search, '기록 화면에 찾기 칸')
  const rowsBefore = await page.locator('a[href*="/history/"]').count()
  await search.fill('레그프레스')
  await visible(page.getByRole('status').getByText(/번 운동에서 찾았습니다/), '찾은 수 안내')
  const found = await page.locator('a[href*="/history/"]').allInnerTexts()
  check(found.length > 0 && found.length < rowsBefore, `띄어쓰기 없이 찾아도 걸러짐 (${found.length}/${rowsBefore})`)
  check(found.every((t) => t.includes('레그 프레스')), '남은 운동은 모두 레그 프레스가 든 운동')
  await noOverflow('기록 찾기')
  await shot('01-history-search')
  await search.fill('없는종목이름')
  await visible(page.getByText('찾는 기록이 없습니다.'), '없으면 없다고 알림')
  await search.fill('')
  await eventually(() => page.locator('a[href*="/history/"]').count(), rowsBefore, '지우면 다시 모두')

  // ───────── 키보드로 세트 입력
  step('키보드의 다음과 완료')
  await open('/')
  await page.getByRole('region', { name: '최근 운동' }).getByRole('button', { name: /운동 다시 하기$/ }).first().tap()
  await visible(page.getByRole('heading', { name: '운동 중' }), '운동 화면')
  const squat = card('스쿼트')
  const weight = squat.getByLabel('1세트 무게', { exact: true })
  const reps = squat.getByLabel('1세트 횟수', { exact: true })
  check((await weight.getAttribute('enterkeyhint')) === 'next', '무게 칸의 키보드에는 "다음"')
  check((await reps.getAttribute('enterkeyhint')) === 'done', '횟수 칸의 키보드에는 "완료"')
  await weight.tap()
  await weight.fill('100')
  await weight.press('Enter')
  await eventually(
    () => page.evaluate(() => document.activeElement?.getAttribute('aria-label')),
    '1세트 횟수',
    '무게에서 Enter를 누르면 횟수 칸으로 감',
  )
  await reps.fill('5')
  await reps.press('Enter')
  await attr(squat.getByRole('button', { name: '1세트 완료' }), 'aria-pressed', 'true', '횟수에서 Enter를 누르면 세트 완료')
  await visible(restTimer, '완료하면 휴식 타이머가 돎')
  check(await page.evaluate(() => !(document.activeElement instanceof HTMLInputElement)), '완료하면 키보드가 내려감')
  await phone.skipRest()
  // 이미 완료한 세트에서 Enter는 완료를 풀지 않는다.
  await reps.tap()
  await reps.press('Enter')
  await attr(squat.getByRole('button', { name: '1세트 완료' }), 'aria-pressed', 'true', '완료한 세트에서 Enter는 그대로')

  // ───────── 지난번과 비교
  step('운동 완료 화면: 지난번과 비교')
  await page.getByRole('button', { name: '마치기' }).tap()
  const cmp = page.getByRole('region', { name: '지난번과 비교' })
  await visible(cmp, '지난번과 비교 칸')
  const squatRow = cmp.getByRole('listitem').filter({ hasText: '스쿼트' })
  await visible(squatRow.getByText('100kg'), '스쿼트 오늘 최고 100kg')
  await visible(squatRow.getByText(/^[+−±]\d/).first(), '지난번과의 차이')
  await noOverflow('운동 완료')
  await shot('02-done-compare', { fullPage: true })
  await page.getByRole('button', { name: '저장', exact: true }).tap()
  await eventually(async () => phone.hash().startsWith('#/history/'), true, '저장하면 기록 상세로')

  // ───────── 루틴 끌어서 순서 바꾸기
  step('루틴 편집: 끌어서 순서 바꾸기')
  await open('/routines/new')
  await page.getByLabel('루틴 이름').fill('끌기 점검')
  await page.getByRole('button', { name: '종목 추가', exact: true }).tap()
  for (const name of ['벤치프레스', '스쿼트', '데드리프트']) {
    await page.getByLabel('종목 이름으로 찾기').fill(name)
    await page.getByRole('button', { name: new RegExp(`^${name}`) }).first().tap()
  }
  await page.getByRole('button', { name: '선택한 3개 추가' }).tap()
  await page.getByRole('button', { name: '순서', exact: true }).tap()
  const sheet = page.getByRole('dialog', { name: '종목 순서 바꾸기' })
  await visible(sheet, '루틴에서도 순서 창')
  await dragToBottom(page, sheet.getByRole('button', { name: '벤치프레스 끌어서 옮기기' }), sheet.getByRole('listitem').last())
  const names = () => sheet.getByRole('listitem').locator('span.font-semibold').allInnerTexts()
  await eventually(names, ['스쿼트', '데드리프트', '벤치프레스'], '벤치프레스를 맨 아래로')
  await shot('03-routine-reorder')
  await sheet.getByRole('button', { name: '완료' }).tap()
  await hidden(sheet, '닫힘')
  const headings = page.locator('main ol h3')
  await eventually(() => headings.allInnerTexts(), ['스쿼트', '데드리프트', '벤치프레스'], '루틴 편집 목록도 바뀜')

  // ───────── 설정 바로 가기
  step('설정: 묶음 바로 가기')
  await page.getByRole('button', { name: '저장', exact: true }).tap()
  await visible(page.getByText('끌기 점검'), '루틴이 저장됨')
  await open('/settings')
  const nav = page.getByRole('navigation', { name: '설정 바로 가기' })
  await count(nav.getByRole('button'), 3, '바로 가기 단추 셋(운동, AI, 백업과 내보내기)')
  await noOverflow('설정')
  await shot('04-settings-nav')
  await nav.getByRole('button', { name: '백업과 내보내기' }).tap()
  await eventually(
    () => page.locator('#settings-backup').evaluate((el) => Math.abs(el.getBoundingClientRect().top - 80) < 60),
    true,
    '누르면 그 묶음으로 내려감',
  )
  await visible(nav, '내려가도 바로 가기는 위에 붙어 있음')
  check((await nav.boundingBox()).y < 5, '바로 가기가 화면 맨 위')
}
