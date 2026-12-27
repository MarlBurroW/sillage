import { useConcentration } from '../../lib/concentration'
import { TooltipButton } from '../ui/Tooltip'
import { ArrowUp, AudioLines, CornerDownLeft, FastForward, Loader2, Mic, Paperclip, Square } from 'lucide-react'
import {
  cloneElement,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react'
import {
  DEFAULT_COMPOSER_LAYOUT,
  sessionMentionAt,
  sessionReference,
  sessionReferenceRanges,
  type ConversationDto,
  MAX_ATTACHMENTS_PER_MESSAGE,
  NATIVE_SLASH_COMMANDS,
  parseSlashCommand,
  type AcpOption,
  type AgentConfig,
  type AgentInfoDto,
  type AttachmentDto,
  type AgentSkillDto,
  type CardLinkDto,
  type ConversationStatus,
  type McpServerStatus,
  type SlashCommandDto,
} from '@sillage/protocol'
import type { ContextState } from '../../lib/chat-fold'
import { messageAttempt, missingAttachments, readDraft, saveDraft } from '../../lib/composer-drafts'
import { useComposerDrops, useComposerPrefill, useComposerReferences } from '../../lib/composer-ref'
import { formatCitations, useComposerCitations, type CodeCitation } from '../../lib/code-citations'
import { useOpenPanelFile } from '../../lib/editor-focus'
import { CitationTray } from './CitationTray'
import { ContextMeter } from './ContextMeter'
import { ComposerInsert, useComposerPlaceholder, type ComposerPrefix } from './ComposerInsert'
import { discardAttachment, uploadAttachment } from '../../lib/attachments'
import { useCards, useCardSuggestions } from '../../lib/cards'
import { mentionPath, useFileSuggestions, type FileMatchDto } from '../../lib/files'
import { fillSlot, openSlot } from '../../lib/dictation-slot'
import { useTranslate } from '../../lib/i18n'
import { MOD } from '../../lib/shortcuts'
import { useReachable } from '../../lib/use-reachable'
import { keepTyping, returnSends, usePhoneLayout } from '../../lib/viewport'
import { useUpdateComposerLayout, useUserSettings } from '../../lib/user-settings'
import { matchAgents, matchCommands, matchSkills, type PickerEntry } from '../../lib/composer-tokens'
import { cx } from '../ui'
import { useConnect, useTalk } from '../voice/use-talk'
import { useFeatures } from '../../lib/features'
import { useAgentCapabilities } from '../../lib/agents'
import { AttachmentTray } from './AttachmentTray'
import { DictationStrip } from './DictationStrip'
import { useAgentSettings } from './agent-settings'
import { useComposerDictation } from './use-composer-dictation'
import { TokenPicker } from './TokenPicker'
import { ComposerQuickSettings, ComposerSettingsButton, FixedSettings } from './ComposerSettings'
import { SaveAgentDefault } from './AgentDefaultControls'
import { toolButtonClass } from './composer-buttons'
import { SkillsControl } from './SkillsControl'
import { CardPicker } from './CardPicker'
import { MentionPicker } from './MentionPicker'
import { SessionPicker } from './SessionPicker'
import { SessionPreviewAt } from './SessionReference'
import { CardPreview } from '../board/CardRefPreview'
import { matchSessions, useSessionReferences } from '../../lib/session-references'
import { tourAnchor } from '../tour/anchors'
import { ComposerHighlights } from './ComposerHighlights'
import { highlightRanges, mentionsIn, withoutOverlaps } from '../../lib/composer-highlights'
import {
  caretOutside, entityAtCaret, entityLabel, entityRanges, entityToDelete, remapSpans, toDisplay, toWire,
  type EntityRange, type EntityReference, type EntitySpan, type KnownEntities,
} from '../../lib/composer-references'
import { recallStep, type Recall } from '../../lib/composer-history'
import { ComposerBar, useFormGlide, useWriting } from '../phone/ComposerBar'

/** Below this toolbar width, use the phone composer layout. */
const NARROW_BAR_PX = 480
/** Toolbar gap-1 spacing used to measure pinned settings. */
const BAR_GAP_PX = 4
/** An added agent whose layout nobody changed. One array, because the toolbar is measured again when its pins change. */
const NO_PINS: string[] = []

interface MentionToken {
  query: string
  /** Position of the @ itself for replacing the whole token on selection. */
  start: number
  end: number
}

/**
 * Mention containing the cursor, or null. Require @ at a word start or email addresses and pasted
 * identifiers would open file suggestions mid-word.
 */
function mentionAt(value: string, caret: number): MentionToken | null {
  const match = /(?:^|\s)@([^\s@]*)$/.exec(value.slice(0, caret))
  if (!match) return null
  const query = match[1] ?? ''
  return { query, start: caret - query.length - 1, end: caret }
}

/**
 * Card # mention being typed, or null. Same word-start rule as @ so hex colors and pasted URL
 * fragments do not open cards mid-word. Accept nonnumeric queries too because the server searches
 * titles.
 */
function cardAt(value: string, caret: number): MentionToken | null {
  const match = /(?:^|\s)#([^\s#]*)$/.exec(value.slice(0, caret))
  if (!match) return null
  const query = match[1] ?? ''
  return { query, start: caret - query.length - 1, end: caret }
}

/** Slash command or dollar skill currently surrounding the cursor. */
interface SigilToken {
  sigil: '/' | '$'
  query: string
  /** Prefix position for replacing the whole token on selection. */
  start: number
  end: number
}

/**
 * Token containing the cursor, or null. Prefixes have different scopes: commands occupy the whole
 * message and match only at the field start so path slashes do not open suggestions. Skills occur
 * within sentences like mentions and match any word start.
 */
function sigilAt(value: string, caret: number): SigilToken | null {
  const before = value.slice(0, caret)

  const command = /^\/([a-zA-Z0-9_:-]*)$/.exec(before)
  if (command) return { sigil: '/', query: command[1] ?? '', start: 0, end: caret }

  const skill = /(?:^|\s)\$([a-zA-Z0-9_:-]*)$/.exec(before)
  if (skill) {
    const query = skill[1] ?? ''
    return { sigil: '$', query, start: caret - query.length - 1, end: caret }
  }
  return null
}

/** Fallback filename for nameless pasted files. */
function defaultPastedName(mimeType: string): string {
  const extension = mimeType.split('/')[1]?.split('+')[0] ?? 'bin'
  return `collage.${extension}`
}

/**
 * Pastes beyond either bound become a text attachment: three hundred lines of logs in the field
 * bury what the user writes around them. The agent still receives every line, as a file it reads.
 */
const PASTE_AS_FILE_LINES = 40
const PASTE_AS_FILE_CHARS = 4000

/** As in the thread: a pointer passing over a card or session label does not open its preview. */
const ENTITY_HOVER_DELAY_MS = 250

/**
 * Font, padding and line height shared by the textarea and its highlight layer, which must wrap
 * identically. Every field grows on touch screens (`index.css`): the layer has to be told.
 */
const TEXT_BOX = 'px-2 py-2 text-[0.9375rem] leading-relaxed pointer-coarse:text-[1rem]'

interface ComposerProps {
  config: AgentConfig
  status: ConversationStatus
  disabled: boolean
  /** See `useAgentSettings`: the draft turns it off until its CLI is known to be usable. */
  probeModels?: boolean
  /** Session MCP inventory identifying what is actually loaded. */
  mcpInventory: McpServerStatus[]
  /**
   * Running CLI configuration, null before startup. Differences from config are selected settings
   * awaiting restart.
   */
  appliedConfig?: AgentConfig | null
  /** See `useAgentSettings`: what the session of an added agent offers. */
  agentOptions?: AcpOption[]
  /**
   * Slash commands recognized by the session CLI, empty until published. Keep suggestions closed
   * then rather than announcing an empty list.
   */
  commands: SlashCommandDto[]
  /**
   * Dollar skills published by the CLI, empty when unsupported. Only Codex publishes these; Claude
   * includes skills among commands.
   */
  skills: AgentSkillDto[]
  /**
   * Sub-agents offered under `@`, for CLIs that read `@name` as a request to delegate (OpenCode).
   * Absent elsewhere: the text would reach the CLI as a plain word.
   */
  agents?: AgentInfoDto[]
  onSend(
    text: string,
    attachmentIds: string[],
    mentions: string[],
    skills: string[],
    clientMessageId: string,
  ): Promise<void>
  /**
   * Execute commands handled by Sillage rather than sending text to the CLI
   * (`NATIVE_SLASH_COMMANDS`). Absent without that plumbing, such as before thread creation, where
   * commands become normal CLI messages.
   */
  onCommand?(name: string): Promise<void>
  signalRow?: ReactNode
  onInterrupt(): void | Promise<unknown>
  turnStartedAt?: number | null
  onConfigChange(config: AgentConfig): void
  configError?: string
  onConfigRetry?: () => void
  /** Context window usage, absent before any turn. */
  context?: ContextState | null
  /**
   * Steer the running turn where supported. Otherwise absent: omit the button instead of offering
   * then rejecting it.
   */
  onSteer?(
    text: string,
    attachmentIds: string[],
    mentions: string[],
    skills: string[],
    clientMessageId: string,
  ): Promise<void>
  /**
   * Initial field content after forks: open with the cut message ready to rephrase. Read once
   * because conversation changes remount the keyed component.
   */
  initialText?: string
  /** Taller input integrated into the start screen. */
  variant?: 'thread' | 'draft'
  /**
   * Draft identity retained across mounts: conversation ID, or project ID before thread creation.
   * Restore text exactly where it was left, not elsewhere.
   */
  draftKey: string
  /** Project and worktree used for @ completion. */
  projectId?: string | null
  worktreeId?: string | null
  /**
   * Status strip immediately below the field. Render here rather than beside it in callers so one
   * component owns consistent bottom spacing instead of leaving text against the edge.
   */
  footer?: ReactNode
  /** What the user wrote here before, oldest first: ↑ in an empty field recalls it. */
  history?: string[]
  /**
   * The field, attachments and voice only: model, effort, context, tools and shortcuts stay out of
   * the way of someone discovering Sillage. Only the mode of an added agent stays, which Sillage
   * cannot vouch for. The welcome conversation's (`usePlainThread`), and
   * every one of someone who is not technical.
   */
  plain?: boolean
}

/**
 * Memoized: the conversation page renders at each beat of a streamed reply, and hands the composer
 * the same props then (stable callbacks, a shared history, a memoized status line), so the field,
 * its toolbar and its settings are not drawn again for text they do not show.
 */
export const Composer = memo(function Composer({
  config,
  status,
  disabled,
  probeModels,
  mcpInventory,
  appliedConfig = null,
  agentOptions,
  commands,
  skills,
  agents = [],
  onSend,
  onCommand,
  signalRow,
  onInterrupt,
  turnStartedAt = null,
  onConfigChange,
  configError,
  onConfigRetry,
  context,
  onSteer,
  initialText = '',
  variant = 'thread',
  draftKey,
  projectId,
  worktreeId = null,
  footer,
  history = [],
  plain = false,
}: ComposerProps) {
  const t = useTranslate()
  // Follow language to recalculate memoized translated options. Read initial draft once at mount;
  // afterward local state is authoritative and updates the retained draft.
  const [restored] = useState(() => ({ ...readDraft(draftKey), missing: missingAttachments(draftKey) }))
  const [text, setText] = useState(restored.text || initialText)
  const [failedAttempt, setFailedAttempt] = useState(restored.failedAttempt)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [attachments, setAttachments] = useState<AttachmentDto[]>(restored.attachments)
  const [citations, setCitations] = useState<CodeCitation[]>(restored.citations ?? [])
  const openPanelFile = useOpenPanelFile()
  const [uploading, setUploading] = useState(0)
  const [token, setToken] = useState<MentionToken | null>(null)
  const [sessionToken, setSessionToken] = useState<MentionToken | null>(null)
  const { sessions: referenceSessions, anyProject: referencesAnyProject, loading: searchingSessions } = useSessionReferences(projectId)
  const sessionSuggestions = useMemo(() => matchSessions(referenceSessions, sessionToken?.query ?? '', draftKey), [referenceSessions, sessionToken, draftKey])
  const { data: projectCards } = useCards(projectId ?? undefined)
  const cardsByNumber = useMemo(() => new Map((projectCards ?? []).map((card) => [card.number, card])), [projectCards])
  const knownEntities = useMemo<KnownEntities>(
    () => ({ cards: cardsByNumber, sessions: referenceSessions, origin: window.location.origin }),
    [cardsByNumber, referenceSessions],
  )
  /**
   * Card and session labels with the text they were placed in (see composer-references). Each
   * change of the field carries them along, one edit at a time, before the next paint.
   */
  const [placed, setPlaced] = useState<{ text: string; spans: EntitySpan[] }>(() => ({ text: restored.text || initialText, spans: restored.entities ?? [] }))
  const spans = placed.text === text ? placed.spans : remapSpans(placed.text, text, placed.spans)
  useLayoutEffect(() => {
    setPlaced((current) => current.text === text ? current : { text, spans: remapSpans(current.text, text, current.spans) })
  }, [text])
  const entities = useMemo(() => entityRanges(text, spans, knownEntities), [text, spans, knownEntities])
  /** Replace the field together with its labels, when a whole message or a pick arrives. */
  const fill = (next: string, nextSpans: EntitySpan[]) => {
    setText(next)
    setPlaced({ text: next, spans: nextSpans })
  }
  /** Ranges of `value` once the labels follow it there, for handlers that run before it renders. */
  const entitiesIn = (value: string) => value === text ? entities : entityRanges(value, remapSpans(text, value, spans), knownEntities)
  /** Preview of a card or session in the field, under the pointer or at the caret. */
  const [entityPreview, setEntityPreview] = useState<{ range: EntityRange; rect: DOMRect; by: 'pointer' | 'caret' } | null>(null)
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (hoverTimer.current) clearTimeout(hoverTimer.current) }, [])
  const [cardToken, setCardToken] = useState<MentionToken | null>(null)
  const [sigil, setSigil] = useState<SigilToken | null>(null)
  // Shared by suggestion lists: tokens are mutually exclusive, since no cursor position opens @, /,
  // and $ simultaneously.
  const [active, setActive] = useState(0)
  /**
   * Paths actually selected from suggestions. Manually typed mentions are excluded: existence is
   * unproven and Codex rejects nonexistent targets. Claude expands text @ references itself anyway.
   */
  const [mentioned, setMentioned] = useState<Set<string>>(() => new Set(restored.mentions))
  /**
   * Skills actually selected from suggestions by name. As with mentions, typed dollar text is
   * excluded because it may not identify a published skill. The runner also rejects unknown names.
   */
  const [invoked, setInvoked] = useState<Set<string>>(() => new Set(restored.skills))
  const textarea = useRef<HTMLTextAreaElement>(null)
  const field = useRef<HTMLDivElement>(null)
  /** Last caret position, and whether a pointer placed the current one (see keepCaretOutside). */
  const lastCaret = useRef<number | null>(null)
  const pointerCaret = useRef(false)
  const recall = useRef<Recall>(null)
  /** Attachments made from a long paste: they alone offer to go back into the field as text. */
  const [pasted, setPasted] = useState<Set<string>>(() => new Set())
  const dismissedSessionToken = useRef<{ value: string; caret: number } | null>(null)
  const filePicker = useRef<HTMLInputElement>(null)

  const concentration = useConcentration()
  /** The phone's field: the same one, with its controls around it or under it (components/phone/ComposerBar.tsx). */
  const phone = usePhoneLayout()
  const { writing, onFocus, onBlur } = useWriting()
  // Focus mode's compact toolbar, unless there is nothing to fold: in a plain conversation, on a phone.
  const quiet = concentration && !plain && !phone
  const reachable = useReachable()
  const running = status === 'running' || status === 'awaiting_input'
  const { groups, summary, mcp, mcpPanel, catalogError, refreshCatalog } = useAgentSettings({
    config,
    onConfigChange,
    appliedConfig,
    agentOptions,
    mcpInventory,
    disabled,
    probeModels,
    projectId,
  })

  // Settings pinned beneath text for this conversation's CLI. Until account loading completes, use
  // protocol defaults rather than an empty toolbar during the round trip.
  const { data: userSettings } = useUserSettings()
  const layout = userSettings?.composerLayout ?? DEFAULT_COMPOSER_LAYOUT
  const updateLayout = useUpdateComposerLayout()
  const pinned = layout[config.agent] ?? NO_PINS
  const setPinned = (next: string[]) => updateLayout.mutate({ ...layout, [config.agent]: next })

  // Measure toolbar width rather than window width, which ignores sidebar and panel: below this
  // breakpoint keep the model on a separate line without pins.
  const bar = useRef<HTMLDivElement>(null)
  const prefs = useRef<HTMLDivElement>(null)
  const lead = useRef<HTMLDivElement>(null)
  const trail = useRef<HTMLDivElement>(null)
  const [narrowBar, setNarrow] = useState(false)
  const narrow = narrowBar || phone
  const [split, setSplit] = useState(false)
  const [micBelow, setMicBelow] = useState(false)
  /** A dictation shows in place of most of the toolbar. */
  const barTaken = useRef(false)
  const measureBar = useCallback(() => {
    const node = bar.current
    if (!node || !prefs.current || !lead.current || !trail.current) return
    const width = node.clientWidth
    setNarrow(width < NARROW_BAR_PX)
    // What it hides comes back where it was: nothing jumps around the words being dictated.
    if (barTaken.current) return
    // Reserve two touch targets for Add and Dictate. Measuring the space left by the send
    // actions avoids oscillating as the microphone moves in and out of the first row.
    const available = width - trail.current.offsetWidth
    setMicBelow(available < 2 * (44 + BAR_GAP_PX))
    // Chip natural widths do not change with collapse because they do not shrink, preventing
    // oscillation when compared with available space.
    const chips = [...prefs.current.children] as HTMLElement[]
    const natural = chips.reduce((sum, chip) => sum + chip.offsetWidth, 0) + BAR_GAP_PX * Math.max(0, chips.length - 1)
    const free = available - lead.current.offsetWidth - BAR_GAP_PX * 2
    setSplit(width < NARROW_BAR_PX || natural > free)
  }, [])
  // The bar's own width (window, sidebar, panel), and the tools on either side, whose boxes do not
  // shrink and so follow what they hold, including translated labels. Changes
  // the composer renders are measured before paint further down.
  useLayoutEffect(() => {
    const observer = new ResizeObserver(measureBar)
    for (const node of [bar.current, lead.current, trail.current]) if (node) observer.observe(node)
    return () => observer.disconnect()
  }, [measureBar, phone])

  // Older engines lack field-sizing. Their integer scrollHeight can round a line down at
  // fractional zoom, so leave a pixel for the remainder. CSS caps both paths.
  useLayoutEffect(() => {
    const node = textarea.current
    if (!node || CSS.supports('field-sizing', 'content')) return
    node.style.height = 'auto'
    node.style.height = `${node.scrollHeight + 1}px`
  }, [text])

  // Persist drafts during editing rather than unmounting: a component removed by routing can no
  // longer read its state while disappearing.
  useEffect(() => {
    saveDraft(draftKey, {
      text, failedAttempt,
      attachments, citations,
      mentions: [...mentioned],
      skills: [...invoked],
      entities: spans,
    })
  }, [draftKey, text, attachments, citations, mentioned, invoked, failedAttempt, spans])

  // Found again after days, a draft may have files the server no longer keeps: say so now, rather
  // than when it is sent.
  useEffect(() => {
    let left = false
    void restored.missing.then((ids) => {
      if (left || ids.length === 0) return
      setAttachments((current) => current.filter(({ id }) => !ids.includes(id)))
      const names = restored.attachments.filter(({ id }) => ids.includes(id)).map(({ filename }) => filename)
      setError(t(names.length > 1 ? 'composer.attachments.gone.many' : 'composer.attachments.gone.one', { names: names.join(', ') }))
    })
    return () => { left = true }
    // Once per draft: a change of language must not bring back a notice already read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restored])

  // A forked message arrives with its references written out: show them by label once their
  // targets are known, unless the user started editing meanwhile.
  const labelInitial = useRef(!restored.text && initialText.length > 0)
  useEffect(() => {
    if (!labelInitial.current || (projectId && !projectCards) || searchingSessions) return
    labelInitial.current = false
    if (text !== initialText) return
    const display = toDisplay(text, knownEntities)
    if (display.text !== text) fill(display.text, display.spans)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once, when the targets load
  }, [projectCards, searchingSessions, knownEntities])

  const { data: files, isFetching: searching, isError: searchFailed } = useFileSuggestions(
    projectId,
    worktreeId,
    token?.query ?? null,
    variant === 'thread' ? draftKey : undefined,
  )
  const suggestions = token ? (files ?? []) : []
  const agentSuggestions = useMemo(() => (token ? matchAgents(agents, token.query) : []), [agents, token])

  const { data: cardMatches, isFetching: searchingCards } = useCardSuggestions(
    projectId ?? undefined,
    cardToken?.query ?? null,
  )
  const cardSuggestions = cardToken ? (cardMatches ?? []) : []

  /**
   * Replace the current token with the selected path and return focus to the field. `open` (Tab on
   * a folder) leaves the token unfinished so suggestions list what the folder holds; the folder is
   * only a mention once picked to stay.
   */
  const pickMention = (file: FileMatchDto, { open = false }: { open?: boolean } = {}) => {
    const node = textarea.current
    if (!token || !node) return

    const path = mentionPath(file)
    const inserted = open ? `@${path}` : `@${path} `
    const next = `${text.slice(0, token.start)}${inserted}${text.slice(token.end)}`
    const caret = token.start + inserted.length

    setText(next)
    if (open) {
      setToken({ query: path, start: token.start, end: caret })
      setActive(0)
    } else {
      setMentioned((current) => new Set(current).add(path))
      setToken(null)
    }
    // After rendering: restoring the cursor before React writes the value would jump it to the end.
    requestAnimationFrame(() => {
      node.focus()
      node.setSelectionRange(caret, caret)
    })
  }

  /** Replace the current token with `@name`: the CLI reads the agent from the text. */
  const pickAgent = (agent: AgentInfoDto) => {
    const node = textarea.current
    if (!token || !node) return
    const inserted = `@${agent.name} `
    const next = `${text.slice(0, token.start)}${inserted}${text.slice(token.end)}`
    const caret = token.start + inserted.length
    setText(next)
    setToken(null)
    requestAnimationFrame(() => {
      node.focus()
      node.setSelectionRange(caret, caret)
    })
  }

  /** Put a picked card or session in place of the token typed to find it, as its label. */
  const placeEntity = (token: { start: number; end: number }, entity: EntityReference): number => {
    const label = entityLabel(entity)
    const next = `${text.slice(0, token.start)}${label} ${text.slice(token.end)}`
    fill(next, [...remapSpans(text, next, spans), { start: token.start, end: token.start + label.length, entity }])
    return token.start + label.length + 1
  }

  /**
   * Replace the current token with the selected card, shown `#12` and sent `card:12`. Only its
   * number leaves: the server resolves it, where a title would freeze text that may later change.
   */
  const pickCard = (card: CardLinkDto) => {
    const node = textarea.current
    if (!cardToken || !node) return

    const caret = placeEntity(cardToken, { kind: 'card', number: card.number })
    setCardToken(null)
    requestAnimationFrame(() => {
      node.focus()
      node.setSelectionRange(caret, caret)
    })
  }

  const pickSession = (session: ConversationDto) => {
    const node = textarea.current
    if (!sessionToken || !node) return
    const caret = placeEntity(sessionToken, { kind: 'session', id: session.id, title: session.title })
    setSessionToken(null)
    requestAnimationFrame(() => { node.focus(); node.setSelectionRange(caret, caret) })
  }

  /**
   * File referenced from the explorer. Append rather than insert at the cursor: focus is in another
   * column and the old insertion point is meaningless. Also retain it as a selected mention because
   * it is a real workspace file and Codex rejects nonexistent targets.
   */
  const referenceFile = useCallback((path: string) => {
    setMentioned((current) => new Set(current).add(path))
    setText((current) => {
      const separator = current.length === 0 || current.endsWith(' ') || current.endsWith('\n')
      return `${current}${separator ? '' : ' '}@${path} `
    })
    requestAnimationFrame(() => {
      const node = textarea.current
      if (!node) return
      node.focus()
      node.setSelectionRange(node.value.length, node.value.length)
    })
  }, [])

  useComposerReferences(referenceFile)

  /** A citation lands with its comment field focused: the next thing typed is what to say about it. */
  useComposerCitations((citation) => {
    setCitations((current) => [...current, citation])
    requestAnimationFrame(() => document.querySelector<HTMLInputElement>(`[data-citation-comment="${citation.id}"]`)?.focus())
  })

  /**
   * Next-message suggestion accepted beneath the thread. Replace empty input or append to existing
   * text: a tap must never erase writing, and the suggestion is a whole message rather than a
   * cursor fragment.
   */
  useComposerPrefill((suggested, files) => {
    if (files.length) setAttachments((current) => [...current, ...files])
    setText((current) =>
      current.trim().length === 0 ? suggested : `${current.replace(/\s+$/, '')}\n\n${suggested}`,
    )
    requestAnimationFrame(() => {
      const node = textarea.current
      if (!node) return
      node.focus()
      node.setSelectionRange(node.value.length, node.value.length)
    })
  })

  /**
   * Insert text at the cursor with typing-style spacing: a paste put back from its attachment. The
   * field may have changed meanwhile, so current state is authoritative.
   */
  const insertAtCaret = useCallback((inserted: string) => {
    const node = textarea.current
    setText((current) => {
      const { text: next, end } = fillSlot(openSlot(current, node && document.activeElement === node ? node.selectionStart : current.length), inserted)
      requestAnimationFrame(() => {
        node?.focus()
        node?.setSelectionRange(end, end)
      })
      return next
    })
  }, [])

  /** Sending was asked for during a dictation: it leaves once the last words are in the field. */
  const [departing, setDeparting] = useState<'send' | 'steer' | null>(null)
  const dictation = useComposerDictation({ text, setText, textarea, caret: lastCaret }, {
    projectId: projectId ?? undefined,
    onError: (message) => {
      setError(message)
      setDeparting(null)
    },
  })
  /** The microphone has the toolbar. */
  const dictating = dictation.state !== 'idle' && dictation.state !== 'starting'
  barTaken.current = dictating
  // Keep the microphone visible when unconfigured: absence hides the feature; a window sets it up.
  const { connect: connectDictation, dialog: dictationSetup } = useConnect(['listening'], { label: t('voice.connect.dictate'), run: () => dictation.start() })
  // The draft's key doubles as voice mode's: both name what this composer writes to.
  const { talk, talking, dialog: voiceSetup } = useTalk(draftKey)
  const features = useFeatures()
  const voiceOn = features('voice')
  // Both buttons need the same instance settings to decide whether to open setup or the microphone.
  const loadingVoice = dictation.ready === undefined

  // Drops target the thread rather than the field: files land here with the same limits and errors
  // as paste or file selection.
  useComposerDrops((files) => {
    if (disabled) return
    void addFiles(files)
    textarea.current?.focus()
  })

  // Without onCommand native commands would reach the CLI as text, so omit them. Centralize this
  // rule here rather than requiring every future composer caller to copy it.
  const { start: dictatedStart, end: dictatedEnd } = dictation.words ?? {}
  /** Resources that leave with the message, tinted in place (see ComposerHighlights), and words being dictated. */
  const highlights = useMemo(
    () => withoutOverlaps([
      ...highlightRanges(text, { mentions: [...mentioned, ...agents.map((agent) => agent.name)], skills: invoked, commands: commands.map((command) => command.name) }),
      ...entities,
      ...(dictatedStart === undefined || dictatedEnd === undefined ? [] : [{ start: dictatedStart, end: dictatedEnd, kind: 'dictation' as const }]),
    ]),
    [text, mentioned, invoked, commands, agents, entities, dictatedStart, dictatedEnd],
  )
  // A CLI publishing its skills among its slash commands: one prefix reaches both.
  const combinedCommands = useAgentCapabilities(config.agent).skillsAsCommands
  const offered = useMemo(
    () => (onCommand ? commands : commands.filter((c) => !NATIVE_SLASH_COMMANDS.has(c.name))),
    [commands, onCommand],
  )
  const placeholder = useComposerPlaceholder({ disabled, status: phone ? status : undefined })

  /** The tinted span of a label in the layer under the field: the textarea draws no element per word. */
  const markOf = (start: number) => field.current?.querySelector<HTMLElement>(`[data-composer-highlights] mark[data-start="${start}"]`) ?? null

  /** How far down the field the dictated words went, to stay with them unless the person scrolled away. */
  const reached = useRef<number | null>(null)
  useEffect(() => {
    const node = textarea.current
    const mark = dictatedStart === undefined ? null : markOf(dictatedStart)
    const before = reached.current
    reached.current = node && mark ? mark.offsetTop + mark.offsetHeight + parseFloat(getComputedStyle(node).paddingBottom) : null
    if (!node || reached.current === null || (before !== null && before > node.scrollTop + node.clientHeight + 1)) return
    node.scrollTop = Math.max(node.scrollTop, reached.current - node.clientHeight)
  }, [text, dictatedStart])

  /**
   * The caret on a label shows what it cites, by keyboard or touch, once the layer has caught up
   * with the text. A touch on a label leaves the caret at either edge: both count then.
   */
  const followCaret = (ranges: readonly EntityRange[], caret: number) => {
    const node = textarea.current
    const collapsed = node && document.activeElement === node && node.selectionStart === node.selectionEnd
    const range = !collapsed ? null
      : pointerCaret.current ? ranges.find((entry) => entry.start <= caret && caret <= entry.end) ?? null
        : entityAtCaret(ranges, caret)
    if (!range) {
      setEntityPreview((current) => current?.by === 'caret' ? null : current)
      return
    }
    requestAnimationFrame(() => {
      const rect = markOf(range.start)?.getBoundingClientRect()
      if (rect) setEntityPreview({ range, rect, by: 'caret' })
    })
  }

  /**
   * Keep a collapsed caret out of labels, as around a chip: a letter typed inside would silently
   * turn the reference back into text. Keys move from the last caret; a pointer has no direction.
   */
  const keepCaretOutside = (node: HTMLTextAreaElement): boolean => {
    const caret = node.selectionStart
    const from = pointerCaret.current ? null : lastCaret.current
    lastCaret.current = caret
    if (caret !== node.selectionEnd) return false
    const to = caretOutside(entitiesIn(node.value), caret, from)
    if (to === null) return false
    node.setSelectionRange(to, to)
    lastCaret.current = to
    return true
  }

  /** The textarea lies over the layer: find the label under the pointer from the layer's boxes. */
  const hoverField = (event: MouseEvent<HTMLTextAreaElement>) => {
    let hit: { range: EntityRange; rect: DOMRect } | null = null
    for (const range of entities) {
      for (const rect of markOf(range.start)?.getClientRects() ?? []) {
        if (event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom) hit = { range, rect }
      }
    }
    if (hit && entityPreview?.range.start === hit.range.start) return
    if (hoverTimer.current) clearTimeout(hoverTimer.current)
    if (!hit) {
      setEntityPreview((current) => current?.by === 'pointer' ? null : current)
      return
    }
    const found = hit
    hoverTimer.current = setTimeout(() => setEntityPreview({ ...found, by: 'pointer' }), ENTITY_HOVER_DELAY_MS)
  }
  const leaveField = () => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current)
    setEntityPreview((current) => current?.by === 'pointer' ? null : current)
  }

  /** The same previews as the thread's references; none once the label is gone. */
  const shownPreview = entityPreview && entities.some((range) => range.start === entityPreview.range.start && range.end === entityPreview.range.end) ? entityPreview : null
  const previewEntity = shownPreview?.range.entity
  const previewCard = previewEntity?.kind === 'card' ? cardsByNumber.get(previewEntity.number) : undefined
  const previewSession = previewEntity?.kind === 'session' ? referenceSessions.get(previewEntity.id) : undefined
  const entityPreviewNode = !shownPreview ? null
    : previewCard ? <CardPreview shown={{ card: previewCard, rect: shownPreview.rect }} />
      : previewSession ? <SessionPreviewAt conversation={previewSession} rect={shownPreview.rect} /> : null

  const syncToken = (value: string, caret: number | null) => {
    const position = caret ?? value.length
    const dismissed = dismissedSessionToken.current
    if (dismissed?.value !== value || dismissed.caret !== position) {
      dismissedSessionToken.current = null
      setSessionToken(sessionMentionAt(value, position))
    }
    setToken(mentionAt(value, position))
    // The caret at the end of a placed `#12` is not someone looking for a card.
    const card = cardAt(value, position)
    const ranges = entitiesIn(value)
    setCardToken(card && !ranges.some((range) => range.kind === 'card' && !range.raw && range.start === card.start && range.end === card.end) ? card : null)
    followCaret(ranges, position)
    // Prefixes without published CLI entries open no list: better offer nothing than announce
    // emptiness for every dollar sign in a cited shell command.
    const found = sigilAt(value, position)
    const available = found?.sigil === '/' ? offered.length > 0 : skills.length > 0
    setSigil(found && available ? found : null)
    setActive(0)
  }

  const insertPrefix = (prefix: ComposerPrefix) => {
    const node = textarea.current
    if (!node || disabled) return
    // Commands start the message; preserve the draft as arguments. Other references replace only
    // the selection and retain the caret captured by the textarea while the help panel was open.
    const start = prefix === '/' ? 0 : node.selectionStart
    const end = prefix === '/' ? 0 : node.selectionEnd
    const before = text.slice(0, start)
    const inserted = `${before && !/\s$/.test(before) ? ' ' : ''}${prefix}`
    const next = before + inserted + text.slice(end)
    const caret = start + inserted.length
    setText(next)
    dismissedSessionToken.current = null
    requestAnimationFrame(() => {
      node.focus({ preventScroll: true })
      node.setSelectionRange(caret, caret)
      syncToken(next, caret)
    })
  }

  const entries = !sigil
    ? []
    : sigil.sigil === '/'
      ? matchCommands(offered, sigil.query)
      : matchSkills(skills, sigil.query)

  /** Replace the current token with the selected entry, ready for further input. */
  const pickEntry = ({ name }: PickerEntry) => {
    const node = textarea.current
    if (!sigil || !node) return

    const next = `${text.slice(0, sigil.start)}${sigil.sigil}${name} ${text.slice(sigil.end)}`
    const caret = sigil.start + name.length + 2

    setText(next)
    if (sigil.sigil === '$') setInvoked((current) => new Set(current).add(name))
    setSigil(null)
    // After rendering: restoring the cursor before React writes the value would jump it to the end.
    requestAnimationFrame(() => {
      node.focus()
      node.setSelectionRange(caret, caret)
    })
  }

  // Sending remains possible during turns: the server queues messages beneath activity instead of
  // rejecting input.
  const canSend = (text.trim().length > 0 || attachments.length > 0 || citations.length > 0) && !sending && !disabled

  // One capsule at rest, a block once there is something to write, or to read before it leaves.
  const block = writing || dictating || text.length > 0 || attachments.length > 0 || citations.length > 0 || uploading > 0
  const form = phone ? block ? 'block' : 'pill' : null
  /** A dictation leaves the microphone where it was pressed, at the end of the capsule or under the text, until one writes. */
  const [micAtEnd, setMicAtEnd] = useState(false)
  if (micAtEnd && writing && !dictating) setMicAtEnd(false)
  const frame = useRef<HTMLDivElement>(null)
  useFormGlide(frame, form)

  // Before paint, after a render that changes what the bar holds: pins and their values,
  // the gauge, the layout (phone, focus mode, plain, dictation) and the buttons a turn or a
  // draft brings. Not on every render, which measured the bar again at each keystroke.
  useLayoutEffect(() => measureBar(), [
    measureBar, pinned, groups, summary, context, narrow, quiet, plain, dictating,
    dictation.state, voiceOn, running, onSteer, canSend,
  ])

  /**
   * Send field contents through the supplied action. Clear first for every gesture: messages
   * reappear through the log, the thread's sole display source. On failure restore text,
   * attachments, and mentions unchanged and display the cause.
   */
  const submit = async (
    action: (
      text: string,
      attachmentIds: string[],
      mentions: string[],
      skills: string[],
      clientMessageId: string,
      voice: undefined,
      attachments: AttachmentDto[],
    ) => Promise<void>,
  ) => {
    if (!canSend) return

    // Labels become references before trimming, which would shift their positions.
    const shown = { text, spans }
    let value = toWire(text, entities).trim()
    const sent = attachments
    // Mentions or skills deleted from text after selection must not be sent: current text is
    // authoritative, not previous clicks.
    const urls = sessionReferenceRanges(value, window.location.origin).filter(ref => projectId === null || referencesAnyProject || ref.projectId === projectId)
    for (const ref of urls.reverse()) value = `${value.slice(0, ref.start)}${sessionReference(ref.id)}${value.slice(ref.end)}`
    const paths = mentionsIn(value, mentioned)
    const invocations = [...invoked].filter((name) => value.includes(`$${name}`))

    const ids = sent.map(attachment => attachment.id)
    // Citations go last, after what the person wrote: the message reads as an instruction, then
    // the places it is about. The field gets back only the typed text on failure.
    const cited = citations
    const message = cited.length === 0 ? value : [value, formatCitations(cited, {
      on: (ref) => t('citations.message.on', { ref }),
      before: t('citations.message.before'),
    })].filter(Boolean).join('\n\n')
    const attempt = messageAttempt(failedAttempt, [action === onSteer ? 'steer' : 'send', message, ids, paths, invocations])
    setFailedAttempt(undefined)
    setSending(true)
    setError(null)
    recall.current = null
    setText('')
    setAttachments([])
    setCitations([])
    setMentioned(new Set())
    setInvoked(new Set())
    setToken(null)
    setSigil(null)
    setCardToken(null)
    setSessionToken(null)
    try {
      await action(message, ids, paths, invocations, attempt.id, undefined, sent)
    } catch (err) {
      // Silent send failures look like dead buttons: restore contents and display every failure cause.
      setFailedAttempt(attempt)
      fill(shown.text, shown.spans)
      setAttachments(sent)
      setCitations(cited)
      setMentioned(new Set(paths))
      setInvoked(new Set(invocations))
      setError(err instanceof Error ? err.message : t('composer.send.failed'))
    } finally {
      setSending(false)
    }
  }

  /**
   * Normal send or Sillage execution when the message is exactly a supported native command. Return
   * control to the CLI for arguments, which local routes cannot preserve (such as compact summary
   * instructions), or attachments, which otherwise have nowhere to go. Passing the full line is
   * preferable to silently dropping data.
   */
  const send = () => {
    const parsed = parseSlashCommand(text)
    const native =
      parsed &&
      parsed.args.length === 0 &&
      attachments.length === 0 &&
      citations.length === 0 &&
      NATIVE_SLASH_COMMANDS.has(parsed.name)
    if (native && onCommand) return submit(() => onCommand(parsed.name))
    return submit(onSend)
  }

  /** Send, or steer, now or as soon as the dictation is written. Asked again, without waiting for its correction. */
  const leave = (how: 'send' | 'steer') => {
    if (dictation.state === 'idle' || dictation.state === 'starting') void (how === 'steer' && onSteer ? submit(onSteer) : send())
    else if (departing) dictation.hurry()
    else {
      setDeparting(how)
      dictation.finish()
    }
  }
  useEffect(() => {
    if (!departing || dictation.state !== 'idle') return
    setDeparting(null)
    leave(departing)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, with the field as the last words left it
  }, [departing, dictation.state])

  const addFiles = async (chosen: File[]): Promise<AttachmentDto[]> => {
    const added: AttachmentDto[] = []
    if (chosen.length === 0) return added
    setError(null)

    const room = MAX_ATTACHMENTS_PER_MESSAGE - attachments.length
    if (room <= 0) {
      setError(t('composer.attachments.max', { max: MAX_ATTACHMENTS_PER_MESSAGE }))
      return added
    }

    const selected = chosen.slice(0, room)
    if (selected.length < chosen.length) {
      setError(t('composer.attachments.limited', { count: room }))
    }

    setUploading((count) => count + selected.length)
    for (const file of selected) {
      try {
        const uploaded = await uploadAttachment(file)
        added.push(uploaded)
        setAttachments((current) => [...current, uploaded])
      } catch (err) {
        setError(err instanceof Error ? err.message : t('composer.attachments.uploadFailed', { name: file.name }))
      } finally {
        setUploading((count) => count - 1)
      }
    }
    return added
  }

  const removeAttachment = (id: string) => {
    // Remove onscreen first: leftover server uploads are collected as orphans anyway.
    setAttachments((current) => current.filter((entry) => entry.id !== id))
    void discardAttachment(id).catch(() => {})
  }

  /** Put a long paste back into the field, for when it was short enough to edit after all. */
  const inlineAttachment = async (id: string) => {
    try {
      const response = await fetch(`/api/attachments/${id}`, { credentials: 'same-origin' })
      if (!response.ok) throw new Error(String(response.status))
      insertAtCaret(await response.text())
      removeAttachment(id)
    } catch {
      setError(t('composer.paste.inlineFailed'))
    }
  }

  /**
   * Paste files, typically screenshots, or a long text as a file. Clipboards can contain both text
   * and files: intercept only files or long text, or ordinary pasting would break.
   */
  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(event.clipboardData.files)
    if (files.length === 0) {
      const pastedText = event.clipboardData.getData('text/plain')
      const lines = pastedText.split('\n').length
      if (lines < PASTE_AS_FILE_LINES && pastedText.length < PASTE_AS_FILE_CHARS) {
        // A copied `card:12` or session address lands as its label, as if picked.
        const display = toDisplay(pastedText, knownEntities)
        if (display.spans.length === 0) return
        event.preventDefault()
        const node = event.currentTarget
        const start = node.selectionStart
        const next = `${text.slice(0, start)}${display.text}${text.slice(node.selectionEnd)}`
        const caret = start + display.text.length
        fill(next, [...remapSpans(text, next, spans), ...display.spans.map((span) => ({ ...span, start: span.start + start, end: span.end + start }))])
        requestAnimationFrame(() => node.setSelectionRange(caret, caret))
        return
      }
      event.preventDefault()
      const name = t('composer.paste.filename', { lines })
      void addFiles([new File([pastedText], name, { type: 'text/plain' })]).then((added) => {
        if (added.length > 0) setPasted((current) => new Set([...current, ...added.map((entry) => entry.id)]))
      })
      return
    }

    event.preventDefault()
    void addFiles(
      files.map((file) =>
        // Some browsers paste nameless files: the fallback prevents unlabeled attachments in both UI and agent input.
        file.name ? file : new File([file], defaultPastedName(file.type), { type: file.type }),
      ),
    )
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    pointerCaret.current = false
    // Open lists capture navigation and confirmation first or Enter would send instead of insert.
    // Mutually exclusive tokens allow only one list at a time.
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape' && (sessionToken || token || cardToken || sigil)) {
      event.preventDefault()
      dismissedSessionToken.current = { value: text, caret: event.currentTarget.selectionStart }
      setToken(null); setCardToken(null); setSessionToken(null); setSigil(null)
      return
    }
    const listed = sessionToken ? sessionSuggestions.length : sigil
      ? entries.length
      : cardToken
        ? cardSuggestions.length
        : agentSuggestions.length + suggestions.length
    if (listed > 0) {
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        setActive((index) => (index + 1) % listed)
        return
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault()
        setActive((index) => (index - 1 + listed) % listed)
        return
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        const session = sessionToken ? sessionSuggestions[active] : undefined
        if (session) { event.preventDefault(); pickSession(session); return }
        const entry = sigil ? entries[active] : undefined
        if (entry) {
          event.preventDefault()
          pickEntry(entry)
          return
        }
        const card = sigil ? undefined : cardSuggestions[active]
        if (cardToken && card) {
          event.preventDefault()
          pickCard(card)
          return
        }
        const agent = sigil || cardToken ? undefined : agentSuggestions[active]
        if (agent) {
          event.preventDefault()
          pickAgent(agent)
          return
        }
        const file = sigil || cardToken ? undefined : suggestions[active - agentSuggestions.length]
        if (file) {
          event.preventDefault()
          pickMention(file, { open: event.key === 'Tab' && file.isDirectory === true })
          return
        }
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        setToken(null)
        setCardToken(null)
        setSigil(null)
        return
      }
    }

    if ((event.key === 'Backspace' || event.key === 'Delete') && !event.altKey && !event.metaKey && !event.ctrlKey) {
      const node = event.currentTarget
      const range = node.selectionStart === node.selectionEnd ? entityToDelete(entities, node.selectionStart, event.key) : null
      if (range) {
        event.preventDefault()
        const next = `${text.slice(0, range.start)}${text.slice(range.end)}`
        setText(next)
        syncToken(next, range.start)
        requestAnimationFrame(() => node.setSelectionRange(range.start, range.start))
        return
      }
    }

    // Only from an empty field or while browsing (see recallStep): recalled messages show their
    // references by label, so the history is read in that form too.
    if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey && (text.length === 0 || recall.current !== null)) {
      const node = event.currentTarget
      const shownHistory = history.map((entry) => toDisplay(entry, knownEntities))
      const move = recallStep(event.key, { history: shownHistory.map((entry) => entry.text), recall: recall.current, text, caretStart: node.selectionStart, caretEnd: node.selectionEnd })
      if (move) {
        event.preventDefault()
        recall.current = move.recall
        fill(move.text, move.recall === null ? [] : shownHistory[move.recall]?.spans ?? [])
        // Caret at the end, as a shell does; the next ↑ first walks up a multi-line message.
        requestAnimationFrame(() => node.setSelectionRange(move.text.length, move.text.length))
        return
      }
    }

    // Enter sends; Shift+Enter inserts a newline, as Return does on a phone's own keyboard.
    if (returnSends(event)) {
      event.preventDefault()
      leave(running && onSteer && (event.metaKey || event.ctrlKey) && !event.altKey ? 'steer' : 'send')
    }
  }

  const configFeedback = configError ? (
    <div role="alert" className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-xs sg-notice sg-notice-critical">
      <span>{t('composer.settings.saveError')} {configError}</span>
      <button type="button" onClick={onConfigRetry} className="min-h-11 underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-accent">{t('composer.settings.retry')}</button>
    </div>
  ) : null

  const settingsProps = {
    groups,
    summary,
    pinned,
    onPinnedChange: setPinned,
    narrow,
    mcp: features('mcp') ? mcpPanel : undefined,
    feedback: configFeedback,
    defaults: <SaveAgentDefault config={config} projectId={projectId} disabled={disabled} />,
    disabled,
    inputRef: textarea,
  }

  const startDictation = (options?: { focus: boolean }) => {
    if (dictation.ready === false) connectDictation()
    else dictation.start(options)
  }
  const recording = dictation.state === 'recording'
  const dictateLabel = recording ? t('composer.dictate.stop') : t('composer.dictate.start')
  // Switched off, voice leaves the composer: no microphone, no voice mode.
  const dictate = !voiceOn ? null : (
    <TooltipButton
      type="button"
      aria-label={dictateLabel}
      title={dictateLabel}
      // Never disabled while it works: a keyboard would lose its place, and stop with the key it started with.
      aria-busy={dictation.state !== 'idle' && !recording}
      disabled={disabled || talking || loadingVoice}
      onMouseDown={keepTyping}
      onClick={(event) => {
        if (recording) dictation.finish()
        else if (dictation.state === 'idle') {
          setMicAtEnd(!block)
          // A key press counts no click.
          startDictation({ focus: event.detail > 0 })
        }
      }}
      // From the press: a headset may take a second to open.
      data-recording={recording || dictation.state === 'starting' || undefined}
      className={phone ? 'composer-tool composer-mic' : toolButtonClass(narrow, recording || dictation.state === 'starting')}
    >
      {recording ? <Square size={13} fill="currentColor" /> : dictating ? <Loader2 size={16} className="animate-spin" /> : <Mic size={16} />}
    </TooltipButton>
  )
  const talkButton = !voiceOn ? null : (
    <TooltipButton
      type="button"
      aria-label={t('voice.open')}
      title={t('voice.open')}
      disabled={disabled || talking || loadingVoice || dictation.state !== 'idle'}
      onClick={talk}
      className={toolButtonClass(narrow)}
    >
      <AudioLines size={16} />
    </TooltipButton>
  )

  const attach = attachments.length < MAX_ATTACHMENTS_PER_MESSAGE ? () => filePicker.current?.click() : undefined
  const showStop = running && !disabled
  const showTalk = !quiet && !dictating && (!narrow || (!canSend && !running))
  const separate = split && !plain && !quiet
  const micByModel = narrow && separate && micBelow
  const insert = plain ? (
    <TooltipButton type="button" aria-label={t('composer.attach.label')} title={t('composer.attach.label')}
      className={phone ? 'composer-tool composer-insert' : toolButtonClass(narrow)} disabled={disabled || !attach} onMouseDown={keepTyping} onClick={attach}>
      <Paperclip size={16} />
    </TooltipButton>
  ) : (
    <ComposerInsert inputRef={textarea} disabled={disabled} project={Boolean(projectId)}
      commands={offered.length > 0} skills={skills.length > 0 && features('skills')}
      combinedCommands={combinedCommands} onInsert={insertPrefix} onAttach={attach}
      onDictate={quiet && voiceOn && dictation.state === 'idle' && !talking && !loadingVoice ? () => startDictation() : undefined}
      onTalk={!showTalk && voiceOn && dictation.state === 'idle' && !talking && !loadingVoice ? talk : undefined} />
  )
  const strip = dictating ? <DictationStrip state={dictation.state} metered={dictation.metered} takeLevel={dictation.takeLevel} className="min-w-16 flex-1" /> : null
  // Keep the tab order in reading order when the settings move below the send buttons. There, they
  // fold while the keyboard leaves little room.
  const preferences = (
    <div key="preferences" className={separate ? 'keyboard-fold -mt-1 basis-full' : 'contents'}>
    <div className={separate ? undefined : 'contents'}>
    <div ref={prefs} className={cx(
      'flex min-w-0 items-center gap-1',
      (quiet || (plain && !groups.some((group) => group.fixed)) || (dictating && !separate)) && 'hidden',
      separate && 'mt-1 border-t border-line pt-1',
      separate && !narrow && 'flex-wrap',
    )}>
      {plain ? <FixedSettings {...settingsProps} /> : null}
      {!quiet && !plain ? <>
        <ComposerQuickSettings {...settingsProps} />
        {micByModel ? dictate : null}
        {narrow ? null : <ComposerSettingsButton {...settingsProps} />}
        {context ? <span className={cx('flex shrink-0 items-center px-1', separate && 'ml-auto')}><ContextMeter context={context} /></span> : null}
      </> : null}
    </div>
    </div>
    </div>
  )
  const textBox = phone ? 'composer-text' : TEXT_BOX
  return (
    // The page owns the safe-area inset (pb-safe): adding another here would reserve it twice.
    <div className={cx('shrink-0', concentration && !phone && 'sg-concentration-composer', variant === 'thread' && !phone && 'keyboard-glide px-3 pt-1 pb-[clamp(0px,var(--sg-app-height,100dvh)_-_32rem,max(0.5rem,1.5rem_-_var(--sg-safe-bottom)_-_var(--sg-viewport-gap,0px)))] cramped:pb-2')}>
      {signalRow ? <div className="mx-auto sg-conversation-width px-1.5 pb-2 phone:px-4.5">{signalRow}</div> : null}
      <form
        onSubmit={(event) => {
          event.preventDefault()
          leave('send')
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || event.defaultPrevented || dictation.state === 'idle') return
          event.preventDefault()
          setDeparting(null)
          dictation.stop()
        }}
        // Container queries collapse settings according to composer width rather than window width,
        // which ignores the sidebar.
        className="@container mx-auto sg-conversation-width"
        {...tourAnchor('composer')}
      >
        {error ? (
          <p role="alert" className="mb-1.5 px-1 text-xs sg-notice sg-notice-critical sg-notice-message">
            {error}
          </p>
        ) : null}

        {/* A plain composer offers no model to pick: the list it could not read concerns nobody here. Out of reach, the server is what is missing, and the header says it. */}
        {catalogError && !plain && reachable ? (
          // Away with the model it speaks of while typing on a phone.
          <div className={cx(variant === 'thread' && 'keyboard-fold keyboard-fold-only')}>
            <div>
              <p className="mb-1.5 flex flex-wrap items-center gap-x-3 px-1 text-xs sg-notice sg-notice-caution sg-notice-message">
                <span>{t('composer.catalog.unavailable')}</span>
                <button type="button" onClick={refreshCatalog} className="min-h-11 underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-accent">{t('composer.settings.retry')}</button>
              </p>
            </div>
          </div>
        ) : null}

        {configFeedback}

        {/* One frame surrounds field and toolbar as a single object illuminated by input focus. */}
        <div ref={frame} data-form={form ?? undefined} data-mic={micAtEnd && block ? 'end' : undefined}
          className={cx('sg-composer-frame relative', phone ? 'composer-phone' : 'surface flex flex-col gap-1 rounded-xl border border-line p-1.5 shadow-float has-[textarea:focus]:border-accent/70')}>
          {phone ? <i aria-hidden className="composer-ground" /> : null}
          {/* Suggestions float above the frame rather than in its flow: a list that grows, shrinks or
              closes as the user types would otherwise move the field and everything after it. */}
          <div className="absolute inset-x-0 bottom-full z-30">
          {sessionToken && <SessionPicker sessions={sessionSuggestions} projectId={projectId} anyProject={referencesAnyProject} active={active} loading={searchingSessions} onPick={pickSession} onHover={setActive} />}

          {sigil ? (
            <TokenPicker
              sigil={sigil.sigil}
              entries={entries}
              active={active}
              label={sigil.sigil === '/' ? t('command.picker.aria') : t('skill.picker.aria')}
              emptyLabel={
                sigil.sigil === '/' ? t('command.picker.empty') : t('skill.picker.empty')
              }
              onPick={pickEntry}
              onHover={setActive}
            />
          ) : null}

          {cardToken ? (
            <CardPicker
              cards={cardSuggestions}
              active={active}
              loading={searchingCards}
              onPick={pickCard}
              onHover={setActive}
            />
          ) : null}

          {token ? (
            <MentionPicker
              agents={agentSuggestions}
              onPickAgent={pickAgent}
              files={suggestions}
              active={active}
              loading={searching}
              failed={searchFailed}
              onPick={pickMention}
              onOpen={(file) => pickMention(file, { open: true })}
              onHover={setActive}
            />
          ) : null}
          </div>

          <div className={phone ? 'composer-trays' : 'contents'}>
          <CitationTray
            citations={citations}
            onChange={(id, comment) => setCitations((current) => current.map((entry) => entry.id === id ? { ...entry, comment } : entry))}
            onRemove={(id) => setCitations((current) => current.filter((entry) => entry.id !== id))}
            onOpen={variant === 'thread' ? (citation) => openPanelFile(draftKey, citation.path, { line: citation.start, column: 1, length: 0, endLine: citation.end }) : undefined}
          />

          <AttachmentTray
            attachments={attachments}
            uploading={uploading}
            onRemove={removeAttachment}
            inlineable={pasted}
            onInline={(id) => void inlineAttachment(id)}
          />
          </div>

          <div ref={field} className={phone ? 'composer-field' : 'relative'}>
            <ComposerHighlights text={text} ranges={highlights} textarea={textarea} className={textBox} />
            <textarea
              ref={textarea}
              data-composer-input
              value={text}
              onChange={(event) => {
                setText(event.target.value)
                syncToken(event.target.value, event.target.selectionStart)
              }}
              // The cursor can enter or leave existing @ mentions without text changes: suggestions
              // follow cursor movement too.
              onSelect={(event) => {
                if (!keepCaretOutside(event.currentTarget)) syncToken(event.currentTarget.value, event.currentTarget.selectionStart)
              }}
              onPointerDown={() => { pointerCaret.current = true }}
              onFocus={onFocus}
              onBlur={(event) => {
                onBlur()
                lastCaret.current = event.currentTarget.selectionStart
                setToken(null)
                setCardToken(null)
                setSessionToken(null)
                setSigil(null)
                setEntityPreview(null)
              }}
              onMouseMove={hoverField}
              onMouseLeave={leaveField}
              onScroll={() => setEntityPreview(null)}
              onKeyDown={onKeyDown}
              onPaste={onPaste}
              aria-controls={sessionToken ? 'session-suggestions' : undefined}
              aria-activedescendant={sessionToken && sessionSuggestions[active] ? `session-option-${active}` : undefined}
              rows={1}
              enterKeyHint="enter"
              disabled={disabled}
              readOnly={departing !== null}
              placeholder={dictating ? t(dictation.live ? 'composer.dictate.placeholder.live' : 'composer.dictate.placeholder.after') : placeholder}
              className={cx(
                // Leave room for the header, turn controls and settings above a tablet's keyboard, and
                // 10rem of thread where it leaves little, the header and the composer taking the other 8.
                'keyboard-glide relative block w-full field-sizing-content resize-none overflow-y-auto overscroll-contain bg-transparent [--field-limit:clamp(2.75rem,var(--sg-app-height,100dvh)_-_21rem,200px)] max-h-[var(--field-limit)]',
                // Under a phone's bar of 44 px, the field may take what leaves as much thread.
                (variant === 'thread' || phone) && 'cramped:[--field-limit:clamp(4rem,var(--sg-app-height,100dvh)_-_var(--sg-safe-top)_-_18.5rem,200px)] sideways:[--field-limit:4.25rem] sideways:kb:[--field-limit:4.25rem]',
                textBox,
                'text-ink outline-none',
                'placeholder:text-ink-faint disabled:opacity-60',
                variant === 'draft' && !phone && 'min-h-[min(7rem,var(--field-limit))]',
              )}
            />
            {entityPreviewNode}
          </div>

          {phone ? (
            // The chips of a draft say its settings, above the field.
            <ComposerBar insert={insert} mic={dictate} strip={strip} settings={variant === 'draft' ? null : plain ? <FixedSettings {...settingsProps} /> : <ComposerQuickSettings {...settingsProps} />}
              block={block} running={running} turn={turnStartedAt} canStop={showStop} canSend={canSend} dictating={dictating} departing={departing !== null}
              onStop={onInterrupt} onSteer={onSteer && (() => leave('steer'))}
              talk={voiceOn ? { open: talk, disabled: disabled || talking || loadingVoice || dictation.state !== 'idle' } : null} />
          ) : (
          <div ref={bar} className="flex flex-wrap items-center gap-1">
            <div ref={lead} className="flex shrink-0 items-center gap-1">
              {insert}
              {quiet && !dictating ? (
                <ComposerSettingsButton {...settingsProps} concentration onPinnedChange={undefined} feedback={<>{configFeedback}{context ? <ContextMeter context={context} /> : null}</>} />
              ) : micByModel ? null : dictate}
              {showTalk && !narrow ? talkButton : null}
              {narrow || quiet || plain || dictating ? null : (
                <span aria-hidden className={cx('mx-0.5 h-4 w-px bg-line', separate && 'invisible')} />
              )}
            </div>
            {separate ? null : preferences}
            {strip}
            <div ref={trail} className="ml-auto flex shrink-0 items-center gap-1">
              {showTalk && narrow ? talkButton : null}
              {/* Leave the right edge to Send even if the turn ends just before a click. */}
              {showStop ? <>
                <TooltipButton type="button" onMouseDown={keepTyping} onClick={onInterrupt} aria-label={t('composer.stop')} title={t('composer.interrupt')}
                  className="group/stop flex size-9 shrink-0 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-accent pointer-coarse:size-11">
                  <span className="flex size-9 items-center justify-center rounded-full border border-line-strong bg-surface-high text-ink group-hover/stop:border-critical/50 group-hover/stop:bg-critical/10 group-hover/stop:text-critical">
                    <Square size={14} fill="currentColor" />
                  </span>
                </TooltipButton>
                <span aria-hidden className="h-4 w-px bg-line-strong @[24rem]:mx-1" />
              </> : null}
              {running && onSteer && !(narrow && dictating) ? (
                <TooltipButton
                  type="button"
                  disabled={!canSend}
                  onMouseDown={keepTyping}
                  onClick={() => leave('steer')}
                  aria-keyshortcuts="Meta+Enter Control+Enter"
                  title={t('composer.steer.hint', { mod: MOD })}
                  className="flex min-h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg px-1 text-[0.8125rem] font-medium text-accent transition-colors hover:bg-accent-wash focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-45 pointer-coarse:min-h-11 @[22rem]:px-2"
                >
                  <FastForward size={16} className="hidden @[24rem]:block" />
                  {t('composer.steer.aria')}
                </TooltipButton>
              ) : null}
              <TooltipButton
                type="submit"
                onMouseDown={keepTyping}
                disabled={!canSend && !dictating}
                aria-label={running ? t('composer.send.queue') : t('composer.send.aria')}
                title={running ? t('composer.send.queue.hint') : t('composer.send.aria')}
                className={cx(
                  'flex shrink-0 items-center justify-center gap-2 gradient-accent text-accent-ink transition-[filter,opacity] hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                  'disabled:pointer-events-none disabled:opacity-40',
                  running ? 'min-h-9 rounded-xl px-1.5 text-[0.8125rem] font-semibold pointer-coarse:min-h-11 @[22rem]:px-2 @[26rem]:px-3.5' : 'size-9 rounded-full pointer-coarse:size-11',
                  !running && narrow && !canSend && !dictating && voiceOn && !quiet && 'hidden',
                )}
              >
                {running ? t('composer.send.queue') : null}
                {departing ? <Loader2 size={17} className="animate-spin" /> : running
                  ? <CornerDownLeft size={14} strokeWidth={2.25} className="hidden @[28rem]:pointer-fine:block" />
                  : <ArrowUp size={17} strokeWidth={2.5} />}
              </TooltipButton>
            </div>
            {separate ? preferences : null}
          </div>
          )}
        </div>
        {/* Omit capture so iOS offers camera, library, and files instead of restricting selection. */}
        <input
          ref={filePicker}
          type="file"
          multiple
          hidden
          onChange={(event) => {
            void addFiles(Array.from(event.target.files ?? []))
            // Reset so selecting the same file twice triggers a second change event.
            event.target.value = ''
          }}
        />
      </form>
      {/* Outside the form: React bubbles a dialog's submit through its portal, which would send the message. */}
      {dictationSetup}
      {voiceSetup}

      {/* On a phone the session line and its sheet have these, or the chips of a draft. */}
      {!concentration && !plain && !phone ? (
        <div className={cx('mx-auto sg-conversation-width', variant === 'thread' ? 'keyboard-fold' : 'keyboard-fold keyboard-fold-only')}>
          <div className="flex items-center gap-1">
            {mcp && features('mcp') ? cloneElement(mcp, { narrow }) : null}
            {features('skills') ? <SkillsControl projectId={projectId ?? undefined} config={config} skills={skills} commands={commands} inputRef={textarea} narrow={narrow} /> : null}
            {footer ? <div className="min-w-0 flex-1">{footer}</div> : null}
          </div>
        </div>
      ) : null}
    </div>
  )
})
