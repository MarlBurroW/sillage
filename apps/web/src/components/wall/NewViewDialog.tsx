import { evaluateSessionQuery, type ProjectDto, type SessionFacts } from '@sillage/protocol'
import { useMemo, useState } from 'react'
import { useTranslate } from '../../lib/i18n'
import type { ActivitySession } from '../../lib/activity'
import { useWorktreeFacts } from '../../lib/session-wall'
import { usePhoneLayout } from '../../lib/viewport'
import { FormDialog } from '../settings/SettingsKit'
import { ConfirmDialog, Field, InfoHint } from '../ui'
import { describeQuery } from './describe-query'
import { WallFilters } from './WallFilters'

const PREVIEW = 4

/**
 * Composes a saved view without typing: the filter buttons write the query, and the dialog reads it
 * back in plain words with the sessions it would show right now. The query text stays visible as
 * what gets saved; editing it by hand belongs to the view itself.
 */
export function NewViewDialog({ open, onOpenChange, seed, facts, conversations, now, projects, onCreate }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Where the view starts from: what the wall shows when the dialog opens. */
  seed: string
  facts: SessionFacts[]
  conversations: ReadonlyMap<string, ActivitySession>
  now: number
  projects: readonly ProjectDto[]
  onCreate: (name: string, query: string) => void
}) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const [name, setName] = useState('')
  const [query, setQuery] = useState(seed)
  // Reset during render when the dialog opens: an effect would show the previous draft for a frame.
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) { setName(''); setQuery(seed) }
  }
  const candidates = useWorktreeFacts(facts, conversations, open ? [query] : [])
  const result = useMemo(() => evaluateSessionQuery(query, candidates, now), [query, candidates, now])
  const titles = useMemo(() => {
    const byId = new Map(facts.map((fact) => [fact.id, fact]))
    return result.ids.slice(0, PREVIEW).flatMap((id) => byId.get(id) ?? [])
  }, [result.ids, facts])

  const preview = (
    <div className="wall-compose-preview" data-wall-compose-preview>
      <p role="status"><b>{t(result.ids.length === 1 ? 'wall.bar.count.one' : 'wall.bar.count', { count: result.ids.length })}</b>{' · '}{describeQuery(result.tokens, projects, t)}</p>
      {titles.length ? (
        <ul>
          {titles.map((fact) => <li key={fact.id}><span className="truncate">{fact.title}</span>{fact.projectName ? <span className="wall-compose-project">{fact.projectName}</span> : null}</li>)}
          {result.ids.length > titles.length ? <li className="text-ink-faint">{t('wall.compose.more', { count: result.ids.length - titles.length })}</li> : null}
        </ul>
      ) : <p className="text-ink-faint">{t('wall.compose.none')}</p>}
    </div>
  )
  const written = <p className="text-xs text-ink-faint">{t('wall.views.query')} <code className="font-mono text-ink-soft">{query.trim() || '—'}</code>{' · '}{t('wall.compose.byHand')}</p>

  if (!phone) return (
    <FormDialog open={open} onOpenChange={onOpenChange} title={t('wall.views.newTitle')} submitLabel={t('wall.views.create')} width="parts"
      missing={!name.trim() && { text: t('wall.views.needsName'), field: 'view-name' }} onSubmit={() => onCreate(name.trim(), query)}>
      <Field name="view-name" label={t('wall.views.name')} value={name} onChange={(event) => setName(event.target.value)} maxLength={60} autoFocus placeholder={t('wall.compose.namePlaceholder')} />
      <div className="wall-compose">
        <p className="flex items-center gap-1 text-13 font-medium text-ink-soft">{t('wall.compose.which')}<InfoHint label={t('wall.compose.which')}>{t('wall.views.newHint')}</InfoHint></p>
        <WallFilters query={query} onChange={setQuery} projects={projects} />
        {preview}
        {written}
      </div>
    </FormDialog>
  )
  return (
    <ConfirmDialog open={open} onOpenChange={onOpenChange} title={t('wall.views.newTitle')} confirmLabel={t('wall.views.create')}
      size="wide" confirmDisabled={!name.trim()} onConfirm={() => onCreate(name.trim(), query)}>
      <p>{t('wall.views.newHint')}</p>
      <Field label={t('wall.views.name')} value={name} onChange={(event) => setName(event.target.value)} maxLength={60} autoFocus placeholder={t('wall.compose.namePlaceholder')} />
      <div className="wall-compose">
        <p className="wall-compose-label">{t('wall.compose.which')}</p>
        <WallFilters query={query} onChange={setQuery} projects={projects} />
        {preview}
        {written}
      </div>
    </ConfirmDialog>
  )
}
