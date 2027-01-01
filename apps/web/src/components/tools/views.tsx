import { Circle, CircleCheck, CircleDot } from 'lucide-react'
import { useMemo, type ReactNode } from 'react'
import { readAdvisorOutcome, type ADVISOR_TOOL, type CanonicalToolName } from '@sillage/protocol'
import type { ToolItem } from '../../lib/chat-fold'
import { excerptHunk, parseUnifiedDiff } from '../../lib/diff'
import { patchFiles } from '../../lib/edit-files'
import { toolEdits } from '../../lib/tool-edits'
import { languageFromPath } from '../../lib/highlight'
import { formatCount } from '../../lib/format'
import { translate, type MessageKey } from '../../lib/i18n'
import { toolQualifiers } from '../../lib/tool-presentation'
import { usePhoneLayout } from '../../lib/viewport'
import { DiffHunks } from '../DiffHunks'
import { Markdown } from '../chat/Markdown'
import { ImageGallery } from '../chat/ImageGallery'
import { cx } from '../ui'
import { EditDiff } from './EditDiff'
import { Code, Empty, Frame, Plain, Section } from './parts'
import { fields, flag, imageBlocks, list, outputLines, outputText, scalar, stripLineNumbers, text } from './payload'

/**
 * Readable tool-call views show the action rather than native encoding: highlighted shell commands,
 * checked task lists, or diffs rather than JSON objects and escaped strings. Return null for
 * unknown payloads so registry.tsx falls back to generic then raw views. Full native payload always
 * remains accessible: views may choose what to show but never be the only available representation.
 */
// On a linked host, text and diffs are useful but a resource belongs to another workspace.
type ToolView = (tool: ToolItem, linked?: boolean) => ReactNode

/** True before output exists: do not show an empty block. */
function pending(tool: ToolItem): boolean {
  return tool.status === 'running'
}

/** Final output or live CLI execution buffer. */
function TextOutput({ tool, label = translate('tool.output.label') }: { tool: ToolItem; label?: string }) {
  if (pending(tool) && tool.output == null) return null

  const content = outputText(tool.output)
  if (content === null || content.length === 0) {
    return (
      <Section label={label}>
        <Empty>{translate('tool.output.empty')}</Empty>
      </Section>
    )
  }

  return (
    <Section label={label}>
      <Plain content={content} tone={tool.status === 'failed' ? 'text-critical' : undefined} />
    </Section>
  )
}

const bash: ToolView = (tool) => {
  const command = text(tool.input, 'command')
  if (command === null) return null

  const hints = [
    text(tool.input, 'cwd'),
    flag(tool.input, 'run_in_background') ? translate('tool.bash.background') : null,
  ].filter((hint): hint is string => hint !== null)

  return (
    <>
      <Section label={translate('tool.bash.command')} hint={hints.join(' · ')}>
        <Code content={command} language="bash" wrap />
      </Section>
      <TextOutput tool={tool} />
    </>
  )
}

const read: ToolView = (tool, linked) => {
  const path = text(tool.input, 'file_path') ?? text(tool.input, 'path')
  if (path === null) return null

  const offset = scalar(tool.input, 'offset')
  const limit = scalar(tool.input, 'limit')
  const hint = [
    path,
    offset === null ? null : translate('tool.read.fromLine', { line: offset }),
    limit === null ? null : translate('tool.read.lines', { count: limit }),
    ...toolQualifiers(tool).map((qualifier) => qualifier.text),
  ]
    .filter((part): part is string => part !== null)
    .join(' · ')

  const images = linked || pending(tool) ? [] : imageBlocks(tool.output)
  if (images.length > 0) {
    return (
      <Section label={translate('tool.read.content')} hint={hint}>
        <ImageGallery images={images.map((image) => ({ src: `data:${image.mediaType};base64,${image.data}`, alt: path }))} />
      </Section>
    )
  }

  const content = pending(tool) ? null : outputText(tool.output)
  const stripped = content === null ? null : stripLineNumbers(content)

  return (
    <Section label={translate('tool.read.content')} hint={hint} said={hint === path}>
      {content === null ? (
        <Empty>{translate('tool.read.loading')}</Empty>
      ) : stripped === null ? (
        <Plain content={content} />
      ) : (
        // Remove CLI line-number gutters to recover highlightable code and useful copy/paste.
        <Code content={stripped} language={languageFromPath(path)} />
      )}
    </Section>
  )
}

/**
 * Codex view_image. The runner attaches base64 images in Claude Read format; if reading failed,
 * explain the remaining path instead of exposing bare JSON.
 */
const viewImage: ToolView = (tool, linked) => {
  const path = text(tool.input, 'path')
  if (path === null) return null

  const images = linked || pending(tool) ? [] : imageBlocks(tool.output)
  return (
    <Section label={translate('tool.viewImage.label')} hint={path}>
      {pending(tool) ? (
        <Empty>{translate('tool.read.loading')}</Empty>
      ) : images.length === 0 ? (
        <Empty>{translate('tool.viewImage.unavailable')}</Empty>
      ) : (
        <ImageGallery images={images.map((image) => ({ src: `data:${image.mediaType};base64,${image.data}`, alt: path }))} />
      )}
    </Section>
  )
}

const write: ToolView = (tool) => {
  const path = text(tool.input, 'file_path')
  const content = text(tool.input, 'content')
  if (path === null || content === null) return null

  return (
    <Section label={translate('tool.write.label')} hint={path} said>
      <Code content={content} language={languageFromPath(path)} />
    </Section>
  )
}

/**
 * Edits in both CLI forms, as lines taken away and put in. Claude Code supplies old/new excerpts
 * without the file around them: they are compared with each other, and the lines carry no number
 * rather than invented ones. Codex provides real per-file unified diffs rendered normally.
 */
const edit: ToolView = (tool) => {
  const presentation = toolEdits(tool)
  if (presentation?.changes?.length) return <CodexChanges changes={presentation.changes} />
  if (presentation?.patch) return <PatchChanges patch={presentation.patch} paths={presentation.paths} />

  const path = text(tool.input, 'file_path') ?? text(tool.input, 'path')
  const before = fields(tool.input)?.old_string
  const after = fields(tool.input)?.new_string
  if (path === null || typeof before !== 'string' || typeof after !== 'string') return null

  return (
    <Section
      label={translate('tool.change.modified')}
      hint={[path, flag(tool.input, 'replace_all') ? translate('tool.edit.allOccurrences') : null]
        .filter(Boolean)
        .join(' · ')}
      said={!flag(tool.input, 'replace_all')}
    >
      <ExcerptDiff path={path} before={before} after={after} />
    </Section>
  )
}

function ExcerptDiff({ path, before, after }: { path: string; before: string; after: string }) {
  const hunks = useMemo(() => [excerptHunk(before, after)], [before, after])
  return <EditDiff path={path} hunks={hunks} />
}

/** A patch as it was sent, or on a phone file by file, each opening whole in its sheet. */
function PatchChanges({ patch, paths }: { patch: string; paths: string[] }) {
  const phone = usePhoneLayout()
  const files = useMemo(() => phone ? patchFiles(patch, paths[0] ?? null).filter((file) => file.hunks.length > 0) : [], [phone, patch, paths])
  if (!files.length) return <Section label={translate('tool.change.modified')} hint={paths.join(' · ')}>
    <Code content={patch} language="diff" />
  </Section>
  return files.map((file, index) => <Section key={`${file.path}-${index}`} label={translate(CHANGE_LABELS[file.kind] ?? 'tool.change.modified')} hint={file.path} said={files.length === 1}>
    <EditDiff path={file.path} hunks={file.hunks} />
  </Section>)
}

/** Codex change kind in its native vocabulary. */
const CHANGE_LABELS: Record<string, MessageKey> = {
  add: 'tool.change.created',
  delete: 'tool.change.deleted',
  update: 'tool.change.modified',
}

function CodexChanges({ changes }: { changes: unknown[] }) {
  const phone = usePhoneLayout()
  return (
    <>
      {changes.map((change, index) => {
        const path = text(change, 'path') ?? ''
        const diff = text(change, 'diff') ?? ''
        const kind = text(fields(change)?.kind, 'type') ?? 'update'
        const label = translate(CHANGE_LABELS[kind] ?? 'tool.change.modified')

        return (
          <Section key={`${path}-${index}`} label={label} hint={path} said={changes.length === 1}>
            {/*
             * Updates contain unified diffs missing only file headers; additions/deletions contain
             * raw contents with nothing to compare.
             */}
            {kind === 'update' ? phone ? <CodexDiff path={path} diff={diff} /> : (
              <div className="overflow-hidden rounded-md border border-line bg-sunken">
                {parseUnifiedDiff(`diff --git a/${path} b/${path}\n${diff}`).map((file) => (
                  <DiffHunks key={file.path} hunks={file.hunks} path={path} />
                ))}
              </div>
            ) : (
              <Code content={diff} language={languageFromPath(path)} />
            )}
          </Section>
        )
      })}
    </>
  )
}

function CodexDiff({ path, diff }: { path: string; diff: string }) {
  const hunks = useMemo(() => patchFiles(diff, path).flatMap((file) => file.hunks), [path, diff])
  return <EditDiff path={path} hunks={hunks} />
}

/** Searches returning one result per output line. */
function matchesView(inputLabelKey: MessageKey, keys: string[]): ToolView {
  return (tool) => {
    const query = keys.map((key) => text(tool.input, key)).find((value) => value !== null)
    if (!query) return null

    const scope = [text(tool.input, 'path'), text(tool.input, 'glob')]
      .filter((hint): hint is string => hint !== null)
      .join(' · ')
    const lines = pending(tool) ? null : outputLines(tool.output)
    if (!pending(tool) && lines === null && tool.output != null && fields(tool.output)) return null

    return (
      <>
        <Section label={translate(inputLabelKey)} hint={scope || null}>
          <Plain content={query} />
        </Section>
        {pending(tool) ? null : (
          <Section
            label={translate('tool.search.results')}
            hint={
              lines === null
                ? null
                : lines.length > 1
                  ? translate('tool.search.lineCountMany', { count: lines.length })
                  : translate('tool.search.lineCountOne', { count: lines.length })
            }
          >
            {lines === null ? (
              <Empty>{translate('tool.search.noResults')}</Empty>
            ) : (
              <Plain content={lines.join('\n')} />
            )}
          </Section>
        )}
      </>
    )
  }
}

/** Task-state icon and tone in progression order. */
interface TodoState {
  icon: ReactNode
  tone: string
}

const WAITING: TodoState = { icon: <Circle size={12} />, tone: 'text-ink-faint' }

const TODO_STATES: Record<string, TodoState> = {
  pending: WAITING,
  in_progress: { icon: <CircleDot size={12} />, tone: 'text-accent' },
  completed: { icon: <CircleCheck size={12} />, tone: 'text-positive' },
}

const todos: ToolView = (tool) => {
  const entries = list(tool.input, 'todos')
  if (entries === null) return null

  return (
    <Section label={translate('tool.todo.label')}>
      <ul className="flex flex-col gap-1 rounded-md border border-line bg-sunken p-2">
        {entries.map((entry, index) => {
          const status = text(entry, 'status') ?? 'pending'
          const state = TODO_STATES[status] ?? WAITING

          return (
            <li key={index} className="flex items-start gap-2 text-xs">
              <span className={cx('mt-0.5 shrink-0', state.tone)}>{state.icon}</span>
              <span
                className={cx(
                  'min-w-0',
                  status === 'completed' ? 'text-ink-faint line-through' : 'text-ink-soft',
                )}
              >
                {text(entry, 'content') ?? text(entry, 'activeForm') ?? ''}
              </span>
            </li>
          )
        })}
      </ul>
    </Section>
  )
}

/** Subagent reports are Markdown messages, not logs. */
const subAgent: ToolView = (tool) => {
  const prompt = text(tool.input, 'prompt')
  if (prompt === null) return null

  const report = pending(tool) ? null : outputText(tool.output)

  return (
    <>
      <Section
        label={translate('tool.subagent.instructions')}
        hint={[text(tool.input, 'subagent_type'), ...toolQualifiers(tool).map((qualifier) => qualifier.text)].filter(Boolean).join(' · ')}
      >
        <Plain content={prompt} />
      </Section>
      {report === null ? null : (
        <Section label={translate('tool.subagent.report')}>
          <Frame className="px-2 py-1.5">
            <Markdown text={report} />
          </Frame>
        </Section>
      )}
    </>
  )
}

const webFetch: ToolView = (tool, linked) => {
  const url = text(tool.input, 'url')
  if (url === null) return null

  const question = text(tool.input, 'prompt')
  const answer = pending(tool) ? null : outputText(tool.output)
  if (!pending(tool) && answer === null && fields(tool.output)) return null

  return (
    <>
      <Section label={translate('tool.webfetch.page')}>
        {linked ? <Plain content={url} /> : <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className="truncate rounded-md border border-line bg-sunken p-2 font-mono text-xs text-accent underline"
        >
          {url}
        </a>}
      </Section>
      {question === null ? null : (
        <Section label={translate('tool.webfetch.question')}>
          <Plain content={question} />
        </Section>
      )}
      {answer === null ? null : (
        <Section label={translate('tool.webfetch.answer')}>
          <Frame className="px-2 py-1.5">
            <Markdown text={answer} />
          </Frame>
        </Section>
      )}
    </>
  )
}

const plan: ToolView = (tool) => {
  const content = text(tool.input, 'plan')
  if (content === null) return null

  return (
    <Section label={translate('tool.plan.label')}>
      <Frame className="px-2 py-1.5">
        <Markdown text={content} />
      </Frame>
    </Section>
  )
}

/**
 * Claude's advisor: no question to show, since it rereads the conversation, and usually no advice
 * either, since the API encrypts it for Claude alone. Saying so beats an empty block, which reads
 * as a lost answer.
 */
const advisor: ToolView = (tool) => {
  const outcome = readAdvisorOutcome(tool.output)
  if (!pending(tool) && outcome === null) return null
  const input = fields(tool.input)
  const question = input && Object.keys(input).length > 0 ? JSON.stringify(input, null, 2) : null
  const usage = outcome?.usage
  const rows: [MessageKey, number][] = usage ? [
    ['tool.advisor.usage.input', usage.inputTokens],
    ['tool.advisor.usage.output', usage.outputTokens],
    ['tool.advisor.usage.cacheRead', usage.cacheReadTokens],
    ['tool.advisor.usage.cacheWrite', usage.cacheCreationTokens],
  ] : []
  const answer = outcome === null ? <Empty>{translate('tool.advisor.pending')}</Empty>
    : outcome.text ? <Frame className="px-2 py-1.5"><Markdown text={outcome.text} /></Frame>
    : <Empty>{outcome.status === 'unavailable'
      ? outcome.errorCode ? translate('tool.advisor.unavailable', { code: outcome.errorCode }) : translate('tool.advisor.unavailableUnknown')
      : translate(outcome.status === 'refused' ? 'tool.advisor.refusedText' : 'tool.advisor.redacted')}</Empty>
  return (
    <>
      <Section label={translate('tool.advisor.question')}>
        {question ? <Code content={question} language="json" /> : <Empty>{translate('tool.advisor.questionWhole')}</Empty>}
      </Section>
      <Section label={translate('tool.advisor.answer')}>{answer}</Section>
      {rows.length > 0 ? (
        <Section label={translate('tool.advisor.usage')} hint={outcome?.model}>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 rounded-md border border-line bg-sunken p-2 text-xs">
            {rows.map(([key, count]) => (
              <div key={key} className="col-span-2 grid grid-cols-subgrid">
                <dt className="text-ink-faint">{translate(key)}</dt>
                <dd className="min-w-0 font-mono text-ink-soft tabular-nums">{formatCount(count)}</dd>
              </div>
            ))}
          </dl>
        </Section>
      ) : null}
    </>
  )
}

/**
 * Fallback for tools without dedicated views: MCP, future CLI tools, and unexpected payloads. Short
 * fields fit definition lists for glanceable parameters; long or structured fields get blocks.
 * Indented JSON contained the same information but required reading it all.
 */
export const genericView: ToolView = (tool, linked) => {
  const input = fields(tool.input)
  const entries = input === null ? [] : Object.entries(input)
  const short = entries.filter(([, value]) => isShort(value))
  const long = entries.filter(([, value]) => !isShort(value))
  const output = pending(tool) ? null : tool.output
  const images = linked ? [] : imageBlocks(output)
  const imageText = images.length > 0 ? outputText(Array.isArray(output) ? output : fields(output)?.content) : null

  const rawInput = typeof tool.input === 'string' ? tool.input : null
  if (entries.length === 0 && output === null && rawInput === null) return null

  return (
    <>
      {rawInput !== null ? <Section label={translate('toolcall.payload.input')}><Plain content={rawInput} /></Section> : null}
      {short.length > 0 ? (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 rounded-md border border-line bg-sunken p-2 text-xs">
          {short.map(([key, value]) => (
            <div key={key} className="col-span-2 grid grid-cols-subgrid">
              <dt className="text-ink-faint">{key}</dt>
              <dd className="min-w-0 truncate font-mono text-ink-soft">{String(value)}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {long.map(([key, value]) => (
        <Section key={key} label={key}>
          {typeof value === 'string' ? (
            <Plain content={value} />
          ) : (
            <Code content={JSON.stringify(value, null, 2)} language="json" />
          )}
        </Section>
      ))}

      {images.length > 0 ? <Section label={translate('tool.viewImage.label')}>
        <ImageGallery images={images.map((image) => ({ src: `data:${image.mediaType};base64,${image.data}`, alt: translate('image.title') }))} />
        {imageText && <Plain content={imageText} />}
      </Section> : output === null ? null : outputText(output) !== null || Array.isArray(output) ? (
        <TextOutput tool={tool} />
      ) : (
        <Section label={translate('tool.output.label')}>
          <Code content={JSON.stringify(output, null, 2)} language="json" />
        </Section>
      )}
    </>
  )
}

/** Short enough for a list row without its own block. */
function isShort(value: unknown): boolean {
  if (value === null || typeof value === 'object') return false
  const rendered = String(value)
  return rendered.length <= 80 && !rendered.includes('\n')
}

/**
 * Views by normalized log tool name: adapters map Codex execution to Bash and file changes to Edit
 * (I3). Task and Agent identify the same tool depending on CLI version. Keys are checked against
 * `CANONICAL_TOOLS`: a misspelt one would leave every call of that tool without its view.
 */
export const VIEWS: Record<string, ToolView> = {
  Bash: bash,
  Read: read,
  ViewImage: viewImage,
  Write: write,
  Edit: edit,
  ApplyPatch: edit,
  Glob: matchesView('tool.search.patternLabel', ['pattern']),
  Grep: matchesView('tool.search.patternLabel', ['pattern']),
  WebSearch: matchesView('tool.search.queryLabel', ['query']),
  TodoWrite: todos,
  Task: subAgent,
  Agent: subAgent,
  WebFetch: webFetch,
  ExitPlanMode: plan,
  advisor,
} satisfies Partial<Record<CanonicalToolName | typeof ADVISOR_TOOL, ToolView>>
