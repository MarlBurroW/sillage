import type { CSSProperties } from 'react'
import type { AgentAvailabilityDto, AgentKind } from '@sillage/protocol'
import { AgentIcon } from './AgentIcon'
import { cx } from './ui'
import { Tooltip } from './ui/Tooltip'
import { agentMeta } from '../lib/agent-identities'
import { availabilityOf, checkWarning, unavailableReason, versionMismatch } from '../lib/agents'
import { relativeDate } from '../lib/dates'
import { useTranslate } from '../lib/i18n'

/**
 * Agent choice as logo tiles, the selected one lit in its vendor colour.
 *
 * At rest every mark is drawn in the same neutral ink, Claude's orange included: one coloured logo
 * among white ones read as a preference. Selection gives the mark and the tile its vendor colour, or
 * plain ink for black-and-white brands.
 *
 * Tiles carry only the mark and the name so six fit on one row; the selected agent's facts go on a
 * single line underneath, which also serves touch screens where the tooltip never opens. Nothing
 * here probes a CLI: version and update state come from availability, the last use from the
 * conversations already loaded. Models and usage stay with the composer and the usage panel.
 */
export function AgentTiles({
  name,
  agents,
  value,
  onChange,
  availability,
  lastUsed,
}: {
  name: string
  agents: AgentKind[]
  value: AgentKind
  onChange: (agent: AgentKind) => void
  availability: AgentAvailabilityDto[] | undefined
  /** Most recent activity per agent in this place; absent when never used. */
  lastUsed: Partial<Record<AgentKind, number>>
}) {
  const t = useTranslate()
  const entryOf = (agent: AgentKind) => availabilityOf(availability, agent)
  const selected = entryOf(value)
  const selectedLast = lastUsed[value]

  return (
    <>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
        {agents.map((agent) => {
          const meta = agentMeta(agent)
          const entry = entryOf(agent)
          // Unavailable only once the server says so: disabling while probing would flash on
          // every opening and block valid choices if the route failed.
          const unavailable = unavailableReason(entry)
          const warning = versionMismatch(entry) ?? checkWarning(entry)
          const checked = agent === value
          const last = lastUsed[agent]
          const tile = (
            <label
              style={{ '--tile-brand': meta.brand ?? 'var(--sg-ink)' } as CSSProperties}
              className={cx(
                'relative flex min-h-[5.5rem] flex-col items-center justify-center gap-2 rounded-xl border px-1.5 py-3 text-center transition-[border-color,background-color,transform] has-focus-visible:ring-2 has-focus-visible:ring-accent',
                unavailable
                  ? 'cursor-not-allowed border-line opacity-55'
                  : checked
                    ? 'sg-agent-tile-selected cursor-pointer'
                    : 'cursor-pointer border-line hover:-translate-y-px hover:border-line-strong motion-reduce:hover:translate-y-0',
              )}
            >
              <input
                type="radio"
                name={name}
                value={agent}
                aria-label={meta.label}
                checked={checked}
                disabled={unavailable !== null}
                onChange={() => onChange(agent)}
                // Covers the whole tile, invisible: a click anywhere lands on the radio itself.
                className="absolute inset-0 z-10 m-0 size-full cursor-[inherit] appearance-none rounded-xl opacity-0"
              />
              {warning && !unavailable ? (
                <span aria-hidden className="absolute top-2 right-2 size-1.5 rounded-full bg-caution" />
              ) : null}
              <span className={checked ? 'text-[var(--tile-brand)]' : 'text-ink-soft'}>
                <AgentIcon agent={agent} size={28} color="currentColor" />
              </span>
              <span className="max-w-full truncate text-[0.8125rem] font-semibold leading-tight text-ink">
                {meta.short ?? meta.label}
              </span>
            </label>
          )
          return (
            <Tooltip
              key={agent}
              label={
                <span className="flex flex-col gap-0.5">
                  <span className="font-medium">{meta.label}{meta.vendor ? <span className="font-normal text-ink-faint"> · {meta.vendor}</span> : null}</span>
                  {unavailable ? <span>{unavailable}</span> : meta.blurb ? <span className="text-ink-soft">{meta.blurb}</span> : null}
                  {entry?.version ? <span className="text-ink-faint">{t('draft.agent.version', { version: entry.version })}</span> : null}
                  {warning ? <span className="text-ink-faint">{warning}</span> : null}
                  {!unavailable ? (
                    <span className="text-ink-faint">
                      {last ? t('draft.agent.lastUsed', { age: relativeDate(last) }) : t('draft.agent.neverUsed')}
                    </span>
                  ) : null}
                </span>
              }
            >
              {tile}
            </Tooltip>
          )
        })}
      </div>
      <p className="flex min-h-6 flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-ink-faint">
        <span className="flex items-center gap-1.5">
          <span style={{ color: agentMeta(value).brand ?? 'var(--sg-ink)' }}>
            <AgentIcon agent={value} size={13} color="currentColor" />
          </span>
          <span className="font-medium text-ink">{agentMeta(value).label}</span>
          {agentMeta(value).vendor ? <span>{agentMeta(value).vendor}</span> : null}
        </span>
        {selected?.version ? <span className="font-mono text-[0.6875rem]">v{selected.version}</span> : null}
        {selected?.installed !== false ? (
          <span>
            {selectedLast ? t('draft.agent.lastUsed', { age: relativeDate(selectedLast) }) : t('draft.agent.neverUsed')}
          </span>
        ) : null}
      </p>
    </>
  )
}
