import { describe, expect, it } from 'vitest'
import { nextWeekly } from './push'

describe('체중 알림의 다음 시각', () => {
  // 2026-12-03(목) 14:00, 이 폰의 시간대 기준
  const now = new Date(2026, 11, 3, 14, 0).getTime()
  const at = (y: number, m: number, d: number, h: number, min: number) => new Date(y, m, d, h, min).getTime()

  it('이번 주에 아직 오지 않은 요일이면 이번 주, 지났으면 다음 주', () => {
    expect(nextWeekly(now, { weekday: 1, hour: 8, minute: 0 })).toBe(at(2026, 11, 7, 8, 0)) // 다음 월요일
    expect(nextWeekly(now, { weekday: 5, hour: 7, minute: 30 })).toBe(at(2026, 11, 4, 7, 30)) // 내일(금)
  })

  it('같은 요일이면 시각이 남았으면 오늘, 지났으면 1주 뒤', () => {
    expect(nextWeekly(now, { weekday: 4, hour: 20, minute: 0 })).toBe(at(2026, 11, 3, 20, 0))
    expect(nextWeekly(now, { weekday: 4, hour: 14, minute: 0 })).toBe(at(2026, 11, 10, 14, 0))
  })
})
