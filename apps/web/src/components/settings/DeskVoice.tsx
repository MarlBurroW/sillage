import {
  cleanupProvider,
  liveModel,
  offersVoiceJob,
  resolveCleanup,
  resolveVoiceJob,
  VOICE_JOBS,
  VOICE_PROVIDER_IDS,
  type CustomVoiceJob,
  type VoiceJob,
  type VoiceProviderId,
  type VoiceSettings,
  type VoiceTarget,
} from '@sillage/protocol'
import { AudioLines, Check, Ellipsis, Mic, Pencil, Plug, Plus, Server, SpellCheck, Square, Trash2, Unplug } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useFeature, useUpdateFeatures } from '../../lib/features'
import { useTranslate } from '../../lib/i18n'
import { useSpokenLanguage } from '../../lib/user-settings'
import { jobNames, useUpdateVoice } from '../../lib/voice/api'
import { Dictation, type DictationState } from '../../lib/voice/dictation'
import { useBrowserDictates } from '../../lib/voice/dictation-choice'
import { useParakeet } from '../../lib/voice/parakeet'
import { FeatureSwitch } from '../features/FeatureSwitch'
import { Banner, Button, ConfirmDialog, ContextMenuItem, DataTable, IconButton, ListCard, ListCards, Menu, MenuItem, NothingHere, PageNotice, RowCause, StateTile, Switch, TableName, Tabs, Tag } from '../ui'
import type { ConnectDialogProps } from '../voice/ConnectDialog'
import { DisconnectProvider } from '../voice/DisconnectProvider'
import { BrowserDictationRow, CuesRow, JobRow, ListeningModelRow, ownerOf, SpeechModelRow, SpokenLanguageRow, TurnRows, VoiceRows } from '../voice/VoiceControls'
import { useSettingsTab } from './settings-tab'
import { SettingsGroup, SettingsRow } from './SettingsKit'
import { voiceProvider, type VoiceProviderState } from './voice-provider'

type Tab = 'dictation' | 'mode' | 'providers'
type Connect = Pick<ConnectDialogProps, 'needs' | 'provider' | 'jobs' | 'device'>

/**
 * Settings › Voice on larger screens: what one dictates, what Sillage answers, and who does the work,
 * which an administrator alone chooses. The rows are those of a phone (`VoiceSettingsPage`).
 */
export function DeskVoice({ voice, isAdmin, onConnect }: { voice: VoiceSettings; isAdmin: boolean; onConnect: (options: Connect) => void }) {
  const t = useTranslate()
  const [tab, open] = useSettingsTab<Tab>(isAdmin ? ['dictation', 'mode', 'providers'] : ['dictation', 'mode'])
  const on = useFeature('voice')
  const enable = useUpdateFeatures()
  const listening = resolveVoiceJob(voice, 'listening')
  const speaking = resolveVoiceJob(voice, 'speaking')

  return (
    <Tabs label={t('settings.section.voice')} value={tab} onChange={open}
      tabs={[
        { value: 'dictation', label: t('voice.tab.dictation') },
        { value: 'mode', label: t('voice.tab.mode') },
        ...(isAdmin ? [{ value: 'providers' as const, label: t('voice.tab.providers') }] : []),
      ]}>
      {on ? <MissingHalf isAdmin={isAdmin} hears={listening !== null} speaks={speaking !== null} onConnect={onConnect} /> : null}
      {tab === 'providers' ? <Providers voice={voice} onConnect={onConnect} /> : !on ? (
        <ListCard content="bare">
          <StateTile icon={<AudioLines size={22} />} title={t('voice.off.title')} text={t('voice.empty.body')}
            action={<span data-feature-switch="voice"><Button size="sm" busy={enable.isPending} onClick={() => enable.mutate({ voice: true })}>{t('voice.off.action')}</Button></span>} />
        </ListCard>
      ) : tab === 'mode' ? (
        <ListCards>
          {speaking ? <SettingsGroup title={t('voice.group.voice')}><VoiceRows /><SpeechModelRow /></SettingsGroup> : null}
          {/* The other half is missing: how a conversation goes can still be set before it is there. */}
          <SettingsGroup title={t('voice.group.conversation')}>
            <TurnRows />
            <CuesRow />
            <ListeningModelRow />
          </SettingsGroup>
        </ListCards>
      ) : (
        <ListCards>
          <FeatureSwitch id="voice"><SpokenLanguageRow /></FeatureSwitch>
          <SettingsGroup title={t('voice.dictation.title')} hint={t('voice.dictation.hint')}>
            <TranscriptionRow voice={voice} listening={listening} />
            <BrowserDictationRow />
          </SettingsGroup>
        </ListCards>
      )}
    </Tabs>
  )
}

/** Voice is on, and nobody listens, or nobody speaks: said once, at the top, whatever the tab. */
function MissingHalf({ isAdmin, hears, speaks, onConnect }: { isAdmin: boolean; hears: boolean; speaks: boolean; onConnect: (options: Connect) => void }) {
  const t = useTranslate()
  const { data: parakeet } = useParakeet(isAdmin)
  if ((hears && speaks) || parakeet?.state === 'installing') return null
  const half = hears ? 'speaking' : 'listening'
  const nothing = !hears && !speaks
  return (
    <PageNotice box className="mb-4" icon={<Plug size={16} aria-hidden="true" className="text-caution" />} action={!isAdmin ? undefined : nothing ? (
      <span className="flex shrink-0 gap-2">
        <Button size="low" variant="secondary" onClick={() => onConnect({ needs: ['listening'], device: true })}>{t('voice.connect.title.dictation')}</Button>
        <Button size="low" variant="secondary" onClick={() => onConnect({ needs: VOICE_JOBS })}>{t('voice.connect.title.mode')}</Button>
      </span>
    ) : <Button size="low" variant="secondary" onClick={() => onConnect({ needs: VOICE_JOBS })}>{t(`voice.connect.${half}`)}</Button>}>
      <b>{t(nothing ? isAdmin ? 'voice.empty.title' : 'voice.unconfigured.title' : `voice.missing.${half}`)}</b>{' '}
      <span>{t(!isAdmin ? nothing ? 'voice.unconfigured.body' : 'voice.missing.ask' : nothing ? 'voice.empty.body' : `voice.missing.${half}.hint`)}</span>
    </PageNotice>
  )
}

/** Who writes down what is dictated, tried on the spot: the microphone, the key and the language all at once. */
function TranscriptionRow({ voice, listening }: { voice: VoiceSettings; listening: VoiceTarget | null }) {
  const t = useTranslate()
  const browser = useBrowserDictates()
  const language = useSpokenLanguage()
  const dictation = useRef<Dictation | null>(null)
  const [state, setState] = useState<DictationState>('idle')
  const [words, setWords] = useState('')
  const [error, setError] = useState<string | null>(null)
  useEffect(() => () => dictation.current?.cancel(), [])

  const ready = browser || listening !== null
  const start = () => {
    setWords('')
    setError(null)
    const live = browser || (listening !== null && liveModel(listening.provider) !== null)
    dictation.current = new Dictation({ browser, live, corrected: resolveCleanup(voice) !== null, language, projectId: undefined }, { onWords: setWords, onError: setError, onState: setState })
    void dictation.current.start()
  }
  const recording = state === 'recording'
  return (
    <SettingsRow icon={<Mic size={16} />}
      title={<>{t('voice.job.listening')}{ready ? <Tag tone="positive">{t('voice.dictation.ready')}</Tag> : null}</>}
      detail={browser ? t('voice.browser.title') : listening ? [ownerOf(listening), t(listening.provider === 'parakeet' ? 'voice.where.here' : liveModel(listening.provider) ? 'voice.provider.live' : 'voice.provider.afterDictation')].join(', ') : t('voice.job.nobody')}
      below={error ? <RowCause live tone="critical">{error}</RowCause> : words ? <RowCause live tone="info">« {words} »</RowCause> : undefined}>
      {ready ? (
        <Button size="sm" variant="secondary" aria-pressed={recording} busy={state !== 'idle' && !recording} icon={recording ? <Square size={16} /> : <Mic size={16} />}
          onClick={() => (recording ? void dictation.current?.finish() : start())}>{t(recording ? 'voice.try.stop' : 'voice.try')}</Button>
      ) : null}
    </SettingsRow>
  )
}

/** Who does what comes first: it is what one opens this tab to know. */
function Providers({ voice, onConnect }: { voice: VoiceSettings; onConnect: (options: Connect) => void }) {
  const t = useTranslate()
  const { data: parakeet } = useParakeet()
  const servers = VOICE_JOBS.flatMap((job) => { const own = voice[job]; return own?.provider === 'custom' ? [{ job, server: own }] : [] })
  const [leaving, setLeaving] = useState<VoiceProviderId | null>(null)
  const [asking, setAsking] = useState(false)
  // Those one has, then those one could have.
  const rows = VOICE_PROVIDER_IDS.map((id) => voiceProvider(id, voice, parakeet)).sort((a, b) => Number(Boolean(b.connection)) - Number(Boolean(a.connection)))
  const connect = (id: VoiceProviderId) => onConnect({ needs: [], provider: id })
  const leave = (id: VoiceProviderId) => { setLeaving(id); setAsking(true) }
  return (
    <ListCards>
      <SettingsGroup title={t('voice.jobs.title')}>
        {VOICE_JOBS.map((job) => <JobRow key={job} job={job} voice={voice} onConnect={(provider) => onConnect({ needs: [job], provider })} />)}
        <CorrectionRow voice={voice} />
      </SettingsGroup>
      <ListCard title={t('voice.keys.title')} content="bare">
        <DataTable<VoiceProviderState, 'name' | 'hears' | 'speaks' | 'state'> label={t('voice.keys.title')} rows={rows} rowKey={({ id }) => id}
          line={(row) => ({ data: { 'data-voice-provider': row.id }, menu: row.connection ? <>
            {row.keyUrl || row.local ? <ContextMenuItem icon={<Pencil size={16} />} onSelect={() => connect(row.id)}>{t(row.local ? 'voice.servers.change' : 'voice.provider.changeKey')}</ContextMenuItem> : null}
            <ContextMenuItem icon={<Unplug size={16} />} tone="critical" onSelect={() => leave(row.id)}>{t(row.builtIn ? 'voice.parakeet.remove' : 'voice.provider.disconnect')}</ContextMenuItem>
          </> : undefined })}
          below={({ lacks }) => lacks.length > 0 ? <RowCause>{t('voice.provider.lacks', { jobs: jobNames(lacks) })}</RowCause> : null}
          columns={[
            { id: 'name', label: t('voice.connect.provider'), width: 'minmax(0, 1fr)', cell: (row) => <TableName name={row.name} tag={<span className="truncate text-xs font-normal text-ink-faint">{t(row.id === 'groq' ? 'voice.how.quota' : row.builtIn ? 'voice.how.here' : row.keyUrl ? 'voice.how.key' : row.local ? 'voice.provider.local' : 'voice.how.free')}</span>} /> },
            { id: 'hears', label: t('voice.job.listening'), width: '8rem', from: 560, cell: ({ id }) => offersVoiceJob(id, 'listening') ? t(liveModel(id) ? 'voice.provider.live' : 'voice.how.after') : <span className="text-ink-faint">{t('voice.how.no')}</span> },
            { id: 'speaks', label: t('voice.option.voice'), width: '5.5rem', from: 480, cell: ({ id }) => offersVoiceJob(id, 'speaking') ? t('voice.how.yes') : <span className="text-ink-faint">{t('voice.how.no')}</span> },
            { id: 'state', label: t('voice.keys.state'), silent: true, width: '11rem', align: 'end', cell: (row) => <ProviderState row={row} onConnect={() => connect(row.id)} onLeave={() => leave(row.id)} /> },
          ]} />
      </ListCard>
      <SettingsGroup title={t('voice.servers.title')} hint={t('voice.servers.hint')}
        action={<Button size="low" variant="ghost" icon={<Plus size={16} />} onClick={() => onConnect({ needs: [], jobs: VOICE_JOBS, provider: 'custom' })}>{t('voice.servers.add')}</Button>}>
        {servers.length === 0 ? <NothingHere>{t('voice.servers.none')}</NothingHere>
          : servers.map(({ job, server }) => <ServerRow key={job} job={job} server={server} onChange={() => onConnect({ needs: [job], provider: 'custom' })} />)}
      </SettingsGroup>
      {leaving ? <DisconnectProvider key={leaving} id={leaving} open={asking} onOpenChange={setAsking} /> : null}
    </ListCards>
  )
}

function ProviderState({ row, onConnect, onLeave }: { row: VoiceProviderState; onConnect: () => void; onLeave: () => void }) {
  const t = useTranslate()
  const { name, connection, coming, builtIn, keyUrl, local, used } = row
  if (coming !== null) return <><span role="status" className="tabular-nums">{t('voice.parakeet.percent', { percent: coming })}</span><Button size="low" variant="secondary" onClick={onConnect}>{t('voice.parakeet.follow')}</Button></>
  if (!connection) return <Button size="low" variant="secondary" aria-label={`${t(builtIn ? 'voice.parakeet.install' : keyUrl || local ? 'voice.connect.submit' : 'voice.how.use')} ${name}`} onClick={onConnect}>{t(builtIn ? 'voice.parakeet.install' : keyUrl || local ? 'voice.connect.submit' : 'voice.how.use')}</Button>
  return (
    <>
      <span className="flex min-w-0 items-center gap-1.5"><Check size={14} aria-hidden className={used ? 'text-positive' : 'text-ink-faint'} />{t(used ? builtIn ? 'voice.how.installed' : 'voice.provider.connected' : 'voice.provider.unused')}</span>
      <Menu trigger={<IconButton size="sm" label={t('voice.keys.actions', { provider: name })}><Ellipsis size={16} /></IconButton>}>
        {keyUrl || local ? <MenuItem icon={<Pencil size={16} />} onSelect={onConnect}>{t(local ? 'voice.servers.change' : 'voice.provider.changeKey')}</MenuItem> : null}
        <MenuItem icon={<Unplug size={16} />} tone="critical" onSelect={onLeave}>{t(builtIn ? 'voice.parakeet.remove' : 'voice.provider.disconnect')}</MenuItem>
      </Menu>
    </>
  )
}

/** Not handed over like the two others: whoever listens corrects, or the one connected that can. */
function CorrectionRow({ voice }: { voice: VoiceSettings }) {
  const t = useTranslate()
  const update = useUpdateVoice()
  const corrector = resolveCleanup(voice)
  if (!corrector && !cleanupProvider(voice)) return null
  return (
    <SettingsRow icon={<SpellCheck size={16} />} title={t('voice.option.cleanup')} hint={`${t('voice.option.cleanup.for')}. ${t('voice.option.cleanup.hint')}`} status={corrector?.model} save={update}>
      <Switch label={t('voice.option.cleanup')} checked={corrector !== null} disabled={update.isPending} onCheckedChange={(cleanup) => update.mutate({ kind: 'settings', settings: { cleanup } })} />
    </SettingsRow>
  )
}

function ServerRow({ job, server, onChange }: { job: VoiceJob; server: CustomVoiceJob; onChange: () => void }) {
  const t = useTranslate()
  const update = useUpdateVoice()
  const [asking, setAsking] = useState(false)
  return (
    <SettingsRow icon={<Server size={16} />} title={t(`voice.job.${job}`)} detail={<span className="truncate"><span className="font-mono">{server.baseUrl}</span>, {server.model}</span>}>
      <IconButton size="sm" label={t('voice.servers.change')} onClick={onChange}><Pencil size={16} /></IconButton>
      <IconButton size="sm" label={t('voice.servers.remove')} className="hover:text-critical" onClick={() => setAsking(true)}><Trash2 size={16} /></IconButton>
      <ConfirmDialog open={asking} onOpenChange={setAsking} tone="critical" title={t('voice.servers.remove.title')} confirmLabel={t('voice.servers.remove')} busy={update.isPending}
        onConfirm={() => update.mutate({ kind: 'settings', settings: { [job]: null } }, { onSuccess: () => setAsking(false) })}>
        <p>{t('voice.servers.remove.body')}</p>
        {update.error instanceof Error ? <Banner>{update.error.message}</Banner> : null}
      </ConfirmDialog>
    </SettingsRow>
  )
}
