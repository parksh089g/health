import { afterEach, describe, expect, it, vi } from 'vitest'
import { UNDO_MS, dismissUndo, getUndoOffer, objectParticle, offerUndo, runUndo } from './undo'

describe('되돌리기 알림', () => {
  afterEach(() => {
    dismissUndo()
    vi.useRealTimers()
  })

  it('새로 띄우면 앞의 것을 바꾸고, 되돌리기를 누르면 닫고 되돌린다', async () => {
    const first = vi.fn(async () => {})
    const second = vi.fn(async () => {})
    offerUndo('3세트를 지웠습니다', first)
    offerUndo('스쿼트를 뺐습니다', second)
    const offer = getUndoOffer()
    expect(offer?.message).toBe('스쿼트를 뺐습니다')
    await runUndo(offer!)
    expect(second).toHaveBeenCalledTimes(1)
    expect(first).not.toHaveBeenCalled()
    expect(getUndoOffer()).toBeNull()
  })

  it('시간이 지나면 저절로 닫힌다', () => {
    vi.useFakeTimers()
    offerUndo('1세트를 지웠습니다', async () => {})
    vi.advanceTimersByTime(UNDO_MS - 1)
    expect(getUndoOffer()).not.toBeNull()
    vi.advanceTimersByTime(1)
    expect(getUndoOffer()).toBeNull()
  })

  it('받침에 맞게 을/를을 고른다', () => {
    expect(objectParticle('벤치프레스')).toBe('를')
    expect(objectParticle('랫풀다운')).toBe('을')
    expect(objectParticle('딥스 머신')).toBe('을')
    expect(objectParticle('Leg press')).toBe('를')
  })
})
