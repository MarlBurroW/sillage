import { LoaderCircle } from 'lucide-react'
import type { ButtonHTMLAttributes, ComponentPropsWithRef, ReactNode } from 'react'
import { TooltipButton } from './Tooltip'
import { cx } from './cx'

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger'
type ButtonSize = 'sm' | 'md' | 'wrap'

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'sg-primary',
  secondary: 'surface border border-line text-ink hover:border-line-strong press',
  ghost: 'text-ink-soft hover:bg-surface-high hover:text-ink',
  danger: 'text-critical hover:bg-critical/12',
}

// Where the primary's rim is a gradient that turns, a background transition would chase it.
const TRANSITIONS: Record<ButtonVariant, string> = {
  primary: 'transition-[color,opacity] duration-150',
  secondary: 'transition-[background,border-color,color,opacity] duration-150',
  ghost: 'transition-[background,color] duration-150',
  danger: 'transition-[background,color] duration-150',
}

const SIZES: Record<ButtonSize, string> = {
  sm: 'h-11 px-3 text-sm gap-1.5 md:h-9 pointer-coarse:h-11',
  md: 'tap-target px-4 text-sm gap-2',
  // As `sm`, and as tall as its label, which someone else wrote and nobody may cut.
  wrap: 'min-h-11 min-w-0 px-3 py-1.5 text-sm gap-1.5 md:min-h-9 pointer-coarse:min-h-11',
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  icon?: ReactNode
  busy?: boolean
}

/** A button's look, for a link that acts as one, such as an external page opening in a new tab. */
export function buttonClass({ variant = 'primary', size = 'md', className }: { variant?: ButtonVariant; size?: ButtonSize; className?: string } = {}): string {
  return cx('inline-flex items-center justify-center rounded-md font-medium whitespace-nowrap', TRANSITIONS[variant], VARIANTS[variant], SIZES[size], className)
}

export function Button({
  variant = 'primary',
  size = 'md',
  icon,
  busy = false,
  children,
  className,
  ...props
}: ButtonProps) {
  return (
    <button
      {...props}
      disabled={busy || props.disabled}
      aria-busy={busy || props['aria-busy']}
      className={buttonClass({ variant, size, className: cx('disabled:pointer-events-none', busy ? 'cursor-wait' : 'disabled:opacity-45', className) })}
    >
      {/* A busy primary keeps its icon: its rim turns into the progress comet. */}
      {busy && variant !== 'primary' ? <LoaderCircle size={16} aria-hidden="true" className="shrink-0 motion-safe:animate-spin" /> : icon}
      {children}
    </button>
  )
}

interface IconButtonProps extends ComponentPropsWithRef<'button'> {
  /** Required accessible label for textless buttons. */
  label: string
  /** md meets 44px touch targets; sm is for dense lists. */
  size?: 'sm' | 'md'
  /** A control that is on screen but stands down keeps its label and drops the tooltip. */
  tooltipDisabled?: boolean
  children: ReactNode
}

// Size classes supplied through className cannot reliably override because Tailwind orders
// utilities independently of string order.
const ICON_SIZES = { sm: 'size-11 md:size-7 pointer-coarse:size-11', md: 'size-11' } as const

export function IconButton({ label, size = 'md', children, className, ...props }: IconButtonProps) {
  return (
    <TooltipButton
      {...props}
      aria-label={label}
      title={props.title ?? label}
      className={cx(
        'inline-flex shrink-0 items-center justify-center rounded-md',
        'text-ink-faint transition-colors hover:bg-surface-high hover:text-ink',
        'disabled:pointer-events-none disabled:opacity-45',
        ICON_SIZES[size],
        className,
      )}
    >
      {children}
    </TooltipButton>
  )
}
