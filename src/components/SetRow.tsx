import { useRef, useState } from 'react'
import type { SetEntry } from '../db'
import { formatKg } from '../lib/format'
import { isSetEntered, minutesToSeconds, secondsToMinutes, type CardioMetric, type Measure } from '../lib/measure'
import { offerUndo } from '../lib/undo'
import { completeSet, fillFollowingSets, removeSet, restoreSet, updateSet } from '../lib/workouts'
import { CheckIcon } from './icons'
import { NumberField } from './NumberField'
import { PrBadge } from './PrBadge'
import { SetSheet } from './SetSheet'

interface SetRowProps {
  set: SetEntry
  label: string
  mode: 'active' | 'history'
  columns: string
  /**
   * 종목을 무엇으로 재는지. 시간 종목이면 횟수 칸 대신 시간(초) 칸을 두고,
   * 유산소 종목이면 무게와 횟수 대신 시간(분) 칸과 거리나 층수 칸을 둔다.
   */
  measure: Measure
  /** 유산소 종목에서 시간과 함께 적는 값. 없으면 시간 칸이 두 칸 자리를 다 쓴다. */
  cardioMetric: CardioMetric | null
  /** 맨몸 종목이면 무게 칸이 추가 무게다. */
  addedWeight: boolean
  /** 무게 칸의 이름. "무게", "추가 무게", "보조 무게" */
  weightLabel: string
  onDone?: (set: SetEntry) => void
  /** 이 세트로 새로 세운 기록의 이름. 비어 있으면 PR 표시가 없다. */
  recordLabels: string[]
}

/** 세트 한 줄: 번호(설정 창), 무게, 횟수나 시간, 완료 체크. 유산소는 번호, 시간(분), 거리나 층수, 완료 체크. */
export function SetRow({
  set,
  label,
  mode,
  columns,
  measure,
  cardioMetric,
  addedWeight,
  weightLabel,
  onDone,
  recordLabels,
}: SetRowProps) {
  // 횟수 칸(시간 종목과 유산소 종목이면 시간 칸)
  const amountRef = useRef<HTMLInputElement>(null)
  // 유산소의 거리나 층수 칸
  const metricRef = useRef<HTMLInputElement>(null)
  const [sheetOpen, setSheetOpen] = useState(false)
  const done = mode === 'active' && set.isDone
  const rpe = set.rpe ?? null
  const timed = measure !== 'reps'
  const cardio = measure === 'cardio'
  // 유산소 세트에 적어 둔 기구의 강도. 번호 아래에 RPE 대신 보인다.
  const level = cardio && typeof set.level === 'number' ? set.level : null
  const setName = set.isWarmup ? '웜업 세트' : `${label}세트`

  const openSheet = () => {
    // 키보드가 올라와 있으면 아래에서 뜨는 창을 가리므로 먼저 내린다.
    if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur()
    setSheetOpen(true)
  }

  // 묻지 않고 바로 지우고, 잘못 지웠으면 화면 위의 "되돌리기"로 되살린다.
  const requestDelete = () => {
    setSheetOpen(false)
    void removeSet(set.id).then((removal) => {
      if (removal) offerUndo(`${setName}를 지웠습니다`, () => restoreSet(removal))
    })
  }

  /** 완료로 바뀐 뒤: 휴식 타이머가 가려지지 않게 키보드를 내리고 바깥에 알린다. */
  const afterDone = () => {
    if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur()
    onDone?.(set)
  }

  const toggleDone = () => {
    if (set.isDone) {
      void updateSet(set.id, { isDone: false })
      return
    }
    if (isSetEntered(set)) {
      void updateSet(set.id, { isDone: true })
      afterDone()
      return
    }
    // 횟수(시간 종목이면 시간)가 없으면 완료로 표시하지 않고 그 칸으로 보낸다.
    amountRef.current?.focus()
    // 다만 방금 친 값이 아직 화면까지 돌아오지 않았을 수 있으니, 저장된 값으로 한 번 더 확인한다.
    void completeSet(set.id).then((ok) => {
      if (ok) afterDone()
    })
  }

  /**
   * 키보드로 세트를 마친다(마지막 칸에서 Enter). 칸을 먼저 떠나 입력을 확정하고, 이미 완료면 그대로 둔다.
   * 지난 기록 수정(history)에는 완료 체크가 없으니 칸만 떠난다.
   */
  const completeFromKeyboard = () => {
    if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur()
    if (mode !== 'active' || set.isDone) return
    if (isSetEntered(set)) {
      void updateSet(set.id, { isDone: true })
      afterDone()
      return
    }
    // 방금 친 값이 아직 화면까지 돌아오지 않았을 수 있으니 저장된 값으로 확인한다.
    void completeSet(set.id).then((ok) => {
      if (ok) afterDone()
    })
  }
  // 마지막 칸의 Enter: 운동 중이면 세트 완료, 지난 기록이면 키보드만 내린다.
  const lastEnter = mode === 'active' ? completeFromKeyboard : undefined

  const changeAmount = (value: number | null) => {
    // 유산소의 시간 칸은 분으로 적고 초로 저장한다(12.5분 → 750초).
    const amount = cardio
      ? { durationSec: value === null ? null : minutesToSeconds(value) }
      : timed
        ? { durationSec: value }
        : { reps: value }
    // 운동 중에 횟수(시간)를 지우면 완료 표시도 함께 푼다.
    // 유산소의 분은 "0.5"를 치는 중에 0을 거치므로, 칸을 비웠을 때만 푼다.
    const clearsDone = mode === 'active' && set.isDone && (cardio ? value === null : (value ?? 0) <= 0)
    void updateSet(set.id, clearsDone ? { ...amount, isDone: false } : amount)
  }

  return (
    <div className={`grid ${columns} items-center gap-2`}>
      <div className="relative">
        {/* 번호를 누르면 이 세트의 설정 창(웜업, RPE, 삭제)이 열린다. 적어 둔 RPE(없으면 유산소의 강도)는 번호 아래에 보인다. */}
        <button
          type="button"
          onClick={openSheet}
          aria-haspopup="dialog"
          aria-label={`${setName} 설정${level === null ? '' : `, 강도 ${formatKg(level)}`}${rpe === null ? '' : `, RPE ${rpe}`}`}
          className={`flex h-12 w-full flex-col items-center justify-center rounded-xl active:opacity-70 ${
            set.isWarmup ? 'bg-accent-soft text-accent' : 'bg-surface-2 text-ink'
          }`}
        >
          <span className="text-base font-bold leading-5">{label}</span>
          {/* 강도는 지난 세트에서 이어 채워지므로, 이 세트에 고른 RPE가 있으면 그것을 먼저 보여 준다. */}
          {rpe !== null ? (
            <span className="text-[11px] font-semibold leading-3 tabular-nums">RPE {rpe}</span>
          ) : level !== null ? (
            <span className="text-[11px] font-semibold leading-3 tabular-nums">강도 {formatKg(level)}</span>
          ) : (
            <span aria-hidden="true" className="text-[11px] font-bold leading-3 tracking-widest text-muted">
              ···
            </span>
          )}
        </button>
        {/* 자리를 차지하지 않게 겹쳐 그려서, 표시가 생기거나 사라져도 세트 줄이 움직이지 않는다. */}
        {recordLabels.length > 0 && (
          <PrBadge labels={recordLabels} className="pointer-events-none absolute -right-1.5 -top-1.5 shadow-sm" />
        )}
      </div>
      {cardio ? (
        <>
          <div className={cardioMetric === null ? 'col-span-2 min-w-0' : 'min-w-0'}>
            <NumberField
              decimal
              unit="분"
              ariaLabel={`${label}세트 시간`}
              value={typeof set.durationSec === 'number' ? secondsToMinutes(set.durationSec) : null}
              onChange={changeAmount}
              inputRef={amountRef}
              enterHint={cardioMetric === null ? 'done' : 'next'}
              // 다음 칸으로 옮기면 지금 칸은 저절로 떠나 입력이 확정된다.
              onEnter={cardioMetric === null ? lastEnter : () => metricRef.current?.focus()}
              dimmed={done}
            />
          </div>
          {cardioMetric === 'distance' && (
            <NumberField
              decimal
              unit="km"
              ariaLabel={`${label}세트 거리`}
              value={set.distanceKm ?? null}
              onChange={(distanceKm) => void updateSet(set.id, { distanceKm })}
              inputRef={metricRef}
              onEnter={lastEnter}
              dimmed={done}
            />
          )}
          {cardioMetric === 'floors' && (
            <NumberField
              unit="층"
              maxDigits={4}
              ariaLabel={`${label}세트 층수`}
              value={set.floors ?? null}
              onChange={(floors) => void updateSet(set.id, { floors })}
              inputRef={metricRef}
              onEnter={lastEnter}
              dimmed={done}
            />
          )}
        </>
      ) : (
        <>
          <NumberField
            decimal
            unit="kg"
            ariaLabel={`${label}세트 ${weightLabel}`}
            value={set.weightKg}
            onChange={(weightKg) => void updateSet(set.id, { weightKg })}
            onCommit={mode === 'active' ? (from, to) => void fillFollowingSets(set.id, 'weightKg', from, to) : undefined}
            enterHint="next"
            onEnter={() => amountRef.current?.focus()}
            dimmed={done}
          />
          <NumberField
            unit={timed ? '초' : '회'}
            ariaLabel={`${label}세트 ${timed ? '시간' : '횟수'}`}
            value={timed ? (set.durationSec ?? null) : set.reps}
            onChange={changeAmount}
            onCommit={
              mode === 'active' && !timed ? (from, to) => void fillFollowingSets(set.id, 'reps', from, to) : undefined
            }
            inputRef={amountRef}
            onEnter={lastEnter}
            dimmed={done}
          />
        </>
      )}
      {mode === 'active' && (
        <button
          type="button"
          onClick={toggleDone}
          aria-pressed={set.isDone}
          aria-label={`${label}세트 완료`}
          className={`flex size-12 items-center justify-center rounded-full border-2 active:scale-95 ${
            set.isDone ? 'border-good bg-good text-white' : 'border-line bg-bg text-muted'
          }`}
        >
          <CheckIcon className="size-6" />
        </button>
      )}

      <SetSheet
        open={sheetOpen}
        set={set}
        label={label}
        addedWeight={addedWeight}
        cardio={cardio}
        onClose={() => setSheetOpen(false)}
        onDelete={requestDelete}
      />
    </div>
  )
}
