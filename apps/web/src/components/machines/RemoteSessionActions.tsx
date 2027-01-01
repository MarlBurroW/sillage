import { useMutation, useQueryClient } from '@tanstack/react-query'
import { MACHINE_LIMIT, TOPIC_NAME_MAX, type MachineAction, type MachineActivity } from '@sillage/protocol'
import { ArchiveRestore, ChevronLeft, ChevronRight, FolderPlus, Minus } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { closeOverWall } from '../../lib/activity'
import { formatListDate } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { callMachine, machineActivityKey, topicError, useMachineActivity, useMachineTopics } from '../../lib/machines'
import { machineListFilters } from '../../lib/query-keys'
import { remoteSessionKey, type RemoteLocation } from '../../lib/remote-path'
import { FormDialog } from '../settings/SettingsKit'
import { TopicMark } from '../TopicMark'
import { Banner, Button, ConfirmDialog, Field, IconButton, Select } from '../ui'
import { RemoteAgentIcon } from './RemoteAgent'

type Change = Extract<MachineAction, { action: 'organize' }>['change']
type Session = MachineActivity['sessions'][number]

/** Only invalidate the host that accepted the operation. Closing a session
 * on another page while the request is in flight must not move that page. */
function useOrganize(location: RemoteLocation) {
  const client = useQueryClient()
  const navigate = useNavigate()
  const t = useTranslate()
  const { projectId, linkId } = location
  return useMutation({
    retry: false, gcTime: 0, networkMode: 'always',
    mutationFn: async ({ id, change }: { id: string; change: Change }) => {
      const result = await callMachine(client, linkId, { action: 'organize', projectId, id, change })
      if (result.outcome === 'duplicate' || result.outcome === 'limit') throw topicError(result.outcome)
      if (result.outcome !== 'ok') throw new Error(t(result.outcome === 'busy' ? 'machines.sessionBusy' : 'machines.sessionChanged'))
    },
    onSuccess: (_, { id, change }) => {
      if (change.kind === 'archive') {
        const key = remoteSessionKey({ ...location, sessionId: id })
        const { pathname, search } = window.location
        if ('remote:' + pathname === key) {
          client.setQueriesData<MachineActivity>({ queryKey: [...machineActivityKey(linkId), 'sessions', { projectId }] },
            list => list && { ...list, sessions: list.sessions.filter(row => row.id !== id) })
          void navigate(location.root, { replace: true })
        } else if (pathname === '/wall' && new URLSearchParams(search).get('tile') === key) closeOverWall(navigate)
      }
    },
    onSettled: async (_, _error, { id, change }) => {
      if (change.kind === 'rename') void client.invalidateQueries({ queryKey: [...machineActivityKey(linkId), 'thread', projectId, id] })
      await client.invalidateQueries(machineListFilters(linkId))
    },
  })
}

// Read the destination list on demand. A link can have projects with the
// same name, so show the machine and compare the topic the menu opened on.
function FileTopic({ edit, action, close }: {
  edit: SessionEdit; action: ReturnType<typeof useOrganize>; close: () => void
}) {
  const t = useTranslate()
  const { location, session, device } = edit
  const topics = useMachineTopics(location)
  const previous = session.topic?.id ?? null
  const [value, setValue] = useState(previous ?? '/none')
  const [name, setName] = useState('')
  const naming = value === '/new'
  const topicId = value === '/none' ? null : value
  const disabled = naming ? !name.trim() : topicId === previous || !!topicId && !topics.data?.some(row => row.id === topicId)
  const move = () => action.mutate({ id: location.sessionId!, change: naming
    ? { kind: 'newTopic', name: name.trim(), previous } : { kind: 'topic', topicId, previous } }, { onSuccess: close })
  return <FormDialog open onOpenChange={close} title={t('machines.topics.move', { name: device })}
    busy={action.isPending} submitDisabled={disabled || !topics.data || !!topics.error} onSubmit={move}
    submitLabel={t('common.save')}>
    <bdi className="truncate text-sm font-medium" title={session.title}>{session.title}</bdi>
    {topics.error ? <>
      <Banner tone="critical">{topics.error.message}</Banner>
      <Button type="button" size="sm" onClick={() => void topics.refetch()}>{t('machines.retry')}</Button>
    </> : topics.data ? <>
      <Select label={t('draft.topic')} value={value} onChange={choice => { action.reset(); setValue(choice) }}
        options={[{ value: '/none', label: t('shell.topics.none'), icon: <Minus size={14} /> },
          ...topics.data.map(topic => ({ value: topic.id, label: topic.name, icon: <TopicMark topic={topic} /> })),
          { value: '/new', label: t('shell.topics.newFor'), icon: <FolderPlus size={14} /> }]} />
      {naming && <Field label={t('draft.topic.name')} autoFocus value={name} maxLength={TOPIC_NAME_MAX}
        onChange={event => { if (action.error) action.reset(); setName(event.target.value) }} />}
    </> : <span role="status">{t('machines.loading')}</span>}
    {action.error && <Banner tone="critical">{action.error.message}</Banner>}
  </FormDialog>
}

export interface SessionEdit {
  kind: 'rename' | 'archive' | 'topic'
  session: Session
  location: RemoteLocation
  device: string
}

export function RemoteSessionEdit({ edit, close }: { edit: SessionEdit; close: () => void }) {
  const t = useTranslate()
  const { kind, session, location, device } = edit
  const editSession = useOrganize(location)
  const [title, setTitle] = useState(session.title)
  const commit = (change: Change) => editSession.mutate({ id: location.sessionId!, change }, { onSuccess: close })
  const error = editSession.error ? <Banner tone="critical">{editSession.error.message}</Banner> : null
  const last = session.organize?.archiveSeq
  if (kind === 'topic') return <FileTopic edit={edit} close={close} action={editSession} />
  if (kind === 'archive') return <ConfirmDialog open onOpenChange={close}
    title={t('machines.archiveTitle', { name: device })} confirmLabel={t('shell.conversation.archive')} tone="critical"
    busy={editSession.isPending} confirmDisabled={last == null}
    onConfirm={() => { if (last != null) commit({ kind, last, previous: session.title }) }}>
    <bdi className="block font-medium text-ink">{session.title}</bdi>
    {t('machines.archiveHint')}{error}
  </ConfirmDialog>
  return <FormDialog open onOpenChange={close} title={t('session.rename')} initialFocus="field"
    submitLabel={t('common.save')} submitDisabled={!title.trim() || title.trim() === session.title || title.length > 200}
    busy={editSession.isPending} onSubmit={() => commit({ kind, previous: session.title, title: title.trim() })}>
    <Field label={t('session.rename.field')} value={title} maxLength={200} onChange={event => setTitle(event.target.value)} />
    {error}
  </FormDialog>
}

/** Archives show only the title and metadata until restored. They are never
 * part of the active subscription and cannot be opened via a guessed URL. */
export function RemoteArchives({ location, close, device }: { location: RemoteLocation; close: () => void; device: string }) {
  const t = useTranslate()
  const [offset, setOffset] = useState(0)
  const restore = useOrganize(location)
  const list = useMachineActivity(location.linkId, location.projectId, offset, true, true)
  const rows = !list.error && list.data ? list.data.sessions : []
  const failure = restore.error ?? list.error
  return <FormDialog open onOpenChange={close} title={t('machines.archives')} dirty={false} footer={null}>
    <span className="truncate text-sm text-ink-soft">{device}</span>
    {failure ? <Banner tone="critical">{failure.message}</Banner> : null}
    {!failure && !rows.length && <span role="status" className="text-sm text-ink-soft">
      {t(list.isPending ? 'machines.loading' : 'machines.archivesEmpty')}
    </span>}
    {rows.map(row => <div key={row.id} className="flex items-center gap-2">
      <RemoteAgentIcon agent={row.agent} names={list.data?.customAgents} size={16} />
      <span className="min-w-0 flex-1 truncate text-sm" title={row.title}>{row.title}</span>
      <span className="text-xs text-ink-soft">{formatListDate(row.updatedAt)}</span>
      <IconButton type="button" label={t('shell.conversation.unarchive')} disabled={restore.isPending} onClick={() =>
        restore.mutate({ id: row.id, change: { kind: 'restore' } }, { onSuccess: () => {
          if (offset > 0 && rows.length === 1) setOffset(offset - MACHINE_LIMIT)
        } })}><ArchiveRestore size={16} /></IconButton>
    </div>)}
    {offset || list.data?.more ? <div className="flex items-center justify-between">
      {offset > 0 ? <Button type="button" variant="ghost" size="sm" onClick={() => setOffset(offset - MACHINE_LIMIT)}><ChevronLeft size={14} />{t('machines.previous')}</Button> : null}
      {list.data?.more ? <Button type="button" variant="ghost" size="sm" onClick={() => setOffset(offset + MACHINE_LIMIT)}>{t('machines.next')}<ChevronRight size={14} /></Button> : null}
    </div> : null}
  </FormDialog>
}
