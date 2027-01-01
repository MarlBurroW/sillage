import { parseSlashCommand, type MachinePage, MAX_ATTACHMENTS_PER_MESSAGE, MAX_MENTIONS_PER_MESSAGE, MACHINE_MESSAGE_CHARS, type AgentKind, type MachineActivity, type MachineThread } from '@sillage/protocol'
import { ArrowUp, CornerDownLeft, LoaderCircle, Monitor } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { useContext, useEffect, useMemo, useRef, type KeyboardEvent } from 'react'
import type { ModelStandIn } from '../../lib/model-fallback'
import type { ChatState } from '../../lib/chat-fold'
import { recallStep, type Recall } from '../../lib/composer-history'
import { highlightRanges, withoutOverlaps } from '../../lib/composer-highlights'
import { caretOutside, entityRanges, entityToDelete, toWire, type EntitySpan } from '../../lib/composer-references'
import { pushToast } from '../../lib/toasts'
import { modPressed } from '../../lib/keys'
import { answers } from '../../lib/shortcuts'
import { messageHistory } from '../../lib/turns'
import { ComposerHighlights } from '../chat/ComposerHighlights'
import { prefixAtCaret, type ComposerPrefix } from '../chat/ComposerInsert'
import { useMessageDictation } from '../chat/use-message-dictation'
import { ComposerLine } from '../chat/ComposerLine'
import { StateSentence } from '../chat/status-bar/StateSentence'
import { ContextMeter } from '../chat/ContextMeter'
import { ComposerBar, useFormGlide, useWriting } from '../phone/ComposerBar'
import { LinkedAgents } from '../../lib/machine-agents'
import type { Signal } from '../../lib/signals'
import { lineState } from '../../lib/session-line'
import { SessionActivity } from '../phone/SessionActivity'
import { locale, useTranslate } from '../../lib/i18n'
import { useComposerSizing } from '../../lib/composer-sizing'
import type { useMachineDelivery } from '../../lib/machine-delivery'
import { receiptQuery, useMachineDraft, useMachineSettings, useRemoteComposer } from '../../lib/machines'
import type { RemoteLocation } from '../../lib/remote-path'
import { keepTyping, returnSends, usePhoneLayout } from '../../lib/viewport'
import { useRemoteMentions } from './useRemoteMentions'
import { RemoteInsert, RemoteAttachmentTray } from './RemoteAttachments'
import { useRemoteAttachments } from '../../lib/remote-file-space'
import { TooltipButton } from '../ui/Tooltip'
import { RemoteDraft } from './RemoteDraft'
import { accountChoices, buildComposerSettings, useSettingHandler } from '../chat/agent-settings'
import { ComposerQuickSettings, ComposerSettingsButton, PinnedSettings } from '../chat/ComposerSettings'
import { Banner, Button, cx } from '../ui'

type Settings = ReturnType<typeof useMachineSettings>

export function useRemoteControls(settings: Settings, busy: boolean, modelStandIn: ModelStandIn | null) {
  const t = useTranslate()
  const { config, data, fetching, stale } = settings
  const change = useSettingHandler(settings.change)
  const refresh = useSettingHandler(settings.refresh)
  const disabled = busy || !!settings.error
  const locked = disabled || settings.disabled
  return useMemo(() => {
    if (!data || !config || stale) return null
    const catalogRefresh = { run: refresh, busy: fetching }
    return buildComposerSettings({
      config, change, applied: data.applied, modelStandIn, catalog: data.catalog ?? undefined, catalogRefresh, t,
      accountOptions: accountChoices(config, data.accounts.map(row => ({ ...row, ready: true })), t('composer.account.cli'), t),
      agentOptions: data.agentOptions, libraryAvailable: data.libraryAvailable, sillageAvailable: data.sillageAvailable,
      bashSandbox: { support: data.sandbox ?? undefined, checking: false, refresh: catalogRefresh },
      remote: true, isAdmin: false, mcpServers: data.servers, disabled: locked, catalogError: null,
    })
  }, [config, data, stale, change, refresh, fetching, t, locked, modelStandIn])
}

interface LiveControls {
  modelStandIn: ModelStandIn | null
  shortcuts?: MachinePage['shortcuts']
  compact?: (draftId: string) => void
  compactBusy: boolean
  connected: boolean
  delivery: ReturnType<typeof useMachineDelivery>
  state: ChatState
  signals: Signal[]
  turn: number
  canStop: boolean
  canSteer: boolean
  stop: () => Promise<void>
  goToRequest: () => boolean
}

interface EditorProps {
  location: RemoteLocation
  project: string
  list: MachineActivity
  thread?: Pick<MachineThread, 'session' | 'revision'>
  threadReadAt: number
  device: string
  activity: string | null
  onSubmitted: (result: { id: string }) => void
}

export function RemoteComposer(props: EditorProps) {
  const editor = useRemoteComposer(props.location)
  return <RemoteEditor {...props} editor={editor} />
}

export function RemoteEditor({ location, project, list, thread, threadReadAt, device, activity, onSubmitted, live, editor }:
  EditorProps & { live?: LiveControls; editor: ReturnType<typeof useRemoteComposer> }) {
  const { sessionId: id, projectId } = location
  const t = useTranslate()
  const phone = usePhoneLayout()
  const agents = useContext(LinkedAgents)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const { writing, onFocus, onBlur } = useWriting()
  const recall = useRef<Recall>(null)
  const { draft, edit, send, mentions } = editor
  const text = draft?.text ?? ''
  const caret = useRef<number | null>(null)
  // Dictate on the device at the keyboard. In particular, never send a
  // remote project id as a local vocabulary hint.
  const speech = useMessageDictation({ text, setText: editor.setText, textarea: inputRef, caret }, {
    writing, submit: deliver,
    onError: message => pushToast({ kind: 'said', about: 'dictation:' + location.space, text: message }),
  })
  const { dictation, dictating, leave: submit, strip, escape } = speech
  const uploads = useRemoteAttachments()
  const files = draft?.attachments
  const hasFiles = !!files?.length
  const block = dictating || writing || text.length > 0 || hasFiles || !!uploads?.progress
  const form = phone && (live || !id) ? block ? 'block' : 'pill' : null
  useFormGlide(frame, form)
  useComposerSizing(inputRef, text)
  const start = useMachineDraft(location, list, draft)
  const agent = thread?.session.agent ?? start.agent
  const change = (value: string, path?: string, spans?: EntitySpan[]) => {
    recall.current = null
    edit(value, id ? null : draft?.agent ?? (start.loading ? null : agent), path, spans)
  }
  const spans = draft?.spans ?? []
  const entities = entityRanges(text, spans)
  const wireText = toWire(text, entities)
  const capable = list.composer === 1 && (!id || !!thread?.revision)
  const settings = useMachineSettings(location, capable && !start.loading && !start.error ? agent : null, editor, threadReadAt, thread)
  const available = id ? live?.shortcuts?.commands && live.shortcuts : settings.data?.draftCommands
  const commands = available && agent ? {
    linkId: location.linkId, compact: !!live?.shortcuts?.compact, skillsAsCommands: available.skillsAsCommands,
    scope: { action: 'commands' as const, agent, projectId, sessionId: id ?? null,
      worktreeId: id ? null : start.worktreeId, account: id ? null : settings.data?.catalogAccount ?? null },
  } : undefined
  const mention = useRemoteMentions(inputRef, text, spans, change, commands)
  // A reload can beat the launch acknowledgement. Ask only for its receipt.
  // Never send a draft or replace edits made since the original attempt.
  const check = useQuery({ ...receiptQuery(location, draft?.clientMessageId ?? ''),
    enabled: list.receipts === 1 && !!draft?.submitted && !send.isPending })
  const receipt = check.data
  useEffect(() => {
    if (receipt?.receivedIn && editor.acknowledge(receipt.clientMessageId)) onSubmitted({ id: receipt.receivedIn })
  }, [editor, onSubmitted, receipt])
  const busy = start.creating || !!live?.compactBusy || send.isPending || !!live?.delivery.busy || check.isFetching
  const model = useRemoteControls(settings, busy || live?.connected === false, live?.modelStandIn ?? null)
  const queued = thread?.session.status === 'running' || thread?.session.status === 'awaiting_input'
  const label = t(!id ? 'machines.start' : queued ? 'composer.send.queue' : 'machines.send')
  const icon = send.isPending ? <LoaderCircle size={18} className="animate-spin" /> : queued ? <CornerDownLeft size={16} /> : <ArrowUp size={18} strokeWidth={2.5} />
  const placeholder = t('machines.message', { name: device })
  const length = wireText.trim().length
  const tooLong = length > MACHINE_MESSAGE_CHARS
  const tooMany = mentions.length > MAX_MENTIONS_PER_MESSAGE
  const parsed = id && !hasFiles ? parseSlashCommand(wireText) : null
  const native = parsed?.name === 'compact' && !parsed.args
  const unavailable = native && !live?.compact && !busy
  const blocked = unavailable || tooMany || (!length && !hasFiles) || !!uploads?.progress || !!uploads?.issue
    || (hasFiles && (!uploads || !capable || files.length > MAX_ATTACHMENTS_PER_MESSAGE)) || tooLong || busy || live?.connected === false || (!id && (!agent || start.loading || !!start.error || start.missing))
    || settings.blocked || (capable && !id && !settings.launch)

  function deliver(mode: 'send' | 'steer' = 'send') {
    if (!draft || blocked) return
    mention.close()
    recall.current = null
    if (native) {
      live?.compact?.(draft.clientMessageId)
      return
    }
    const message = { clientMessageId: draft.clientMessageId, text: wireText }
    const options = { onSuccess: onSubmitted }
    if (live && id) {
      const revision = settings.data?.revision ?? thread?.revision
      if (mode === 'steer') {
        if (!live.canSteer || !revision) return
        live.delivery.post({ action: 'steer', kind: 'steer', turn: live.turn, revision, ...message }, false)
      } else live.delivery.post({ action: 'send', id, projectId, revision, ...message }, queued)
      onSubmitted({ id })
    } else if (id) send.mutate({ action: 'send', id, projectId, revision: settings.data?.revision, ...message, attachments: files, mentions }, options)
    else if (agent) {
      const first = { agent, ...message }
      const { worktreeId, topicId } = start
      if (settings.launch && (!projectId || worktreeId || topicId || hasFiles || mentions.length)) {
        send.mutate({ action: 'launchIn', projectId, ...first, worktreeId, topicId, ...settings.launch, attachments: files, mentions }, options)
      } else if (projectId && settings.launch) send.mutate({ action: 'launch', projectId, ...first, ...settings.launch }, options)
      else if (projectId && !capable) send.mutate({ action: 'start', projectId, ...first }, options)
    }
  }

  const choose = (value: AgentKind) => {
    if (busy || value === agent) return
    send.reset()
    edit(text, value)
  }
  const place: typeof editor.place = change => {
    if (busy) return
    send.reset()
    editor.place(change)
  }
  const missingPlace = !start.loading && !start.error && start.missing
  const cliUnavailable = !id && !agent && !start.loading && !start.error
  const issue = start.loading ? null : start.error?.message
    ?? (missingPlace ? t('machines.gonePlace', { name: device })
      : cliUnavailable ? t(start.agents.length ? 'machines.goneCli' : 'machines.noCli', { name: device })
      : settings.stale ? t('machines.staleSettings') : settings.error?.message)
    ?? (settings.data && !settings.data.catalog && !settings.data.agentOptions ? t('composer.catalog.unavailable') : null)
  const clearMissing = () => place({
    worktreeId: start.data?.worktrees.some(row => row.id === start.worktreeId) ? start.worktreeId : null,
    topicId: start.data?.topics.some(row => row.id === start.topicId) ? start.topicId : null,
  })
  const retry = start.error || cliUnavailable ? () => void start.retry()
    : missingPlace ? clearMissing : settings.stale ? settings.reset : settings.refresh
  // A native maxLength silently drops the end of a paste. Preserve it for editing.
  const notice = unavailable
    ? <Banner tone="caution">{t(live?.shortcuts?.compact ? 'error.conversation_busy' : 'error.compact_unsupported')}</Banner>
    : tooMany ? <Banner tone="caution">{t('machines.files.mentionLimit', { max: MAX_MENTIONS_PER_MESSAGE })}</Banner>
    : tooLong ? <Banner tone="caution">{t('machines.messageLimit', { max: MACHINE_MESSAGE_CHARS.toLocaleString(locale()) })}</Banner> : issue ? <div className="mt-1 flex items-center justify-between gap-2 pl-1 text-xs text-caution" role="status">
    <span>{issue}</span>
    <Button size="sm" variant="ghost" disabled={settings.fetching || busy} onClick={retry}>
      {t(missingPlace ? 'machines.resetPlace' : !start.error && !cliUnavailable && settings.stale ? 'machines.resetSettings' : 'machines.retry')}
    </Button>
  </div> : !live && send.error ? <Banner tone="caution">{send.error.message}</Banner>
    : draft?.submitted && !busy && !receipt?.receivedIn ? <Banner tone="caution">{t('machines.unconfirmed')}</Banner> : null

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.defaultPrevented) return
    escape(event)
    if (event.defaultPrevented || mention.handle(event)) return
    const field = event.currentTarget
    if (!field.readOnly && (event.key === 'Backspace' || event.key === 'Delete') && field.selectionStart === field.selectionEnd &&
        !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) {
      const range = entityToDelete(entities, field.selectionStart, event.key)
      if (range) {
        event.preventDefault()
        change(text.slice(0, range.start) + text.slice(range.end))
        requestAnimationFrame(() => field.setSelectionRange(range.start, range.start))
        return
      }
    }
    if (live && !phone && !text && answers(event.nativeEvent, 'goToRequest') && live.goToRequest()) {
      event.preventDefault()
      return
    }
    if (live && (event.key === 'ArrowUp' || event.key === 'ArrowDown') && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) {
      const move = recallStep(event.key, { history: messageHistory(live.state.items, live.state.queued),
        recall: recall.current, text, caretStart: field.selectionStart, caretEnd: field.selectionEnd })
      if (move) {
        event.preventDefault()
        recall.current = move.recall
        edit(move.text, null)
        return
      }
    }
    if (returnSends(event)) {
      event.preventDefault()
      submit(live?.canSteer && modPressed(event) && !event.altKey ? 'steer' : 'send')
    }
  }

  const textBox = phone ? (id && !live ? 'px-1.5 py-1 text-base focus-visible:ring-2 focus-visible:ring-accent' : 'composer-text') : 'composer-words'
  const ranges = highlightRanges(text, { mentions, skills: [], commands: mention.commands })
  ranges.push(...entities)
  if (dictation.words) ranges.push({ ...dictation.words, kind: 'dictation' })
  const field = <>
    <ComposerHighlights text={text} ranges={withoutOverlaps(ranges)} textarea={inputRef} className={textBox} />
    <textarea ref={inputRef} data-composer-input="" rows={live || (phone && !id) ? 1 : 2}
      onFocus={event => { if (live) onFocus(); mention.suggest(event.currentTarget) }}
      onBlur={event => { caret.current = event.currentTarget.selectionStart; if (live) onBlur(); mention.close() }} enterKeyHint="enter"
      onPointerDown={() => { caret.current = null }}
      onSelect={event => {
        const node = event.currentTarget
        const at = node.selectionStart
        const outside = at === node.selectionEnd ? caretOutside(entities, at, caret.current) : null
        caret.current = outside ?? at
        if (outside !== null) node.setSelectionRange(outside, outside)
        else mention.suggest(node)
      }} {...mention.aria}
      aria-label={placeholder} aria-invalid={tooLong || undefined} value={text} readOnly={speech.departing !== null || (busy && !live)}
      placeholder={dictating ? t(dictation.live ? 'composer.dictate.placeholder.live' : 'composer.dictate.placeholder.after') : id ? placeholder : t('composer.placeholder.write')}
      className={cx('keyboard-glide relative block w-full field-sizing-content resize-none overflow-y-auto overscroll-contain bg-transparent text-ink outline-none placeholder:text-ink-faint',
        'max-h-[clamp(4rem,var(--sg-app-height,100dvh)_-_21rem,200px)] sideways:max-h-[4.25rem]',
        textBox)}
      onChange={event => {
        change(event.target.value)
        mention.suggest(event.currentTarget)
      }}
      onPaste={event => {
        if (!uploads || !event.clipboardData.files.length) return
        event.preventDefault()
        if (!busy) uploads.add(Array.from(event.clipboardData.files))
      }}
      onKeyDown={onKeyDown} />
  </>
  const insertPrefix = (prefix: ComposerPrefix) => {
    const node = inputRef.current
    if (!node || node.readOnly) return
    const { next, caret } = prefixAtCaret(node, text, prefix)
    change(next)
    requestAnimationFrame(() => {
      if (node.value !== next || !node.isConnected) return
      node.focus({ preventScroll: true })
      node.setSelectionRange(caret, caret)
      mention.suggest(node)
    })
  }
  const departing = busy || speech.departing !== null
  const mic = speech.button(busy, block)
  const insert = (fold: { mic: boolean }) => uploads || mention.canCite || commands
    ? <RemoteInsert sessions={mention.canCite} commands={commands} disabled={departing || live?.connected === false} inputRef={inputRef} onInsert={insertPrefix}
      onDictate={fold.mic && speech.voiceOn && dictation.state === 'idle' && !speech.loadingVoice ? () => speech.start() : undefined} />
    : fold.mic ? mic : null
  const tray = <>{speech.dialog}{mention.picker}{uploads && <RemoteAttachmentTray busy={departing} />}</>
  const button = <TooltipButton type="button" aria-label={label} title={label} disabled={blocked && !dictating} onMouseDown={keepTyping} onClick={() => submit()}
    className={phone ? 'composer-end composer-send ml-auto' : 'composer-round composer-go ml-auto'} data-queue={!phone && queued ? '' : undefined}>
    {phone ? <span>{icon}</span> : <>{queued ? <span>{label}</span> : null}{icon}</>}
  </TooltipButton>

  const micAtEnd = speech.micAtEnd && block ? 'end' : undefined
  const voice = { dictating, mic, strip, departing }
  if (!id) return <RemoteDraft {...{ location, project, device, start, choose, place, model, settings, busy, blocked, inputRef, notice, field, submit, tray, insert,
    voice, frame, micAtEnd, block, escape }} names={list.customAgents} />

  const controls = model && {
    groups: model.groups, summary: model.summary, inputRef, disabled: busy || !!settings.error || live?.connected === false, saving: settings.disabled,
    narrow: phone, pinned: phone ? [] : ['budget'], mcp: model.mcpPanel,
  }
  if (live && thread) {
    const onSteer = live.canSteer && thread.revision ? () => submit('steer') : undefined
    const actions = { running: queued, onStop: live.stop, canStop: live.canStop, canSend: !blocked,
      onSteer, ...voice }
    const settingsProps = controls ?? { groups: [], summary: [], inputRef, narrow: phone, pinned: [], disabled: true }
    const status = lineState(live.signals)
    const indicator = <SessionActivity {...status} turnStartedAt={live.state.turnStartedAt} />
    return <div data-remote-composer="" className={cx('shrink-0 phone:in-data-finding:hidden', !phone && 'keyboard-glide pb-2')}>
      {phone && <div className="mx-auto sg-conversation-width">
        <div data-session-line className="session-line gap-1 pr-2">
          {status.lead?.kind === 'awaiting'
            ? <button className="session-line-state" type="button" onClick={live.goToRequest}>{indicator}</button>
            : agents?.running.length
              ? <button className="session-line-state" type="button" aria-label={t('panel.agents.title')} onClick={() => agents.open()}>{indicator}</button>
              : <span className="session-line-state" role="status">{indicator}</span>}
          {controls && <div data-remote-settings="" className="flex min-w-0 max-w-[52%]">
            <ComposerQuickSettings {...controls} />
          </div>}
          {live.state.context && <ContextMeter context={live.state.context} />}
        </div>
      </div>}
      <form onKeyDown={escape} className={phone ? '@container mx-auto sg-conversation-width' : 'composer-dock'}
        onSubmit={event => { event.preventDefault(); if (event.target === event.currentTarget) submit() }}>
        {notice && <div className="mb-1.5 phone:px-3">{notice}</div>}
        {phone && tray}
        <div ref={frame} data-form={form ?? undefined} data-mic={micAtEnd}
          className={cx('sg-composer-frame relative', phone ? 'composer-phone' : 'composer-frame')}>
          {phone && <i aria-hidden className="composer-ground" />}
          {!phone && tray}
          <div className={phone ? 'composer-field' : 'relative'}>{field}</div>
          {phone ? <ComposerBar {...actions} insert={insert({ mic: false })} settings={null} block={block} turn={live.turn} talk={null} />
            : <ComposerLine {...actions} insert={insert} voice={null} plain={false} settings={settingsProps} context={live.state.context} />}
        </div>
      </form>
      {!phone && <div className="composer-dock keyboard-fold"><div className="status-row"><StateSentence agent={thread.session.agent} warm={null} /></div></div>}
    </div>
  }
  return <div data-remote-composer="" className="composer-dock shrink-0 pb-3 phone:w-full phone:px-3 phone:pb-[max(0.75rem,var(--sg-safe-bottom))]">
    {notice}
    <div className="composer-frame @container phone:rounded-xl phone:border phone:border-line-strong phone:bg-surface phone:p-2">
      {tray}
      <div className="relative">{field}</div>
      <div className="flex min-w-0 items-center gap-x-1.5 gap-y-1 px-1 @max-[38rem]:flex-wrap">
        {insert({ mic: false })}{mic}{strip}
        {capable && !dictating ? <div data-remote-settings="" className="flex min-w-0 max-w-full items-center gap-1 @max-[38rem]:flex-1 @max-[28rem]:flex-wrap">
          {controls ? <>
            <ComposerQuickSettings {...controls} />
            {!phone ? <><ComposerSettingsButton {...controls} /><PinnedSettings {...controls} disabled={controls.disabled || controls.saving} /></> : null}
          </> : null}
          {settings.saving || (!controls && settings.fetching) ? <LoaderCircle size={14} className="shrink-0 animate-spin text-ink-soft"
            aria-label={t(settings.saving ? 'machines.saveSettings' : 'machines.readSettings')} /> : null}
        </div> : null}
        <span className={cx('flex min-w-16 flex-1 items-center gap-1.5 text-xs text-ink-soft', capable ? '@max-[38rem]:hidden' : '@max-[20rem]:hidden')}>
          <Monitor aria-hidden size={14} className="shrink-0" /><span className="truncate" title={device}>{device}</span>
        </span>
        {button}
      </div>
    </div>
    {activity ? <p className="mt-1 truncate px-1 text-xs text-ink-soft phone:hidden">{activity}</p> : null}
  </div>
}
