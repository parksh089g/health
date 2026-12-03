import { useSyncExternalStore } from 'react'

/**
 * 방금 지운 것을 되돌리는 알림. 세트나 종목을 지우면 화면 위에 "되돌리기"가 잠깐 뜬다.
 * 한 번에 하나만 두고, 새로 지우면 앞의 것은 사라진다(앞의 것은 되돌릴 수 없다).
 */
export interface UndoOffer {
  id: number
  message: string
  undo: () => Promise<unknown>
}

/** 되돌리기 알림이 떠 있는 시간(ms) */
export const UNDO_MS = 6000

let current: UndoOffer | null = null
let timer: ReturnType<typeof setTimeout> | undefined
let nextId = 1
const listeners = new Set<() => void>()

function set(next: UndoOffer | null) {
  current = next
  for (const l of listeners) l()
}

/** 되돌리기 알림을 띄운다. UNDO_MS가 지나면 저절로 사라진다. */
export function offerUndo(message: string, undo: () => Promise<unknown>, ms: number = UNDO_MS): void {
  clearTimeout(timer)
  const offer = { id: nextId++, message, undo }
  set(offer)
  timer = setTimeout(() => {
    if (current?.id === offer.id) set(null)
  }, ms)
}

/** 떠 있는 알림을 닫는다(되돌리지 않는다). */
export function dismissUndo(): void {
  clearTimeout(timer)
  set(null)
}

/** 알림의 되돌리기를 누른 것. 알림을 닫고 되돌린다. */
export async function runUndo(offer: UndoOffer): Promise<void> {
  if (current?.id === offer.id) dismissUndo()
  await offer.undo()
}

/** 지금 떠 있는 알림. 없으면 null. */
export function getUndoOffer(): UndoOffer | null {
  return current
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function useUndoOffer(): UndoOffer | null {
  return useSyncExternalStore(subscribe, getUndoOffer, () => null)
}

/** 말 뒤에 붙일 "을"이나 "를". 끝 글자에 받침이 있으면 "을"(한글이 아니면 "를"). */
export function objectParticle(word: string): '을' | '를' {
  const code = word.trim().charCodeAt(word.trim().length - 1) - 0xac00
  return code >= 0 && code <= 11171 && code % 28 !== 0 ? '을' : '를'
}
