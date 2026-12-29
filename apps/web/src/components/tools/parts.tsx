import { createContext, useContext, type ReactNode } from 'react'
import { HighlightedCode } from '../chat/HighlightedCode'
import { ClampedBlock, cx } from '../ui'

/**
 * Shared tool-view pieces keep labels, code blocks, and maximum heights consistent across tools.
 * Custom formatting per renderer would cost more consistency than it adds.
 */

/** The ground of code and output. On a phone it is what the thread's own code sits on: no line around it. */
export const WELL = 'rounded-md border border-line bg-sunken p-2 font-mono text-xs phone:rounded-xl phone:border-0 phone:px-3.5 phone:py-3 phone:type-13 phone:leading-[1.6]'

/** What the frame below holds, for the sheet it opens in on a phone. */
const SectionLabel = createContext('')

/** Labeled block with hint for details not needing separate blocks. */
export function Section({
  label,
  hint,
  said = false,
  children,
}: {
  label: string
  hint?: string | null
  /** The call's own row says as much: a phone, where the two touch, does not say it again. */
  said?: boolean
  /** Absent when label and hint already convey everything, such as file paths. */
  children?: ReactNode
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className={cx('flex items-baseline gap-2', said && 'phone:hidden')}>
        <span className="shrink-0 text-[0.6875rem] font-medium tracking-wide text-ink-faint uppercase roomy:font-normal roomy:tracking-normal roomy:normal-case">
          {label}
        </span>
        {hint ? (
          <span className="min-w-0 truncate font-mono text-[0.6875rem] text-ink-faint" title={hint}>
            {hint}
          </span>
        ) : null}
      </div>
      <SectionLabel value={label}>{children}</SectionLabel>
    </div>
  )
}

/** Common frame of a section's content, however long it is. */
export function Frame({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <ClampedBlock max="20rem" title={useContext(SectionLabel)} className={cx('sg-code-ground rounded-md border border-line bg-sunken phone:rounded-xl phone:border-0', className)}>
      {children}
    </ClampedBlock>
  )
}

export function Code({
  content,
  language,
  wrap = false,
}: {
  content: string
  language: string
  wrap?: boolean
}) {
  // The frame scrolls both ways: a bar of the code's own would sit under its last line.
  return <Frame className={WELL}><HighlightedCode code={content} language={language} wrap={wrap} className="overflow-visible!" /></Frame>
}

/** Plain command/search output without guessed highlighting, which would only reduce readability. */
export function Plain({ content, tone }: { content: string; tone?: string }) {
  return <Frame className={WELL}><pre className={cx('break-words whitespace-pre-wrap', tone)}>{content}</pre></Frame>
}

export function Empty({ children }: { children: ReactNode }) {
  return (
    <p className={cx(WELL, 'text-ink-faint')}>
      {children}
    </p>
  )
}
