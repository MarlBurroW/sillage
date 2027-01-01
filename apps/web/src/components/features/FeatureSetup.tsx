import { AppWindow, Globe, KeyRound } from 'lucide-react'
import { useState, type ButtonHTMLAttributes } from 'react'
import { AGENT_TOOL_DEFAULTS, VOICE_JOBS, featureExists, featureSpec, resolveAgentTools, type FeatureId, type FeatureSetup } from '@sillage/protocol'
import { Link } from 'react-router-dom'
import { useMachines } from '../../lib/machines'
import { useAppSettings } from '../../lib/app-settings'
import { useFeatures } from '../../lib/features'
import { useGitCredentials } from '../../lib/git-credentials'
import { useTranslate } from '../../lib/i18n'
import { usePushDevices } from '../../lib/push'
import { useInstance } from '../../lib/instance'
import { useCurrentUser } from '../../lib/session'
import { useUserBrowsers } from '../../lib/user-browser'
import { useVoiceReady } from '../../lib/voice/api'
import { AddGitCredentialDialog } from '../../routes/GitCredentialsSettingsPage'
import { BrowserInstall, useInstanceAgentTools } from '../agent-tools/AgentTools'
import { PushEnrol } from '../PushControls'
import { FormDialog, SettingsGroup, SettingsRow } from '../settings/SettingsKit'
import { Badge, Banner, Button, Switch, cx } from '../ui'
import * as Sheet from '../ui/Sheet'
import { InstallBrowserDialog } from '../user-browser/InstallBrowserDialog'
import { ConnectWindow } from '../voice/use-talk'

/**
 * Whether what a feature needs once on is there: a speech service, a git token, this device
 * enrolled for notifications, a linked browser, the agents' browser turned on. Undefined while
 * unknown. Only the queries of `setup` run.
 */
export function useSetupDone(setup: FeatureSetup | undefined): boolean | undefined {
  const { data: machines } = useMachines(setup === 'machines')
  const voiceReady = useVoiceReady()
  const { data: credentials } = useGitCredentials(setup === 'git')
  const { data: devices } = usePushDevices(setup === 'push')
  const { data: browsers } = useUserBrowsers(false, setup === 'extension')
  const { data: app } = useAppSettings()
  switch (setup) {
    case 'machines': return machines ? machines.links.length > 0 : undefined
    case undefined: return true
    case 'voice': return voiceReady
    case 'git': return credentials ? credentials.credentials.length > 0 : undefined
    case 'push': return devices ? Boolean(devices.current && devices.devices.some((device) => device.endpoint === devices.current)) : undefined
    case 'extension': return browsers ? browsers.length > 0 : undefined
    case 'agentBrowser': return app ? resolveAgentTools(app.agentTools ?? {}, null).browser : undefined
  }
}

/**
 * What leads to a feature's setup, as a link: accent text, with a finger-sized target on touch
 * screens that leaves the line as it is.
 */
export function SetupLink({ className, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" {...props}
      className={cx('text-accent hover:underline pointer-coarse:-mx-2.5 pointer-coarse:-my-3.5 pointer-coarse:min-w-11 pointer-coarse:px-2.5 pointer-coarse:py-3.5', className)} />
  )
}

/**
 * Among `ids`, the features on in the person's interface that do nothing yet, their setup missing:
 * on is not ready. Only the setups of those that are on are read.
 */
export function useFeaturesToSetUp(ids: readonly FeatureId[]): FeatureId[] {
  const features = useFeatures()
  const { data: instance } = useInstance()
  const on = ids.filter((id) => featureExists(id, instance?.capabilities) && features(id))
  const wanted = (setup: FeatureSetup) => (on.some((id) => featureSpec(id).setup === setup) ? setup : undefined)
  const done: Record<FeatureSetup, boolean | undefined> = {
    machines: useSetupDone(wanted('machines')),
    voice: useSetupDone(wanted('voice')),
    git: useSetupDone(wanted('git')),
    push: useSetupDone(wanted('push')),
    extension: useSetupDone(wanted('extension')),
    agentBrowser: useSetupDone(wanted('agentBrowser')),
  }
  return on.filter((id) => {
    const setup = featureSpec(id).setup
    return setup !== undefined && done[setup] === false
  })
}

/**
 * What a feature needs, set up in place: the same controls as its settings section, in the window
 * that opens when the feature is switched on without it, from Settings › Features or from an
 * agent's offer. Voice has a window of its own (`FeatureSetupDialog`).
 */
function FeatureSetupBody({ setup }: { setup: Exclude<FeatureSetup, 'voice'> }) {
  switch (setup) {
    case 'machines': return <MachineSetup />
    case 'git': return <GitSetup />
    case 'push': return <PushEnrol />
    case 'extension': return <ExtensionSetup />
    case 'agentBrowser': return <AgentBrowserSetup />
  }
}

/** The setup in its own window, closed with one button once done or left for later. */
export function FeatureSetupDialog({ setup, title, open, onOpenChange }: { setup: FeatureSetup; title: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslate()
  // Voice opens straight onto its own window, which names what is missing, tries the key and closes
  // once both jobs work. Wrapped in this one, it took a second window to get there.
  if (setup === 'voice') return open ? <ConnectWindow open onOpenChange={onOpenChange} needs={VOICE_JOBS} /> : null
  return (
    <FormDialog open={open} onOpenChange={onOpenChange} title={title} footer={
      <Sheet.Footer>
        <Button type="button" size="sm" onClick={() => onOpenChange(false)}>{t('common.close')}</Button>
      </Sheet.Footer>
    }>
      <FeatureSetupBody setup={setup} />
    </FormDialog>
  )
}

function Ready({ done }: { done: boolean | undefined }) {
  const t = useTranslate()
  if (done === undefined) return null
  return <Badge tone={done ? 'positive' : 'neutral'}>{t(done ? 'features.setup.ready' : 'features.setup.missing')}</Badge>
}

function MachineSetup() {
  const t = useTranslate()
  return <Sheet.Close asChild><Link className="text-accent hover:underline" to="/settings/machines" data-feature-setup-action>{t('machines.manage')}</Link></Sheet.Close>
}

function GitSetup() {
  const t = useTranslate()
  const { data } = useGitCredentials()
  const [adding, setAdding] = useState(false)
  const hosts = data?.credentials.map((credential) => credential.host) ?? []
  return (
    <SettingsGroup>
      <SettingsRow icon={<KeyRound size={16} />} title={t('gitCredentials.section.title')} hint={t('gitCredentials.banner')}
        detail={data ? (hosts.length > 0 ? hosts.join(', ') : <Ready done={false} />) : null}>
        <Button type="button" size="sm" variant={hosts.length > 0 ? 'secondary' : 'primary'} onClick={() => setAdding(true)} data-feature-setup-action>
          {t('gitCredentials.create.open')}
        </Button>
      </SettingsRow>
      <AddGitCredentialDialog open={adding} onOpenChange={setAdding} />
    </SettingsGroup>
  )
}

function ExtensionSetup() {
  const t = useTranslate()
  const { data: browsers } = useUserBrowsers()
  const [installing, setInstalling] = useState(false)
  const linked = browsers?.map((browser) => browser.label) ?? []
  return (
    <SettingsGroup>
      <SettingsRow icon={<AppWindow size={16} />} title={t('userBrowser.settings.title')} hint={t('features.userBrowser.hint')}
        detail={browsers ? (linked.length > 0 ? linked.join(', ') : <Ready done={false} />) : null}>
        <Button type="button" size="sm" variant={linked.length > 0 ? 'secondary' : 'primary'} onClick={() => setInstalling(true)} data-feature-setup-action>
          {t('userBrowser.offer.install')}
        </Button>
      </SettingsRow>
      <InstallBrowserDialog open={installing} onOpenChange={setInstalling} />
    </SettingsGroup>
  )
}

/** For everyone on the instance, so for its administrator only. */
function AgentBrowserSetup() {
  const t = useTranslate()
  const { data: me } = useCurrentUser()
  const { ready, stored, write, update } = useInstanceAgentTools()
  if (me?.isAdmin !== true) return <Banner tone="info">{t('features.setup.agentBrowser.admin')}</Banner>
  const on = stored.browser ?? AGENT_TOOL_DEFAULTS.browser
  return (
    <div className="flex flex-col gap-4">
      <SettingsGroup>
        <SettingsRow icon={<Globe size={16} />} title={t('agentTools.family.browser')} hint={t('agentTools.family.browser.description')}>
          <Switch checked={on} label={t('agentTools.family.browser')} disabled={!ready || update.isPending} onCheckedChange={(checked) => write('browser', checked)} />
        </SettingsRow>
      </SettingsGroup>
      {/* What the switch needs on this machine before sessions receive the tools. */}
      {on ? <BrowserInstall /> : null}
    </div>
  )
}
