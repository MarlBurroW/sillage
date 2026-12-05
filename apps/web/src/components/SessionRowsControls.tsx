import { useMemo } from 'react'
import { useAllConversations, useToggleFavorite } from '../lib/conversations'
import { useTranslate } from '../lib/i18n'
import { SESSION_ROW_FIELDS, SESSION_ROW_HINTS, SESSION_ROW_LABELS, SESSION_ROW_PRESETS, sessionRowLines, useSessionRows } from '../lib/session-rows'
import { SessionRow } from './nav/SessionRow'
import { cx } from './ui'

/** Enough rows to see how one session parts from the next. */
const PREVIEW_ROWS = 3

/**
 * The presets for session rows, from the least to the most information, then the reader's own
 * latest sessions drawn by the real row: Settings take the navigation column's place, so the list
 * itself is not in sight while choosing.
 */
export function SessionRowsControls() {
  const [preset, setPreset] = useSessionRows()
  const t = useTranslate()
  const { data: conversations } = useAllConversations()
  const toggleFavorite = useToggleFavorite()
  const sample = useMemo(() => (conversations ?? [])
    .filter((entry) => entry.archivedAt === null && entry.scheduleId === null && entry.benchmarkId === null)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, PREVIEW_ROWS), [conversations])

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3" role="group" aria-label={t('sessionRows.title')}>
        {SESSION_ROW_PRESETS.map((option) => {
          const lines = sessionRowLines(SESSION_ROW_FIELDS[option])
          return (
            <button key={option} type="button" aria-pressed={preset === option} data-session-rows-option={option}
              onClick={() => setPreset(option)}
              className={cx('flex min-h-11 flex-col gap-0.5 rounded-md border px-3 py-2 text-left', preset === option ? 'border-accent bg-accent-wash' : 'border-line hover:border-line-strong')}>
              <span className="flex items-baseline gap-2 text-xs font-medium">
                <span className="min-w-0 flex-1 truncate">{t(SESSION_ROW_LABELS[option])}</span>
                <span className="shrink-0 text-[0.625rem] font-normal text-ink-faint">{t(lines > 1 ? 'sessionRows.lines.many' : 'sessionRows.lines.one', { count: lines })}</span>
              </span>
              <span className="text-[0.6875rem] text-ink-faint">{t(SESSION_ROW_HINTS[option])}</span>
            </button>
          )
        })}
      </div>
      {sample.length ? (
        <div className="flex flex-col gap-2">
          <p className="text-xs text-ink-faint">{t('sessionRows.preview')}</p>
          {/* Inert: a preview, not a second way into the sessions. */}
          <div className="sidebar-rows-preview" inert data-session-rows-preview>
            <ul className="flex flex-col gap-px">
              {sample.map((conversation) => (
                <SessionRow key={conversation.id} conversation={conversation} toggleFavorite={toggleFavorite} onNavigate={() => {}} draggable={false} />
              ))}
            </ul>
          </div>
        </div>
      ) : null}
    </div>
  )
}
