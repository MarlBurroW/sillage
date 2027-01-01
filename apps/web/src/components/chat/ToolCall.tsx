import { formatBytes, formatDuration } from '../../lib/format'
import { Logo } from '../Logo'
import { toolEdits } from '../../lib/tool-edits'
import { toolWebInput } from '../../lib/tool-web-input'
import { callLook, toolStyle, type ToolStyle } from '../../lib/tool-style'
import { toolLabel, toolOrigin, toolPreview, toolIntent, toolSummary, toolQualifiers, sequenceIntents, isAgentBrowser, INTENT_LABELS } from '../../lib/tool-presentation'
import {
  Bot,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  CircleSlash,
  CornerDownRight,
  FileText,
  FolderSearch,
  Globe,
  Image,
  ListChecks,
  Lightbulb,
  ListTodo,
  Loader,
  Monitor,
  Pencil,
  Search,
  SquareTerminal,
  Wrench,
} from 'lucide-react'
import { memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { isSpawnTool, type ADVISOR_TOOL, type CanonicalToolName, type ToolOutputDto } from '@sillage/protocol'
import type { ToolItem } from '../../lib/chat-fold'
import { GlanceContext } from '../../lib/glance'
import { languageFromPath } from '../../lib/highlight'
import { useTranslate } from '../../lib/i18n'
import { showBrowser, showSubAgent } from '../../lib/panel'
import { useEventBody, useToolOutput } from '../../lib/tool-output'
import { ThreadScrollContext, useFollowing } from '../../lib/use-thread-scroll'
import { usePhoneLayout } from '../../lib/viewport'
import { WELL } from '../tools/parts'
import { OpenLinkedAgent } from '../../lib/machine-agents'
import { useLinkedThread } from '../../lib/thread-host'
import { readableView } from '../tools/registry'
import { ToolCounts } from '../tools/ToolCounts'
import { WorkflowStrip } from './WorkflowStrip'
import { ClampedBlock, CutText, IconButton, cx, Segmented } from '../ui'
import { HighlightedCode } from './HighlightedCode'
import { ScheduleApprovalStrip } from './ScheduleApprovalStrip'
import { ActionProposalStrip } from './ActionProposalStrip'
import { isSillageTool } from '../../lib/sillage-tools'
import { proposesCheck } from '../../lib/tool-rows'

/**
 * Render tool calls and collapsed sequences. Share a module because expanded groups render calls;
 * separating them would create needless import cycles.
 */

/** Tool icons; detailed rendering uses the tools view registry. */
const TOOL_ICONS: Record<string, ReactNode> = {
  Bash: <SquareTerminal size={14} />,
  Read: <FileText size={14} />,
  ViewImage: <Image size={14} />,
  Write: <Pencil size={14} />,
  Edit: <Pencil size={14} />,
  ApplyPatch: <Pencil size={14} />,
  NotebookEdit: <Pencil size={14} />,
  LS: <FolderSearch size={14} />,
  Glob: <FolderSearch size={14} />,
  Grep: <Search size={14} />,
  WebFetch: <Globe size={14} />,
  WebSearch: <Globe size={14} />,
  TodoWrite: <ListTodo size={14} />,
  Task: <Bot size={14} />,
  Agent: <Bot size={14} />,
  ExitPlanMode: <ListChecks size={14} />,
  advisor: <Lightbulb size={14} />,
} satisfies Partial<Record<CanonicalToolName | typeof ADVISOR_TOOL, ReactNode>>

/**
 * Call outcome icon. Interrupted is not failure: the CLI stopped before returning. Treating it as
 * an error would prompt investigation of a nonexistent cause.
 */
export function ToolStatusIcon({ status }: { status: ToolItem['status'] }) {
  const size = usePhoneLayout() ? 13 : 14
  if (status === 'running') return <Loader size={size} className="shrink-0 animate-spin text-accent" />
  if (status === 'failed') return <CircleAlert size={size} className="shrink-0 text-critical" />
  if (status === 'interrupted') return <CircleSlash size={size} className="shrink-0 text-ink-faint" />
  return <CircleCheck size={size} className="shrink-0 text-positive" />
}

/** File language declared by the call, when available. */
function languageOfInput(input: unknown): string {
  if (typeof input !== 'object' || input === null) return ''
  const fields = input as Record<string, unknown>
  const path = fields.file_path ?? fields.path
  return typeof path === 'string' ? languageFromPath(path) : ''
}

/**
 * Tool payload and applicable language. Outputs may be JSON or plain file/command text;
 * JSON-highlighting command output harms readability. Fallback applies only to strings whose source
 * file is declared.
 */
function asPayload(value: unknown, fallback = ''): { content: string; language: string } {
  if (value === null || value === undefined) return { content: '', language: '' }
  if (typeof value === 'string') return { content: value, language: fallback }
  return { content: JSON.stringify(value, null, 2), language: 'json' }
}

/**
 * Output to display: log output or loaded full body. Undefined until the query returns, distinct
 * from genuinely empty output in OutputSlot.
 */
function outputOf(tool: ToolItem, full: ToolOutputDto | undefined): unknown {
  if (tool.outputBytes === null) return tool.output
  return full ? full.output : undefined
}

/** Output, loading state, or loading failure. */
function OutputSlot({
  ready,
  error,
  output,
  language,
}: {
  ready: boolean
  error: Error | null
  output: unknown
  language?: string
}) {
  const t = useTranslate()

  if (error) {
    return (
      <p className="text-[0.6875rem] sg-notice sg-notice-critical sg-notice-message">{error.message || t('toolcall.output.error')}</p>
    )
  }

  if (!ready) {
    return (
      <p className="flex items-center gap-1.5 text-[0.6875rem] text-ink-faint">
        <Loader size={11} className="animate-spin roomy:size-3" />
        {t('toolcall.output.loading')}
      </p>
    )
  }

  return <Payload label={t('toolcall.payload.output')} {...asPayload(output, language)} />
}

export const ToolCall = memo(function ToolCall({
  tool,
  conversationId,
  variant,
  onOpenChange,
}: {
  tool: ToolItem & { position?: number }
  conversationId: string
  variant?: ToolStyle
  onOpenChange?: (id: string, open: boolean) => void
}) {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [raw, setRaw] = useState(false)
  const edits = useMemo(() => toolEdits(tool), [tool])
  const summary = toolSummary(tool, edits)
  const qualifiers = toolQualifiers(tool)
  const counts = tool.status === 'failed' || tool.status === 'interrupted' ? null : edits?.counts
  const countLabel = counts ? t(edits?.scope === 'written'
    ? tool.status === 'running' ? 'tool.write.countsPlanned' : 'tool.write.counts'
    : tool.status === 'running' ? 'tool.edit.countsPlanned' : edits?.scope === 'replacement' ? 'tool.edit.countsReplacement' : edits?.scope === 'fragment' ? 'tool.edit.countsFragment' : 'tool.edit.counts', counts) : ''
  const preferredStyle = toolStyle.use()
  const style = callLook(variant ?? preferredStyle)
  const origin = toolOrigin(tool.name, tool.presentation)
  const label = toolLabel(tool.name, tool.presentation)
  const statusLabel = t(tool.status === 'running' ? 'toolStyle.pending' : tool.status === 'done' ? 'toolStyle.done' : tool.status === 'failed' ? 'toolStyle.failed' : 'toolStyle.stopped')
  const phone = usePhoneLayout()
  /** Where else to look at what it does: the thread of a sub-agent, the page its browser is on. */
  const linked = useLinkedThread()
  const openLinked = useContext(OpenLinkedAgent)
  const { position } = tool
  const agent = !isSpawnTool(tool.name) ? null : !linked ? () => showSubAgent(tool.id)
    : openLinked && position !== undefined ? () => openLinked({ id: tool.id, position }) : null
  const elsewhere = agent ? { label: t('toolcall.subagent.view'), icon: Bot, open: agent }
    : !linked && isAgentBrowser(origin) ? { label: t('toolcall.browser.view'), icon: Monitor, open: () => showBrowser() } : null

  return (
    <div
      className={cx(
        `sg-tool sg-tools-${style} sg-tool-${origin.kind} sg-tool-${tool.status} text-sm`,
        'border-line',
      )}
      data-tool-id={tool.id}
      data-thread-anchor={`tool-${tool.id}`}
      data-keyed={!phone && elsewhere ? '' : undefined}
    >
      <button
        type="button"
        title={phone ? [label, statusLabel, summary?.text, ...qualifiers.map((qualifier) => qualifier.text)].filter(Boolean).join(' — ') : undefined}
        onClick={() => { setOpen(!open); onOpenChange?.(tool.id, !open) }}
        aria-expanded={open}
        className="sg-tool-heading flex w-full items-center gap-2 text-left"
      >
        <ChevronRight
          size={14}
          className={cx('shrink-0 text-ink-faint transition-transform', open && 'rotate-90')}
        />
        {origin.kind === 'sillage' ? <Logo size={16} className="shrink-0 text-accent" /> : origin.kind === 'mcp' ? <span className="sg-mcp-mark">MCP</span> : <span className="sg-native-icon shrink-0 text-ink-faint">{TOOL_ICONS[tool.name] ?? <Wrench size={14} />}</span>}
        <span className="sg-tool-label min-w-0 truncate font-medium">{label}</span>
        {origin.kind === 'mcp' ? <span className="sg-tool-server" title={origin.server}>{origin.server}</span> : null}
        {summary && !phone ? <CutText text={summary.text} className={cx('min-w-0 flex-1 text-xs text-ink-faint', summary.mono && 'font-mono')} /> : summary ? (
          <span
            className={cx('min-w-0 flex-1 truncate text-xs text-ink-faint', summary.mono && 'font-mono')}
            title={summary.text}
          >
            {summary.text}
          </span>
        ) : (
          <span className="flex-1" />
        )}

        {qualifiers.map((qualifier) => (
          <span key={qualifier.text} className="sg-tool-qualifier" title={qualifier.hint}>{qualifier.text}</span>
        ))}
        {counts ? <ToolCounts added={counts.added} removed={edits?.scope === 'written' ? null : counts.removed} label={countLabel} /> : null}
        <span className={cx('sg-tool-state shrink-0', tool.status === 'failed' && 'sg-tool-failure')} role="img" aria-label={statusLabel}>
          <ToolStatusIcon status={tool.status} />
          {tool.status === 'failed' ? <span>{statusLabel}</span> : null}
        </span>
        {tool.durationMs !== null ? (
          <span className="sg-tool-time shrink-0 text-[0.6875rem] text-ink-faint">
            {formatDuration(tool.durationMs)}
          </span>
        ) : null}
      </button>
      {elsewhere && !phone ? <IconButton size="sm" label={elsewhere.label} className="sg-tool-key" onClick={elsewhere.open}><elsewhere.icon size={14} /></IconButton> : null}

      {style === 'cards' && !open ? <div className="sg-tool-preview" title={toolPreview(tool)}>{toolPreview(tool)}</div> : null}
      {open ? (
        <ToolDetail tool={tool} conversationId={conversationId} raw={raw} setRaw={setRaw} />
      ) : null}

      {/* Subagent threads live in the panel: this shortcut avoids finding them manually in a list. */}
      {phone && agent ? (
        <button
          type="button"
          onClick={agent}
          className={cx(
            'flex w-full items-center gap-1.5 border-t border-line px-2.5 py-1.5',
            'text-left text-[0.6875rem] text-ink-faint hover:text-accent',
          )}
        >
          <CornerDownRight size={11} className="shrink-0" />
          {t('toolcall.subagent.view')}
        </button>
      ) : null}

      {/* The agent's browser acts on a page only the live view shows: one click to watch it.
          The user's own browser has no live view: its pages are on their screen. */}
      {!linked && phone && isAgentBrowser(origin) ? (
        <button
          type="button"
          onClick={() => showBrowser()}
          className={cx(
            'flex w-full items-center gap-1.5 border-t border-line px-2.5 py-1.5',
            'text-left text-[0.6875rem] text-ink-faint hover:text-accent',
          )}
        >
          <Globe size={11} className="shrink-0" />
          {t('toolcall.browser.view')}
        </button>
      ) : null}

      {!linked && tool.name === 'Workflow' ? <WorkflowStrip toolCallId={tool.id} /> : null}

      {/* An edit that leaves the script alone has nothing to approve. */}
      {!linked && tool.status === 'done' && (isSillageTool(tool.name, 'schedule_task') || proposesCheck(tool)) ? <ScheduleApprovalStrip tool={tool} /> : null}
      {!linked && tool.status === 'done' && isSillageTool(tool.name, 'register_action') ? <ActionProposalStrip tool={tool} conversationId={conversationId} /> : null}
    </div>
  )
})

/** What a folded sequence changed in all, or null when a change of it cannot be counted: a partial total would lie. */
function sequenceCounts(tools: ToolItem[]): { added: number; removed: number } | null {
  const sum = { added: 0, removed: 0 }
  let edited = false
  for (const tool of tools) {
    if (tool.status === 'failed' || tool.status === 'interrupted') continue
    const edits = toolEdits(tool)
    if (!edits) continue
    if (!edits.counts) return null
    edited = true
    sum.added += edits.counts.added
    sum.removed += edits.counts.removed
  }
  return edited ? sum : null
}

/** Mount only while expanded, so closing releases large query data and aborts pending requests. */
function ToolDetail({ tool, conversationId, raw, setRaw }: {
  tool: ToolItem; conversationId: string; raw: boolean; setRaw: (raw: boolean) => void
}) {
  const t = useTranslate()
  const inputBody = useEventBody(conversationId, tool.inputRef)
  const outputBody = useEventBody(conversationId, tool.outputRef)
  const legacy = useToolOutput(conversationId, tool.id, tool.outputBytes !== null && !tool.outputRef)
  const inputReady = !tool.inputRef || inputBody.data !== undefined
  const outputReady = tool.outputRef ? outputBody.data !== undefined : tool.outputBytes === null || legacy.data !== undefined
  const storedInput = tool.inputRef ? inputBody.data?.value : tool.input
  const output = tool.outputRef ? outputBody.data?.value : outputOf(tool, legacy.data)
  const input = toolWebInput({ ...tool, input: storedInput, output })
  const ready = inputReady && outputReady
  const linked = useLinkedThread()
  const readable = ready ? readableView({ ...tool, input, output }, linked) : null
  const phone = usePhoneLayout()
  const named = toolLabel(tool.name, tool.presentation) === tool.name
  return <div className="sg-tool-detail flex flex-col gap-2 border-t border-line px-2.5 py-2">
    {/* The line says it already, unless a wording of its own took the name's place. */}
    {phone || named ? null : <span className="break-all text-xs text-ink-faint">{t('toolStyle.rawName', { name: tool.name })}</span>}
    {inputBody.error ? <p className="text-xs sg-notice sg-notice-critical sg-notice-message" role="alert">{inputBody.error.message || t('journal.content.error')}</p> : null}
    {!inputReady && !inputBody.error ? <p className="text-xs text-ink-faint">{t('journal.content.loading')}</p> : null}
    {readable && !phone ? <Segmented label={t('toolcall.view')} low className="sg-tool-views" value={raw ? 'raw' : 'readable'} onChange={(value) => setRaw(value === 'raw')}
      options={[{ value: 'readable', label: t('toolcall.view.readable') }, { value: 'raw', label: t('toolcall.view.raw') }]} /> : null}
    {readable && !raw ? readable : <>
      {inputReady ? <Payload label={t('toolcall.payload.input')} {...asPayload(input)} /> : null}
      {tool.status !== 'running' ? <OutputSlot ready={outputReady} error={outputBody.error ?? legacy.error} output={output} language={languageOfInput(input)} /> : null}
    </>}
    {inputBody.data?.truncated || outputBody.data?.truncated ? <p className="text-xs text-ink-soft">{t('machines.toolPreview')}</p> : null}
    {/* Storage retention kept only the beginning: say so, or the cut reads as the tool's own output. */}
    {tool.outputLightened ? <p className="text-xs text-ink-faint">{t('toolcall.lightened', { size: formatBytes(tool.outputLightened) })}</p> : null}
    {/* On a phone what the call did comes first, and how the CLI wrote it waits under it. */}
    {phone ? <div className="-my-2 flex min-h-11 items-center gap-3 type-13 text-ink-faint">
      <span className="min-w-0 flex-1 truncate font-mono">{tool.name}</span>
      {readable ? <button type="button" aria-pressed={raw} onClick={() => setRaw(!raw)} className="min-h-11 shrink-0 px-2 text-ink-soft">
        {t(raw ? 'toolcall.view.readable' : 'toolcall.view.raw')}
      </button> : null}
    </div> : null}
  </div>
}

function Payload({
  label,
  content,
  language,
}: {
  label: string
  content: string
  language: string
}) {
  const t = useTranslate()
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[0.6875rem] font-medium tracking-wide text-ink-faint uppercase roomy:font-normal roomy:tracking-normal roomy:normal-case">
        {label}
      </span>
      {content ? (
        <ClampedBlock max="20rem" title={label} className={WELL}>
          <HighlightedCode code={content} language={language} wrap className="overflow-visible!" />
        </ClampedBlock>
      ) : (
        <p className={cx(WELL, 'text-ink-faint')}>
          {t('toolcall.payload.empty')}
        </p>
      )}
    </div>
  )
}

/** Beyond this length tool names overflow the row. */
const NAMES_SHOWN = 3

function summarizeNames(tools: ToolItem[]): string {
  const names = [...new Set(tools.map((tool) => toolLabel(tool.name, tool.presentation)))]
  const shown = names.slice(0, NAMES_SHOWN).join(', ')
  return names.length > NAMES_SHOWN ? `${shown}, +${names.length - NAMES_SHOWN}` : shown
}

/** Calls listed of a sequence only glanced at, its last ones: as many as a tall window has room for. */
const GLANCE_CALLS = 30

/**
 * Collapsed sequence of completed calls. Count failures in the heading so collapse never hides
 * errors. Compare array contents rather than identity: buildRows creates new grouping arrays each
 * delta batch, causing reference-based memoization to miss and redraw every group sixteen times per
 * second.
 *
 * A quiet group (concentration mode, Minimal style) is one line from its first call and opens only
 * when the reader asks, or while thread search needs every call on the page (`reveal`). It never
 * folds or unfolds by itself, so the reader's position needs no protecting.
 */
export const ToolCallGroup = memo(function ToolCallGroup({
  tools, conversationId, complete = true, mayCollapse = true, variant, quiet = false, reveal = false,
}: {
  tools: ToolItem[]
  conversationId: string
  quiet?: boolean
  reveal?: boolean
  complete?: boolean
  mayCollapse?: boolean
  variant?: ToolStyle
}) {
  const t = useTranslate()
  const preferredStyle = toolStyle.use()
  const style = variant ?? preferredStyle
  const sober = style === 'sober'
  const look = callLook(style)
  const calm = quiet || sober
  const eligible = complete && tools.length >= 2
  // One already complete as it appears, such as in earlier activity being loaded, changes nothing by being folded.
  const [collapsed, setCollapsed] = useState(eligible && mayCollapse)
  const following = useFollowing(useContext(ThreadScrollContext), eligible && !collapsed)
  const [manual, setManual] = useState(false)
  const [pinnedIntent, setPinnedIntent] = useState(false)
  const [opened, setOpened] = useState<Set<string>>(() => new Set())
  const onOpenChange = useCallback((id: string, open: boolean) => {
    setOpened((previous) => {
      const next = new Set(previous)
      if (open) next.add(id)
      else next.delete(id)
      return next
    })
  }, [])
  // The reader stays in control: opening a call or reading further up holds the fold back.
  // A group that completes while followed folds at once. One that completed while the reader was
  // elsewhere folds only once off screen: folding every pending group when a fast scroll reaches
  // the bottom shrank the thread under the reader mid-inertia, and the thread flickered.
  const node = useRef<HTMLDivElement>(null)
  const settled = useRef(eligible)
  const [offscreen, setOffscreen] = useState(false)
  useEffect(() => {
    const element = node.current
    if (!element || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(([entry]) => { if (entry) setOffscreen(!entry.isIntersecting) })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    const fresh = eligible && !settled.current
    settled.current = eligible
    if (eligible && mayCollapse && following && (fresh || offscreen) && !manual && !pinnedIntent && opened.size === 0) setCollapsed(true)
  }, [eligible, mayCollapse, following, offscreen, manual, pinnedIntent, opened.size])
  const [quietExpanded, setQuietExpanded] = useState(false)
  const folded = calm ? !reveal && !quietExpanded : eligible && collapsed
  const header = calm || folded || manual
  const glanced = useContext(GlanceContext) !== null
  const listed = glanced ? tools.slice(-GLANCE_CALLS) : tools
  const failed = tools.filter((tool) => tool.status === 'failed').length
  const interrupted = tools.filter((tool) => tool.status === 'interrupted').length
  const total = tools.reduce((sum, tool) => sum + (tool.durationMs ?? 0), 0)
  const sillage = tools.filter((tool) => toolOrigin(tool.name, tool.presentation).kind === 'sillage').length
  const external = tools.filter((tool) => toolOrigin(tool.name, tool.presentation).kind === 'mcp').length
  const phone = usePhoneLayout()
  const counts = useMemo(() => phone && header && !sober ? sequenceCounts(tools) : null, [phone, header, sober, tools])
  const servers = [...new Set(tools.map((tool) => toolOrigin(tool.name, tool.presentation)).filter((origin) => origin.kind === 'mcp').map((origin) => origin.server))].join(', ')

  // Minimal says how much was done and what kind of work, nothing to decode. Failures stay in the
  // tooltip: the agent says in its reply what went wrong, and a red count on a line its readers
  // never open would worry them without telling them anything.
  const soberLine = sober ? {
    count: t(tools.length > 1 ? 'toolStyle.sober.count.other' : 'toolStyle.sober.count.one', { count: tools.length }),
    intents: sequenceIntents(tools),
    failures: failed > 0 ? t(failed > 1 ? 'toolcall.group.failed.other' : 'toolcall.group.failed.one', { count: failed }) : '',
  } : null

  return <div ref={node} className={`sg-tool-sequence sg-tools-${style}`} data-thread-anchor={`tools-${(folded ? tools : listed)[0]?.id}`} data-tool-sequence data-folded={folded}>
    {soberLine ? <button type="button" className="sg-tool-group-heading" aria-expanded={!folded}
      title={[soberLine.count, soberLine.intents, soberLine.failures].filter(Boolean).join(' · ')} onClick={() => setQuietExpanded(folded)}>
      <ChevronRight size={14} className={cx('shrink-0', !folded && 'rotate-90')} />
      <span className="shrink-0">{soberLine.count}</span>
      <span className="min-w-0 flex-1 truncate">{soberLine.intents}</span>
    </button> : header ? <button type="button" className="sg-tool-group-heading" aria-expanded={!folded}
      onClick={() => { if (calm) setQuietExpanded(folded); else { setManual(true); setCollapsed(!folded) } }}>
      <ChevronRight size={14} className={cx('shrink-0 text-ink-faint', !folded && 'rotate-90')} />
      <span className="shrink-0 font-medium">{t(tools.length > 1 ? 'toolcall.group.count.other' : 'toolcall.group.count.one', { count: tools.length })}</span>
      <span className="min-w-0 flex-1 truncate text-xs text-ink-faint" title={phone ? summarizeNames(tools) : undefined}>{summarizeNames(tools)}</span>
      {sillage && !quiet ? <span className="sg-origin-badge text-accent" title={t('toolStyle.origin.sillage', { count: sillage })}><Logo size={16} />{sillage}</span> : null}
      {external && !quiet ? <span className="sg-origin-badge" title={servers} aria-label={`${t('toolStyle.origin.mcp', { count: external })}: ${servers}`}><span className="sg-mcp-mark">MCP</span>{external}</span> : null}
      {failed > 0 ? <span className="shrink-0 text-xs text-critical">{t(failed > 1 ? 'toolcall.group.failed.other' : 'toolcall.group.failed.one', { count: failed })}</span> : null}
      {interrupted > 0 ? <span className="shrink-0 text-xs text-ink-faint" title={t('toolStyle.interrupted', { count: interrupted })}><CircleSlash size={13} className="roomy:size-3.5" />{interrupted}</span> : null}
      {counts ? <ToolCounts {...counts} label={t('tool.edit.counts', counts)} /> : null}
      {total > 0 && !quiet ? <span className="sg-tool-duration text-[0.6875rem] text-ink-faint">{formatDuration(total)}</span> : null}
    </button> : null}
    {!folded ? <div className="sg-tool-list">
      {look === 'intent' ? intentSections(listed).map((section) => <IntentSection key={section[0]!.id} label={t(INTENT_LABELS[toolIntent(section[0]!)])} count={section.length} onInteract={() => setPinnedIntent(true)}>
        {section.map((tool) => <ToolCall key={tool.id} tool={tool} conversationId={conversationId} variant={look} onOpenChange={onOpenChange} />)}
      </IntentSection>) : listed.map((tool) => <ToolCall key={tool.id} tool={tool} conversationId={conversationId} variant={look} onOpenChange={onOpenChange} />)}
    </div> : null}
  </div>
}, (previous, next) => previous.conversationId === next.conversationId && previous.complete === next.complete && previous.quiet === next.quiet && previous.reveal === next.reveal && previous.mayCollapse === next.mayCollapse && previous.variant === next.variant && previous.tools.length === next.tools.length && previous.tools.every((tool, index) => tool === next.tools[index]))

/** Des catégories locales, sans générer de titres ni prétendre connaître l’intention du modèle. */
function intentSections(tools: ToolItem[]): ToolItem[][] {
  const sections: ToolItem[][] = []
  for (const tool of tools) {
    const last = sections.at(-1)
    if (last && toolIntent(last[0]!) === toolIntent(tool)) last.push(tool)
    else sections.push([tool])
  }
  return sections
}
function IntentSection({ label, count, onInteract, children }: { label: string; count: number; onInteract: () => void; children: ReactNode }) {
  const [open, setOpen] = useState(true)
  return <div>
    <button type="button" className="sg-tool-intent flex w-full items-center gap-2 text-left" aria-expanded={open} onClick={() => { onInteract(); setOpen(!open) }}>
      <ChevronRight size={12} className={cx(open && 'rotate-90')} /><span className="flex-1">{label}</span><span className="text-ink-faint">{count}</span>
    </button>
    <div hidden={!open} className={open ? 'sg-tool-list' : undefined}>{children}</div>
  </div>
}
