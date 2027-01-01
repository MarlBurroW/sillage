import { useEffect, useRef, type ReactNode } from 'react'
import { agentLabel } from '../../lib/agent-identities'
import { useProjects } from '../../lib/projects'
import type { ConversationDto } from '@sillage/protocol'
import { relativeDate } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import { AgentIcon } from '../AgentIcon'
import { cx } from '../ui'
import { SUGGESTIONS_ID, SuggestionList, suggestionOption } from './SuggestionList'

interface PickerProps<T> {
  sessions: T[]
  anyProject?: boolean
  active: number
  loading: boolean
  onPick: (session: T) => void
  onHover: (index: number) => void
}

export function SessionPicker({ projectId, ...props }: PickerProps<ConversationDto> & { projectId?: string | null }) {
  const { data: projects } = useProjects()
  const projectName = (id: string | null) => id && id !== projectId ? projects?.find(project => project.id === id)?.name : undefined
  return <SessionChoices {...props} projectName={projectName} agentName={session => agentLabel(session.agent)}
    icon={(session, size) => <AgentIcon agent={session.agent} size={size} />} />
}

type Choice = Pick<ConversationDto, 'id' | 'title' | 'projectId' | 'updatedAt'> & { archivedAt?: number | null }

export function SessionChoices<T extends Choice>({ sessions, anyProject = false, active, loading, onPick, onHover,
  projectName, agentName, icon }: PickerProps<T> & {
  projectName: (id: string | null) => string | undefined
  agentName: (session: T) => string
  icon: (session: T, size?: number) => ReactNode
}) {
  const t = useTranslate()
  const list = useRef<HTMLUListElement>(null)
  useEffect(() => { list.current?.children[active]?.scrollIntoView({ block: 'nearest' }) }, [active])
  if (!usePhoneLayout()) {
    return <SuggestionList label={t(anyProject ? 'sessionRef.picker.all' : 'sessionRef.picker')} empty={t(loading ? 'sessionRef.loading' : 'sessionRef.empty')}
      active={active} onHover={onHover} onPick={(index) => onPick(sessions[index]!)}
      items={sessions.map((session) => ({
        key: session.id, icon: icon(session, 16), name: <>{session.title}<span className="sr-only">, {agentName(session)}</span></>,
        detail: [projectName(session.projectId), relativeDate(session.updatedAt), session.archivedAt == null ? null : t('sessionRef.archived')].filter(Boolean).join(', '),
      }))} />
  }
  return <div className="surface mb-1.5 rounded-lg border border-line p-1 shadow-float">
    <div className="px-2 py-1 text-xs text-ink-faint">{t(anyProject ? 'sessionRef.picker.all' : 'sessionRef.picker')}</div>
    {!sessions.length && <p role="status" className="p-2 text-xs text-ink-faint">{t(loading ? 'sessionRef.loading' : 'sessionRef.empty')}</p>}
    <ul ref={list} role="listbox" id={SUGGESTIONS_ID} aria-label={t(anyProject ? 'sessionRef.picker.all' : 'sessionRef.picker')} className="max-h-[min(14rem,calc(var(--sg-app-height,100dvh)-14rem))] overflow-y-auto overscroll-contain">
      {sessions.map((session, index) => <li key={session.id} role="presentation">
        <button type="button" {...suggestionOption(index, active)}
          onMouseDown={event => event.preventDefault()} onClick={() => onPick(session)} onMouseEnter={() => onHover(index)}
          className={cx('flex min-h-11 w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm', index === active ? 'bg-accent-wash text-ink' : 'text-ink-soft')}>
          {icon(session)}
          <span className="min-w-0 flex-1"><span className="block truncate">{session.title}</span>
            <span className="block text-11 text-ink-soft">{projectName(session.projectId) ? `${projectName(session.projectId)} · ` : ''}{agentName(session)} · {relativeDate(session.updatedAt)}{session.archivedAt != null && ` · ${t('sessionRef.archived')}`}</span>
          </span>
        </button>
      </li>)}
    </ul>
  </div>
}
