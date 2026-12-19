import { useCallback, useEffect, useRef, useState } from 'react'
import { DEFAULT_ONBOARDING, type OnboardingAnswers, type OnboardingState } from '@sillage/protocol'
import { AccountStep } from '../components/onboarding/AccountStep'
import { AgentsStep } from '../components/onboarding/AgentsStep'
import { WelcomeStep } from '../components/onboarding/WelcomeStep'
import { OnboardingShell, type ShellStep, type StepGate, type StepProps } from '../components/onboarding/shell'
import { AGENT_LABELS } from '../components/AgentIcon'
import { useAppearanceSync } from '../lib/appearance-sync'
import { useTranslate, type MessageKey } from '../lib/i18n'
import { useInstance } from '../lib/instance'
import { onboardingSteps, type OnboardingStepId } from '../lib/onboarding'
import { useCurrentUser } from '../lib/session'
import { useUpdateOnboarding, useUserSettings } from '../lib/user-settings'
import { useFirstRunAgent, useStartWelcome } from '../lib/welcome'

const STEPS: Record<OnboardingStepId, (props: StepProps) => React.ReactElement> = {
  account: AccountStep,
  welcome: WelcomeStep,
  agents: AgentsStep,
}

const SUBTITLES: Record<OnboardingStepId, MessageKey> = {
  account: 'onboarding.step.account.sub',
  welcome: 'onboarding.step.welcome.sub',
  agents: 'onboarding.step.agents.sub',
}

/** Appearance sync normally lives in the shell, absent here: mount it separately when signed in. */
function AppearanceSyncGate() {
  useAppearanceSync()
  return null
}

/**
 * First-open onboarding: the account, what Sillage is, its CLIs. It ends by opening the welcome
 * conversation with one of them, where an agent sets the rest up; with no CLI installed yet, it
 * ends on the first project.
 *
 * Two modes: with no database account, this is the app's only page and state stays local until
 * account creation. With a session, state lives in account settings and every step is saved for
 * resuming here or on another device.
 */
export function OnboardingPage() {
  const t = useTranslate()
  const { data: user } = useCurrentUser()
  const { data: instance } = useInstance()
  const { data: settings } = useUserSettings(Boolean(user))
  const update = useUpdateOnboarding()
  const startWelcome = useStartWelcome({ firstRun: true })
  const [local, setLocal] = useState<OnboardingState>({ ...DEFAULT_ONBOARDING, pending: true })

  const state = user ? (settings?.onboarding ?? DEFAULT_ONBOARDING) : local
  const profile = instance?.profile ?? 'server'
  // With no account, this is the first: it will be an administrator.
  const isAdmin = user?.isAdmin ?? true
  const steps = onboardingSteps(profile)
  const index = Math.min(state.step, steps.length - 1)
  const current = steps[index] ?? 'welcome'
  const last = index === steps.length - 1

  const commit = useRef<(() => Promise<void>) | null>(null)
  /*
   * The guard carries its step name: leaving a step invalidates its guard without an effect
   * clearing it. A parent reset effect ran after the mounted step's effect and canceled its
   * initial guard (October 19).
   */
  const currentRef = useRef(current)
  currentRef.current = current
  const [gateState, setGateState] = useState<{ step: OnboardingStepId; gate: StepGate }>({ step: current, gate: {} })
  const setGate = useCallback((next: StepGate) => setGateState({ step: currentRef.current, gate: next }), [])
  const gate = gateState.step === current ? gateState.gate : {}
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // An error belongs to the step that produced it.
  useEffect(() => {
    setError(null)
  }, [current])

  const persist = (patch: Partial<OnboardingState>) => {
    const next = { ...state, ...patch }
    if (user) update.mutate(next)
    else setLocal(next)
  }
  const setAnswers = (patch: Partial<OnboardingAnswers>) => persist({ answers: { ...state.answers, ...patch } })

  // The welcome conversation takes over, with the CLI picked on the agents step; the server ends
  // the first run as it opens it. Without a CLI, `App` leads on to the first project (`/bienvenue`
  // outside onboarding): navigating here would occur after this page unmounts.
  const welcome = useFirstRunAgent(state.answers.welcomeAgent, Boolean(user))
  const finish = async () => {
    if (user && welcome.agent) await startWelcome.mutateAsync(welcome.agent)
    else update.mutate({ ...state, pending: false, step: 0 })
  }

  const visited = (...ids: OnboardingStepId[]) => [...new Set([...state.visited, ...ids])]
  const next = async () => {
    setBusy(true)
    setError(null)
    try {
      await commit.current?.()
      if (last) await finish()
      else persist({ step: index + 1, visited: visited(current), skipped: state.skipped.filter((id) => id !== current) })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }
  const later = () => persist({ step: index + 1, visited: visited(current), skipped: [...new Set([...state.skipped, current])] })
  const back = () => persist({ step: Math.max(0, index - 1) })
  // Freely go back; forward only as far as the step after the last visited one:
  // the step shown before going back, without marking it complete.
  const reachable = (target: number) =>
    target <= index ||
    state.visited.includes(steps[target] ?? 'agents') ||
    (target > 0 && state.visited.includes(steps[target - 1] ?? 'agents'))
  const goto = (target: number) => {
    if (target >= 0 && reachable(target)) persist({ step: target })
  }
  const titleOf = (id: OnboardingStepId): string => {
    if (id === 'account') return t(user && !user.isAdmin ? 'onboarding.step.account.member' : 'onboarding.step.account.create')
    return t(`onboarding.step.${id}` as MessageKey)
  }
  const shellSteps: ShellStep[] = steps.map((id, i) => ({
    id,
    title: titleOf(id),
    sub: t(SUBTITLES[id]),
    status:
      i === index
        ? 'current'
        : i < index || state.visited.includes(id)
          ? state.skipped.includes(id)
            ? 'skipped'
            : 'done'
          : 'todo',
    reachable: reachable(i),
  }))

  const nextLabel =
    current === 'account'
      ? t(user ? (user.isAdmin ? 'onboarding.shell.continue' : 'onboarding.shell.save') : 'onboarding.shell.createAccount')
      : current === 'welcome'
        ? t('onboarding.shell.start')
        : last && welcome.ready
          ? welcome.agent ? t('onboarding.shell.welcome', { agent: AGENT_LABELS[welcome.agent] }) : t('onboarding.shell.finish')
          : t('onboarding.shell.continue')

  const Step = STEPS[current]

  return (
    <>
      {user ? <AppearanceSyncGate /> : null}
      <OnboardingShell
        steps={shellSteps}
        index={index}
        onGoto={goto}
        onBack={back}
        onNext={() => void next()}
        onLater={later}
        nextLabel={nextLabel}
        pending={busy || update.isPending || startWelcome.isPending}
        // Until the CLIs are read, finishing could pass over the welcome conversation.
        canContinue={(gate.canContinue ?? true) && (!last || !user || welcome.ready)}
        laterAllowed={gate.laterAllowed ?? false}
        error={error}
      >
        <Step
          key={current}
          nav={{ commit, setGate }}
          state={state}
          update={persist}
          setAnswers={setAnswers}
          profile={profile}
          user={user ?? null}
          isAdmin={isAdmin}
          hostname={instance?.hostname ?? ''}
        />
      </OnboardingShell>
    </>
  )
}
