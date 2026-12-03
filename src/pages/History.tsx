import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { PlusIcon, SearchIcon } from '../components/icons'
import { PastWorkoutDialog } from '../components/PastWorkoutDialog'
import { WorkoutSummaryRow } from '../components/WorkoutSummaryRow'
import { formatMonth } from '../lib/format'
import { filterSummaries, loadWorkoutSummaries, type WorkoutSummary } from '../lib/workouts'

/** 기록 목록. 끝난 운동을 최근 것부터 달별로 묶어 보여 준다. */
export default function History() {
  const summaries = useLiveQuery(loadWorkoutSummaries, [])
  const [pastOpen, setPastOpen] = useState(false)
  const [query, setQuery] = useState('')
  const shown = filterSummaries(summaries ?? [], query)
  const searching = query.trim() !== ''

  const months: { month: string; rows: WorkoutSummary[] }[] = []
  for (const s of shown) {
    const month = formatMonth(s.workout.startedAt)
    const last = months.at(-1)
    if (last && last.month === month) last.rows.push(s)
    else months.push({ month, rows: [s] })
  }

  return (
    <div className="px-4 pt-6">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-2xl font-bold text-ink">기록</h1>
        <button
          type="button"
          onClick={() => setPastOpen(true)}
          className="flex h-11 shrink-0 items-center gap-1 rounded-xl bg-accent-soft px-3 text-[15px] font-bold text-accent active:opacity-70"
        >
          <PlusIcon className="size-4" />
          지난 운동 추가
        </button>
      </div>

      {/* 종목 이름(또는 메모)으로 지난 운동을 거른다. 기록이 있을 때만 보인다. */}
      {summaries !== undefined && summaries.length > 0 && (
        <label className="mt-4 flex h-12 items-center gap-2 rounded-xl border border-line bg-surface px-3 focus-within:border-accent">
          <SearchIcon className="size-5 shrink-0 text-muted" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.currentTarget.value)}
            placeholder="종목 이름이나 메모로 찾기"
            aria-label="기록 찾기"
            enterKeyHint="search"
            className="w-full min-w-0 bg-transparent text-ink outline-none placeholder:text-muted"
          />
        </label>
      )}

      {searching && (
        <p className="mt-3 px-1 text-sm text-muted" role="status">
          {shown.length > 0 ? `${shown.length}번 운동에서 찾았습니다.` : '찾는 기록이 없습니다.'}
        </p>
      )}

      {summaries !== undefined && summaries.length === 0 && (
        <p className="mt-5 rounded-2xl border border-dashed border-line p-5 text-center text-sm leading-relaxed text-muted">
          아직 기록이 없습니다.
          <br />
          홈에서 운동을 시작하거나, 이미 한 운동은 "지난 운동 추가"로 적어 보세요.
        </p>
      )}

      {months.map(({ month, rows }) => (
        <section key={month} className="mt-5" aria-label={month}>
          <h2 className="flex items-baseline justify-between text-sm font-semibold text-muted">
            {month}
            <span className="font-normal tabular-nums">{rows.length}회</span>
          </h2>
          <div className="mt-2 grid gap-2">
            {rows.map((s) => (
              <WorkoutSummaryRow key={s.workout.id} summary={s} />
            ))}
          </div>
        </section>
      ))}

      {pastOpen && <PastWorkoutDialog onClose={() => setPastOpen(false)} />}
    </div>
  )
}
