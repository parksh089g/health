import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import {
  disableRestPush,
  enableRestPush,
  getPushSubscription,
  isIosBrowserTab,
  pushSupported,
  scheduleRestPush,
  type EnableResult,
} from '../lib/push'
import { Toggle } from './Toggle'

/** 시험 알림을 보내는 때(지금부터 ms). 그사이 화면을 꺼 볼 수 있게 조금 둔다. */
const TEST_DELAY_MS = 5000

function failText(reason: Extract<EnableResult, { ok: false }>['reason']): string {
  if (reason === 'unsupported') {
    return isIosBrowserTab()
      ? '아이폰은 Safari에서 "홈 화면에 추가"한 앱으로 열었을 때만 알림을 받을 수 있습니다(iOS 16.4 이상).'
      : '이 브라우저는 푸시 알림을 지원하지 않습니다.'
  }
  if (reason === 'denied') return '알림 권한이 꺼져 있습니다. 폰 설정에서 이 앱(또는 브라우저)의 알림을 허용해 주세요.'
  return '알림 서버에 연결하지 못했습니다. Cloudflare에 올린 주소에서, 인터넷이 연결된 채로 다시 시도해 주세요.'
}

/** 설정의 휴식 시간 칸 아래: 화면이 꺼져 있어도 휴식 끝 알림 받기 */
export function RestPushSettings() {
  const sub = useLiveQuery(getPushSubscription)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const on = sub != null

  const toggle = async () => {
    if (busy) return
    setBusy(true)
    setMessage(null)
    try {
      if (on) await disableRestPush()
      else {
        const result = await enableRestPush()
        if (!result.ok) setMessage(failText(result.reason))
      }
    } finally {
      setBusy(false)
    }
  }

  const test = () => {
    if (!sub) return
    scheduleRestPush(sub, Date.now() + TEST_DELAY_MS, '시험 알림입니다. 휴식이 끝나면 이렇게 알려 드려요.')
    setMessage('5초 뒤에 알림이 옵니다. 지금 화면을 꺼 보세요.')
  }

  return (
    <div className="mt-4 border-t border-line pt-4">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label="화면이 꺼져도 휴식 끝 알림"
        aria-describedby="rest-push-desc"
        disabled={sub === undefined || busy}
        onClick={() => void toggle()}
        className="flex min-h-12 w-full items-center gap-3 text-left disabled:opacity-60"
      >
        <span className="min-w-0 flex-1">
          <span className="block font-bold text-ink">화면이 꺼져도 휴식 끝 알림</span>
          <span id="rest-push-desc" className="mt-1 block break-keep text-sm leading-relaxed text-muted">
            쉬는 중에 화면을 끄거나 다른 앱으로 가면 휴식이 끝날 때 폰 알림으로 알려 줍니다. 끝나는 시각과 알림을 받을
            주소만 이 앱의 서버(Cloudflare)로 가고, 운동 기록은 보내지 않습니다.
          </span>
        </span>
        <Toggle on={on} />
      </button>
      {!on && !pushSupported() && sub !== undefined && message === null && (
        <p className="mt-2 break-keep text-sm text-muted">{failText('unsupported')}</p>
      )}
      {on && (
        <button
          type="button"
          onClick={test}
          className="mt-3 h-11 rounded-xl bg-surface-2 px-4 text-[15px] font-semibold text-ink active:opacity-70"
        >
          시험 알림 보내기
        </button>
      )}
      {message && (
        <p role="status" className="mt-2 break-keep text-sm text-muted">
          {message}
        </p>
      )}
    </div>
  )
}
