import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { classNames } from '../lib/format'

export interface SelectOption<T extends string> {
  value: T
  label: string
  description?: string
  meta?: string
  icon?: ReactNode
}

interface SelectMenuProps<T extends string> {
  label?: string
  value: T
  options: Array<SelectOption<T>>
  onChange: (value: T) => void
  disabled?: boolean
  align?: 'left' | 'right'
  variant?: 'field' | 'inline'
  className?: string
  ariaLabel?: string
}

export function SelectMenu<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled = false,
  align = 'left',
  variant = 'field',
  className,
  ariaLabel
}: SelectMenuProps<T>): React.JSX.Element {
  const reactId = useId()
  const id = reactId.replace(/:/g, '')
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([])
  const selectedIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value)
  )
  const selected = options[selectedIndex]

  useEffect(() => {
    if (!open) return
    const handlePointer = (event: PointerEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', handlePointer)
    return () => document.removeEventListener('pointerdown', handlePointer)
  }, [open])

  useEffect(() => {
    if (open) optionRefs.current[activeIndex]?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex, open])

  const choose = (index: number): void => {
    const option = options[index]
    if (!option) return
    onChange(option.value)
    setOpen(false)
    buttonRef.current?.focus()
  }

  const handleButtonKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>): void => {
    if (disabled) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) {
        setOpen(true)
        setActiveIndex(selectedIndex)
        return
      }
      const delta = event.key === 'ArrowDown' ? 1 : -1
      setActiveIndex((activeIndex + delta + options.length) % Math.max(options.length, 1))
      return
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      if (open) choose(activeIndex)
      else {
        setActiveIndex(selectedIndex)
        setOpen(true)
      }
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      setOpen(false)
      return
    }
    if (event.key === 'Tab') setOpen(false)
  }

  return (
    <div
      className={classNames('select-menu', variant === 'inline' && 'is-inline', className)}
      ref={rootRef}
    >
      {label && (
        <span className="field-label" id={`${id}-label`}>
          {label}
        </span>
      )}
      <button
        ref={buttonRef}
        type="button"
        className="select-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? `${id}-listbox` : undefined}
        aria-activedescendant={open ? `${id}-option-${activeIndex}` : undefined}
        aria-labelledby={label ? `${id}-label ${id}-value` : undefined}
        aria-label={
          !label && ariaLabel ? `${ariaLabel}: ${selected?.label ?? 'No selection'}` : undefined
        }
        disabled={disabled}
        onClick={() => {
          setActiveIndex(selectedIndex)
          setOpen((current) => !current)
        }}
        onKeyDown={handleButtonKeyDown}
      >
        <span id={`${id}-value`} className="select-value">
          {selected?.icon}
          <span>{selected?.label ?? 'Select'}</span>
        </span>
        <ChevronDown
          size={14}
          strokeWidth={1.8}
          className={classNames('select-chevron', open && 'is-open')}
          aria-hidden="true"
        />
      </button>
      {open && (
        <div
          id={`${id}-listbox`}
          className={classNames('select-popover', align === 'right' && 'align-right')}
          role="listbox"
          aria-label={ariaLabel || label || 'Options'}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault()
              setOpen(false)
              buttonRef.current?.focus()
            }
          }}
        >
          {options.map((option, index) => {
            const isSelected = option.value === value
            return (
              <button
                key={option.value}
                id={`${id}-option-${index}`}
                ref={(node) => {
                  optionRefs.current[index] = node
                }}
                type="button"
                role="option"
                aria-selected={isSelected}
                tabIndex={-1}
                className={classNames(
                  'select-option',
                  isSelected && 'is-selected',
                  activeIndex === index && 'is-active'
                )}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => choose(index)}
              >
                <span className="select-option-main">
                  <span className="select-option-label">
                    {option.label}
                    {option.meta && <span className="select-option-meta">{option.meta}</span>}
                  </span>
                  {option.description && (
                    <span className="select-option-description">{option.description}</span>
                  )}
                </span>
                {isSelected && <Check size={15} strokeWidth={2} aria-hidden="true" />}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
