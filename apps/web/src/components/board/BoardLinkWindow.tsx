import { ChevronRight, CircleCheck, ExternalLink, RefreshCw, ShieldAlert, TriangleAlert } from 'lucide-react'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { MAX_BOARD_INSTRUCTIONS_CHARS, MAX_BOARD_SESSIONS_PER_HOUR, MAX_BOARD_SIGNATURE_CHARS, type BoardLinkSettings } from '@sillage/protocol'
import { giveFocus } from '../../lib/focus-ring'
import { formatAgo } from '../../lib/format'
import { translateError, useTranslate } from '../../lib/i18n'
import { AgentSelect } from '../AgentSelect'
import type { SettingGroup } from '../chat/ComposerSettings'
import { DecisionSettingsField } from '../decisions/DecisionSettingsField'
import { GroupControl } from '../schedule/GroupField'
import { cautionOf } from '../schedule/setting-order'
import { Button, CheckBox, FieldRow, IconLink, InfoHint, Input, NumberField, PageNotice, RowCause, Segmented, Switch, Tag, TextArea, buttonClass, cx } from '../ui'
import * as Sheet from '../ui/Sheet'
import { tabId, type TabItem } from '../ui/TabStrip'
import { GitHubMark } from './GitHubMark'
import { isPrimarySetting, useBoardLinkForm, useMaintenanceAgent, useMaintenanceSession, type BoardLinkDialogProps, type MaintenanceSettingsProps, type SetSetting } from './use-board-link-form'

type Tab = 'sync' | 'maintenance'

/**
 * The link of a board to GitHub on every screen but a phone's (BoardLinkDialog), whose form it
 * shares: what comes in and goes out, then what agents do with it, a setting a line. Undoing the
 * link is asked in the foot, as every window asks about itself.
 */
export function BoardLinkWindow(props: BoardLinkDialogProps) {
  return (
    <Sheet.Root open={props.open} onOpenChange={(next) => { if (!next) props.onClose() }}>
      {props.open ? <LinkWindow {...props} /> : null}
    </Sheet.Root>
  )
}

function LinkWindow({ projectId, project, state, canEdit, open, onClose }: BoardLinkDialogProps) {
  const t = useTranslate()
  const { link } = state
  const form = useBoardLinkForm({ projectId, state, canEdit, open, onClose })
  const { settings, set, repoValid, readOnly, dirty, submit, canSubmit, save, unlink } = form
  const [tab, setTab] = useState<Tab>('sync')
  const [unlinking, setUnlinking] = useState(false)
  const panel = useId()
  const undo = useRef<HTMLDivElement>(null)
  const tabs: TabItem<Tab>[] = [
    { value: 'sync', label: t('board.github.tab.sync') },
    { value: 'maintenance', label: t('board.github.tab.maintenance'), badge: settings.onIssue || settings.onComment ? <Tag tone="positive">{t('board.github.maintenance.active')}</Tag> : undefined },
  ]
  const back = () => {
    setUnlinking(false)
    unlink.reset()
    requestAnimationFrame(() => giveFocus(undo.current?.querySelector<HTMLElement>('button') ?? null))
  }

  return (
    <Sheet.Content width="parts" busy={save.isPending || unlink.isPending} dirty={canEdit && dirty}
      onEscapeKeyDown={(event) => { if (unlinking) { event.preventDefault(); back() } }}>
      <form className="contents" onSubmit={(event) => { event.preventDefault(); submit() }}>
        <Sheet.Header icon={<GitHubMark size={18} />} title={t(link ? 'board.github.dialog.linkedTitle' : 'board.github.dialog.title')}
          hint={t('board.github.dialog.intro')} tabs={tabs} tab={tab} onTab={setTab} tabsPanel={panel} busy={save.isPending || unlink.isPending} />
        <Sheet.Body id={panel} role="tabpanel" aria-labelledby={tabId(panel, tab)} className="flex flex-col gap-3">
          {!link && !state.hasCredential ? (
            <PageNotice box action={<Link to="/settings/git" className={buttonClass({ variant: 'secondary', size: 'low' })}>{t('settings.section.git')}</Link>}>{t('board.github.noCredential')}</PageNotice>
          ) : null}
          {!canEdit ? <PageNotice box tone="info">{t('board.github.ownerOnly')}</PageNotice> : null}
          {save.isError ? <PageNotice box tone="critical">{save.error.message}</PageNotice> : null}
          {tab === 'sync'
            ? <SyncPane form={form} state={state} canEdit={canEdit} />
            : <MaintenancePane settings={settings} set={set} project={project} readOnly={readOnly} />}
        </Sheet.Body>
        {unlinking && link ? (
          <UnlinkFoot repo={link.repo} busy={unlink.isPending} error={unlink.isError ? unlink.error.message : null} onKeep={back}
            onUnlink={(keepCards) => unlink.mutate(keepCards, { onSuccess: onClose })} />
        ) : (
          <Sheet.Footer missing={canEdit && !readOnly && !repoValid ? { text: t('board.github.repo.missing'), field: 'board-repo' } : null}>
            {link && canEdit ? (
              <div ref={undo} className="mr-auto -ml-3"><Button type="button" variant="danger" disabled={save.isPending} onClick={() => setUnlinking(true)}>{t('board.github.unlink')}</Button></div>
            ) : null}
            <Sheet.Close asChild><Button type="button" variant={canEdit ? 'ghost' : 'secondary'} disabled={save.isPending}>{t(canEdit ? 'common.cancel' : 'common.close')}</Button></Sheet.Close>
            {canEdit ? <Button type="submit" busy={save.isPending} disabled={!canSubmit}>{t(link ? 'board.card.save' : 'board.github.link')}</Button> : null}
          </Sheet.Footer>
        )}
      </form>
    </Sheet.Content>
  )
}

/** The question in place of the foot, on the answer that changes nothing; what becomes of the cards is part of it. */
function UnlinkFoot({ repo, busy, error, onKeep, onUnlink }: { repo: string; busy: boolean; error: string | null; onKeep: () => void; onUnlink: (keepCards: boolean) => void }) {
  const t = useTranslate()
  const [keepCards, setKeepCards] = useState(false)
  const first = useRef<HTMLButtonElement>(null)
  const title = t('board.github.unlink.title', { repo })
  useEffect(() => { giveFocus(first.current) }, [])
  return (
    <Sheet.Footer role="group" aria-label={title} data-asking="" className="board-unlink">
      {error ? <p role="alert" className="basis-full text-xs text-critical">{error}</p> : null}
      <span className="flex min-w-0 flex-1 items-center gap-1 text-sm font-medium text-ink">
        <span className="truncate">{title}</span><InfoHint label={title}>{t('board.github.unlink.body')}</InfoHint>
      </span>
      <CheckBox checked={keepCards} onChange={setKeepCards} disabled={busy}>{t('board.github.unlink.keepShort')}</CheckBox>
      <button ref={first} type="button" disabled={busy} data-ghost="" className={buttonClass({ variant: 'ghost' })} onClick={onKeep}>{t('common.cancel')}</button>
      <Button type="button" variant="danger" busy={busy} onClick={() => onUnlink(keepCards)}>{t('board.github.unlink')}</Button>
    </Sheet.Footer>
  )
}

/** Choices of two, each with what it means: their explanations are read together, behind the name. */
function explained(choices: { label: string; hint: string }[]): ReactNode {
  return <div className="flex flex-col gap-2">{choices.map(({ label, hint }) => <p key={label}><span className="font-medium text-ink">{label}</span><br />{hint}</p>)}</div>
}

function SyncPane({ form, state, canEdit }: { form: ReturnType<typeof useBoardLinkForm>; state: BoardLinkDialogProps['state']; canEdit: boolean }) {
  const t = useTranslate()
  const { link } = state
  const { settings, set, repoValid, readOnly, sync, resetHidden } = form
  const [more, setMore] = useState(false)
  const syncing = sync.isPending || Boolean(link?.syncing)
  const trouble = sync.isError ? sync.error.message : link?.lastError ? translateError(link.lastError, '') : null
  return (
    <>
      {link ? (
        <div className="board-sync" data-bad={trouble ? '' : undefined}>
          {trouble ? <TriangleAlert size={16} aria-hidden className="text-caution" /> : <CircleCheck size={16} aria-hidden className="text-positive" />}
          <span role="status" className="min-w-0 flex-1 wrap-anywhere">
            {trouble ?? <>
              {syncing ? t('board.github.syncing') : link.lastSyncedAt ? t('board.github.syncedAgo', { ago: formatAgo(Date.now() - link.lastSyncedAt) }) : t('board.github.neverSynced')}
              {', '}{t('board.github.actingAs', { name: link.userName })}
            </>}
          </span>
          <Button type="button" size="low" variant="secondary" busy={syncing} icon={<RefreshCw size={14} />} onClick={() => sync.mutate()}>{t('board.github.syncNow')}</Button>
        </div>
      ) : null}
      <fieldset disabled={readOnly} className="board-sets">
        {link ? (
          <FieldRow fit label={t('board.github.repo')} hint={t('board.github.repo.locked')}>
            <span className="flex min-w-0 items-center gap-1 font-mono text-13 text-ink-soft">
              <span className="truncate" title={link.repo}>{link.repo}</span>
              <IconLink size="sm" to={link.url} target="_blank" rel="noreferrer" label={t('board.github.openRepo', { repo: link.repo })}><ExternalLink size={16} /></IconLink>
            </span>
          </FieldRow>
        ) : (
          <FieldRow label={t('board.github.repo')} hint={t(state.suggestedRepo && settings.repo === state.suggestedRepo ? 'board.github.repo.fromOrigin' : 'board.github.repo.hint')}
            error={settings.repo && !repoValid ? t('board.github.repo.invalid') : null}>
            <Input kind="code" name="board-repo" data-first="" value={settings.repo} placeholder={t('board.github.repo.example')} onChange={(event) => set('repo', event.target.value.trim())} />
          </FieldRow>
        )}
        <FieldRow fit label={t('board.github.newCards')} hint={explained([
          { label: t('board.github.newCards.local'), hint: t('board.github.newCards.local.hint') },
          { label: t('board.github.newCards.github'), hint: t('board.github.newCards.github.hint') },
        ])}>
          <Segmented low label={t('board.github.newCards')} value={settings.newCards} onChange={(value) => set('newCards', value)} options={[
            { value: 'local', label: t('board.github.newCards.local') },
            { value: 'github', label: t('board.github.newCards.github') },
          ]} />
        </FieldRow>
        <FieldRow label={t('board.github.labelFilter')} hint={t('board.github.labelFilter.hint')}>
          <Input kind="code" value={settings.labelFilter} maxLength={50} placeholder={t('board.github.labelFilter.placeholder')} onChange={(event) => set('labelFilter', event.target.value)} />
        </FieldRow>
        <FieldRow fit label={t('board.github.closedDays')} hint={t('board.github.closedDays.hint')}>
          <NumberField value={settings.closedDays} min={0} max={365} disabled={readOnly} className="w-20" onChange={(days) => set('closedDays', days ?? 0)} />
        </FieldRow>
        {link && link.hiddenCount > 0 ? (
          <FieldRow fit label={t(link.hiddenCount === 1 ? 'board.github.hidden.one' : 'board.github.hidden.many', { count: link.hiddenCount })} error={resetHidden.isError && resetHidden.error.message}>
            {canEdit ? <Button type="button" size="low" variant="secondary" busy={resetHidden.isPending} onClick={() => resetHidden.mutate()}>{t(link.hiddenCount === 1 ? 'board.github.hidden.resetOne' : 'board.github.hidden.reset')}</Button> : null}
          </FieldRow>
        ) : null}
        <More label={t('board.github.advanced')} hint={t('board.github.columns.hint')} open={more} onToggle={setMore}>
          <FieldRow label={t('board.github.progressLabel')}><Input kind="code" value={settings.progressLabel} maxLength={50} onChange={(event) => set('progressLabel', event.target.value)} /></FieldRow>
          <FieldRow label={t('board.github.reviewLabel')}><Input kind="code" value={settings.reviewLabel} maxLength={50} onChange={(event) => set('reviewLabel', event.target.value)} /></FieldRow>
        </More>
      </fieldset>
    </>
  )
}

/** Settings most links never need, one press away. */
function More({ label, hint, open, onToggle, children }: { label: string; hint?: string; open: boolean; onToggle: (open: boolean) => void; children: ReactNode }) {
  return (
    <>
      <div className="board-sets-more">
        <button type="button" aria-expanded={open} onClick={() => onToggle(!open)}>{label}</button>
        {hint ? <InfoHint label={label}>{hint}</InfoHint> : null}
        <ChevronRight size={16} aria-hidden className={cx(open && 'rotate-90')} />
      </div>
      {open ? children : null}
    </>
  )
}

/** Mounted in its tab alone: choosing a model probes the CLI, for nothing if only the link is looked at. */
export function MaintenancePane({ settings, set, project, readOnly }: MaintenanceSettingsProps) {
  const t = useTranslate()
  const { agent, refusal, configurable, choose } = useMaintenanceAgent({ settings, set })
  return (
    <fieldset disabled={readOnly} className="board-sets">
      <FieldRow fit label={t('board.github.onIssue')} hint={<><p>{t('board.github.onIssue.hint')}</p><p className="mt-2">{t('board.github.maintenance.intro')}</p></>}>
        <Switch checked={settings.onIssue} label={t('board.github.onIssue')} disabled={readOnly} onCheckedChange={(on) => set('onIssue', on)} />
      </FieldRow>
      {/* Always there: the instructions may be prepared before the first session starts. */}
      <Instructions name="issueInstructions" label={t('board.github.issueInstructions')} placeholder={t('board.github.issueInstructions.placeholder')} settings={settings} set={set} />
      <FieldRow fit label={t('board.github.onComment')} hint={t('board.github.onComment.hint')}>
        <Switch checked={settings.onComment} label={t('board.github.onComment')} disabled={readOnly} onCheckedChange={(on) => set('onComment', on)} />
      </FieldRow>
      <Instructions name="commentInstructions" label={t('board.github.commentInstructions')} placeholder={t('board.github.commentInstructions.placeholder')} settings={settings} set={set} />
      <FieldRow fit label={t('board.github.commentDelivery')} hint={explained([
        { label: t('board.github.delivery.queue'), hint: t('board.github.commentDelivery.queue') },
        { label: t('board.github.delivery.steer'), hint: t('board.github.commentDelivery.steer') },
      ])}>
        <Segmented low label={t('board.github.commentDelivery')} value={settings.commentDelivery} onChange={(value) => set('commentDelivery', value)} options={[
          { value: 'queue', label: t('board.github.delivery.queue') },
          { value: 'steer', label: t('board.github.delivery.steer') },
        ]} />
      </FieldRow>
      <FieldRow wide label={t('board.github.replyStyle')}>
        <TextArea rows={2} value={settings.replyStyle} maxLength={MAX_BOARD_INSTRUCTIONS_CHARS} placeholder={t('board.github.replyStyle.placeholder')} onChange={(event) => set('replyStyle', event.target.value)} />
      </FieldRow>
      <FieldRow fit label={t('board.github.identity')} hint={explained([
        { label: t('board.github.identity.developer'), hint: t('board.github.identity.developer.hint') },
        { label: t('board.github.identity.ai'), hint: t('board.github.identity.ai.hint') },
      ])}>
        <Segmented low label={t('board.github.identity')} value={settings.identity} onChange={(value) => set('identity', value)} options={[
          { value: 'developer', label: t('board.github.identity.developer') },
          { value: 'ai', label: t('board.github.identity.ai') },
        ]} />
      </FieldRow>
      {settings.identity === 'ai' ? (
        <FieldRow label={t('board.github.signature')} hint={t('board.github.signature.hint')}>
          <Input value={settings.signature} maxLength={MAX_BOARD_SIGNATURE_CHARS} onChange={(event) => set('signature', event.target.value)} />
        </FieldRow>
      ) : null}
      <FieldRow label={t('draft.cli.legend')}><AgentSelect bare value={agent} onChange={choose} /></FieldRow>
      {refusal ? <RowCause tone="critical">{refusal}</RowCause> : null}
      {configurable ? <SessionRows settings={settings} set={set} project={project} readOnly={readOnly} /> : null}
      <FieldRow fit label={t('board.github.workspace')} hint={explained([
        { label: t('board.github.workspace.worktree'), hint: t('board.github.workspace.worktree.hint') },
        { label: t('board.github.workspace.root'), hint: t('board.github.workspace.root.hint') },
      ])}>
        <Segmented low label={t('board.github.workspace')} value={settings.workspace} onChange={(value) => set('workspace', value)} options={[
          { value: 'worktree', label: t('board.github.workspace.worktree') },
          { value: 'root', label: t('board.github.workspace.root') },
        ]} />
      </FieldRow>
      <FieldRow fit label={t('board.github.maxSessions')} hint={t('board.github.maxSessions.hint')}>
        <NumberField value={settings.maxSessionsPerHour} min={1} max={MAX_BOARD_SESSIONS_PER_HOUR} disabled={readOnly} className="w-20" onChange={(count) => set('maxSessionsPerHour', Math.trunc(count ?? 1))} />
      </FieldRow>
      <DecisionSettingsField disabled={readOnly} value={{ decisionsEnabled: settings.decisionsEnabled, decisionMaxHours: settings.decisionMaxHours }}
        onChange={(value) => { set('decisionsEnabled', value.decisionsEnabled); set('decisionMaxHours', value.decisionMaxHours) }} />
    </fieldset>
  )
}

function Instructions({ name, label, placeholder, settings, set }: { name: 'issueInstructions' | 'commentInstructions'; label: string; placeholder: string; settings: BoardLinkSettings; set: SetSetting }) {
  return <TextArea rows={3} aria-label={label} value={settings[name]} maxLength={MAX_BOARD_INSTRUCTIONS_CHARS} placeholder={placeholder} onChange={(event) => set(name, event.target.value)} />
}

/** What the chosen agent is asked to run with; the details only its CLI knows wait behind their name. */
function SessionRows(props: MaintenanceSettingsProps) {
  const t = useTranslate()
  const { groups, catalogError } = useMaintenanceSession(props)
  const [more, setMore] = useState(false)
  const others = groups.filter((group) => !isPrimarySetting(group))
  return (
    <>
      {catalogError ? <RowCause>{t('composer.catalog.unavailable')}</RowCause> : null}
      {groups.filter(isPrimarySetting).map((group) => <GroupRow key={group.key} group={group} />)}
      {others.length > 0 ? (
        <More label={t('board.github.session.more')} open={more} onToggle={setMore}>{others.map((group) => <GroupRow key={group.key} group={group} />)}</More>
      ) : null}
    </>
  )
}

function GroupRow({ group }: { group: SettingGroup }) {
  const caution = cautionOf(group)
  return (
    <>
      <FieldRow label={group.label}><GroupControl group={group} /></FieldRow>
      {caution ? <p className="board-sets-say"><ShieldAlert size={14} aria-hidden />{caution}</p> : null}
    </>
  )
}
