import { describe, expect, it } from 'vitest'
import { compareWithLast } from './compare'

const set = (weightKg: number | null, reps: number | null, extra: { isWarmup?: boolean; isDone?: boolean; durationSec?: number } = {}) => ({
  weightKg,
  reps,
  isWarmup: extra.isWarmup ?? false,
  isDone: extra.isDone ?? true,
  durationSec: extra.durationSec ?? null,
})

describe('지난번과 비교', () => {
  const barbell = { equipment: 'barbell' as const, measure: 'reps' as const }

  it('무게 종목: 최고 무게와 볼륨(%)을 견준다. 웜업과 안 한 세트는 뺀다', () => {
    const today = [set(40, 10, { isWarmup: true }), set(80, 5), set(80, 5), set(90, 5, { isDone: false })]
    const last = [set(75, 5), set(75, 5)]
    expect(compareWithLast(barbell, today, last)).toEqual({
      parts: [
        { label: '최고', today: '80kg', delta: '+5kg', trend: 'up' },
        { label: '볼륨', today: '800kg', delta: '+7%', trend: 'up' },
      ],
    })
  })

  it('줄었으면 −, 같으면 ±로 적는다', () => {
    const r = compareWithLast(barbell, [set(70, 5)], [set(70, 6)])
    expect(r?.parts).toEqual([
      { label: '최고', today: '70kg', delta: '±0kg', trend: 'same' },
      { label: '볼륨', today: '350kg', delta: '−17%', trend: 'down' },
    ])
  })

  it('맨몸 종목은 추가 무게와 최다 횟수, 보조 머신은 최다 횟수만', () => {
    const bw = { equipment: 'bodyweight' as const, measure: 'reps' as const }
    expect(compareWithLast(bw, [set(null, 12)], [set(null, 10)])?.parts).toEqual([
      { label: '최다', today: '12회', delta: '+2회', trend: 'up' },
    ])
    expect(compareWithLast(bw, [set(10, 8)], [set(5, 8)])?.parts.map((p) => p.label)).toEqual(['추가', '최다'])
    const assisted = { equipment: 'assisted' as const, measure: 'reps' as const }
    expect(compareWithLast(assisted, [set(20, 8)], [set(30, 6)])?.parts).toEqual([
      { label: '최다', today: '8회', delta: '+2회', trend: 'up' },
    ])
  })

  it('시간 종목은 최장 시간, 유산소와 지난 기록이 없는 종목은 견주지 않는다', () => {
    const plank = { equipment: 'bodyweight' as const, measure: 'time' as const }
    expect(compareWithLast(plank, [set(null, null, { durationSec: 70 })], [set(null, null, { durationSec: 60 })])?.parts).toEqual([
      { label: '최장', today: '70초', delta: '+10초', trend: 'up' },
    ])
    const cardio = { equipment: 'machine' as const, measure: 'cardio' as const }
    expect(compareWithLast(cardio, [set(null, null, { durationSec: 600 })], [set(null, null, { durationSec: 600 })])).toBeNull()
    expect(compareWithLast(barbell, [set(80, 5)], [])).toBeNull()
    expect(compareWithLast(undefined, [set(80, 5)], [set(80, 5)])).toBeNull()
  })
})
