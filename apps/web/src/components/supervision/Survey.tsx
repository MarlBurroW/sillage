import { AlertTriangle } from 'lucide-react'
import type { ComponentPropsWithRef, ReactNode } from 'react'
import { useReading } from '../../lib/reading'
import { Bone, InfoHint, cx } from '../ui'

/** One figure of the machine or of a period: what it is, itself, its drawing, and a line about it. */
export function SurveyFigure({ icon, label, hint, action, value, unit, tone, foot, children }: {
  /** 16 px. */
  icon: ReactNode
  label: string
  hint?: ReactNode
  /** A `Button size="low"`, at the end of the line of its name. */
  action?: ReactNode
  value: ReactNode
  unit?: ReactNode
  /** It needs a look: said by the sign in place of its icon, by its colour, and by `foot`. */
  tone?: 'caution' | 'critical'
  foot?: ReactNode
  children?: ReactNode
}) {
  return (
    <section aria-label={label} data-tone={tone} className="survey-figure">
      <div className="survey-label">
        {tone ? <AlertTriangle size={16} aria-hidden="true" style={{ color: `var(--sg-${tone})` }} /> : icon}
        <h2 className="truncate">{label}</h2>
        {hint ? <InfoHint label={label}>{hint}</InfoHint> : null}
        {action ? <span className="survey-act">{action}</span> : null}
      </div>
      <div className="survey-value"><span className={cx('contents', tone === 'caution' && 'text-caution', tone === 'critical' && 'text-critical')}>{value}</span>{unit ? <small>{unit}</small> : null}</div>
      {children}
      <div className="survey-foot">{foot}</div>
    </section>
  )
}

/** A card with its name inside it, over a table or a drawing: `ListCard` names a list from above. */
export function SurveyCard({ title, hint, head, under, className, children, ...props }: Omit<ComponentPropsWithRef<'section'>, 'title'> & {
  title?: string
  hint?: ReactNode
  /** After the name, on its line. */
  head?: ReactNode
  /** The last line of the card. */
  under?: ReactNode
}) {
  return (
    <section aria-label={title} {...props} className={cx('desk-card', className)}>
      <div className="survey-head">{title ? <h2>{title}</h2> : null}{hint ? <InfoHint label={title ?? ''}>{hint}</InfoHint> : null}{head}</div>
      {children}
      {under ? <div className="survey-under">{under}</div> : null}
    </section>
  )
}

export interface SplitPart {
  label: string
  value: number
  /** What it says of its size, in words. */
  text: string
  ink: string
}

/** What a total is made of; what is left of it stays empty. `mark` is a share, from 0 to 1. */
export function SplitMeter({ label, parts, total, mark }: { label: string; parts: readonly SplitPart[]; total: number; mark?: number }) {
  const shown = parts.filter((part) => part.value > 0 && total > 0)
  return (
    <div role="img" aria-label={`${label} : ${parts.map((part) => `${part.label} ${part.text}`).join(', ')}`} className="survey-split">
      {shown.map((part) => <span key={part.label} title={`${part.label} ${part.text}`} style={{ width: `${Math.min(100, (part.value / total) * 100)}%`, background: part.ink }} />)}
      {mark === undefined ? null : <i style={{ left: `${mark * 100}%` }} />}
    </div>
  )
}

export function Swatch({ ink, children }: { ink: string; children: ReactNode }) {
  return <span className="survey-key"><span aria-hidden="true" className="survey-swatch" style={{ background: ink }} />{children}</span>
}

interface Series {
  label: string
  values: readonly number[]
  format: (value: number) => string
  ink: string
}

export const tracePath = (values: readonly number[], top: number) =>
  values.map((value, index) => `${index ? 'L' : 'M'}${((index / Math.max(1, values.length - 1)) * 100).toFixed(2)} ${(40 - Math.min(1, value / top) * 38).toFixed(2)}`).join('')

/** A few minutes of one or two figures on one scale. The pointer, a finger or ← → read each point. */
export function Curve({ label, series, top, when }: {
  label: string
  series: readonly Series[]
  /** The top of the scale; by default, a little over the highest point. */
  top?: number
  /** Names a point by how many samples ago it was taken. */
  when: (samples: number) => string
}) {
  const length = series[0]?.values.length ?? 0
  const { at, area, reading } = useReading<HTMLDivElement>(length, 'points')
  const scale = top ?? Math.max(1, ...series.flatMap((entry) => entry.values)) * 1.1
  const first = series[0]
  const x = at === null ? 0 : (at / Math.max(1, length - 1)) * 100
  return (
    <div ref={area} role="group" tabIndex={0} aria-label={label} className="survey-curve" {...reading}>
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true">
        {first && length > 1 ? <path d={`${tracePath(first.values, scale)}L100 40L0 40Z`} fill={first.ink} opacity={0.12} /> : null}
        {length > 1 ? [...series].reverse().map((entry) => <path key={entry.label} d={tracePath(entry.values, scale)} fill="none" stroke={entry.ink} strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />) : null}
      </svg>
      {length > 1 ? series.map((entry) => <span key={entry.label} aria-hidden="true" className="survey-end" style={{ background: entry.ink, top: `${(1 - (Math.min(1, (entry.values.at(-1) ?? 0) / scale) * 38) / 40) * 100}%` }} />) : null}
      {at === null || length < 2 ? null : <>
        <span aria-hidden="true" className="survey-cross" style={{ left: `${x}%` }} />
        {/* Slides under its own width as it goes: never out of the card, at either end. */}
        <div role="status" className="survey-read" style={{ left: `${x}%`, translate: `-${x}% 0` }}>
          <p>{when(length - 1 - at)}</p>
          <ul>{series.map((entry) => <li key={entry.label}><i style={{ background: entry.ink }} />{entry.label}<b>{entry.format(entry.values[at] ?? 0)}</b></li>)}</ul>
        </div>
      </>}
    </div>
  )
}

/** The figures to come and what is under them, at their own size (`bones` of PageState). */
export function SurveyBones({ rows }: { rows: number }) {
  return (
    <div className="survey-page">
      <div className="survey-figures">
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className="survey-figure">
            <div className="survey-label"><Bone className="size-4" /><Bone className="h-3 w-24 max-w-1/2" /></div>
            <div className="survey-value items-center"><Bone className="h-5 w-20" /></div>
            <div className="survey-foot"><Bone className="h-2.5 w-2/3" /></div>
          </div>
        ))}
      </div>
      <div className="desk-card">
        {Array.from({ length: rows }, (_, index) => <div key={index} className="desk-row"><span className="desk-row-main"><Bone className={cx('h-3', index % 2 ? 'w-1/3' : 'w-2/5')} /></span></div>)}
      </div>
    </div>
  )
}
