import { ArrowUpRight, Check, Copy, Ellipsis, FlaskConical, RotateCcw, Webhook } from 'lucide-react'
import { useId, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { AutomationEvent, WebhookTestResult } from '@sillage/protocol'
import { describeReason, parseHeaders, useReplayDelivery, useWebhookCurl } from '../../lib/automations'
import { useCopy } from '../../lib/clipboard'
import { relativeDate } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { fieldAttributes } from '../../lib/field-kind'
import { Badge, Banner, Button, Card, CardBody, CardHeader, ClampedBlock, EmptyState, IconButton, Menu, MenuItem, Segmented, Select, Switch } from '../ui'
import { VERDICTS, benchChoice, benchChoices, callName, callSession, missingPaths, refusedCall } from './bench'
import { PayloadTree } from './PayloadTree'
import { ScriptEditor } from './ScriptEditor'
import type { BenchCall, WebhookEditorModel } from './use-webhook-editor'

/** The bench on a phone: a call, what the settings as they are written would do with it, and what the session would read. */
export function TestBench({ editor }: { editor: WebhookEditorModel }) {
  const t = useTranslate()
  const [view, setView] = useState<'prompt' | 'call' | 'script'>('prompt')
  const { task, webhook, list, bench: call, editCall, loadingDelivery, event, tested: result, testPending: pending, testError: error, settings, filterOn, insert } = editor
  const { value, choose } = benchChoice(editor)
  return (
    <section aria-label={t('automation.bench.title')}>
      <Card>
        <CardHeader title={t('automation.bench.title')} description={t('automation.bench.description')} />
        <CardBody><div className="flex min-w-0 flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Select label={t('automation.bench.call')} value={value} onChange={choose} options={benchChoices(list, webhook.template, t)} />
            {call.edited ? (
              <p className="flex items-center gap-1.5 text-xs text-ink-faint">
                {t('automation.bench.edited')}
                <button type="button" className="text-accent hover:underline" onClick={() => choose(value)}>
                  {t('automation.bench.reset')}
                </button>
              </p>
            ) : null}
            {loadingDelivery ? <p className="text-xs text-ink-faint">{t('schedule.loading')}</p> : null}
          </div>

          <BenchVerdict result={result} pending={pending} error={error} />

          <Segmented tabs fill
            label={t('automation.bench.title')}
            value={view}
            onChange={setView}
            options={[
              { value: 'prompt', label: t('automation.bench.tab.prompt') },
              { value: 'call', label: t('automation.bench.tab.call') },
              { value: 'script', label: t('automation.bench.tab.script') },
            ]}
          />

          {view === 'prompt' ? <PromptView result={result} /> : null}
          {view === 'call' ? <CallView taskId={task.id} call={call} onCall={editCall} event={event} onFilter={filterOn} onInsert={insert} /> : null}
          {view === 'script' ? <ScriptView result={result} hasScript={settings.script.trim() !== ''} /> : null}
        </div></CardBody>
      </Card>
    </section>
  )
}

/** Bench-call verdict and explanation. */
function BenchVerdict({ result, pending, error }: { result: WebhookTestResult | undefined; pending: boolean; error: Error | null }) {
  const t = useTranslate()
  if (error) return <Banner>{error.message}</Banner>
  if (!result) return <Banner tone="info">{t(pending ? 'automation.test.running' : 'automation.test.idle')}</Banner>
  const reason = result.reason ? describeReason(result.reason, t) : ''
  if (result.verdict === 'launch' && result.reason) return <Banner tone="caution">{t('automation.test.chainRefused', { reason })}</Banner>
  if (result.verdict === 'launch') {
    return (
      <Banner tone="positive">
        {result.subject ? t('automation.test.launchSubject', { subject: result.subject }) : t('automation.test.launch')}
      </Banner>
    )
  }
  // Script errors already explain themselves without extra prefixes.
  if (result.verdict === 'script_error') return <Banner>{reason}</Banner>
  return <Banner tone="info">{t('automation.test.ignored', { reason })}</Banner>
}

function PromptView({ result }: { result: WebhookTestResult | undefined }) {
  const t = useTranslate()
  const [full, setFull] = useState(false)
  if (!result) return null
  const missing = missingPaths(result.prompt)
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-ink-faint">
          {t(result.verdict === 'launch' ? 'automation.bench.promptLaunch' : 'automation.bench.promptIgnored')}
        </p>
        <label className="flex shrink-0 items-center gap-2 text-xs text-ink-soft">
          {t('automation.bench.fullMessage')}
          <Switch checked={full} onCheckedChange={setFull} label={t('automation.bench.fullMessage')} />
        </label>
      </div>
      {missing.length > 0 ? <Banner tone="caution">{t('automation.prompt.missing', { paths: missing.join(', ') })}</Banner> : null}
      <ClampedBlock max="28rem" title={t('automation.bench.fullMessage')} className="min-h-24 rounded-md border border-line bg-surface-high px-3 py-2 font-sans text-sm leading-relaxed text-ink">
        <pre className="[font:inherit] whitespace-pre-wrap">{full ? result.message : result.prompt}</pre>
      </ClampedBlock>
    </div>
  )
}

function CallView({
  taskId,
  call,
  onCall,
  event,
  onFilter,
  onInsert,
}: {
  taskId: string
  call: BenchCall
  onCall: (call: BenchCall) => void
  event: AutomationEvent
  onFilter: (path: string, value: unknown) => void
  onInsert: (path: string) => void
}) {
  const t = useTranslate()
  const headersId = useId()
  const [mode, setMode] = useState<'explore' | 'edit'>('explore')
  const [part, setPart] = useState<'payload' | 'headers'>('payload')
  const curl = useWebhookCurl(taskId)
  const curlCopy = useCopy()
  const { headers, invalid } = parseHeaders(call.headersText)
  const json = event.payload !== null || call.body.trim() === ''

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <Segmented tabs fill
        label={t('automation.bench.tab.call')}
        value={mode}
        onChange={setMode}
        options={[
          { value: 'explore', label: t('automation.bench.view.explore') },
          { value: 'edit', label: t('automation.bench.view.edit') },
        ]}
      />
      {call.truncated ? <Banner tone="caution">{t('automation.sample.truncated')}</Banner> : null}

      {mode === 'explore' ? (
        <>
          <p className="text-xs text-ink-faint">{t('automation.bench.exploreHint')}</p>
          <Segmented tabs fill
            label={t('automation.bench.view.explore')}
            value={part}
            onChange={setPart}
            options={[
              { value: 'payload', label: t('automation.sample.payload') },
              { value: 'headers', label: t('automation.sample.headers') },
            ]}
          />
          <div className="overflow-auto rounded-md border border-line px-1 py-1 pointer-fine:max-h-[28rem]">
            {part === 'payload' ? (
              json ? <PayloadTree value={event.payload} root="payload" onFilter={onFilter} onInsert={onInsert} /> : <p className="px-2 py-2 text-xs sg-notice sg-notice-caution sg-notice-message">{t('automation.bench.notJson')}</p>
            ) : (
              <PayloadTree value={event.headers} root="headers" onFilter={onFilter} onInsert={onInsert} />
            )}
          </div>
        </>
      ) : (
        <>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={headersId} className="text-sm font-medium text-ink-soft">{t('automation.bench.headers')}</label>
            <textarea
              id={headersId}
              rows={3}
              {...fieldAttributes('code')}
              value={call.headersText}
              onChange={(change) => onCall({ ...call, headersText: change.target.value, edited: true })}
              className="rounded-md border border-line bg-sunken px-3 py-2 font-mono text-xs text-ink outline-none transition-colors hover:border-line-strong focus:border-accent"
            />
            <p className="text-xs text-ink-faint">{t('automation.bench.headersHint')}</p>
            {invalid > 0 ? <p className="text-xs sg-notice sg-notice-caution sg-notice-message">{t('automation.bench.headersInvalid', { count: invalid })}</p> : null}
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-ink-soft">{t('automation.bench.body')}</span>
            {/* Remount for each loaded call because editor text is initial state. */}
            <ScriptEditor
              key={`${call.source.kind}:${call.source.id}`}
              value={call.body}
              onChange={(body) => onCall({ ...call, body, edited: true })}
              label={t('automation.bench.body')}
              language="payload.json"
              maxHeight="22rem"
            />
            {!json ? <p className="text-xs sg-notice sg-notice-caution sg-notice-message">{t('automation.bench.notJson')}</p> : null}
          </div>
        </>
      )}

      <div className="flex flex-col gap-2 border-t border-line pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 flex-1 text-xs text-ink-faint">{t('automation.bench.curlIntro')}</p>
          <Button
            size="sm"
            variant="secondary"
            icon={curlCopy.state === 'copied' ? <Check size={14} /> : <Copy size={14} />}
            disabled={curl.isPending}
            onClick={() => curl.mutate({ headers, body: call.body }, { onSuccess: (data) => curlCopy.copy(data.command) })}
          >
            {t(curlCopy.state === 'copied' ? 'automation.bench.curlCopied' : 'automation.bench.curl')}
          </Button>
        </div>
        {curl.error ? <Banner>{curl.error.message}</Banner> : null}
        {curl.data ? (
          <ClampedBlock max="10rem" title={t('automation.bench.curl')} className="rounded-md border border-line bg-surface-high px-3 py-2 font-mono text-xs break-all text-ink-soft"><pre className="[font:inherit] whitespace-pre-wrap">{curl.data.command}</pre></ClampedBlock>
        ) : null}
      </div>
    </div>
  )
}

function ScriptView({ result, hasScript }: { result: WebhookTestResult | undefined; hasScript: boolean }) {
  const t = useTranslate()
  if (!hasScript) return <p className="text-sm text-ink-faint">{t('automation.bench.noScript')}</p>
  if (!result?.script.ran) return <p className="text-sm text-ink-faint">{t('automation.bench.scriptNotRun')}</p>
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {result.script.error ? (
        <Banner>{describeReason(result.script.error, t)}</Banner>
      ) : (
        <div className="flex flex-col gap-1">
          <p className="text-xs text-ink-faint">{t('automation.script.result', { ms: result.script.durationMs })}</p>
          <ClampedBlock max="12rem" title={t('automation.script.result', { ms: result.script.durationMs })} className="rounded-md border border-line bg-surface-high px-3 py-2 font-mono text-xs text-ink-soft">
            <pre className="[font:inherit] whitespace-pre-wrap">{JSON.stringify(result.script.result, null, 2)}</pre>
          </ClampedBlock>
          {Object.keys(result.vars).length > 0 ? (
            <p className="text-xs text-ink-faint">{t('automation.script.varsHint', { names: Object.keys(result.vars).map((name) => `{{vars.${name}}}`).join(', ') })}</p>
          ) : null}
        </div>
      )}
      {result.script.logs.length > 0 ? (
        <div className="flex flex-col gap-1">
          <p className="text-xs text-ink-faint">{t('automation.script.logs')}</p>
          <ClampedBlock max="10rem" title={t('automation.script.logs')} className="rounded-md border border-line bg-surface-high px-3 py-2 font-mono text-xs text-ink-soft"><pre className="[font:inherit] whitespace-pre-wrap">{result.script.logs.join('\n')}</pre></ClampedBlock>
        </div>
      ) : null}
    </div>
  )
}

// --- Log --------------------------------------------------------------------------------

export function AutomationJournal({ editor }: { editor: WebhookEditorModel }) {
  const t = useTranslate()
  const { task, list: deliveries, deliveries: { isPending: loading }, loadDelivery, navigate: show } = editor
  const replay = useReplayDelivery(task.id)
  const navigate = useNavigate()
  const attempt = (id: string) => { loadDelivery(id); show('test') }
  return (
    <div className="-mx-4 flex min-w-0 flex-col">
      {replay.error ? <div className="px-4 pb-2"><Banner>{replay.error.message}</Banner></div> : null}
      {loading ? null : deliveries.length === 0 ? (
        <EmptyState alone icon={<Webhook />} title={t('automation.journal.none')} description={t('automation.journal.noneHint')} />
      ) : <>
        <CardHeader title={t('automation.journal.title')} description={t('automation.journal.description')} />
        <ul>
          {deliveries.map((row) => {
            const verdict = VERDICTS[row.verdict]
            const reason = row.reason ? describeReason(row.reason, t) : null
            const refused = refusedCall(row)
            const session = callSession(row, task.projectId)
            const text = <span className="list-line-text">
              <span className="list-line-title">{callName(row, t)}{row.subject ? ` #${row.subject}` : null}</span>
              <span className="list-line-detail">
                <Badge tone={verdict.tone}>{t(verdict.label)}</Badge>
                <span className="shrink-0">{relativeDate(row.receivedAt)}</span>
                {reason ? <span className="truncate">· {reason}</span> : null}
              </span>
            </span>
            return (
              <li key={row.id} className="flex items-center pr-1">
                {refused ? <div className="list-line min-w-0 flex-1">{text}</div>
                  : <button type="button" className="list-line min-w-0 flex-1" onClick={() => attempt(row.id)}>{text}</button>}
                {refused ? null : (
                  <Menu trigger={<IconButton label={t('actions.more')}><Ellipsis size={18} /></IconButton>}>
                    <MenuItem icon={<FlaskConical size={16} />} onSelect={() => attempt(row.id)}>{t('automation.journal.try')}</MenuItem>
                    {session ? <MenuItem icon={<ArrowUpRight size={16} />} onSelect={() => navigate(session)}>{t('automation.deliveries.openSession')}</MenuItem> : null}
                    <MenuItem icon={<RotateCcw size={16} />} disabled={replay.isPending} onSelect={() => replay.mutate(row.id)}>{t('automation.deliveries.replay')}</MenuItem>
                  </Menu>
                )}
              </li>
            )
          })}
        </ul>
      </>}
    </div>
  )
}
