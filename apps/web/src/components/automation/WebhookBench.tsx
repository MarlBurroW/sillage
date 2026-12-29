import { ChevronDown, ChevronRight, CircleCheck, CircleSlash, CircleX, Copy, FlaskConical, Filter, LoaderCircle, TextCursorInput, TriangleAlert, Webhook, X } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { MAX_AUTOMATION_RULES, type WebhookTestResult } from '@sillage/protocol'
import { describeReason, parseHeaders, promptParts, useWebhookCurl } from '../../lib/automations'
import { useCopy } from '../../lib/clipboard'
import { useTranslate } from '../../lib/i18n'
import { useRovingFocus } from '../../lib/roving-focus'
import { Button, CodeBlock, IconButton, InfoHint, RowCause, Segmented, Select, TextArea, Tooltip } from '../ui'
import { benchChoice, benchChoices, missingPaths } from './bench'
import { childrenOf, valuePreview } from './payload'
import { ScriptEditor } from './ScriptEditor'
import type { WebhookEditorModel } from './use-webhook-editor'

type BenchPart = 'prompt' | 'call' | 'script'

/**
 * The test bench: a call, an example or one that came, and what the settings as they are written
 * would do with it. Beside them where the page is wide enough for both, alone under its tab otherwise:
 * the same one, which keeps its call and what it shows.
 */
export function WebhookBench({ editor, hidden }: { editor: WebhookEditorModel; hidden: boolean }) {
  const t = useTranslate()
  const [part, setPart] = useState<BenchPart>('prompt')
  const { task, webhook, list, bench, loadingDelivery, tested, testPending, testError, retest } = editor
  const { value, choose } = benchChoice(editor)
  // Each key typed asks again: the former answer stands until the next one, instead of blinking.
  const [kept, setKept] = useState<WebhookTestResult>()
  useEffect(() => { if (tested) setKept(tested) }, [tested])
  const result = tested ?? kept

  const curl = useWebhookCurl(task.id)
  const command = useCopy()
  const [asked, setAsked] = useState<string | null>(null)
  const about = JSON.stringify([bench.headersText, bench.body])
  // A command says one call: another on the bench, and it would send the former.
  const shown = curl.data && asked === about ? curl.data.command : null
  const copyCommand = () => {
    setAsked(about)
    curl.mutate({ headers: parseHeaders(bench.headersText).headers, body: bench.body }, { onSuccess: (data) => command.copy(data.command) })
  }

  return (
    <section aria-label={t('automation.bench.title')} hidden={hidden} className="hook-bench" data-hook-bench="">
      <div className="hook-bench-head">
        <h2>{t('automation.bench.title')}</h2>
        <InfoHint label={t('automation.bench.title')}>{t('automation.bench.description')}</InfoHint>
        <span className="flex-1" />
        <Tooltip label={t('automation.bench.curlIntro')}>
          <Button size="low" variant="ghost" icon={<Copy size={14} />} busy={curl.isPending} data-hook-curl="" onClick={copyCommand}>{t(command.state === 'copied' ? 'automation.bench.curlCopied' : 'automation.bench.curl')}</Button>
        </Tooltip>
      </div>
      <div className="hook-bench-body scroll-y">
        {curl.error ? <RowCause live tone="critical">{curl.error.message}</RowCause> : null}
        {shown ? (
          <div className="hook-side">
            <p className="hook-cap"><span>{t('automations.hook.bench.command')}</span><IconButton size="sm" label={t('automations.hook.bench.command.close')} onClick={() => setAsked(null)}><X size={16} /></IconButton></p>
            <CodeBlock wrap code={shown} label={t('automations.hook.bench.command')} className="hook-command" />
          </div>
        ) : null}
        <div className="hook-side">
          <Select placeholder={t('automation.bench.call')} value={value} onChange={choose} options={benchChoices(list, webhook.template, t).map((choice) => ({ ...choice, icon: choice.value.startsWith('delivery') ? <Webhook size={16} /> : <FlaskConical size={16} /> }))} />
          {bench.edited || loadingDelivery ? (
            <p className="hook-cap" role="status">
              {loadingDelivery ? <><LoaderCircle size={14} aria-hidden className="motion-safe:animate-spin" />{t('schedule.loading')}</> : <>
                <span>{t('automation.bench.edited')}</span><button type="button" className="hook-link" onClick={() => choose(value)}>{t('automation.bench.reset')}</button>
              </>}
            </p>
          ) : null}
        </div>
        <Verdict result={result} pending={testPending} error={testError} onRetry={retest} />
        <div className="flex"><Segmented<BenchPart> low tabs label={t('automation.bench.title')} value={part} onChange={setPart} options={[
          { value: 'prompt', label: t('automation.bench.tab.prompt') },
          { value: 'call', label: t('automation.bench.tab.call') },
          { value: 'script', label: t('automation.bench.tab.script') },
        ]} /></div>
        {part === 'prompt' ? <PromptSide editor={editor} result={result} /> : part === 'call' ? <CallSide editor={editor} /> : <ScriptSide result={result} written={editor.settings.script.trim() !== ''} />}
      </div>
    </section>
  )
}

function Verdict({ result, pending, error, onRetry }: { result: WebhookTestResult | undefined; pending: boolean; error: Error | null; onRetry: () => void }) {
  const t = useTranslate()
  const box = (outcome: string, icon: ReactNode, words: ReactNode, action?: ReactNode) => <div role="status" className="hook-verdict" data-outcome={outcome}>{icon}<span className="min-w-0 flex-1">{words}</span>{action}</div>
  if (error && !pending) return box('error', <CircleX size={16} aria-hidden className="text-critical" />, error.message, <Button size="low" variant="secondary" onClick={onRetry}>{t('editor.retry')}</Button>)
  // There is always a call on the bench: before its first answer, one is on its way.
  if (!result) return box('waiting', <FlaskConical size={16} aria-hidden className="text-ink-faint" />, t('automation.test.running'))
  const reason = result.reason ? describeReason(result.reason, t) : ''
  if (result.verdict === 'script_error') return box('error', <CircleX size={16} aria-hidden className="text-critical" />, reason)
  if (result.verdict !== 'launch') return box('ignored', <CircleSlash size={16} aria-hidden className="text-ink-faint" />, t('automation.test.ignored', { reason }))
  if (result.reason) return box('refused', <TriangleAlert size={16} aria-hidden className="text-caution" />, t('automation.test.chainRefused', { reason }))
  return box('launch', <CircleCheck size={16} aria-hidden className="text-positive" />, result.subject ? t('automation.test.launchSubject', { subject: result.subject }) : t('automation.test.launch'))
}

/** What the session would read, what comes from the call apart from what the prompt says by itself. */
function PromptSide({ editor, result }: { editor: WebhookEditorModel; result: WebhookTestResult | undefined }) {
  const t = useTranslate()
  const [full, setFull] = useState(false)
  if (!result) return null
  const { prompt, event } = editor
  const parts = promptParts(prompt, { ...event, vars: result.vars, subject: result.subject ?? '' })
  // The server has the last word: written over since, or cut differently, the text stands alone.
  const same = parts.map((part) => part.text).join('') === result.prompt
  const words = same ? parts.map((part, index) => part.filled ? <mark key={index} data-filled={part.filled}>{part.text}</mark> : part.text) : result.prompt
  const at = result.message.indexOf(result.prompt)
  const missing = missingPaths(result.prompt)
  return (
    <div className="hook-side">
      <p className="hook-cap">
        <span>{t(result.verdict === 'launch' ? 'automations.hook.bench.promptLaunch' : 'automations.hook.bench.promptIgnored')}</span>
        <Tooltip label={t('automations.hook.bench.full.hint')}><button type="button" className="hook-link" aria-pressed={full} data-hook-full="" onClick={() => setFull(!full)}>{t(full ? 'automations.hook.bench.promptOnly' : 'automation.bench.fullMessage')}</button></Tooltip>
      </p>
      {missing.length > 0 ? <RowCause>{t('automation.prompt.missing', { paths: missing.join(', ') })}</RowCause> : null}
      <div className="hook-out" data-selectable="" data-hook-out="">
        {!full ? words : at < 0 ? result.message : <><span className="text-ink-faint">{result.message.slice(0, at)}</span>{words}<span className="text-ink-faint">{result.message.slice(at + result.prompt.length)}</span></>}
      </div>
    </div>
  )
}

function CallSide({ editor }: { editor: WebhookEditorModel }) {
  const t = useTranslate()
  const { bench, editCall, event } = editor
  const [byHand, setByHand] = useState(false)
  const [side, setSide] = useState<'payload' | 'headers'>('payload')
  const { invalid } = parseHeaders(bench.headersText)
  const json = event.payload !== null || bench.body.trim() === ''
  const notJson = json ? null : <RowCause>{t('automation.bench.notJson')}</RowCause>
  return (
    <div className="hook-side">
      <p className="hook-cap">
        <span>{t(byHand ? 'automations.hook.bench.headers' : 'automations.hook.bench.explore')}</span>
        <Tooltip label={byHand ? undefined : t('automations.hook.bench.edit.hint')}><button type="button" className="hook-link" data-hook-by-hand={byHand} onClick={() => setByHand(!byHand)}>{t(byHand ? 'automation.bench.view.explore' : 'automation.bench.view.edit')}</button></Tooltip>
      </p>
      {bench.truncated ? <RowCause>{t('automation.sample.truncated')}</RowCause> : null}
      {byHand ? <>
        <TextArea code rows={4} aria-label={t('automation.bench.headers')} value={bench.headersText} onChange={(change) => editCall({ ...bench, headersText: change.target.value, edited: true })} />
        {invalid > 0 ? <RowCause>{t('automation.bench.headersInvalid', { count: invalid })}</RowCause> : null}
        <p className="hook-label">{t('automation.bench.body')}</p>
        {/* Another call, another editor: its text is where it starts, not what follows. */}
        <ScriptEditor key={`${bench.source.kind}:${bench.source.id}`} value={bench.body} onChange={(body) => editCall({ ...bench, body, edited: true })} label={t('automation.bench.body')} language="payload.json" maxHeight="22rem" className="hook-editor" />
        {notJson}
      </> : <>
        <div className="flex"><Segmented low tabs label={t('automations.hook.bench.part')} value={side} onChange={setSide} options={[
          { value: 'payload', label: t('automation.sample.payload') },
          { value: 'headers', label: t('automation.sample.headers') },
        ]} /></div>
        {side === 'payload' && !json ? notJson : <CallTree key={side} root={side} value={side === 'payload' ? event.payload : event.headers} editor={editor} />}
      </>}
    </div>
  )
}

/** The call field by field: each can become a condition, or go in the prompt, without its path being written. */
function CallTree({ root, value, editor }: { root: string; value: unknown; editor: WebhookEditorModel }) {
  const t = useTranslate()
  const list = useRovingFocus<HTMLUListElement>({ rows: '.hook-leaf' })
  const inside = childrenOf(value)
  if (inside.length === 0) return <p className="hook-cap">{t('automation.tree.empty')}</p>
  return <ul ref={list} className="hook-tree">{inside.map(([key, child]) => <Leaf key={key} name={key} value={child} path={`${root}.${key}`} depth={0} editor={editor} />)}</ul>
}

function Leaf({ name, value, path, depth, editor }: { name: string; value: unknown; path: string; depth: number; editor: WebhookEditorModel }) {
  const t = useTranslate()
  const branch = value !== null && typeof value === 'object'
  // What an event is about is one level down: its action, its issue, who did it.
  const [open, setOpen] = useState(depth < 1)
  const full = editor.settings.conditions.rules.length >= MAX_AUTOMATION_RULES
  const words = <>
    <span className="hook-leaf-name" style={{ paddingLeft: `${depth * 14}px` }}>
      <span className="hook-leaf-fold">{branch ? open ? <ChevronDown size={12} aria-hidden /> : <ChevronRight size={12} aria-hidden /> : null}</span>
      <span className="truncate">{name}</span>
    </span>
    <span className="hook-leaf-value truncate" data-kind={value === null ? 'null' : typeof value}>{valuePreview(value)}</span>
  </>
  const filter = t('automation.tree.filter', { path })
  const insert = t('automation.tree.insert', { path })
  return (
    <li>
      <div className="hook-leaf" data-path={path}>
        {branch ? <button type="button" aria-expanded={open} className="hook-leaf-words" onClick={() => setOpen(!open)}>{words}</button> : <div className="hook-leaf-words">{words}</div>}
        <span className="hook-leaf-keys">
          <IconButton size="sm" label={full ? t('automations.hook.condition.max', { max: MAX_AUTOMATION_RULES }) : filter} aria-disabled={full || undefined} onClick={() => { if (!full) editor.filterOn(path, value) }}><Filter size={16} /></IconButton>
          <IconButton size="sm" label={insert} onClick={() => editor.insert(path)}><TextCursorInput size={16} /></IconButton>
        </span>
      </div>
      {branch && open ? <ul>{childrenOf(value).map(([key, child]) => <Leaf key={key} name={key} value={child} path={`${path}.${key}`} depth={depth + 1} editor={editor} />)}</ul> : null}
    </li>
  )
}

function ScriptSide({ result, written }: { result: WebhookTestResult | undefined; written: boolean }) {
  const t = useTranslate()
  if (!written || !result?.script.ran) return <p className="hook-cap">{t(written ? 'automation.bench.scriptNotRun' : 'automation.bench.noScript')}</p>
  const { error, result: returned, durationMs, logs } = result.script
  const names = Object.keys(result.vars)
  return (
    <div className="hook-side" data-hook-script-says="">
      {error ? <RowCause tone="critical">{describeReason(error, t)}</RowCause> : <>
        <p className="hook-cap">{t('automations.hook.bench.ran', { ms: durationMs })}</p>
        <pre className="hook-out" data-code="" data-selectable="">{JSON.stringify(returned, null, 2)}</pre>
        {names.length > 0 ? <p className="hook-cap">{t('automation.script.varsHint', { names: names.map((name) => `{{vars.${name}}}`).join(', ') })}</p> : null}
      </>}
      {logs.length > 0 ? <>
        <p className="hook-label">{t('automation.script.logs')}</p>
        <pre className="hook-out" data-code="" data-selectable="">{logs.join('\n')}</pre>
      </> : null}
    </div>
  )
}
