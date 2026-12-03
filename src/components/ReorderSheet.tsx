import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'

/** 순서 창의 한 줄 */
export interface ReorderRow {
  id: string
  name: string
  /** 이름 아래의 작은 글 */
  detail: string
  /** 슈퍼세트로 묶여 있는지 */
  linked: boolean
}

interface ReorderSheetProps {
  rows: ReorderRow[]
  /** 한 칸 위(-1)나 아래(1)로 옮긴다. 슈퍼세트 규칙은 부르는 쪽(카드의 화살표와 같은 함수)이 지킨다. */
  onMove: (id: string, direction: -1 | 1) => unknown
  onClose: () => void
}

/** 화면이 다시 그려질 때까지 기다린다(옮긴 뒤의 자리로 다음 판단을 하려고). */
const nextPaint = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))

/** 끌던 손가락이 방향을 바꿔 되돌아갈 때, 이만큼(px)은 움직여야 반대로 옮긴다(슈퍼세트를 건너뛴 뒤 되튀지 않게). */
const REVERSE_THRESHOLD = 36

/**
 * 종목 순서 바꾸기 창. 운동 화면의 "순서"를 누르면 아래에서 올라온다.
 * 종목을 이름만 한 줄씩 보여 주고, 오른쪽 손잡이를 끌어 순서를 바꾼다.
 * 끄는 동안 이웃 종목의 가운데를 넘을 때마다 한 칸씩 옮긴다(카드의 화살표와 같은 규칙이라 슈퍼세트 묶음도 같이 지켜진다).
 */
export function ReorderSheet({ rows: items, onMove, onClose }: ReorderSheetProps) {
  const rows = useRef(new Map<string, HTMLLIElement>())
  const [dragging, setDragging] = useState<string | null>(null)
  const drag = useRef<{ id: string; busy: boolean; lastDir: -1 | 1 | 0; lastY: number } | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const order = items.map((item) => item.id)

  const step = (direction: -1 | 1, y: number) => {
    const d = drag.current
    if (!d || d.busy) return
    d.busy = true
    void Promise.resolve(onMove(d.id, direction))
      .then(nextPaint)
      .finally(() => {
      d.busy = false
      d.lastDir = direction
      d.lastY = y
    })
  }

  const onPointerDown = (id: string, e: ReactPointerEvent<HTMLButtonElement>) => {
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { id, busy: false, lastDir: 0, lastY: e.clientY }
    setDragging(id)
  }

  const onPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const d = drag.current
    if (!d || d.busy) return
    const index = order.indexOf(d.id)
    const y = e.clientY
    const prev = index > 0 ? rows.current.get(order[index - 1])?.getBoundingClientRect() : undefined
    const next = index < order.length - 1 ? rows.current.get(order[index + 1])?.getBoundingClientRect() : undefined
    // 방금과 반대 방향으로는 손가락이 충분히 되돌아갔을 때만 옮긴다.
    const mayGo = (dir: -1 | 1) => d.lastDir !== -dir || (dir === -1 ? d.lastY - y : y - d.lastY) > REVERSE_THRESHOLD
    if (prev && y < prev.top + prev.height / 2 && mayGo(-1)) step(-1, y)
    else if (next && y > next.top + next.height / 2 && mayGo(1)) step(1, y)
  }

  const endDrag = () => {
    drag.current = null
    setDragging(null)
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:items-center"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="종목 순서 바꾸기"
        className="flex max-h-full w-full max-w-sm flex-col rounded-2xl bg-surface p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-lg font-bold text-ink">종목 순서 바꾸기</h2>
        <p className="mt-1 text-sm text-muted">오른쪽 손잡이를 끌어서 옮기세요.</p>

        <ul className="-mx-1 mt-3 min-h-0 flex-1 overflow-y-auto px-1" aria-label="종목 순서">
          {items.map((item, index) => {
            const { id, name, linked } = item
            return (
              <li
                key={id}
                ref={(el) => {
                  if (el) rows.current.set(id, el)
                  else rows.current.delete(id)
                }}
                className={`mb-2 flex min-h-14 items-center gap-3 rounded-xl border pl-4 ${
                  dragging === id ? 'border-accent bg-accent-soft shadow-md' : 'border-line bg-bg'
                } ${linked ? 'border-l-4 border-l-accent' : ''}`}
              >
                <span className="w-5 shrink-0 text-sm tabular-nums text-muted">{index + 1}</span>
                <span className="min-w-0 flex-1 py-2">
                  <span className="block truncate font-semibold text-ink">{name}</span>
                  <span className="block text-sm text-muted">
                    {linked ? '슈퍼세트 · ' : ''}
                    {item.detail}
                  </span>
                </span>
                <button
                  type="button"
                  aria-label={`${name} 끌어서 옮기기`}
                  onPointerDown={(e) => onPointerDown(id, e)}
                  onPointerMove={onPointerMove}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                  onKeyDown={(e) => {
                    // 키보드로도 옮길 수 있게: 위아래 화살표
                    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                      e.preventDefault()
                      void onMove(id, e.key === 'ArrowUp' ? -1 : 1)
                    }
                  }}
                  className="flex h-14 w-12 shrink-0 cursor-grab touch-none items-center justify-center text-muted active:text-accent"
                >
                  <GripIcon />
                </button>
              </li>
            )
          })}
        </ul>

        <button
          type="button"
          onClick={onClose}
          className="mt-3 h-12 w-full shrink-0 rounded-xl bg-accent font-bold text-on-accent active:opacity-80"
        >
          완료
        </button>
      </div>
    </div>
  )
}

function GripIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="size-6">
      <circle cx="9" cy="6" r="1.6" />
      <circle cx="15" cy="6" r="1.6" />
      <circle cx="9" cy="12" r="1.6" />
      <circle cx="15" cy="12" r="1.6" />
      <circle cx="9" cy="18" r="1.6" />
      <circle cx="15" cy="18" r="1.6" />
    </svg>
  )
}
