import { db, type Exercise, type SetEntry, type Workout, type WorkoutExercise } from '../db'
import { nameKey, type ExerciseFrequency } from './exercises'
import { startOfWeek, toDateKey } from './format'
import { newId } from './id'
import { isCardio, isSetEntered, isTimed, setSeconds, usesAssist } from './measure'
import { cleanSupersetIds, cleanWorkoutSupersets, moveWithSupersets, writeSupersetIds } from './supersets'

/** 지난 기록이 없는 종목을 추가할 때 만드는 빈 세트 수 */
export const DEFAULT_SET_COUNT = 3
/** 유산소 종목은 보통 한 번에 이어서 하므로 빈 세트를 하나만 만든다(인터벌은 "세트 추가"로 늘린다). */
export const CARDIO_SET_COUNT = 1

/** 고를 수 있는 힘든 정도(RPE). 6부터 10까지 0.5 단위. */
export const RPE_VALUES: readonly number[] = [6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10]

/** 저장해도 되는 RPE 값인지 */
export function isValidRpe(value: unknown): value is number {
  return typeof value === 'number' && RPE_VALUES.includes(value)
}

export interface WorkoutItem {
  we: WorkoutExercise
  /** 종목이 지워졌으면 undefined */
  exercise: Exercise | undefined
  sets: SetEntry[]
  /** 이 종목을 마지막으로 했을 때의 완료 세트(요청했을 때만 채운다) */
  lastSets: SetEntry[]
}

export interface WorkoutDetail {
  workout: Workout
  items: WorkoutItem[]
}

export interface WorkoutSummary {
  workout: Workout
  exerciseNames: string[]
  setCount: number
  volume: number
}

/**
 * 볼륨(중량×횟수). 완료한 본 세트만 센다.
 * 맨몸 종목은 추가 무게×횟수만 들어가고(체중은 모른다), 시간 세트와 유산소 세트는 횟수가 없어 0이다.
 */
export function setVolume(s: Pick<SetEntry, 'weightKg' | 'reps' | 'isWarmup' | 'isDone'>): number {
  if (!s.isDone || s.isWarmup) return 0
  return (s.weightKg ?? 0) * (s.reps ?? 0)
}

export function totalVolume(sets: Pick<SetEntry, 'weightKg' | 'reps' | 'isWarmup' | 'isDone'>[]): number {
  return sets.reduce((sum, s) => sum + setVolume(s), 0)
}

/** 한 종목의 볼륨. 보조 머신의 무게는 든 무게가 아니라 덜어 준 무게라 볼륨에 넣지 않는다. */
export function exerciseVolume(
  sets: Pick<SetEntry, 'weightKg' | 'reps' | 'isWarmup' | 'isDone'>[],
  exercise: Pick<Exercise, 'equipment'> | null | undefined,
): number {
  return usesAssist(exercise) ? 0 : totalVolume(sets)
}

/** 운동 한 번의 볼륨(종목마다 exerciseVolume을 더한다). */
export function itemsVolume(items: readonly Pick<WorkoutItem, 'exercise' | 'sets'>[]): number {
  return items.reduce((sum, item) => sum + exerciseVolume(item.sets, item.exercise), 0)
}

/** 진행 중인 운동(가장 최근 것). 없으면 undefined. */
export async function getActiveWorkout(): Promise<Workout | undefined> {
  const active = await db.workouts.filter((w) => w.endedAt === null).toArray()
  return active.sort((a, b) => b.startedAt - a.startedAt)[0]
}

/** 운동을 시작한다. 이미 진행 중인 운동이 있으면 그 운동의 id를 돌려준다. */
export async function startWorkout(now: number = Date.now()): Promise<string> {
  return db.transaction('rw', db.workouts, async () => {
    const active = await getActiveWorkout()
    if (active) return active.id
    const id = newId()
    await db.workouts.add({ id, date: toDateKey(now), startedAt: now, endedAt: null, memo: '' })
    return id
  })
}

/** 지난 운동을 나중에 적는 중인지(pastEndAt이 있는지). */
export function isPastWorkout(workout: Pick<Workout, 'pastEndAt'> | undefined | null): boolean {
  return typeof workout?.pastEndAt === 'number'
}

/** 지난 운동의 운동 시간(분) 범위 */
export const PAST_MINUTES_RANGE = { min: 1, max: 600 } as const

export interface PastWorkoutInput {
  /** YYYY-MM-DD */
  date: string
  /** HH:MM (24시간) */
  time: string
  /** 운동 시간(분) */
  minutes: number
}

/** 날짜(YYYY-MM-DD)와 시각(HH:MM)을 로컬 시간의 타임스탬프로. 형식이 틀리거나 없는 날짜면 null. */
export function localTimestamp(date: string, time: string): number | null {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  const tm = /^(\d{2}):(\d{2})$/.exec(time)
  if (!dm || !tm) return null
  const [y, mo, d, h, mi] = [dm[1], dm[2], dm[3], tm[1], tm[2]].map(Number)
  if (h > 23 || mi > 59) return null
  const at = new Date(y, mo - 1, d, h, mi)
  // 2월 30일처럼 없는 날짜는 다음 달로 넘어가므로 걸러 낸다.
  if (at.getFullYear() !== y || at.getMonth() !== mo - 1 || at.getDate() !== d) return null
  return at.getTime()
}

/** 지난 운동 입력의 문제. 괜찮으면 null. */
export function pastWorkoutError(input: PastWorkoutInput, now: number = Date.now()): string | null {
  const startedAt = localTimestamp(input.date, input.time)
  if (startedAt === null) return '날짜와 시작 시각을 골라 주세요.'
  if (startedAt >= now) return '지금보다 앞선 시각을 골라 주세요.'
  const { min, max } = PAST_MINUTES_RANGE
  if (!Number.isInteger(input.minutes) || input.minutes < min || input.minutes > max) {
    return `운동 시간은 ${min}~${max}분으로 적어 주세요.`
  }
  return null
}

/**
 * 지난 운동을 적기 시작한다. 그날 그 시각에 시작한 운동을 만들고, 마칠 때 끝난 시각은 시작 + 운동 시간이다
 * (지금보다 늦으면 지금). 진행 중인 운동(지금 하는 것이든 적고 있던 지난 운동이든)이 있으면 만들지 않고
 * 그 운동을 돌려준다. 입력이 틀리면 오류를 던진다.
 */
export async function startPastWorkout(
  input: PastWorkoutInput,
  now: number = Date.now(),
): Promise<{ id: string; created: boolean }> {
  const problem = pastWorkoutError(input, now)
  if (problem !== null) throw new Error(problem)
  const startedAt = localTimestamp(input.date, input.time) as number
  const pastEndAt = Math.min(now, startedAt + input.minutes * 60_000)
  return db.transaction('rw', db.workouts, async () => {
    const active = await getActiveWorkout()
    if (active) return { id: active.id, created: false }
    const id = newId()
    await db.workouts.add({ id, date: input.date, startedAt, endedAt: null, memo: '', pastEndAt })
    return { id, created: true }
  })
}

/**
 * 이 종목을 마지막으로 한(끝난) 운동의 완료 세트를 순서대로 돌려준다.
 * excludeWorkoutId가 지난 운동을 적는 중인 운동이면 그날보다 앞선 기록만 본다.
 * 지난 기록이 없으면 빈 배열.
 */
export async function getLastSets(exerciseId: string, excludeWorkoutId?: string): Promise<SetEntry[]> {
  const wes = await db.workoutExercises.where('exerciseId').equals(exerciseId).toArray()
  if (wes.length === 0) return []

  const workouts = await db.workouts.bulkGet(wes.map((we) => we.workoutId))
  const own = excludeWorkoutId ? await db.workouts.get(excludeWorkoutId) : undefined
  const before = own && isPastWorkout(own) ? own.startedAt : Infinity
  const candidates: { we: WorkoutExercise; startedAt: number }[] = []
  wes.forEach((we, i) => {
    const w = workouts[i]
    if (w && w.endedAt !== null && w.id !== excludeWorkoutId && w.startedAt < before) {
      candidates.push({ we, startedAt: w.startedAt })
    }
  })
  candidates.sort((a, b) => b.startedAt - a.startedAt)

  for (const c of candidates) {
    const sets = await db.sets.where('workoutExerciseId').equals(c.we.id).sortBy('order')
    const done = sets.filter((s) => s.isDone)
    if (done.length > 0) return done
  }
  return []
}

export interface PrefillOptions {
  /**
   * 본 세트 수. 주면 지난 기록의 웜업 세트는 그대로 두고 본 세트를 이 개수에 맞춘다
   * (모자라면 마지막 본 세트 값을 되풀이하고, 남으면 뒤를 버린다). 루틴으로 시작할 때 쓴다.
   */
  setCount?: number
  /** 이 운동에서의 목표 횟수(WorkoutExercise.targetReps). 시간 종목이면 목표 시간(초) */
  targetReps?: number | null
}

type SetTemplate = Pick<SetEntry, 'weightKg' | 'reps' | 'isWarmup' | 'durationSec' | 'distanceKm' | 'floors' | 'level'>

const EMPTY_SET: SetTemplate = { weightKg: null, reps: null, isWarmup: false }

/**
 * 유산소 세트에서 다음 세트로 따라가는 값(거리, 층수, 강도). 적지 않은 값은 칸을 만들지 않는다.
 * 유산소가 아닌 세트에서는 빈 객체다.
 */
function cardioAmounts(s: Pick<SetEntry, 'distanceKm' | 'floors' | 'level'>): Partial<SetTemplate> {
  const out: Partial<SetTemplate> = {}
  if (typeof s.distanceKm === 'number') out.distanceKm = s.distanceKm
  if (typeof s.floors === 'number') out.floors = s.floors
  if (typeof s.level === 'number') out.level = s.level
  return out
}

/**
 * 지난 세트로 새 세트의 틀을 만든다.
 * 무게, 횟수(시간 세트면 시간), 웜업 여부만 따라간다. 유산소 세트는 시간과 거리나 층수, 강도가 따라간다.
 * RPE는 그날 그 세트가 어땠는지를 적은 값이라 가져오지 않는다.
 * timed: 시간을 적는 종목(시간 종목, 유산소)인지. 지난 기록이 없을 때 목표 값을 횟수와 시간 중 어디에 채울지 정한다.
 * emptyCount: 지난 기록도 루틴의 세트 수도 없을 때 만드는 빈 세트 수.
 */
export function prefillTemplate(
  last: SetEntry[],
  setCount?: number,
  targetReps?: number | null,
  timed = false,
  emptyCount: number = DEFAULT_SET_COUNT,
): SetTemplate[] {
  const toTemplate = (s: SetEntry): SetTemplate => {
    const seconds = setSeconds(s)
    // 횟수 세트에는 durationSec 칸을 만들지 않는다(시간 종목이 생기기 전의 세트와 같은 모양으로 둔다).
    return seconds > 0
      ? { weightKg: s.weightKg, reps: null, durationSec: seconds, isWarmup: s.isWarmup, ...cardioAmounts(s) }
      : { weightKg: s.weightKg, reps: s.reps, isWarmup: s.isWarmup }
  }
  // 지난 기록이 없을 때 빈 세트. 루틴에 목표 횟수(시간 종목은 목표 시간)가 있으면 그 값만 미리 채운다.
  const empty: SetTemplate = timed
    ? { ...EMPTY_SET, durationSec: targetReps ?? null }
    : { ...EMPTY_SET, reps: targetReps ?? null }
  if (setCount === undefined) {
    return last.length > 0 ? last.map(toTemplate) : Array.from({ length: emptyCount }, () => ({ ...empty }))
  }
  const warmups = last.filter((s) => s.isWarmup).map(toTemplate)
  const working = last.filter((s) => !s.isWarmup).map(toTemplate)
  const count = Math.max(1, Math.round(setCount))
  const main = Array.from({ length: count }, (_, i) => ({ ...(working[i] ?? working.at(-1) ?? empty) }))
  return [...warmups, ...main]
}

/**
 * 운동에 종목 하나를 넣고 세트를 지난번 값으로 미리 채운다. 넣은 WorkoutExercise의 id를 돌려준다.
 * 트랜잭션 안에서 불러야 한다(workoutExercises, sets, workouts, exercises 테이블).
 */
export async function addExerciseWithPrefill(
  workoutId: string,
  exerciseId: string,
  order: number,
  opts: PrefillOptions = {},
): Promise<string> {
  const weId = newId()
  const we: WorkoutExercise = { id: weId, workoutId, exerciseId, order, memo: '' }
  if (opts.targetReps !== undefined) we.targetReps = opts.targetReps
  await db.workoutExercises.add(we)

  const last = await getLastSets(exerciseId, workoutId)
  const exercise = await db.exercises.get(exerciseId)
  // 유산소에는 목표 값이 없고, 지난 기록이 없으면 빈 세트를 하나만 만든다.
  const cardio = isCardio(exercise)
  const template = prefillTemplate(
    last,
    opts.setCount,
    cardio ? null : opts.targetReps,
    isTimed(exercise),
    cardio ? CARDIO_SET_COUNT : DEFAULT_SET_COUNT,
  )
  await db.sets.bulkAdd(
    template.map((t, i) => ({ id: newId(), workoutExerciseId: weId, order: i, ...t, isDone: false })),
  )
  return weId
}

/**
 * 운동에 종목을 추가한다. 세트는 지난번에 한 값으로 미리 채운다.
 * 이미 들어 있는 종목은 건너뛴다.
 */
export async function addExercisesToWorkout(workoutId: string, exerciseIds: string[]): Promise<void> {
  await db.transaction('rw', db.workouts, db.workoutExercises, db.sets, db.exercises, async () => {
    const existing = await db.workoutExercises.where('workoutId').equals(workoutId).toArray()
    const have = new Set(existing.map((we) => we.exerciseId))
    let order = existing.reduce((max, we) => Math.max(max, we.order), -1) + 1
    for (const exerciseId of exerciseIds) {
      if (have.has(exerciseId)) continue
      have.add(exerciseId)
      await addExerciseWithPrefill(workoutId, exerciseId, order++)
    }
    // 새 종목은 묶지 않은 채 맨 뒤에 붙는다. 혼자 남아 있던 슈퍼세트 id가 있으면 이때 지운다.
    await cleanWorkoutSupersets(workoutId)
  })
}

/** 종목을 뺀 뒤 되돌릴 때 쓰는 것: 뺀 종목과 그 세트, 빼기 전 운동의 종목 순서와 슈퍼세트 묶음 */
export interface WorkoutExerciseRemoval {
  we: WorkoutExercise
  sets: SetEntry[]
  layout: Pick<WorkoutExercise, 'id' | 'order' | 'supersetId'>[]
}

/**
 * 운동에서 종목과 그 세트를 뺀다. 슈퍼세트에 종목이 하나만 남으면 그 묶음은 풀린다.
 * 되돌리기(restoreWorkoutExercise)에 쓸 것을 돌려준다. 이미 없는 종목이면 null.
 */
export async function removeWorkoutExercise(workoutExerciseId: string): Promise<WorkoutExerciseRemoval | null> {
  return db.transaction('rw', db.workoutExercises, db.sets, async () => {
    const we = await db.workoutExercises.get(workoutExerciseId)
    if (!we) return null
    const layout = (await db.workoutExercises.where('workoutId').equals(we.workoutId).toArray()).map((x) => ({
      id: x.id,
      order: x.order,
      supersetId: x.supersetId ?? null,
    }))
    const sets = await db.sets.where('workoutExerciseId').equals(workoutExerciseId).toArray()
    await db.sets.where('workoutExerciseId').equals(workoutExerciseId).delete()
    await db.workoutExercises.delete(workoutExerciseId)
    await cleanWorkoutSupersets(we.workoutId)
    return { we, sets, layout }
  })
}

/**
 * 뺀 종목을 세트와 함께 제자리로 되돌린다. 빼기 전의 순서와 슈퍼세트 묶음도 되살린다(그사이 더한 종목은 맨 뒤로 간다).
 * 운동이 그사이 지워졌으면 아무것도 하지 않고 false를 돌려준다.
 */
export async function restoreWorkoutExercise(removal: WorkoutExerciseRemoval): Promise<boolean> {
  return db.transaction('rw', db.workouts, db.workoutExercises, db.sets, async () => {
    if (!(await db.workouts.get(removal.we.workoutId))) return false
    await db.workoutExercises.put(removal.we)
    await db.sets.bulkPut(removal.sets)
    const before = new Map(removal.layout.map((x) => [x.id, x]))
    const list = await db.workoutExercises.where('workoutId').equals(removal.we.workoutId).toArray()
    // 빼기 전에 있던 종목은 그때 순서대로, 그 뒤에 더한 종목은 지금 순서대로 그 뒤에 둔다.
    const sorted = [...list].sort((a, b) => {
      const oa = before.get(a.id)?.order
      const ob = before.get(b.id)?.order
      if (oa !== undefined && ob !== undefined) return oa - ob
      if (oa !== undefined) return -1
      if (ob !== undefined) return 1
      return a.order - b.order
    })
    await db.workoutExercises.bulkUpdate(
      sorted.map((x, i) => ({
        key: x.id,
        changes: { order: i, supersetId: before.has(x.id) ? before.get(x.id)!.supersetId : (x.supersetId ?? null) },
      })),
    )
    await cleanWorkoutSupersets(removal.we.workoutId)
    return true
  })
}

/**
 * 운동 안에서 종목을 한 칸 위(-1)나 아래(1)로 옮긴다. 순서 값은 0부터 빈틈없이 다시 매긴다.
 * 맨 위에서 위로, 맨 아래에서 아래로는 아무것도 바꾸지 않고 false를 돌려준다.
 * 슈퍼세트는 옮기는 것만으로 갈라지거나 옆 종목을 끌어들이지 않는다(lib/supersets.ts의 moveWithSupersets):
 * 묶음 안에서는 자리만 바뀌고, 묶음 밖으로 나가면 묶음에서 빠지며, 옆의 다른 묶음은 통째로 건너뛴다.
 */
export async function moveWorkoutExercise(workoutExerciseId: string, direction: -1 | 1): Promise<boolean> {
  return db.transaction('rw', db.workoutExercises, async () => {
    const we = await db.workoutExercises.get(workoutExerciseId)
    if (!we) return false
    const list = await db.workoutExercises.where('workoutId').equals(we.workoutId).sortBy('order')
    const moved = moveWithSupersets(
      list,
      list.findIndex((x) => x.id === workoutExerciseId),
      direction,
    )
    if (moved === null) return false

    const changed = moved.items.flatMap((x, i) => (x.order === i ? [] : [{ key: x.id, changes: { order: i } }]))
    await db.workoutExercises.bulkUpdate(changed)
    await writeSupersetIds(moved.items, moved.ids)
    return true
  })
}

/**
 * 세트를 하나 더한다. 무게와 횟수(시간 세트면 시간)는 바로 앞 세트를 따라간다(RPE는 따라가지 않는다).
 * 유산소 세트는 시간과 거리나 층수, 강도가 따라간다(같은 구간을 되풀이하는 인터벌).
 */
export async function addSet(workoutExerciseId: string, opts: { done?: boolean } = {}): Promise<void> {
  await db.transaction('rw', db.sets, async () => {
    const sets = await db.sets.where('workoutExerciseId').equals(workoutExerciseId).sortBy('order')
    const last = sets.at(-1)
    const set: SetEntry = {
      id: newId(),
      workoutExerciseId,
      order: last ? last.order + 1 : 0,
      weightKg: last?.weightKg ?? null,
      reps: last?.reps ?? null,
      isWarmup: false,
      isDone: opts.done ?? false,
    }
    if (last && setSeconds(last) > 0) Object.assign(set, { durationSec: setSeconds(last) }, cardioAmounts(last))
    await db.sets.add(set)
  })
}

/** 세트를 지운 뒤 되돌릴 때 쓰는 것: 지운 세트와, 지우기 전 같은 종목 세트들의 순서 */
export interface SetRemoval {
  set: SetEntry
  orders: Pick<SetEntry, 'id' | 'order'>[]
}

/**
 * 세트 하나를 지우고, 남은 세트의 순서를 0부터 빈틈없이 다시 매긴다. 어느 세트든 지울 수 있다.
 * 되돌리기(restoreSet)에 쓸 것을 돌려준다. 이미 없는 세트면 null.
 */
export async function removeSet(setId: string): Promise<SetRemoval | null> {
  return db.transaction('rw', db.sets, async () => {
    const set = await db.sets.get(setId)
    if (!set) return null
    const all = await db.sets.where('workoutExerciseId').equals(set.workoutExerciseId).toArray()
    await db.sets.delete(setId)
    const rest = await db.sets.where('workoutExerciseId').equals(set.workoutExerciseId).sortBy('order')
    const changed = rest.flatMap((s, i) => (s.order === i ? [] : [{ key: s.id, changes: { order: i } }]))
    await db.sets.bulkUpdate(changed)
    return { set, orders: all.map((s) => ({ id: s.id, order: s.order })) }
  })
}

/**
 * 지운 세트를 제자리로 되돌린다. 그사이 고친 다른 세트의 값은 그대로 두고 순서만 지우기 전으로 맞춘다
 * (그사이 더한 세트는 맨 뒤로 간다). 종목이 그사이 빠졌으면 아무것도 하지 않고 false를 돌려준다.
 */
export async function restoreSet(removal: SetRemoval): Promise<boolean> {
  return db.transaction('rw', db.workoutExercises, db.sets, async () => {
    if (!(await db.workoutExercises.get(removal.set.workoutExerciseId))) return false
    await db.sets.put(removal.set)
    const before = new Map(removal.orders.map((x) => [x.id, x.order]))
    const list = await db.sets.where('workoutExerciseId').equals(removal.set.workoutExerciseId).toArray()
    const sorted = [...list].sort((a, b) => {
      const oa = before.get(a.id)
      const ob = before.get(b.id)
      if (oa !== undefined && ob !== undefined) return oa - ob
      if (oa !== undefined) return -1
      if (ob !== undefined) return 1
      return a.order - b.order
    })
    await db.sets.bulkUpdate(sorted.flatMap((x, i) => (x.order === i ? [] : [{ key: x.id, changes: { order: i } }])))
    return true
  })
}

/** 세트 값을 고친다. RPE는 6~10의 0.5 단위만 받고, 그 밖의 값은 "적지 않음"(null)으로 저장한다. */
export async function updateSet(
  id: string,
  patch: Partial<
    Pick<SetEntry, 'weightKg' | 'reps' | 'durationSec' | 'distanceKm' | 'floors' | 'level' | 'isWarmup' | 'isDone' | 'rpe'>
  >,
): Promise<void> {
  const invalidRpe = patch.rpe !== undefined && patch.rpe !== null && !isValidRpe(patch.rpe)
  await db.sets.update(id, invalidRpe ? { ...patch, rpe: null } : patch)
}

/**
 * 한 세트의 무게나 횟수를 from에서 to로 고친 뒤, 그 아래에서 아직 하지 않은 본 세트 중 값이 from과 같은 세트도 to로 맞춘다.
 * "75kg × 3세트"에서 1세트를 80으로 올리면 2, 3세트도 80이 된다. 값이 다른 세트(피라미드의 가벼운 세트 등)와
 * 이미 완료한 세트, 웜업 세트는 건드리지 않는다. 고친 세트가 웜업이거나, 비어 있던 칸을 채운 것(from이 null)이면
 * 아무것도 하지 않는다(맨몸 세트처럼 일부러 비워 둔 칸을 채우지 않게). 바꾼 세트 수를 돌려준다.
 */
export async function fillFollowingSets(
  setId: string,
  field: 'weightKg' | 'reps',
  from: number | null,
  to: number | null,
): Promise<number> {
  return db.transaction('rw', db.sets, async () => {
    const set = await db.sets.get(setId)
    if (!set || set.isWarmup || from === null || from === to) return 0
    const siblings = await db.sets.where('workoutExerciseId').equals(set.workoutExerciseId).toArray()
    const targets = siblings.filter(
      (s) => s.order > set.order && !s.isDone && !s.isWarmup && (s[field] ?? null) === from,
    )
    for (const s of targets) await db.sets.update(s.id, { [field]: to })
    return targets.length
  })
}

/**
 * 세트를 완료로 표시한다. 저장된 횟수(시간 세트면 시간)가 없으면 표시하지 않고 false를 돌려준다.
 * 화면에 그려진 값이 아니라 저장된 값으로 판단하므로, 방금 입력한 횟수가 화면에 돌아오기 전에 불러도 맞게 동작한다.
 */
export async function completeSet(id: string): Promise<boolean> {
  return db.transaction('rw', db.sets, async () => {
    const set = await db.sets.get(id)
    if (!set || !isSetEntered(set)) return false
    if (!set.isDone) await db.sets.update(id, { isDone: true })
    return true
  })
}

/**
 * 스톱워치로 잰 시간(초)을 세트에 적고 완료로 표시한다. 유산소 세트도 초로 적는다(화면의 분 칸이 바꿔 보여 준다).
 * 세트가 그사이 지워졌으면 아무것도 하지 않고 false를 돌려준다.
 */
export async function recordTimedSet(id: string, seconds: number): Promise<boolean> {
  const durationSec = Math.max(1, Math.round(seconds))
  return db.transaction('rw', db.sets, async () => {
    if (!(await db.sets.get(id))) return false
    await db.sets.update(id, { durationSec, isDone: true })
    return true
  })
}

export async function updateWorkoutMemo(workoutId: string, memo: string): Promise<void> {
  await db.workouts.update(workoutId, { memo })
}

async function setsOfWorkout(workoutId: string): Promise<{ wes: WorkoutExercise[]; sets: SetEntry[] }> {
  const wes = await db.workoutExercises.where('workoutId').equals(workoutId).toArray()
  const sets =
    wes.length === 0
      ? []
      : await db.sets
          .where('workoutExerciseId')
          .anyOf(wes.map((we) => we.id))
          .toArray()
  return { wes, sets }
}

/** 횟수나 시간을 적었지만 완료 체크를 하지 않은 세트를 모두 완료로 바꾼다. 바꾼 개수를 돌려준다. */
export async function markEnteredSetsDone(workoutId: string): Promise<number> {
  return db.transaction('rw', db.workoutExercises, db.sets, async () => {
    const { sets } = await setsOfWorkout(workoutId)
    const targets = sets.filter((s) => !s.isDone && isSetEntered(s))
    await db.sets.bulkUpdate(targets.map((s) => ({ key: s.id, changes: { isDone: true } })))
    return targets.length
  })
}

/**
 * 운동을 마친다. 완료하지 않은 세트와, 완료 세트가 하나도 없는 종목은 기록에서 뺀다.
 * 완료한 세트가 하나도 없으면 아무것도 바꾸지 않고 false를 돌려준다.
 */
export async function finishWorkout(
  workoutId: string,
  opts: { memo?: string; endedAt?: number } = {},
): Promise<boolean> {
  return db.transaction('rw', db.workouts, db.workoutExercises, db.sets, async () => {
    const { wes, sets } = await setsOfWorkout(workoutId)
    const done = sets.filter((s) => s.isDone)
    if (done.length === 0) return false

    const keptWe = new Set(done.map((s) => s.workoutExerciseId))
    await db.sets.bulkDelete(sets.filter((s) => !s.isDone).map((s) => s.id))
    await db.workoutExercises.bulkDelete(wes.filter((we) => !keptWe.has(we.id)).map((we) => we.id))
    // 완료한 세트가 없어 빠진 종목 때문에 혼자 남은 슈퍼세트 묶음을 정리한다.
    await cleanWorkoutSupersets(workoutId)

    // 지난 운동은 적어 둔 끝난 시각으로 마친다(적은 날이 아니라 운동한 날로 남도록).
    const workout = await db.workouts.get(workoutId)
    const pastEndAt = isPastWorkout(workout) ? workout?.pastEndAt : null
    const changes: Partial<Workout> = { endedAt: pastEndAt ?? opts.endedAt ?? Date.now(), pastEndAt: null }
    if (opts.memo !== undefined) changes.memo = opts.memo.trim()
    await db.workouts.update(workoutId, changes)
    return true
  })
}

/** 운동과 그 안의 종목, 세트를 모두 지운다. */
export async function deleteWorkout(workoutId: string): Promise<void> {
  await db.transaction('rw', [db.workouts, db.workoutExercises, db.sets, db.aiAdvice], async () => {
    const { wes, sets } = await setsOfWorkout(workoutId)
    await db.sets.bulkDelete(sets.map((s) => s.id))
    await db.workoutExercises.bulkDelete(wes.map((we) => we.id))
    await db.workouts.delete(workoutId)
    await db.aiAdvice.where('workoutId').equals(workoutId).delete()
  })
}

/**
 * 지난 운동과 같은 종목으로 새 운동을 시작한다. 슈퍼세트 묶음도 그대로 따라간다(id는 새로 만든다).
 * 진행 중인 운동이 있으면 새로 만들지 않고 그 운동을 돌려준다.
 */
export async function repeatWorkout(
  sourceWorkoutId: string,
  now: number = Date.now(),
): Promise<{ id: string; created: boolean }> {
  return db.transaction('rw', db.workouts, db.workoutExercises, db.sets, db.exercises, async () => {
    const active = await getActiveWorkout()
    if (active) return { id: active.id, created: false }

    const id = newId()
    await db.workouts.add({ id, date: toDateKey(now), startedAt: now, endedAt: null, memo: '' })
    const source = await db.workoutExercises.where('workoutId').equals(sourceWorkoutId).sortBy('order')
    const supersetIds = cleanSupersetIds(
      source.map((we) => we.supersetId),
      { fresh: true },
    )
    for (const [order, we] of source.entries()) {
      // 목표 횟수(루틴에서 온 값)도 그대로 따라간다.
      const opts: PrefillOptions = we.targetReps === undefined ? {} : { targetReps: we.targetReps }
      const weId = await addExerciseWithPrefill(id, we.exerciseId, order, opts)
      if (supersetIds[order] !== null) await db.workoutExercises.update(weId, { supersetId: supersetIds[order] })
    }
    return { id, created: true }
  })
}

/** 화면에 그릴 운동 한 건. 없으면 null. */
export async function loadWorkoutDetail(
  workoutId: string,
  opts: { withLastSets?: boolean } = {},
): Promise<WorkoutDetail | null> {
  const workout = await db.workouts.get(workoutId)
  if (!workout) return null

  const wes = await db.workoutExercises.where('workoutId').equals(workoutId).sortBy('order')
  const exercises = await db.exercises.bulkGet(wes.map((we) => we.exerciseId))
  const items: WorkoutItem[] = []
  for (const [i, we] of wes.entries()) {
    const sets = await db.sets.where('workoutExerciseId').equals(we.id).sortBy('order')
    const lastSets = opts.withLastSets ? await getLastSets(we.exerciseId, workoutId) : []
    items.push({ we, exercise: exercises[i], sets, lastSets })
  }
  return { workout, items }
}

/** 끝난 운동 목록(최근 것부터)과 요약 값. */
export async function loadWorkoutSummaries(): Promise<WorkoutSummary[]> {
  const workouts = (await db.workouts.orderBy('startedAt').reverse().toArray()).filter((w) => w.endedAt !== null)
  if (workouts.length === 0) return []

  const wes = await db.workoutExercises.toArray()
  const sets = await db.sets.toArray()
  const exercises = await db.exercises.toArray()
  const nameOf = new Map(exercises.map((e) => [e.id, e.name]))
  const byId = new Map(exercises.map((e) => [e.id, e]))

  const setsByWe = new Map<string, SetEntry[]>()
  for (const s of sets) {
    const list = setsByWe.get(s.workoutExerciseId)
    if (list) list.push(s)
    else setsByWe.set(s.workoutExerciseId, [s])
  }
  const wesByWorkout = new Map<string, WorkoutExercise[]>()
  for (const we of wes) {
    const list = wesByWorkout.get(we.workoutId)
    if (list) list.push(we)
    else wesByWorkout.set(we.workoutId, [we])
  }

  return workouts.map((workout) => {
    const own = (wesByWorkout.get(workout.id) ?? []).sort((a, b) => a.order - b.order)
    return {
      workout,
      exerciseNames: own.map((we) => nameOf.get(we.exerciseId) ?? '지워진 종목'),
      setCount: own.reduce((n, we) => n + (setsByWe.get(we.id) ?? []).filter((s) => s.isDone).length, 0),
      volume: own.reduce((sum, we) => sum + exerciseVolume(setsByWe.get(we.id) ?? [], byId.get(we.exerciseId)), 0),
    }
  })
}

/** 이번 주(월~일)에 운동한 날. 월요일이 0. */
export function daysWorkedThisWeek(workouts: Pick<Workout, 'startedAt' | 'endedAt'>[], now: number = Date.now()): boolean[] {
  const start = startOfWeek(now).getTime()
  const days = Array.from({ length: 7 }, () => false)
  for (const w of workouts) {
    if (w.endedAt === null || w.startedAt < start) continue
    const index = (new Date(w.startedAt).getDay() + 6) % 7
    if (startOfWeek(w.startedAt).getTime() === start) days[index] = true
  }
  return days
}

/** 이번 주(월~일)에 끝낸 운동 횟수. */
export function countThisWeek(workouts: Pick<Workout, 'startedAt' | 'endedAt'>[], now: number = Date.now()): number {
  const start = startOfWeek(now).getTime()
  return workouts.filter((w) => w.endedAt !== null && startOfWeek(w.startedAt).getTime() === start).length
}

/** 자주 한 종목을 셀 기간(일) */
export const USAGE_WINDOW_DAYS = 56

/**
 * 끝낸 운동에서 종목마다 최근 USAGE_WINDOW_DAYS일 동안 한 운동 수와 마지막으로 한 시각을 센다.
 * 한 운동에 같은 종목이 두 번 들어 있어도 한 번으로 센다.
 */
export async function loadExerciseFrequency(now: number = Date.now()): Promise<Map<string, ExerciseFrequency>> {
  const since = now - USAGE_WINDOW_DAYS * 24 * 60 * 60 * 1000
  const workouts = await db.workouts.where('startedAt').aboveOrEqual(since).toArray()
  const finished = new Map(workouts.filter((w) => w.endedAt !== null).map((w) => [w.id, w.startedAt]))
  const usage = new Map<string, ExerciseFrequency>()
  if (finished.size === 0) return usage
  const seen = new Set<string>()
  const items = await db.workoutExercises.where('workoutId').anyOf([...finished.keys()]).toArray()
  for (const we of items) {
    const key = `${we.workoutId}:${we.exerciseId}`
    if (seen.has(key)) continue
    seen.add(key)
    const startedAt = finished.get(we.workoutId)!
    const cur = usage.get(we.exerciseId)
    usage.set(we.exerciseId, { count: (cur?.count ?? 0) + 1, lastAt: Math.max(cur?.lastAt ?? 0, startedAt) })
  }
  return usage
}

/**
 * 기록 목록을 찾는 말로 거른다. 종목 이름이나 운동 메모에 그 말이 들어 있는 운동만 남긴다.
 * 띄어쓰기와 대소문자는 가리지 않는다("레그프레스" → "레그 프레스"). 찾는 말이 비어 있으면 그대로 돌려준다.
 */
export function filterSummaries(summaries: WorkoutSummary[], query: string): WorkoutSummary[] {
  const q = nameKey(query)
  if (q === '') return summaries
  return summaries.filter(
    (s) => s.exerciseNames.some((name) => nameKey(name).includes(q)) || nameKey(s.workout.memo ?? '').includes(q),
  )
}
