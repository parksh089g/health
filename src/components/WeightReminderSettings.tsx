import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import {
  clearWeightReminder,
  getWeightReminder,
  pushFailText,
  setWeightReminder,
  type WeightReminder,
} from '../lib/push'
import { Toggle } from './Toggle'

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'] as const
/** 요일 단추의 순서(월요일부터) */
const ORDER = [1, 2, 3, 4, 5, 6, 0] as const
/** 처음 켤 때의 값: 월요일 아침 8시 */
const DEFAULT: WeightReminder = { weekday: 1, hour: 8, minute: 0 }

const pad = (n: number) => String(n).padStart(2, '0')

/** 설정: 매주 정한 요일과 시각에 체중을 적으라고 폰 알림을 보낸다. 알림을 누르면 체중 기록 화면이 열린다. */
export function WeightReminderSettings() {
  const reminder = useLiveQuery(getWeightReminder)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const on = reminder != null

  const apply = async (next: WeightReminder | null) => {
    if (busy) return
    setBusy(true)
    setMessage(null)
    try {
      if (next === null) await clearWeightReminder()
      else {
        const result = await setWeightReminder(next)
        if (!result.ok) setMessage(pushFailText(result.reason))
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="mt-4 rounded-2xl border border-line bg-surface p-4" aria-label="체중 적기 알림">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label="체중 적기 알림"
        aria-describedby="weight-reminder-desc"
        disabled={reminder === undefined || busy}
        onClick={() => void apply(on ? null : DEFAULT)}
        className="flex min-h-12 w-full items-center gap-3 text-left disabled:opacity-60"
      >
        <span className="min-w-0 flex-1">
          <span className="block font-bold text-ink">체중 적기 알림</span>
          <span id="weight-reminder-desc" className="mt-1 block break-keep text-sm leading-relaxed text-muted">
            매주 정한 요일과 시각에 체중을 적으라고 폰 알림을 보냅니다. 알림을 누르면 체중 기록 화면이 열립니다.
          </span>
        </span>
        <Toggle on={on} />
      </button>

      {reminder && (
        <div className="mt-3 grid gap-3">
          <div className="grid grid-cols-7 gap-1" role="group" aria-label="요일">
            {ORDER.map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={reminder.weekday === d}
                disabled={busy}
                onClick={() => void apply({ ...reminder, weekday: d })}
                className={`h-11 rounded-xl text-[15px] font-semibold active:opacity-70 ${
                  reminder.weekday === d ? 'bg-accent text-on-accent' : 'bg-surface-2 text-muted'
                }`}
              >
                {WEEKDAYS[d]}
              </button>
            ))}
          </div>
          <label className="flex items-center justify-between gap-3 text-[15px] text-ink">
            알림 시각
            <input
              type="time"
              aria-label="체중 알림 시각"
              value={`${pad(reminder.hour)}:${pad(reminder.minute)}`}
              disabled={busy}
              onChange={(e) => {
                const [h, m] = e.currentTarget.value.split(':').map(Number)
                if (Number.isInteger(h) && Number.isInteger(m)) void apply({ ...reminder, hour: h, minute: m })
              }}
              className="h-11 rounded-xl border border-line bg-bg px-3 text-ink"
            />
          </label>
        </div>
      )}

      {message && (
        <p role="status" className="mt-2 break-keep text-sm text-muted">
          {message}
        </p>
      )}
    </section>
  )
}
