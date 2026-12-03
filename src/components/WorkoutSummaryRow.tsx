import { Link } from 'react-router-dom'
import { formatDay, formatDuration, formatVolume } from '../lib/format'
import type { WorkoutSummary } from '../lib/workouts'
import { ChevronRightIcon } from './icons'

/**
 * 기록 목록의 한 줄. 누르면 그 운동의 상세로 간다.
 * onRepeat를 주면 오른쪽에 "다시" 버튼을 두어 같은 종목으로 바로 운동을 시작한다(홈의 최근 운동).
 */
export function WorkoutSummaryRow({
  summary,
  onRepeat,
  repeatDisabled = false,
}: {
  summary: WorkoutSummary
  onRepeat?: () => void
  repeatDisabled?: boolean
}) {
  const { workout, exerciseNames, setCount, volume } = summary
  const names =
    exerciseNames.length <= 3
      ? exerciseNames.join(', ')
      : `${exerciseNames.slice(0, 3).join(', ')} 외 ${exerciseNames.length - 3}개`
  const duration = (workout.endedAt ?? workout.startedAt) - workout.startedAt

  const repeatable = onRepeat !== undefined && exerciseNames.length > 0
  const link = (
    <Link
      to={`/history/${workout.id}`}
      className={`flex min-w-0 items-center gap-3 p-4 active:bg-surface-2 ${
        repeatable ? 'flex-1 rounded-l-2xl pr-2' : 'rounded-2xl border border-line bg-surface'
      }`}
    >
      <div className="min-w-0 flex-1">
        <p className="font-bold text-ink">{formatDay(workout.startedAt)}</p>
        <p className="mt-0.5 truncate text-sm text-muted">{names || '종목 없음'}</p>
        <p className="mt-1 text-sm tabular-nums text-muted">
          {formatDuration(duration)} · {setCount}세트
          {/* 유산소나 맨몸 운동만 한 날은 볼륨이 0이라 적지 않는다. */}
          {volume > 0 && <> · {formatVolume(volume)}kg</>}
        </p>
      </div>
      {!repeatable && <ChevronRightIcon className="size-5 shrink-0 text-muted" />}
    </Link>
  )
  if (!repeatable) return link
  return (
    <div className="flex min-w-0 items-center rounded-2xl border border-line bg-surface">
      {link}
      <button
        type="button"
        onClick={onRepeat}
        disabled={repeatDisabled}
        aria-label={`${formatDay(workout.startedAt)} 운동 다시 하기`}
        className="mr-3 h-11 shrink-0 rounded-xl bg-accent-soft px-4 text-[15px] font-bold text-accent active:opacity-70 disabled:opacity-40"
      >
        다시
      </button>
    </div>
  )
}
