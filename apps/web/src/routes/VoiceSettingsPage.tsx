import { AudioLines, Check, KeyRound, Mic, Pencil, Plug, Plus, Server, Sparkles, Trash2, Unplug } from 'lucide-react'
import { Suspense, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  cleanupProvider,
  connectedProviders,
  resolveCleanup,
  resolveVoiceJob,
  VOICE_JOBS,
  VOICE_PROVIDER_IDS,
  type CustomVoiceJob,
  type VoiceJob,
  type VoiceProviderId,
  type VoiceSettings,
} from '@sillage/protocol'
import { DeskVoice } from '../components/settings/DeskVoice'
import { GroupAction, SettingsGroup, SettingsHeader, SettingsRow, TabBones } from '../components/settings/SettingsKit'
import { useVoiceProvider } from '../components/settings/voice-provider'
import { FeatureSwitch } from '../components/features/FeatureSwitch'
import { Button, cx, EmptyState, IconButton, PageState, Switch, Tabs } from '../components/ui'
import type { ConnectDialogProps } from '../components/voice/ConnectDialog'
import { DisconnectProvider } from '../components/voice/DisconnectProvider'
import { BrowserDictationRow, CuesRow, DictationStatusRow, JobRow, ListeningModelRow, SpeechModelRow, SpokenLanguageRow, TurnRows, VoiceRows } from '../components/voice/VoiceControls'
import { useAppSettings } from '../lib/app-settings'
import { useTranslate } from '../lib/i18n'
import { lazyWithReload } from '../lib/lazy-reload'
import { useCurrentUser } from '../lib/session'
import { jobNames, useUpdateVoice } from '../lib/voice/api'
import { usePhoneLayout } from '../lib/viewport'
import { dictationBrowser, useBrowserDictates } from '../lib/voice/dictation-choice'

const ConnectDialog = lazyWithReload(() => import('../components/voice/ConnectDialog'))

type Section = 'mode' | 'providers'
const SECTIONS: Section[] = ['mode', 'providers']
type Connect = Pick<ConnectDialogProps, 'needs' | 'provider' | 'jobs' | 'device'>

/**
 * Everything one says to Sillage and hears from it: voice mode, and the providers behind it and
 * dictation. Preferences follow the account; who does the work, and is paid for it, is the
 * instance's, for administrators to choose.
 */
export function VoiceSettingsPage() {
  const t = useTranslate()
  const { data: me } = useCurrentUser()
  const isAdmin = me?.isAdmin === true
  const browserDictates = useBrowserDictates()
  const app = useAppSettings()
  const { data: settings } = app
  const [params, setParams] = useSearchParams()
  const phone = usePhoneLayout()
  const [connect, setConnect] = useState<Connect & { open: boolean }>({ open: false, needs: [] })
  const header = <SettingsHeader title={t('settings.section.voice')} description={t('settings.section.voice.description')} hint={t('voice.connect.hint')} />
  if (!settings || !me) return phone ? null : <>{header}<TabBones /><PageState query={app} rows={4} failed={t('settings.loadError')}>{null}</PageState></>

  const { voice } = settings
  const listening = resolveVoiceJob(voice, 'listening')
  const hears = listening !== null
  const speaks = resolveVoiceJob(voice, 'speaking') !== null
  const open = (options: Connect) => setConnect({ ...options, open: true })

  const section = SECTIONS.find((value) => value === params.get('section')) ?? 'mode'
  const mode = <Mode isAdmin={isAdmin} hears={hears} speaks={speaks} onConnect={open} />

  return (
    <>
    {!phone ? <>{header}<DeskVoice voice={voice} isAdmin={isAdmin} onConnect={open} /></> : <div className="flex flex-col gap-4">
      {header}
      <FeatureSwitch id="voice" />

      {!hears && !speaks ? <>
        <EmptyState
          icon={<AudioLines size={22} />}
          title={t(isAdmin ? 'voice.empty.title' : 'voice.unconfigured.title')}
          description={t(isAdmin ? 'voice.empty.body' : 'voice.unconfigured.body')}
          action={isAdmin ? (
            <div className="flex flex-wrap justify-center gap-2">
              <Button size="sm" variant="secondary" icon={<Mic size={15} />} onClick={() => open({ needs: ['listening'], device: true })}>{t('voice.connect.title.dictation')}</Button>
              <Button size="sm" icon={<AudioLines size={15} />} onClick={() => open({ needs: VOICE_JOBS })}>{t('voice.connect.title.mode')}</Button>
            </div>
          ) : undefined}
        />
        {dictationBrowser ? (
          <SettingsGroup>
            <BrowserDictationRow />
            {browserDictates ? <SpokenLanguageRow /> : null}
          </SettingsGroup>
        ) : null}
      </> : (
        <>
          <SettingsGroup>
            <SpokenLanguageRow />
            {listening && speaks && !browserDictates && (!isAdmin || section === 'mode') ? <DictationStatusRow listening={listening} /> : null}
            <BrowserDictationRow />
          </SettingsGroup>
          {isAdmin ? (
            <Tabs<Section>
              label={t('settings.section.voice')}
              pinned="phone"
              value={section}
              onChange={(next) => setParams(next === 'mode' ? {} : { section: next }, { replace: true })}
              tabs={SECTIONS.map((value) => ({ value, label: t(`voice.tab.${value}`) }))}
            >
              {section === 'providers' ? <Providers voice={voice} onConnect={open} /> : mode}
            </Tabs>
          ) : mode}
        </>
      )}
    </div>}

    {connect.open ? (
      <Suspense fallback={null}>
        <ConnectDialog {...connect} onOpenChange={(next) => setConnect({ ...connect, open: next })} />
      </Suspense>
    ) : null}
    </>
  )
}

function Mode({ isAdmin, hears, speaks, onConnect }: {
  isAdmin: boolean
  hears: boolean
  speaks: boolean
  onConnect: (options: Connect) => void
}) {
  const t = useTranslate()
  const missing = !hears ? 'listening' : !speaks ? 'speaking' : null
  return (
    <div className="flex flex-col gap-4">
      {missing ? (
        <EmptyState
          icon={hears ? <Mic size={22} /> : <AudioLines size={22} />}
          title={t(`voice.missing.${missing}`)}
          description={t(isAdmin ? `voice.missing.${missing}.hint` : 'voice.missing.ask')}
          action={isAdmin ? <Button size="sm" icon={<Plug size={15} />} onClick={() => onConnect({ needs: VOICE_JOBS })}>{t(`voice.connect.${missing}`)}</Button> : undefined}
        />
      ) : null}
      {speaks ? (
        <SettingsGroup title={t('voice.group.voice')}>
          <VoiceRows />
          <SpeechModelRow />
        </SettingsGroup>
      ) : null}
      {hears && speaks ? (
        <SettingsGroup title={t('voice.group.conversation')}>
          <TurnRows />
          <CuesRow />
          <ListeningModelRow />
        </SettingsGroup>
      ) : null}
    </div>
  )
}

/** Who does what comes first: it is what one opens this tab to know. */
function Providers({ voice, onConnect }: { voice: VoiceSettings; onConnect: (options: Connect) => void }) {
  const t = useTranslate()
  const servers = VOICE_JOBS.flatMap((job) => { const own = voice[job]; return own?.provider === 'custom' ? [{ job, server: own }] : [] })
  return (
    <div className="flex flex-col gap-4">
      <SettingsGroup title={t('voice.jobs.title')}>
        {VOICE_JOBS.map((job) => <JobRow key={job} job={job} voice={voice} onConnect={(provider) => onConnect({ needs: [job], provider })} />)}
        <CorrectionRow voice={voice} />
      </SettingsGroup>
      <SettingsGroup title={t('voice.keys.title')}>
        {VOICE_PROVIDER_IDS.map((id) => <ProviderRow key={id} id={id} voice={voice} onConnect={() => onConnect({ needs: [], provider: id })} />)}
      </SettingsGroup>
      {servers.length > 0 ? (
        <SettingsGroup
          title={t('voice.servers.title')}
          hint={t('voice.servers.hint')}
          action={<GroupAction variant="ghost" icon={<Plus size={15} />} label={t('voice.servers.add')} onClick={() => onConnect({ needs: [], jobs: VOICE_JOBS, provider: 'custom' })} />}
        >
          {servers.map(({ job, server }) => <ServerRow key={job} job={job} server={server} onChange={() => onConnect({ needs: [job], provider: 'custom' })} />)}
        </SettingsGroup>
      ) : null}
    </div>
  )
}

/** Not handed over like the two others: whoever listens corrects, or the one connected that can. */
function CorrectionRow({ voice }: { voice: VoiceSettings }) {
  const t = useTranslate()
  const update = useUpdateVoice()
  const corrector = resolveCleanup(voice)
  if (!corrector && !cleanupProvider(voice)) return null
  return (
    <SettingsRow
      fit
      icon={<Sparkles size={16} />}
      title={t('voice.option.cleanup')}
      hint={t('voice.option.cleanup.hint')}
      detail={<span className="block whitespace-normal">{[t('voice.option.cleanup.for'), corrector?.model].filter(Boolean).join(' · ')}</span>}
    >
      <Switch label={t('voice.option.cleanup')} checked={corrector !== null} disabled={update.isPending} onCheckedChange={(cleanup) => update.mutate({ kind: 'settings', settings: { cleanup } })} />
    </SettingsRow>
  )
}

function ProviderRow({ id, voice, onConnect }: { id: VoiceProviderId; voice: VoiceSettings; onConnect: () => void }) {
  const t = useTranslate()
  const [confirming, setConfirming] = useState(false)
  const { name, keyUrl, local, builtIn, connection, coming, lacks, used } = useVoiceProvider(id, voice)
  return (
    <>
      <SettingsRow
        icon={keyUrl ? <KeyRound size={16} /> : local || builtIn ? <Server size={16} /> : <AudioLines size={16} />}
        title={name}
        // On two lines on a phone rather than cut: its end says as much as its beginning.
        detail={<span className={cx('block whitespace-normal', lacks.length > 0 && 'text-caution')}>
          {coming !== null ? t('voice.parakeet.percent', { percent: coming })
            : !connection ? t(`voice.provider.${id}`)
            : lacks.length > 0 ? t('voice.provider.lacks', { jobs: jobNames(lacks) })
            : <span className={cx('flex items-center gap-1', used && 'text-positive')}><Check size={12} aria-hidden />{t(used ? 'voice.provider.connected' : 'voice.provider.unused')}</span>}
        </span>}
      >
        {connection ? <>
          {keyUrl || local ? <IconButton label={t(local ? 'voice.servers.change' : 'voice.provider.changeKey')} onClick={onConnect}><Pencil size={15} /></IconButton> : null}
          <IconButton label={t(builtIn ? 'voice.parakeet.remove' : 'voice.provider.disconnect')} className="hover:text-critical" onClick={() => setConfirming(true)}><Unplug size={15} /></IconButton>
        </> : <Button size="sm" variant={connectedProviders(voice).length > 0 ? 'ghost' : 'primary'} onClick={onConnect}>{t(coming !== null ? 'voice.parakeet.follow' : builtIn ? 'voice.parakeet.install' : 'voice.connect.submit')}</Button>}
      </SettingsRow>
      <DisconnectProvider id={id} open={confirming} onOpenChange={setConfirming} />
    </>
  )
}

function ServerRow({ job, server, onChange }: { job: VoiceJob; server: CustomVoiceJob; onChange: () => void }) {
  const t = useTranslate()
  const update = useUpdateVoice()
  return (
    <SettingsRow icon={<Server size={16} />} title={t(`voice.job.${job}`)} detail={`${server.model} · ${server.baseUrl}`}>
      <IconButton label={t('voice.servers.change')} onClick={onChange}><Pencil size={15} /></IconButton>
      <IconButton label={t('voice.servers.remove')} className="hover:text-critical" disabled={update.isPending} onClick={() => update.mutate({ kind: 'settings', settings: { [job]: null } })}><Trash2 size={15} /></IconButton>
    </SettingsRow>
  )
}
