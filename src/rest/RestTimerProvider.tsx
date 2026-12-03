import { useLiveQuery } from 'dexie-react-hooks'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  adjustRest,
  canAdjustRest,
  parseRestTimer,
  restDurationSeconds,
  setRestDuration,
  startRest,
  type RestTimer,
} from '../lib/rest'
import { cancelRestPush, getRestPushSubscription, scheduleRestPush, type SavedSubscription } from '../lib/push'
import { DEFAULT_REST_SECONDS, SETTING_KEYS, getRestSeconds, isRestSeconds, setSetting } from '../lib/settings'
import { alertRestOver, releaseAudio, unlockAudio } from './alert'
import { RestTimerContext, type RestTimerValue } from './context'

const STORAGE_KEY = 'health.restTimer'
/** 휴식이 끝난 뒤 "휴식 끝" 표시를 남겨 두는 시간 */
const FINISHED_SHOW_MS = 8000
/** 끝난 지 이 시간이 넘었으면(화면을 꺼 뒀다가 돌아온 경우) 소리와 진동은 생략한다 */
const ALERT_WINDOW_MS = 3000

function loadTimer(): RestTimer | null {
  try {
    const timer = parseRestTimer(sessionStorage.getItem(STORAGE_KEY))
    return timer && Date.now() < timer.endsAt + FINISHED_SHOW_MS ? timer : null
  } catch {
    return null
  }
}

function saveTimer(timer: RestTimer | null): void {
  try {
    if (timer) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(timer))
    else sessionStorage.removeItem(STORAGE_KEY)
  } catch {
    // 저장이 막힌 환경이면 새로고침할 때 타이머가 사라질 뿐이다.
  }
}

export function RestTimerProvider({ children }: { children: ReactNode }) {
  const [timer, setTimer] = useState<RestTimer | null>(loadTimer)
  const [now, setNow] = useState(() => Date.now())
  const alertedFor = useRef<number | null>(null)
  const restSeconds = useLiveQuery(getRestSeconds) ?? DEFAULT_REST_SECONDS
  const pushSub = useLiveQuery(getRestPushSubscription) ?? null

  useEffect(() => {
    saveTimer(timer)
    if (!timer) releaseAudio()
  }, [timer])

  // 남은 시간은 끝나는 시각에서 계산한다. 화면이 꺼졌다 켜져도 어긋나지 않는다.
  useEffect(() => {
    if (!timer) return
    const tick = () => {
      const t = Date.now()
      setNow(t)
      const overBy = t - timer.endsAt
      if (overBy < 0) return
      if (alertedFor.current !== timer.endsAt) {
        alertedFor.current = timer.endsAt
        if (overBy < ALERT_WINDOW_MS) alertRestOver()
      }
      if (overBy >= FINISHED_SHOW_MS) setTimer(null)
    }
    const id = window.setInterval(tick, 250)
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [timer])

  // 쉬는 동안에는 화면이 꺼지지 않게 한다. 지원하지 않는 기기에서는 그냥 넘어간다.
  const running = timer !== null && now < timer.endsAt
  useEffect(() => {
    if (!running || !('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | null = null
    let cancelled = false
    const acquire = () => {
      if (document.visibilityState !== 'visible') return
      navigator.wakeLock
        .request('screen')
        .then((l) => {
          if (cancelled) void l.release()
          else lock = l
        })
        .catch(() => undefined)
    }
    acquire()
    document.addEventListener('visibilitychange', acquire)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', acquire)
      void lock?.release().catch(() => undefined)
    }
  }, [running])

  // 휴식 끝 푸시 알림: 쉬는 중에 앱이 화면 뒤로 가면 끝나는 시각을 서버에 맡기고, 다시 앞으로 오면 거둔다.
  // 앞에 있을 때는 앱 안에서 알리므로 맡기지 않는다(알림이 두 번 오지 않게).
  const endsAt = running ? timer.endsAt : null
  usePushHandoff(pushSub, endsAt)

  const start = useCallback(
    (seconds?: number | null) => {
      unlockAudio()
      const t = Date.now()
      setNow(t)
      // 종목에 정해 둔 시간이 있으면 그 시간으로, 없으면 설정의 기본값으로 쉰다.
      setTimer(isRestSeconds(seconds) ? startRest(t, seconds, true) : startRest(t, restSeconds))
    },
    [restSeconds],
  )

  // 종목의 시간으로 시작한 휴식에서 고른 길이는 기본값으로 저장하지 않는다(스쿼트의 4분이 모든 종목의 기본값이 되지 않게).
  const ownTime = timer?.ownTime === true
  const changeDuration = useCallback(
    (seconds: number) => {
      if (!isRestSeconds(seconds)) return
      if (!ownTime) void setSetting(SETTING_KEYS.restSeconds, seconds)
      setNow(Date.now())
      setTimer((cur) => (cur ? setRestDuration(cur, seconds) : cur))
    },
    [ownTime],
  )

  const adjust = useCallback((deltaSeconds: number) => {
    const t = Date.now()
    setNow(t)
    setTimer((cur) => (cur ? adjustRest(cur, deltaSeconds, t) : cur))
  }, [])

  const stop = useCallback(() => setTimer(null), [])

  const value = useMemo<RestTimerValue>(() => {
    const remainingMs = timer ? Math.max(0, timer.endsAt - now) : 0
    return {
      active: timer !== null,
      finished: timer !== null && remainingMs === 0,
      remainingMs,
      durationSeconds: timer ? restDurationSeconds(timer) : restSeconds,
      start,
      changeDuration,
      adjust,
      canAdjust: (deltaSeconds) => timer !== null && canAdjustRest(timer, deltaSeconds, now),
      stop,
    }
  }, [timer, now, restSeconds, start, changeDuration, adjust, stop])

  return <RestTimerContext.Provider value={value}>{children}</RestTimerContext.Provider>
}

/** 이 시간(ms)보다 적게 남았으면 맡기지 않는다(요청이 닿기 전에 끝난다). */
const MIN_HANDOFF_MS = 2000

function usePushHandoff(sub: SavedSubscription | null, endsAt: number | null): void {
  const handedOff = useRef<SavedSubscription | null>(null)
  useEffect(() => {
    if (!sub || endsAt === null) return
    const sync = () => {
      if (document.visibilityState === 'hidden') {
        if (endsAt - Date.now() < MIN_HANDOFF_MS) return
        scheduleRestPush(sub, endsAt, '다음 세트를 시작하세요')
        handedOff.current = sub
      } else if (handedOff.current) {
        cancelRestPush(handedOff.current)
        handedOff.current = null
      }
    }
    // 이미 뒤에 있는 채로 휴식 시간이 바뀌는 일은 없지만, 처음 붙을 때 상태를 한 번 맞춘다.
    sync()
    document.addEventListener('visibilitychange', sync)
    window.addEventListener('pagehide', sync)
    return () => {
      document.removeEventListener('visibilitychange', sync)
      window.removeEventListener('pagehide', sync)
      // 휴식이 끝나거나 바뀌었는데 맡겨 둔 것이 있으면 거둔다(앞에 돌아온 뒤 건너뛰기 등).
      if (handedOff.current && document.visibilityState === 'visible') {
        cancelRestPush(handedOff.current)
        handedOff.current = null
      }
    }
  }, [sub, endsAt])
}
