import { LoaderCircle } from 'lucide-react'
import type { ComponentPropsWithRef, ReactNode } from 'react'
import { Link, type LinkProps } from 'react-router-dom'
import { FADED, STANDS_DOWN, useStandDown } from './stand-down'
import { Tooltip, TooltipButton } from './Tooltip'
import { cx } from './cx'

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger'
type ButtonSize = 'low' | 'sm' | 'md' | 'wrap'

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'sg-primary',
  secondary: 'surface border border-line text-ink hover:border-line-strong press',
  ghost: 'text-ink-soft hover:bg-surface-high hover:text-ink',
  danger: 'text-critical hover:bg-critical/12',
}

// Where the primary's rim is a gradient that turns, a background transition would chase it.
const TRANSITIONS: Record<ButtonVariant, string> = {
  primary: 'transition-[color,opacity]',
  secondary: 'transition-[background,border-color,color,opacity]',
  ghost: 'transition-[background,color]',
  danger: 'transition-[background,color]',
}

/*
 * Two heights on larger screens: 36 px in bars, forms and windows (`sm`, and `md`, which a phone
 * draws wider), 28 in columns, strips, panels and rows (`low`). A phone has one, a finger's.
 */
const SIZES: Record<ButtonSize, string> = {
  low: 'h-(--sg-control-low) px-2 text-xs gap-1.5 rounded-sm phone:rounded-md phone:px-3 phone:text-sm',
  sm: 'h-11 px-3 text-sm gap-1.5 rounded-md md:h-9 pointer-coarse:h-11',
  md: 'tap-target px-4 text-sm gap-2 rounded-md roomy:px-3 roomy:gap-1.5',
  // As `sm`, and as tall as its label, which someone else wrote and nobody may cut.
  wrap: 'min-h-11 min-w-0 px-3 py-1.5 text-sm gap-1.5 rounded-md md:min-h-9 pointer-coarse:min-h-11',
}

interface ButtonProps extends ComponentPropsWithRef<'button'> {
  variant?: ButtonVariant
  size?: ButtonSize
  icon?: ReactNode
  /** Its action runs: it keeps its place, its words and the focus, and answers no press. */
  busy?: boolean
}

/** A button's look, for a link that acts as one, such as an external page opening in a new tab. */
export function buttonClass({ variant = 'primary', size = 'md', className }: { variant?: ButtonVariant; size?: ButtonSize; className?: string } = {}): string {
  return cx('inline-flex items-center justify-center font-medium whitespace-nowrap', TRANSITIONS[variant], VARIANTS[variant], SIZES[size], className)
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
      {...useStandDown(props, busy)}
      // Told apart from the others by what a window runs with ⌘ Enter (Sheet.tsx).
      data-danger={variant === 'danger' ? '' : undefined}
      // No border shows where it ends: what holds it lines its words up instead (styles/desk-frame.css).
      data-ghost={variant === 'ghost' || variant === 'danger' ? size === 'low' ? 'low' : '' : undefined}
      className={buttonClass({ variant, size, className: cx(STANDS_DOWN, busy ? 'cursor-wait' : FADED, className) })}
    >
      {/* A busy primary keeps its icon: its rim turns into the progress comet. */}
      {busy && variant !== 'primary' ? <LoaderCircle size={16} aria-hidden="true" className="shrink-0 motion-safe:animate-spin" /> : icon}
      {children}
    </button>
  )
}

interface IconButtonProps extends Omit<ComponentPropsWithRef<'button'>, 'title'> {
  /** Required accessible label for textless buttons. */
  label: string
  /** What the tooltip says, when it is more than the label (`KeyTip`). */
  title?: ReactNode
  /** `md` for bars and windows (36 px, a finger's 44), `sm` for rows, strips and columns (28 px, 36). */
  size?: 'sm' | 'md'
  /** A control that is on screen but stands down keeps its label and drops the tooltip. */
  tooltipDisabled?: boolean
  children: ReactNode
}

// Size classes supplied through className cannot reliably override because Tailwind orders
// utilities independently of string order.
const ICON_SIZES = { sm: 'size-(--sg-control-low) roomy:rounded-sm', md: 'size-(--sg-control)' } as const

function iconClass(size: 'sm' | 'md', className?: string): string {
  return cx(
    'inline-flex shrink-0 items-center justify-center rounded-md',
    'text-ink-faint transition-colors hover:bg-surface-high hover:text-ink',
    'disabled:pointer-events-none disabled:opacity-45',
    ICON_SIZES[size],
    className,
  )
}

/** The same key, when it leads somewhere: a middle click opens it apart. */
export function IconLink({ label, size = 'md', className, children, ...props }: Omit<LinkProps, 'title'> & { label: string; size?: 'sm' | 'md' }) {
  return (
    <Tooltip label={label}>
      <Link data-glyph="" {...props} aria-label={label} className={iconClass(size, cx('roomy:aria-[current=page]:bg-accent-wash roomy:aria-[current=page]:text-ink', className))}>{children}</Link>
    </Tooltip>
  )
}

export function IconButton({ label, title, size = 'md', children, className, ...props }: IconButtonProps) {
  const key = useStandDown(props, false)
  return (
    <TooltipButton
      data-glyph=""
      {...key}
      aria-label={label}
      title={title ?? label}
      // The one just pressed keeps the focus while its action puts it out of use, and looks like the others that are.
      className={iconClass(size, cx(props.disabled && !key.disabled && 'pointer-events-none opacity-45', className))}
    >
      {children}
    </TooltipButton>
  )
}
