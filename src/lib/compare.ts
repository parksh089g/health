import type { Exercise, SetEntry } from '../db'
import { formatKg, formatVolume } from './format'
import { formatSeconds, isCardio, isTimed, usesAddedWeight, usesAssist } from './measure'
import { exerciseVolume } from './workouts'

/** 한 종목을 지난번과 견준 것. 운동 완료 화면의 "지난번과 비교"에 한 줄로 나온다. */
export interface ExerciseComparison {
  /** 무엇을 견주었는지와 오늘 값. 예: "최고 80kg", "볼륨 2,400kg", "최다 12회", "최장 1:05" */
  parts: { label: string; today: string; delta: string; trend: 'up' | 'down' | 'same' }[]
}

type Sets = Pick<SetEntry, 'weightKg' | 'reps' | 'isWarmup' | 'isDone' | 'durationSec'>[]

const working = (sets: Sets) => sets.filter((s) => s.isDone && !s.isWarmup)

function trendOf(diff: number): 'up' | 'down' | 'same' {
  return Math.abs(diff) < 1e-9 ? 'same' : diff > 0 ? 'up' : 'down'
}

const signed = (n: number, unit: string) => `${n > 0 ? '+' : n < 0 ? '−' : '±'}${formatKg(Math.abs(n))}${unit}`

/**
 * 오늘 세트와 지난번 세트(완료한 본 세트)를 견준다. 견줄 것이 없으면 null.
 * - 무게 종목: 최고 무게와 볼륨(볼륨은 %로)
 * - 맨몸 종목: 추가 무게가 있으면 최고 추가 무게, 그리고 최다 횟수
 * - 보조 머신: 최다 횟수만(보조 무게는 낮을수록 어려워 견주기 헷갈린다)
 * - 시간 종목: 최장 시간
 * - 유산소: 견주지 않는다(통계 화면에 주별 시간이 따로 있다)
 */
export function compareWithLast(
  exercise: Pick<Exercise, 'equipment' | 'measure'> | undefined,
  today: Sets,
  last: Sets,
): ExerciseComparison | null {
  if (!exercise || isCardio(exercise)) return null
  const a = working(today)
  const b = working(last)
  if (a.length === 0 || b.length === 0) return null
  const parts: ExerciseComparison['parts'] = []

  if (isTimed(exercise)) {
    const t = Math.max(...a.map((s) => s.durationSec ?? 0))
    const p = Math.max(...b.map((s) => s.durationSec ?? 0))
    if (t > 0 && p > 0) parts.push({ label: '최장', today: formatSeconds(t), delta: signed(t - p, '초'), trend: trendOf(t - p) })
    return parts.length > 0 ? { parts } : null
  }

  const maxReps = (sets: Sets) => Math.max(...sets.map((s) => s.reps ?? 0))
  const maxWeight = (sets: Sets) => Math.max(...sets.map((s) => s.weightKg ?? 0))

  if (usesAssist(exercise)) {
    const t = maxReps(a)
    const p = maxReps(b)
    parts.push({ label: '최다', today: `${t}회`, delta: signed(t - p, '회'), trend: trendOf(t - p) })
    return { parts }
  }

  const tw = maxWeight(a)
  const pw = maxWeight(b)
  if (usesAddedWeight(exercise)) {
    if (tw > 0 || pw > 0) {
      parts.push({ label: '추가', today: `${formatKg(tw)}kg`, delta: signed(tw - pw, 'kg'), trend: trendOf(tw - pw) })
    }
    const t = maxReps(a)
    const p = maxReps(b)
    parts.push({ label: '최다', today: `${t}회`, delta: signed(t - p, '회'), trend: trendOf(t - p) })
    return { parts }
  }

  if (tw > 0 && pw > 0) {
    parts.push({ label: '최고', today: `${formatKg(tw)}kg`, delta: signed(tw - pw, 'kg'), trend: trendOf(tw - pw) })
  }
  const tv = exerciseVolume(a, exercise)
  const pv = exerciseVolume(b, exercise)
  if (tv > 0 && pv > 0) {
    const pct = Math.round(((tv - pv) / pv) * 100)
    parts.push({
      label: '볼륨',
      today: `${formatVolume(tv)}kg`,
      delta: `${pct > 0 ? '+' : pct < 0 ? '−' : '±'}${Math.abs(pct)}%`,
      trend: trendOf(pct),
    })
  }
  return parts.length > 0 ? { parts } : null
}
