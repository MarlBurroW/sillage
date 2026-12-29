import {
  Brain,
  ChevronDown,
  Contrast,
  FileText,
  FlaskConical,
  FolderGit2,
  FolderPlus,
  Globe,
  Layers,
  ListChecks,
  MessageCircleQuestion,
  Moon,
  Palette,
  Radio,
  Shield,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Sun,
  ToggleRight,
  Wrench,
  Zap,
  type LucideIcon,
} from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  FEATURE_IDS,
  MAX_INSTRUCTIONS_CHARS,
  WELCOME_PROFILES,
  builtinAgentSchema,
  featureExists,
  featureSpec,
  isWelcomeCard,
  withPermissionChoice,
  type FeatureId,
  type PermissionChoice,
  type ProjectDefaults,
  type WelcomeCard,
  type WelcomeProfile,
} from '@sillage/protocol'
import { useAppSettings, useUpdateAppSettings } from '../../lib/app-settings'
import { useAppearance } from '../../lib/appearance'
import type { WelcomeCardItem } from '../../lib/chat-fold'
import { useTranslate, type MessageKey } from '../../lib/i18n'
import { usePersonalInstructions, useSavePersonalInstructions } from '../../lib/instructions'
import { currentOrigin, describeOrigin } from '../../lib/onboarding'
import { useQrCode } from '../../lib/qr-code'
import { useRemoteAccess } from '../../lib/remote-access'
import { useCurrentUser } from '../../lib/session'
import { THEMES, THEME_LABELS, useTheme, type Theme } from '../../lib/theme'
import { useProjectDefaults, useUpdateAgentDefault, useUpdateOnboarding, useUpdateProjectDefaults, useUserSettings } from '../../lib/user-settings'
import { useResolveWelcomeCard, useWelcomeProfile } from '../../lib/welcome'
import { useFeature, useFeatures } from '../../lib/features'
import { useInstance } from '../../lib/instance'
import { FEATURE_ICONS } from '../features/feature-meta'
import { FeatureSetupDialog, SetupLink, useFeaturesToSetUp } from '../features/FeatureSetup'
import { AppearanceControls } from '../AppearanceControls'
import { AppearancePresets } from '../AppearancePresets'
import { ProfileIcon } from './ProfileIcon'
import { RequestActions, RequestCard, useRequestAnswer } from '../chat/RequestCard'
import { LAYER_ICONS, linesLabel } from '../instructions/layers'
import { Logo } from '../Logo'
import { PushEnrol } from '../PushControls'
import { CardGrid, ChoiceCard } from '../onboarding/shell'
import { RemoteAccessCard } from '../../routes/RemoteAccessSettingsPage'
import { Badge, Banner, Button, Field, Hint, InfoHint, cx } from '../ui'

const CARD_ICONS: Record<WelcomeCard, LucideIcon> = {
  profile: MessageCircleQuestion,
  appearance: Palette,
  work: ShieldCheck,
  features: ToggleRight,
  projects: FolderGit2,
  // The personal layer's icon, as everywhere instructions are edited.
  instructions: LAYER_ICONS.personal,
  address: Globe,
  remote: Radio,
  recap: ListChecks,
}

const THEME_ICONS: Record<Theme, ReactNode> = {
  light: <Sun size={15} className="roomy:size-4" />,
  dark: <Moon size={15} className="roomy:size-4" />,
  'dark-contrast': <Contrast size={15} className="roomy:size-4" />,
}

const ambienceKey = (tint: number): MessageKey => (tint === 0 ? 'appearance.presets.neutral' : tint <= 0.25 ? 'appearance.presets.soft' : 'appearance.presets.sillage')

interface CardProps {
  conversationId: string
  item: WelcomeCardItem
  canDecide: boolean
}

/**
 * A settings card of the welcome conversation (card 285). Each one saves through the same routes
 * as the first-run screens and Settings, then sends the person's answer to the agent as their own
 * message, in the interface's language. Answered, it folds to its title and how it ended: the
 * message under it says what was chosen.
 */
export function WelcomeCardView(props: CardProps) {
  const card = props.item.card
  // One this version no longer has (or not yet) says nothing rather than something wrong.
  if (!isWelcomeCard(card)) return null
  const body = (() => {
    switch (card) {
      case 'profile': return <ProfileCard {...props} />
      case 'appearance': return <AppearanceCard {...props} />
      case 'work': return <WorkCard {...props} />
      case 'features': return <FeaturesCard {...props} />
      case 'projects': return <ProjectsCard {...props} />
      case 'instructions': return <InstructionsCard {...props} />
      case 'address': return <AddressCard {...props} />
      case 'remote': return <RemoteCard {...props} />
      case 'recap': return <RecapCard {...props} />
    }
  })()
  if (!props.item.opening) return body
  return (
    <div className="flex flex-col gap-3">
      <WelcomeGreeting />
      {body}
    </div>
  )
}

/** Sillage's own first words, written by the interface: no agent has run yet. */
function WelcomeGreeting() {
  const t = useTranslate()
  return (
    <div className="flex gap-3" data-welcome-greeting>
      <span className="gradient-accent mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg">
        <Logo size={15} className="text-accent-ink" />
      </span>
      <div className="min-w-0 text-[0.9375rem] leading-relaxed">
        <p className="font-semibold">{t('welcome.greeting.title')}</p>
        <p className="mt-1 text-ink-soft">{t('welcome.greeting.body')}</p>
      </div>
    </div>
  )
}

/** The frame every card shares: title, how it ended, and the answers while it is open. */
function WelcomeFrame({ item, canDecide, title, icon, detail, children, error, keepsContent = false }: {
  item: WelcomeCardItem
  canDecide: boolean
  title: string
  /** In place of the card's own icon. */
  icon?: LucideIcon
  detail?: ReactNode
  children: ReactNode
  error?: string | null
  /** Its content stays once answered: the recap leads elsewhere, and coming back must find it whole. */
  keepsContent?: boolean
}) {
  const t = useTranslate()
  const pending = item.status === 'pending'
  const outcome = item.status === 'answered'
    ? { label: t('welcome.status.answered'), positive: true }
    : { label: t(item.status === 'skipped' ? 'welcome.status.skipped' : 'welcome.status.superseded'), positive: false }
  return (
    <RequestCard data-welcome-card={item.card} icon={icon ?? (isWelcomeCard(item.card) ? CARD_ICONS[item.card] : ToggleRight)} title={title} detail={detail}
      pending={pending} canAnswer={canDecide} outcome={outcome} error={error} kept={keepsContent && item.status === 'answered' && canDecide}>
      {(pending || (keepsContent && item.status === 'answered')) && canDecide ? children : null}
    </RequestCard>
  )
}

/**
 * Answering: save what the card sets, tell the agent, then whatever must come after the agent was
 * told (leaving the page). A failure stops there and shows on the card.
 */
function useAnswer(conversationId: string, item: WelcomeCardItem) {
  const t = useTranslate()
  const resolve = useResolveWelcomeCard(conversationId)
  const request = useRequestAnswer<'answered' | 'skipped'>()
  const answer = (message: string | undefined, save?: () => Promise<unknown>, after?: () => Promise<unknown> | void) =>
    request.answer('answered', async () => {
      await save?.()
      await resolve.mutateAsync({ requestId: item.id, outcome: 'answered', ...(message ? { message } : {}) })
      await after?.()
    })
  const skip = () => request.answer('skipped', () => resolve.mutateAsync({ requestId: item.id, outcome: 'skipped', message: t('welcome.skip.message') }))
  return { answer, skip, request }
}

function LaterButton({ answer }: { answer: ReturnType<typeof useAnswer> }) {
  const t = useTranslate()
  return (
    <Button type="button" size="sm" variant="ghost" {...answer.request.button('skipped')} onClick={() => void answer.skip()} data-welcome-later>
      {t('welcome.later')}
    </Button>
  )
}

/**
 * The first question, asked by Sillage: one click answers it and starts the agent. The answer is
 * kept with the first-run answers: the features shown follow from it until the person switches one.
 */
function ProfileCard({ conversationId, item, canDecide }: CardProps) {
  const t = useTranslate()
  const { data: settings } = useUserSettings()
  const updateOnboarding = useUpdateOnboarding()
  const answer = useAnswer(conversationId, item)
  const [chosen, setChosen] = useState<WelcomeProfile | null>(null)
  return (
    <WelcomeFrame item={item} canDecide={canDecide} title={t('welcome.profile.title')} error={answer.request.error}>
      <div className="mt-3">
        <CardGrid columns={1}>
          {WELCOME_PROFILES.map((profile) => (
            <ChoiceCard key={profile} compact selected={chosen === profile} icon={<ProfileIcon profile={profile} size={15} className="roomy:size-4" />}
              label={t(`welcome.profile.${profile}` as const)} hint={t(`welcome.profile.${profile}.hint` as const)}
              onClick={() => {
                if (answer.request.busy || !settings) return
                setChosen(profile)
                void answer.answer(t(`welcome.profile.${profile}.message` as const), () => updateOnboarding.mutateAsync({
                  ...settings.onboarding,
                  answers: { ...settings.onboarding.answers, profile },
                }))
              }} />
          ))}
        </CardGrid>
      </div>
    </WelcomeFrame>
  )
}

/** The same controls as the first-run screen, applied live; the account sync saves them. */
function AppearanceCard({ conversationId, item, canDecide }: CardProps) {
  const t = useTranslate()
  const [theme, setTheme] = useTheme()
  const appearance = useAppearance()
  const answer = useAnswer(conversationId, item)
  const message = () => t('welcome.appearance.message', { theme: t(THEME_LABELS[theme]), ambience: t(ambienceKey(appearance.values.tint ?? 0.25)) })
  return (
    <WelcomeFrame item={item} canDecide={canDecide} title={t('welcome.appearance.title')} error={answer.request.error}>
      <div className="mt-3 flex flex-col gap-4">
        <div className="grid grid-cols-3 gap-2">
          {THEMES.map((option) => (
            <button key={option} type="button" onClick={() => setTheme(option)} aria-pressed={theme === option}
              className={cx('flex flex-col items-center gap-1.5 rounded-md border px-2 py-2.5 transition-colors',
                theme === option ? 'border-accent bg-accent-wash text-ink' : 'border-line text-ink-soft hover:border-line-strong hover:text-ink')}>
              {THEME_ICONS[option]}
              <span className="text-xs font-medium">{t(THEME_LABELS[option])}</span>
            </button>
          ))}
        </div>
        {/* High contrast is neutral by design; ambience would have no effect. */}
        {theme === 'dark-contrast' ? null : <AppearancePresets appearance={appearance} theme={theme} />}
        <AppearanceControls appearance={appearance} keys={['readingSize']} swatches={false} />
      </div>
      <RequestActions>
        <Button type="button" size="sm" {...answer.request.button('answered')} onClick={() => void answer.answer(message())} data-welcome-confirm>{t('welcome.confirm')}</Button>
        <LaterButton answer={answer} />
      </RequestActions>
    </WelcomeFrame>
  )
}

const PERMISSIONS: { value: PermissionChoice; icon: ReactNode }[] = [
  { value: 'manual', icon: <Shield size={15} className="roomy:size-4" /> },
  { value: 'auto', icon: <ShieldCheck size={15} className="roomy:size-4" /> },
  { value: 'acceptEdits', icon: <FileText size={15} className="roomy:size-4" /> },
  { value: 'bypass', icon: <Zap size={15} className="roomy:size-4" /> },
]

/** The first-run policy, written to every CLI's defaults as on that screen. */
function WorkCard({ conversationId, item, canDecide }: CardProps) {
  const t = useTranslate()
  const { data: settings } = useUserSettings()
  const updateDefault = useUpdateAgentDefault()
  const updateOnboarding = useUpdateOnboarding()
  const answer = useAnswer(conversationId, item)
  const [choice, setChoice] = useState<PermissionChoice | null>(null)
  const selected = choice ?? settings?.onboarding.answers.permission ?? 'auto'
  const save = async () => {
    if (!settings) return
    for (const agent of builtinAgentSchema.options) await updateDefault.mutateAsync(withPermissionChoice(settings.agentDefaults[agent], selected))
    await updateOnboarding.mutateAsync({ ...settings.onboarding, answers: { ...settings.onboarding.answers, permission: selected } })
  }
  return (
    <WelcomeFrame item={item} canDecide={canDecide} title={t('welcome.work.title')} error={answer.request.error}>
      <div className="mt-3 flex flex-col gap-2">
        <CardGrid>
          {PERMISSIONS.map((option) => (
            <ChoiceCard key={option.value} selected={selected === option.value} onClick={() => setChoice(option.value)} icon={option.icon}
              label={t(`onboarding.work.permission.${option.value}` as const)} hint={t(`onboarding.work.permission.${option.value}.hint` as const)}
              badge={option.value === 'auto' ? t('onboarding.recommended') : undefined} />
          ))}
        </CardGrid>
        {selected === 'bypass' ? <Banner tone="info">{t('onboarding.work.permission.bypass.warning')}</Banner> : null}
      </div>
      <RequestActions>
        <Button type="button" size="sm" {...answer.request.button('answered')} disabled={!settings || answer.request.button('answered').disabled} data-welcome-confirm
          onClick={() => void answer.answer(t('welcome.work.message', { choice: t(`onboarding.work.permission.${selected}` as const) }), save)}>
          {t('welcome.confirm')}
        </Button>
        <LaterButton answer={answer} />
      </RequestActions>
    </WelcomeFrame>
  )
}

/**
 * What Sillage can do, with nothing to decide: what the profile turned on, then one line that opens
 * onto the rest. Settings › Features switches them; agents offer one back when it would help.
 */
function FeaturesCard({ conversationId, item, canDecide }: CardProps) {
  const t = useTranslate()
  const features = useFeatures()
  const { data: instance } = useInstance()
  const answer = useAnswer(conversationId, item)
  const [showOff, setShowOff] = useState(false)
  const existing = FEATURE_IDS.filter((id) => featureExists(id, instance?.capabilities))
  const on = existing.filter(features)
  const off = existing.filter((id) => !features(id))
  const counts = { on: String(on.length), total: String(existing.length) }
  // Answered, the count would drift from the one the person's message gave: only where it changes.
  const detail = item.status === 'pending' ? `${t('welcome.features.detail', counts)} ${t('welcome.features.where')}` : t('welcome.features.where')
  return (
    <WelcomeFrame item={item} canDecide={canDecide} title={t('welcome.features.title')} detail={<p>{detail}</p>} error={answer.request.error}>
      <FeatureNames ids={on} on />
      {off.length > 0 ? (
        <div className="mt-2">
          <button type="button" aria-expanded={showOff} onClick={() => setShowOff((open) => !open)} data-welcome-features-off
            className="-mx-1 inline-flex items-center gap-1 rounded-md px-1 py-1 text-sm text-ink-soft hover:text-ink pointer-coarse:py-2">
            {t(off.length === 1 ? 'welcome.features.offCount.one' : 'welcome.features.offCount', { count: off.length })}
            <ChevronDown size={15} className={cx('roomy:size-4', 'shrink-0 transition-transform', showOff && 'rotate-180')} aria-hidden />
          </button>
          {showOff ? <FeatureNames ids={off} on={false} /> : null}
        </div>
      ) : null}
      <RequestActions>
        <Button type="button" size="sm" {...answer.request.button('answered')} data-welcome-confirm
          onClick={() => void answer.answer(t('welcome.features.message', counts))}>
          {t('welcome.continue')}
        </Button>
      </RequestActions>
    </WelcomeFrame>
  )
}

/**
 * Names that wrap rather than a column of rows, smaller on a phone: there the card fits between the
 * header and the composer even with all of them shown. Each one explains itself on hover or touch.
 */
function FeatureNames({ ids, on }: { ids: FeatureId[]; on: boolean }) {
  const t = useTranslate()
  return (
    <ul className="mt-3 flex flex-wrap gap-1 sm:gap-1.5">
      {ids.map((id) => {
        const Icon = FEATURE_ICONS[id]
        const label = t(`features.${id}`)
        return (
          <li key={id} className="max-w-full" data-welcome-feature={id} data-on={on}>
            <Hint label={label} content={t(`features.${id}.hint`)}>
              <button type="button" className={cx('inline-flex max-w-full items-center gap-1 rounded-md border border-line px-1.5 py-0.5 text-xs transition-colors hover:border-line-strong sm:gap-1.5 sm:px-2 sm:py-1 sm:text-sm',
                on ? 'bg-surface text-ink' : 'text-ink-faint hover:text-ink-soft')}>
                <Icon size={13} className={cx('roomy:size-3.5', 'shrink-0', on && 'text-accent')} aria-hidden />
                <span className="truncate">{label}</span>
              </button>
            </Hint>
          </li>
        )
      })}
    </ul>
  )
}

/** Defaults for new projects: where their instructions and their memory live. */
function ProjectsCard({ conversationId, item, canDecide }: CardProps) {
  const t = useTranslate()
  const defaults = useProjectDefaults()
  const update = useUpdateProjectDefaults()
  const answer = useAnswer(conversationId, item)
  const [draft, setDraft] = useState<ProjectDefaults | null>(null)
  const chosen = draft ?? defaults
  const choose = (patch: Partial<ProjectDefaults>) => setDraft({ ...chosen, ...patch })
  const instructions: { value: ProjectDefaults['instructionsMode']; icon: ReactNode }[] = [
    { value: 'auto', icon: <Sparkles size={15} className="roomy:size-4" /> },
    { value: 'sillage', icon: <Layers size={15} className="roomy:size-4" /> },
    { value: 'repo', icon: <FolderGit2 size={15} className="roomy:size-4" /> },
  ]
  const memory: { value: ProjectDefaults['memoryMode']; icon: ReactNode }[] = [
    { value: 'sillage', icon: <Brain size={15} className="roomy:size-4" /> },
    { value: 'native', icon: <FileText size={15} className="roomy:size-4" /> },
  ]
  const message = t('welcome.projects.message', {
    instructions: t(`onboarding.memory.instructions.${chosen.instructionsMode}` as const),
    memory: t(`onboarding.memory.memory.${chosen.memoryMode}` as const),
  })
  return (
    <WelcomeFrame item={item} canDecide={canDecide} title={t('welcome.projects.title')} error={answer.request.error}>
      <div className="mt-3 flex flex-col gap-3">
        <p className="text-xs font-medium text-ink-soft">{t('onboarding.memory.instructions')}</p>
        <CardGrid columns={1}>
          {instructions.map((option) => (
            <ChoiceCard key={option.value} compact selected={chosen.instructionsMode === option.value} onClick={() => choose({ instructionsMode: option.value })}
              icon={option.icon} label={t(`onboarding.memory.instructions.${option.value}` as const)} hint={t(`onboarding.memory.instructions.${option.value}.hint` as const)} />
          ))}
        </CardGrid>
        <p className="text-xs font-medium text-ink-soft">{t('onboarding.memory.memory')}</p>
        <CardGrid columns={1}>
          {memory.map((option) => (
            <ChoiceCard key={option.value} compact selected={chosen.memoryMode === option.value} onClick={() => choose({ memoryMode: option.value })}
              icon={option.icon} label={t(`onboarding.memory.memory.${option.value}` as const)} hint={t(`onboarding.memory.memory.${option.value}.hint` as const)}
              badge={option.value === 'sillage' ? t('onboarding.recommended') : undefined} />
          ))}
        </CardGrid>
      </div>
      <RequestActions>
        <Button type="button" size="sm" {...answer.request.button('answered')} data-welcome-confirm
          onClick={() => void answer.answer(message, () => update.mutateAsync(chosen))}>
          {t('welcome.confirm')}
        </Button>
        <LaterButton answer={answer} />
      </RequestActions>
    </WelcomeFrame>
  )
}

/** The agent's draft of personal instructions: the person edits it and saves it as theirs. */
function InstructionsCard({ conversationId, item, canDecide }: CardProps) {
  const t = useTranslate()
  const save = useSavePersonalInstructions()
  const answer = useAnswer(conversationId, item)
  const [text, setText] = useState(item.content ?? '')
  return (
    <WelcomeFrame item={item} canDecide={canDecide} title={t('welcome.instructions.title')} detail={<p>{t('welcome.instructions.detail')}</p>} error={answer.request.error}>
      <textarea value={text} rows={8} maxLength={MAX_INSTRUCTIONS_CHARS} spellCheck={false} onChange={(event) => setText(event.target.value)}
        aria-label={t('welcome.instructions.title')} data-welcome-instructions
        className="mt-3 min-h-40 w-full resize-y rounded-md border border-line bg-sunken px-3 py-2 font-mono text-[0.8125rem] leading-relaxed text-ink outline-none hover:border-line-strong focus:border-accent" />
      <RequestActions>
        <Button type="button" size="sm" {...answer.request.button('answered')} disabled={!text.trim() || answer.request.button('answered').disabled} data-welcome-confirm
          onClick={() => void answer.answer(t(text.trim() === (item.content ?? '').trim() ? 'welcome.instructions.message' : 'welcome.instructions.message.edited'), () => save.mutateAsync(text.trim()))}>
          {t('welcome.instructions.save')}
        </Button>
        <LaterButton answer={answer} />
      </RequestActions>
    </WelcomeFrame>
  )
}

/**
 * Following a hosted Sillage from elsewhere, for everyone: its address, how to install it on a
 * phone, and this device's notifications. Its administrator confirms the address here: an untouched
 * local address is not saved, and another address must answer before it is saved, since the server
 * then answers on that host only; the browser follows it there, back to this conversation. The
 * answer tells the agent how the address is reached, so it can explain what HTTPS changes.
 */
function AddressCard({ conversationId, item, canDecide }: CardProps) {
  const t = useTranslate()
  const { data: me } = useCurrentUser()
  const admin = me?.isAdmin === true
  const notifications = useFeature('phoneNotifications')
  const { data: appSettings } = useAppSettings()
  const updateApp = useUpdateAppSettings()
  const answer = useAnswer(conversationId, item)
  const [draft, setDraft] = useState<string | null>(null)
  const configured = appSettings?.publicUrl ?? ''
  const url = (admin ? draft : null) ?? (configured || currentOrigin())
  const info = describeOrigin(url)
  const target = info.valid ? new URL(url).origin : ''
  const moves = admin && info.valid && target !== currentOrigin()
  const saves = admin && info.valid && (draft !== null || !info.local) && target !== configured
  const qr = useQrCode(info.valid ? target : null, 176)
  const everywhere = info.https && !info.local
  const reach = t(everywhere ? 'onboarding.address.reachable' : info.local ? (info.https ? 'onboarding.address.localHttps' : 'onboarding.address.local') : 'onboarding.address.noHttps')
  const save = async () => {
    if (!saves || !moves) return
    // Opaque on purpose: only whether something answers there can be read across origins.
    await fetch(`${target}/api/health`, { mode: 'no-cors', cache: 'no-store' }).catch(() => {
      throw new Error(t('onboarding.address.unreachable'))
    })
  }
  // Saved after the agent was told: once saved, this address may stop being served.
  const confirm = () => void answer.answer(t(saves ? 'welcome.address.message' : 'welcome.address.message.kept', { url: target, reach }), save, async () => {
    if (!saves) return
    await updateApp.mutateAsync({ publicUrl: target })
    if (moves) window.location.assign(`${target}${window.location.pathname}`)
  })
  // One hint beside the badge: what reaching it this way means, then, for the administrator, what
  // confirming does with this address.
  const advice = everywhere ? null : t(info.local ? (admin ? 'onboarding.address.tailscale.body' : 'onboarding.address.tailscale.member') : admin ? 'onboarding.address.https.body' : 'onboarding.address.https.member')
  const saving = admin ? t(info.local && draft === null ? 'onboarding.address.public.keep' : 'onboarding.address.public.explain') : null
  const state = info.valid ? (
    <div className="flex items-center gap-1">
      <Badge tone={everywhere ? 'positive' : 'caution'}>{reach}</Badge>
      {advice || saving ? (
        <InfoHint label={t(everywhere ? 'onboarding.address.public' : info.local ? 'onboarding.address.tailscale.title' : 'onboarding.address.https.title')} size={13}>
          {advice}
          {advice && saving ? <span className="mt-2 block">{saving}</span> : saving}
        </InfoHint>
      ) : null}
    </div>
  ) : null
  return (
    <WelcomeFrame item={item} canDecide={canDecide} title={t(admin ? 'welcome.address.title' : 'welcome.address.title.member')} error={answer.request.error}>
      <div className="mt-3 flex flex-col gap-3">
        {admin ? (
          <div className="flex flex-col gap-2">
            <Field label={t('onboarding.address.public')} kind="url" icon={<Globe size={16} />} value={url} onChange={(event) => setDraft(event.target.value)}
              error={info.valid ? undefined : t('onboarding.address.invalid')} />
            {state}
            {moves ? <Banner tone="caution">{t('onboarding.address.moves', { current: currentOrigin() })}</Banner> : null}
          </div>
        ) : (
          <div className="flex flex-col gap-1.5 rounded-lg border border-line bg-surface px-3 py-2">
            <span className="flex min-w-0 items-center gap-2">
              <Globe size={15} className="shrink-0 text-ink-faint roomy:size-4" />
              <span className="min-w-0 break-all font-mono text-sm text-ink" data-welcome-address>{url}</span>
            </span>
            {state}
          </div>
        )}
        <div className="flex items-start gap-3 rounded-lg border border-line bg-surface p-3" data-welcome-phone>
          {/* Scanned from a computer: on the phone itself, the steps are enough. */}
          {qr ? <img src={qr} alt={t('onboarding.address.install.qr')} width={88} height={88} className="hidden size-22 shrink-0 rounded-md sm:block" /> : null}
          <div className="min-w-0 text-sm">
            <p className="flex items-center gap-1.5 font-semibold text-ink">
              <Smartphone size={15} className="shrink-0 roomy:size-4" /> {t('onboarding.address.install.title')}
              <InfoHint label={t('onboarding.address.install.title')} size={13}>{t('onboarding.address.install.why')}</InfoHint>
            </p>
            <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 text-xs leading-relaxed text-ink-soft">
              <dt className="font-semibold text-ink">iPhone</dt><dd>{t('onboarding.address.install.ios')}</dd>
              <dt className="font-semibold text-ink">Android</dt><dd>{t('onboarding.address.install.android')}</dd>
            </dl>
          </div>
        </div>
        {notifications ? <PushEnrol /> : null}
      </div>
      <RequestActions>
        <Button type="button" size="sm" {...answer.request.button('answered')} disabled={!info.valid || answer.request.button('answered').disabled} onClick={confirm} data-welcome-confirm>{t('welcome.confirm')}</Button>
        <LaterButton answer={answer} />
      </RequestActions>
    </WelcomeFrame>
  )
}

/** Sillage Desktop reaching other devices: the settings line itself, then the answer. */
function RemoteCard({ conversationId, item, canDecide }: CardProps) {
  const t = useTranslate()
  const { data: remote } = useRemoteAccess(item.status === 'pending')
  const answer = useAnswer(conversationId, item)
  const message = remote?.enabled && remote.url ? t('welcome.remote.message.on', { url: remote.url }) : t('welcome.remote.message.off')
  return (
    <WelcomeFrame item={item} canDecide={canDecide} title={t('welcome.remote.title')} error={answer.request.error}>
      <div className="mt-3">
        <RemoteAccessCard />
      </div>
      <RequestActions>
        <Button type="button" size="sm" {...answer.request.button('answered')} onClick={() => void answer.answer(message)} data-welcome-confirm>{t('welcome.continue')}</Button>
      </RequestActions>
    </WelcomeFrame>
  )
}

/**
 * What was set, read back from where it was saved, then the first project. Leaving for it answers
 * the card without waking the agent: the conversation is complete.
 */
function RecapCard({ conversationId, item, canDecide }: CardProps) {
  const t = useTranslate()
  const navigate = useNavigate()
  const [theme] = useTheme()
  const appearance = useAppearance()
  const { data: settings } = useUserSettings()
  const { data: personal } = usePersonalInstructions()
  const defaults = useProjectDefaults()
  const features = useFeatures()
  const { data: instance } = useInstance()
  const answer = useAnswer(conversationId, item)
  // The sample is a code repository to try agents on: not a first step for someone who said they
  // do not code, whose project form also leaves it out.
  const sample = useWelcomeProfile() !== 'nonTechnical'
  // What the person turned on themselves and that does nothing yet. What their profile turned on
  // waits in Settings › Features, which says the same: listing it here would be a chore list.
  const toSetUp = useFeaturesToSetUp(FEATURE_IDS.filter((id) => settings?.features?.[id] === true))
  const existing = FEATURE_IDS.filter((id) => featureExists(id, instance?.capabilities))
  const [setting, setSetting] = useState<FeatureId | null>(null)
  const settingSetup = setting ? featureSpec(setting).setup : undefined
  const lines: { icon: LucideIcon; label: string; detail: string }[] = [
    { icon: Palette, label: t('onboarding.ready.appearance'), detail: `${t(THEME_LABELS[theme])} · ${t(ambienceKey(appearance.values.tint ?? 0.25))}` },
    { icon: ShieldCheck, label: t('onboarding.ready.work'), detail: t(`onboarding.work.permission.${settings?.onboarding.answers.permission ?? 'auto'}` as const) },
    { icon: ToggleRight, label: t('features.title'), detail: t('welcome.recap.features', { on: String(existing.filter(features).length), total: String(existing.length) }) },
    { icon: FileText, label: t('welcome.recap.projectInstructions'), detail: t(`onboarding.memory.instructions.${defaults.instructionsMode}` as const) },
    { icon: FolderGit2, label: t('welcome.recap.projectMemory'), detail: t(`onboarding.memory.memory.${defaults.memoryMode}` as const) },
    { icon: LAYER_ICONS.personal, label: t('welcome.recap.personal'), detail: linesLabel(t, personal?.content) },
  ]
  // Answered once, on the first way out; coming back finds the same ways out, which only navigate.
  const open = item.status === 'pending'
  const leave = (to: string) => (open ? void answer.answer(undefined, undefined, () => navigate(to)) : navigate(to))
  return (
    <WelcomeFrame item={item} canDecide={canDecide} title={t('welcome.recap.title')} error={answer.request.error} keepsContent>
      <ul className="mt-3 flex flex-col divide-y divide-line rounded-lg border border-line">
        {lines.map((line) => (
          <li key={line.label} className="flex items-center gap-3 px-3 py-2">
            <line.icon size={15} className="shrink-0 text-positive roomy:size-4" aria-hidden />
            <span className="min-w-0 flex-1 text-sm">{line.label}</span>
            <span className="min-w-0 truncate text-xs text-ink-faint">{line.detail}</span>
          </li>
        ))}
        {/* On is not ready: each opens its setup, as « To set up » does in Settings › Features. */}
        {toSetUp.length > 0 ? (
          <li className="flex items-center gap-3 px-3 py-2" data-welcome-recap-to-set-up>
            <Wrench size={15} className="shrink-0 text-accent roomy:size-4" aria-hidden />
            <span className="min-w-0 flex-1 text-sm">{t('features.setup.todo')}</span>
            <span className="flex min-w-0 flex-wrap justify-end gap-x-3 text-xs pointer-coarse:gap-x-5">
              {toSetUp.map((id) => (
                <SetupLink key={id} onClick={() => setSetting(id)} data-welcome-recap-setup={id}>
                  {t(`features.${id}` as MessageKey)}
                </SetupLink>
              ))}
            </span>
          </li>
        ) : null}
      </ul>
      {setting && settingSetup ? (
        <FeatureSetupDialog setup={settingSetup} title={t(`features.${setting}` as MessageKey)} open onOpenChange={(open) => { if (!open) setSetting(null) }} />
      ) : null}
      <RequestActions>
        <Button type="button" size="sm" icon={<FolderPlus size={14} />} {...(open ? answer.request.button('answered') : {})} onClick={() => leave('/projects/new')} data-welcome-confirm>
          {t('welcome.recap.project')}
        </Button>
        {sample ? (
          <Button type="button" size="sm" variant="secondary" icon={<FlaskConical size={14} />} disabled={open && answer.request.busy} onClick={() => leave('/projects/new?mode=sample')} data-welcome-sample>
            {t('welcome.recap.sample')}
          </Button>
        ) : null}
      </RequestActions>
    </WelcomeFrame>
  )
}
