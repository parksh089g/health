import { useRef, useState, type Ref } from 'react'

interface NumberFieldProps {
  value: number | null
  onChange: (value: number | null) => void
  /** 소수(0.25 단위까지) 입력을 받을지. 무게는 true, 횟수는 false. */
  decimal?: boolean
  unit: string
  ariaLabel: string
  inputRef?: Ref<HTMLInputElement>
  dimmed?: boolean
  /** 비어 있을 때 보이는 글자. 기본은 "0" */
  placeholder?: string
  /** 정수 부분의 최대 자릿수. 기본은 3(999까지). 층수처럼 더 큰 값을 받는 칸에서만 늘린다. */
  maxDigits?: number
  /** 칸을 떠날 때 값이 바뀌었으면, 칸에 들어왔을 때의 값과 떠날 때의 값으로 한 번 부른다. */
  onCommit?: (from: number | null, to: number | null) => void
  /**
   * 키보드의 Enter(다음/완료)를 눌렀을 때. 주면 칸을 떠나는 일은 이 함수가 맡는다(다음 칸으로 옮기거나 세트 완료).
   * 주지 않으면 칸을 떠나 키보드를 내린다.
   */
  onEnter?: () => void
  /** 키보드의 Enter 자리에 보일 글자. 다음 칸이 있으면 'next' */
  enterHint?: 'next' | 'done'
}

const DEFAULT_MAX_DIGITS = 3

/** 받을 수 있는 글자 모양. 소수는 둘째 자리까지 */
function pattern(decimal: boolean, maxDigits: number): RegExp {
  return new RegExp(decimal ? `^\\d{0,${maxDigits}}(\\.\\d{0,2})?$` : `^\\d{0,${maxDigits}}$`)
}

function toText(value: number | null): string {
  return value === null ? '' : String(value)
}

/**
 * 숫자 입력 칸. 입력하는 동안에는 친 글자를 그대로 보여 주고("62." 같은 중간 상태 포함),
 * 값은 바뀔 때마다 바로 올려 보낸다.
 */
export function NumberField({
  value,
  onChange,
  decimal = false,
  unit,
  ariaLabel,
  inputRef,
  dimmed,
  placeholder = '0',
  maxDigits = DEFAULT_MAX_DIGITS,
  onCommit,
  onEnter,
  enterHint = 'done',
}: NumberFieldProps) {
  const [draft, setDraft] = useState<string | null>(null)
  // 칸에 들어왔을 때의 값. 떠날 때 바뀌었는지 보려고 둔다.
  const startValue = useRef<number | null>(null)
  const text = draft ?? toText(value)

  const handleChange = (raw: string) => {
    const next = raw.replace(',', '.')
    if (!pattern(decimal, maxDigits).test(next)) return
    setDraft(next)
    if (next === '' || next === '.') onChange(null)
    else onChange(Number(next))
  }

  return (
    <label
      className={`flex h-12 min-w-0 items-center rounded-xl border border-line bg-bg px-2 focus-within:border-accent max-[340px]:px-1.5 ${dimmed ? 'opacity-70' : ''}`}
    >
      <input
        ref={inputRef}
        type="text"
        inputMode={decimal ? 'decimal' : 'numeric'}
        enterKeyHint={enterHint}
        autoComplete="off"
        aria-label={ariaLabel}
        placeholder={placeholder}
        value={text}
        onFocus={(e) => {
          startValue.current = value
          setDraft(toText(value))
          e.currentTarget.select()
        }}
        onBlur={() => {
          if (draft !== null && onCommit) {
            const end = draft === '' || draft === '.' ? null : Number(draft)
            if (end !== startValue.current) onCommit(startValue.current, end)
          }
          setDraft(null)
        }}
        onChange={(e) => handleChange(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return
          e.preventDefault()
          if (onEnter) onEnter()
          else e.currentTarget.blur()
        }}
        className="w-full min-w-0 bg-transparent text-right text-lg font-semibold max-[340px]:text-base tabular-nums text-ink outline-none placeholder:text-muted/60"
      />
      <span className="ml-1 shrink-0 text-sm text-muted max-[340px]:ml-0.5 max-[340px]:text-xs">{unit}</span>
    </label>
  )
}
