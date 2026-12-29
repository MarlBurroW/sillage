import type { BuiltinAgent, UpdatePhase } from '@sillage/protocol'
import { Box, Calendar, Check, ChevronRight, Circle, Download, ExternalLink, Gauge, Globe, Heart, LoaderCircle, MessageCircleHeart, RefreshCw, ScrollText } from 'lucide-react'
import type { ReactNode } from 'react'
import { agentLabel } from '../../lib/agent-identities'
import { formatDateTime } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { RELEASE_NOTES_PATH } from '../../lib/release-notes'
import { AgentIcon } from '../AgentIcon'
import { GitHubMark } from '../board/GitHubMark'
import { Markdown } from '../chat/Markdown'
import { Logo } from '../Logo'
import { Button, ClampedBlock, ConfirmDialog, IconButton, IconLink, InfoHint, ListCard, ListCards, ListRow, Meter, RowCause, Select, Tooltip, buttonClass } from '../ui'
import { Ago } from './Ago'
import { SettingsHeader } from './SettingsKit'
import { PHASE_LABEL_KEYS, UNSUPPORTED_KEYS, WINDOWS_APP, useAbout, useFreshDesktopUpdate } from './use-about'

const REPOSITORY = 'https://github.com/MarlBurroW/sillage'
/** What an update goes through, in order; `idle` before, `failed` instead. */
const STEPS: UpdatePhase[] = ['downloading', 'extracting', 'switching', 'restarting']
/** As many faces as the line holds; the others are on GitHub. */
const FACES = 8

type About = ReturnType<typeof useAbout>

/** Which Sillage runs and how the next one gets there, then the way back to the welcome, then the project. */
export function DeskAbout() {
  const t = useTranslate()
  const about = useAbout()
  const { contributors, info, startUpdate, startNow, diagnosticError, exportingDiagnostics, exportDiagnostics, confirming, setConfirming, confirmingDesktop, setConfirmingDesktop,
    status, desktop, desktopState, welcomeAgents, clis, welcomeAgent, setWelcomeAgent, startWelcome } = about
  const logins = contributors.data?.logins ?? []
  const chevron = <ChevronRight aria-hidden="true" size={16} className="text-ink-faint" />
  const leaves = <ExternalLink aria-hidden="true" size={16} className="text-ink-faint" />
  return (
    <ListCards>
      <SettingsHeader title={t('about.title')} description={t('about.description')} />
      <ListCard aria-label={t('about.version.card')}>
        <Version about={about} />
        <ListRow icon={<Calendar size={16} />} title={t('about.build')} value={<time dateTime={__BUILD_TIME__} className="tabular-nums">{formatDateTime(__BUILD_TIME__, { dateStyle: 'long', timeStyle: 'short' })}</time>} />
        {/* Every version's notes, not only those of an update: what the installed one brought too. */}
        <ListRow icon={<ScrollText size={16} />} title={t('settings.section.releaseNotes')} to={RELEASE_NOTES_PATH} trailing={chevron} />
      </ListCard>

      <ListCard title={t('about.start')}>
        <ListRow icon={<MessageCircleHeart size={16} />} title={t('about.tour.title')} hint={t('about.tour.description')}
          detail={welcomeAgents.length > 0 ? undefined : clis.data ? t('about.tour.needsAgent') : clis.error?.message}
          trailing={<>
            {welcomeAgent && welcomeAgents.length > 1 ? (
              <Select<BuiltinAgent> placeholder={t('about.tour.welcomeAgent')} value={welcomeAgent} onChange={setWelcomeAgent} className="w-50"
                options={welcomeAgents.map((agent) => ({ value: agent, label: agentLabel(agent), icon: <AgentIcon agent={agent} size={16} /> }))} />
            ) : null}
            <Button size="sm" variant="secondary" data-start-welcome="" busy={startWelcome.isPending} disabled={!welcomeAgent} onClick={() => welcomeAgent && startWelcome.mutate(welcomeAgent)}
              aria-label={welcomeAgent ? t('about.tour.welcomeWith', { agent: agentLabel(welcomeAgent) }) : t('about.tour.welcome')}>{t('about.tour.open')}</Button>
          </>}
          below={startWelcome.error ? <RowCause live tone="critical">{startWelcome.error.message}</RowCause> : null} />
        {window.sillageDesktop?.diagnostics ? (
          <ListRow icon={<Gauge size={16} />} title={t('about.diagnostics.title')} hint={t('about.diagnostics.description')}
            trailing={<Button size="sm" variant="secondary" busy={exportingDiagnostics} onClick={exportDiagnostics}>{t('about.diagnostics.export')}</Button>}
            below={diagnosticError ? <RowCause live tone="critical">{t('about.diagnostics.error')}</RowCause> : null} />
        ) : null}
      </ListCard>

      <ListCard title={t('about.project')}>
        <ListRow icon={<Globe size={16} />} title={t('about.website')} detail="usesillage.dev" href="https://usesillage.dev/" trailing={leaves} />
        <ListRow icon={<GitHubMark size={16} />} title={t('about.github')} detail={t('about.github.holds')} href={REPOSITORY} trailing={leaves} />
        <ListRow icon={<Heart size={16} />} title={t('about.contributors.title')} hint={t('about.contributors.description')}
          value={contributors.isPending ? null : contributors.isError || contributors.data?.unavailable ? logins.length === 0 ? t('about.contributors.away') : null : null}
          trailing={<>
            {logins.length > 0 ? <ul className="desk-faces" aria-label={t('about.contributors.title')}>
              {logins.slice(0, FACES).map((login) => (
                <li key={login}><Tooltip label={login}><a href={`https://github.com/${login}`} target="_blank" rel="noreferrer" aria-label={login} className="desk-initial">{[...login][0]?.toLocaleUpperCase()}</a></Tooltip></li>
              ))}
              {logins.length > FACES ? <li className="text-xs text-ink-faint tabular-nums">+{logins.length - FACES}</li> : null}
            </ul> : contributors.isPending ? <span role="status" aria-label={t('about.contributors.loading')} className="desk-faces"><span className="desk-initial invisible" /></span> : null}
            <IconLink size="sm" to={`${REPOSITORY}/graphs/contributors`} target="_blank" rel="noreferrer" label={t('about.contributors.all')}><ExternalLink size={16} /></IconLink>
          </>} />
      </ListCard>

      <ConfirmDialog open={confirming} onOpenChange={setConfirming} title={t('about.confirm.title', { version: info?.latest ?? '' })} confirmLabel={t('about.confirm.action')} onConfirm={startNow} busy={startUpdate.isPending}>
        <p>{t('about.confirm.body')}</p>
        {status?.workingSessions ? (
          <p className="font-medium text-ink" data-update-working>{t(status.workingSessions === 1 ? 'about.confirm.working.one' : 'about.confirm.working.many', { count: status.workingSessions })}</p>
        ) : null}
      </ConfirmDialog>
      {desktopState?.status === 'ready' ? (
        <ConfirmDialog open={confirmingDesktop} onOpenChange={setConfirmingDesktop} title={t('about.desktop.confirm.title')} confirmLabel={t('about.desktop.install')}
          onConfirm={() => { setConfirmingDesktop(false); void desktop?.install() }}>
          <p>{t('about.desktop.confirm.body', { version: desktopState.version })}</p>
          {desktopState.installOnQuit || WINDOWS_APP ? null : <p>{t('about.desktop.confirm.password')}</p>}
        </ConfirmDialog>
      ) : null}
    </ListCards>
  )
}

interface Standing {
  /** Under the name of Sillage: where its next version stands. */
  say: ReactNode
  busy?: boolean
  /** The one thing to do about it. */
  action?: ReactNode
  /** Under both: why it is so, or what to do elsewhere. */
  why?: ReactNode
  /** That thing is « Check now » already. */
  looks?: boolean
}

/** Every way an installation has to be behind, up to date or on its way, each with the one thing to do about it. */
function useStanding({ info, refresh, check, tracking, status, isAdmin, desktop, desktopVersion, startUpdate, setConfirming, setConfirmingDesktop }: About): Standing {
  const t = useTranslate()
  const waits = info?.updateAvailable ? info.latest : null
  const asked = useFreshDesktopUpdate(desktop, waits)
  const available = t('about.available', { version: desktopVersion ?? waits ?? '' })
  const look = <Button size="sm" variant="secondary" icon={<RefreshCw size={16} />} busy={refresh.isPending} onClick={check}>{t('about.check.now')}</Button>
  const again = (onClick: () => void) => <Button size="sm" onClick={onClick}>{t('about.retry')}</Button>
  const download = <a href={`${REPOSITORY}/releases/latest`} target="_blank" rel="noreferrer" className={buttonClass({ size: 'sm', variant: 'secondary' })}>{t('about.desktop.download')}<ExternalLink size={14} aria-hidden="true" /></a>

  if (tracking && status) {
    const log = status.log.length > 0 ? { text: status.log.join('\n'), label: t('about.update.log') } : undefined
    if (status.phase === 'failed') return {
      say: t('about.update.failed.title'), action: again(() => setConfirming(true)),
      why: <RowCause live tone="critical" output={log}>{status.error ?? t('about.update.phase.failed')}</RowCause>,
    }
    return { busy: true, say: t('about.update.title', { version: status.targetVersion ?? '' }), why: <Steps phase={status.phase} log={log} /> }
  }
  // Refused before it began: another one runs, GitHub does not answer.
  const refused = startUpdate.error ? <RowCause live tone="critical">{startUpdate.error.message}</RowCause> : null

  const state = desktop?.state
  if (state) switch (state.status) {
    case 'checking': return { busy: true, say: t('about.desktop.checking') }
    case 'downloading': return {
      busy: true, say: t('about.desktop.downloading', { version: state.version }),
      why: <RowCause icon={<Download size={14} aria-hidden="true" className="text-ink-faint" />} action={<span className="flex items-center gap-3"><Meter value={state.percent / 100} label={t('about.desktop.downloading', { version: state.version })} className="w-30" /><span className="w-9 text-right text-xs tabular-nums">{state.percent} %</span></span>}>{t('about.desktop.pending')}</RowCause>,
    }
    case 'ready': return {
      say: t('about.downloaded', { version: state.version }), action: <Button size="sm" onClick={() => setConfirmingDesktop(true)}>{t('about.desktop.install')}</Button>,
      why: <RowCause tone="info">{t(state.installOnQuit ? 'about.desktop.ready' : WINDOWS_APP ? 'about.desktop.readyRestart' : 'about.desktop.readyPassword', { version: state.version })}</RowCause>,
    }
    case 'installing': return { busy: true, say: t('about.update.title', { version: state.version }), why: <RowCause tone="info">{t(WINDOWS_APP ? 'about.desktop.installingWindows' : 'about.desktop.installing', { version: state.version })}</RowCause> }
    case 'error': return {
      say: t('about.update.failed.title'), action: again(() => void desktop!.check()),
      why: <>
        <RowCause tone="critical" action={download}>{state.message}</RowCause>
        {state.macPermission ? <RowCause>{t('about.desktop.macPermission')}</RowCause> : null}
        <RowCause tone="info">{t('about.desktop.manual')}</RowCause>
      </>,
    }
    case 'unsupported': return { say: waits ? available : t('about.desktop.title'), action: download, why: <RowCause tone="info">{t(UNSUPPORTED_KEYS[state.reason])}</RowCause> }
    case 'idle': if (waits) return asked.current && state.checkedAt !== null
      ? { say: available, looks: true, action: look, why: <RowCause tone="info" action={download}>{t('about.desktop.notFound', { version: waits })}</RowCause> }
      : { say: available, why: <RowCause tone="info">{t('about.desktop.pending')}</RowCause> }
  }

  if (waits) switch (info?.channel) {
    case 'docker': return { say: available, why: <RowCause icon={<Box size={14} aria-hidden="true" className="text-ink-faint" />} command={{ code: `docker pull ghcr.io/marlburrow/sillage:${waits}`, label: t('about.docker.command') }}>{t('about.docker.instructions')}</RowCause> }
    case 'installer': return isAdmin
      ? { say: available, action: <Button size="sm" icon={<Download size={16} />} busy={startUpdate.isPending} aria-label={t('about.update.action', { version: waits })} onClick={() => setConfirming(true)}>{t('about.confirm.action')}</Button>, why: refused }
      : { say: available, why: <RowCause tone="info">{t('about.update.askAdmin')}</RowCause> }
    case 'desktop': return { say: available, action: download, why: <RowCause tone="info">{t('about.desktop.instructions')}</RowCause> }
    default: return { say: available, action: download, why: <RowCause tone="info">{t('about.manual.instructions')}</RowCause> }
  }

  const action = isAdmin ? look : undefined
  if (refresh.isPending) return { busy: true, say: t('about.checking'), action }
  if (info?.checkError) return { say: t(info.checkError === 'rate_limited' ? 'about.check.rateLimited' : 'about.check.failed'), action }
  if (info?.checkedAt) return { say: <Ago at={Date.parse(info.checkedAt)}>{(when) => t('about.current', { when })}</Ago>, action }
  return { say: info ? t('about.unchecked') : '\u00a0', action }
}

function Version({ about }: { about: About }) {
  const t = useTranslate()
  const { info, refresh, check, isAdmin, tracking, status, desktopVersion } = about
  const { say, busy, action, why, looks } = useStanding(about)
  const releases = info?.releases ?? []
  const version = desktopVersion ?? info?.latest
  // While one waits, its own button takes the place of « Check now »: a newer one may have come since.
  const recheck = isAdmin && Boolean(info?.updateAvailable) && !busy && !looks
  return (
    <li>
      <div className="desk-hero">
        <span className="desk-hero-mark"><Logo size={36} className="text-accent" /></span>
        <div className="min-w-0 grow basis-52">
          <h2 className="desk-hero-name">Sillage <span data-selectable="" className="tabular-nums">{info?.version ?? __APP_VERSION__}</span></h2>
          <p role="status" className="desk-hero-say">{busy ? <LoaderCircle size={14} aria-hidden="true" className="motion-safe:animate-spin" /> : null}<span>{say}</span></p>
        </div>
        {recheck ? <IconButton size="sm" label={t('about.check.now')} disabled={refresh.isPending} onClick={check}><RefreshCw size={16} className={refresh.isPending ? 'motion-safe:animate-spin' : undefined} /></IconButton> : null}
        {action}
      </div>
      {why ? <div className="desk-hero-why">{why}</div> : null}
      {releases.length > 0 && !(tracking && status) ? (
        <section className="desk-hero-news" aria-label={t('about.news.title', { version: version ?? '' })}>
          <h3 className="flex items-center font-medium text-ink">{t('about.news.title', { version: version ?? '' })}<InfoHint label={t('about.news.title', { version: version ?? '' })}>{t('about.news.description')}</InfoHint></h3>
          {/* The notes come from GitHub, in English. */}
          <ClampedBlock max="15rem" title={t('about.news.title', { version: version ?? '' })} className="mt-1">
            {releases.map((release) => (
              <article key={release.tag} className="[&+&]:mt-4">
                {releases.length > 1 ? <h4 className="mb-1 font-medium text-ink">{release.name}</h4> : null}
                <Markdown text={release.body} />
              </article>
            ))}
          </ClampedBlock>
        </section>
      ) : null}
    </li>
  )
}

/** An update as it goes: what is done, what it is at, what is left, and what it writes. */
function Steps({ phase, log }: { phase: UpdatePhase; log?: { text: string; label: string } }) {
  const t = useTranslate()
  const at = STEPS.indexOf(phase)
  return (
    <>
      <ol className="desk-hero-steps">
        {STEPS.map((step, index) => (
          <li key={step} data-now={index === at ? '' : undefined} aria-current={index === at ? 'step' : undefined}>
            {index < at ? <Check size={14} aria-hidden="true" className="text-positive" /> : index === at ? <LoaderCircle size={14} aria-hidden="true" className="text-accent motion-safe:animate-spin" /> : <Circle size={14} aria-hidden="true" />}
            {t(PHASE_LABEL_KEYS[step]).replace(/(…|\.\.\.)$/, '')}
          </li>
        ))}
      </ol>
      {phase === 'restarting' ? <RowCause tone="info">{t('about.restarting.message')}</RowCause> : null}
      {log ? <ClampedBlock tail max="11rem" title={log.label} className="rounded-md border border-line bg-sunken px-3 py-2 font-mono text-xs"><pre className="[font:inherit] whitespace-pre-wrap">{log.text}</pre></ClampedBlock> : null}
    </>
  )
}
