import { runUndo, useUndoOffer } from '../lib/undo'

/** 방금 지운 세트나 종목을 되돌리는 알림. 화면 위쪽에 잠깐 뜬다(아래의 휴식 타이머와 탭을 가리지 않게). */
export function UndoToast() {
  const offer = useUndoOffer()
  if (!offer) return null
  return (
    <div
      role="status"
      aria-label="되돌리기 알림"
      className="fixed inset-x-0 top-[calc(env(safe-area-inset-top)+4rem)] z-40 mx-auto w-full max-w-md px-3"
    >
      <div className="flex min-h-12 items-center gap-2 rounded-2xl bg-ink py-1 pl-4 pr-1 text-bg shadow-lg">
        <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">{offer.message}</span>
        <button
          type="button"
          onClick={() => void runUndo(offer)}
          className="h-11 shrink-0 rounded-xl px-3 text-[15px] font-bold text-accent-soft active:opacity-70"
        >
          되돌리기
        </button>
      </div>
    </div>
  )
}
