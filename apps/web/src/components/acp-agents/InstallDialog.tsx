import { ExternalLink } from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { cliSettingsPath, type AcpAgentDto, type AcpAgentKey, type AcpInstallPlanDto, type AcpRemovedAgentDto } from '@sillage/protocol'
import type { AcpAgentTarget } from '../../lib/acp-agents'
import { consentsFor, useAcpInstallPlan, useAcpRegistry, useInstallAcpAgent, type AcpRegistryEntry, type InstallConsent } from '../../lib/acp-registry'
import { ApiRequestError } from '../../lib/api'
import { useTranslate, type MessageKey } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import { FormDialog } from '../settings/SettingsKit'
import { SignInBusy } from '../settings/SignInKit'
import { Banner, Button, CheckBox, Fact, RowCause, buttonClass } from '../ui'
import { LoadingStatus, Skeleton } from '../ui/Loading'
import * as Sheet from '../ui/Sheet'

/** Why an entry cannot be installed here. */
export const UNAVAILABLE: Record<NonNullable<AcpRegistryEntry['unavailable']>, MessageKey> = {
  platform: 'acp.registry.unavailable.platform',
  uv_missing: 'acp.registry.unavailable.uv_missing',
  bzip2_missing: 'acp.registry.unavailable.bzip2_missing',
  command_unsupported: 'acp.registry.unavailable.command_unsupported',
}

/** Refusals that say that the entry is no longer the one that was read. */
const MOVED = new Set(['agent_registry_entry_changed', 'agent_registry_entry_unknown'])

/**
 * What installing an entry of the registry does, said before it is done: a new agent, `removed` to bring one
 * back, or `agent` to change its version, try again or run the code of the packages `scripts`. Mounted per opening.
 */
export function InstallDialog({ registryId, agent, removed, scripts, onClose, onBack, onCommand }: {
  registryId: string
  agent?: AcpAgentDto
  removed?: AcpRemovedAgentDto
  scripts?: readonly string[]
  onClose: () => void
  /** To the list it was chosen in, which `onClose` leaves on larger screens. */
  onBack?: () => void
  /** The other way to bring one back, for when the registry no longer has it. */
  onCommand?: () => void
}) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const navigate = useNavigate()
  const registry = useAcpRegistry()
  const entry = registry.data?.entries.find(({ id }) => id === registryId)
  const planned = useAcpInstallPlan(registryId, Boolean(entry?.distribution))
  const plan = planned.data
  const consents = plan ? consentsFor(plan, agent, scripts) : []
  const [ticked, setTicked] = useState<readonly string[]>([])
  const install = useInstallAcpAgent()
  // Read at once, where `isPending` waits for the next render: a double click would add two agents.
  const sending = useRef(false)

  const name = agent?.name ?? removed?.name ?? entry?.name ?? registryId
  const submit = (target: AcpAgentTarget, former = removed?.name) => {
    if (!plan || sending.current) return
    sending.current = true
    const orders = consents.filter(({ id }) => ticked.includes(id)).map(({ order }) => order)
    install.mutate({ target, registryId, name: former, order: Object.assign({ version: plan.version, fingerprint: plan.fingerprint }, ...orders) }, {
      onSettled: () => { sending.current = false },
      onSuccess: (key) => {
        if (agent) onClose()
        else void navigate(cliSettingsPath(key))
      },
      onError: (error) => {
        if (error instanceof ApiRequestError && MOVED.has(error.code)) void planned.refetch()
      },
    })
  }

  // The page of the agent is on its way: closed, this would show the list it came from again until then.
  if (install.isSuccess) return null

  const refusal = install.error instanceof ApiRequestError ? install.error : null
  // A question, and the buttons that answer it.
  const restorable = refusal?.code === 'agent_restorable' ? refusal.params : null
  // Added meanwhile, from another tab or by a request whose answer got lost. What is being added now is in the list too.
  const added = agent || removed || install.isPending ? null
    : refusal?.code === 'agent_already_added' ? refusal.params.key as AcpAgentKey : entry?.installed ?? null

  // One that may answer the next time, then what no new try changes.
  const unread = !registry.data && registry.error ? registry : planned.error ? planned : null
  const impossible = added ? t('error.agent_already_added', { agent: name })
    : !registry.data ? null
      : !entry ? t('error.agent_registry_entry_unknown')
        : entry.unavailable ? t(UNAVAILABLE[entry.unavailable]) : null

  // Asked by its own box on a phone, where the browser points at it.
  const held = !phone && consents.some(({ id, required }) => required && !ticked.includes(id))

  const answers = () => {
    if (added) return <Link to={cliSettingsPath(added)} className={buttonClass({ size: 'sm' })}>{t('acp.install.page')}</Link>
    if (impossible) return onCommand ? <Button type="button" size="sm" onClick={onCommand}>{t('acp.install.command')}</Button> : null
    if (unread) return <Button type="button" size="sm" busy={unread.isFetching} onClick={() => void unread.refetch()}>{t('agent.install.retry')}</Button>
    if (restorable) {
      return <>
        <Button type="button" size="sm" variant="ghost" onClick={() => submit({ to: 'add', asNew: true })}>{t('acp.form.asNew')}</Button>
        <Button type="button" size="sm" onClick={() => submit({ to: 'restore', key: restorable.key as AcpAgentKey }, String(restorable.agent))}>{t('acp.list.restore')}</Button>
      </>
    }
    // A version is as long as its publisher wants.
    return (
      <Button type="submit" size="wrap" busy={install.isPending} disabled={!plan || held}>
        <span className="min-w-0 wrap-anywhere whitespace-normal">{t('agent.install.action', { version: plan?.version ?? entry?.version ?? '' })}</span>
      </Button>
    )
  }

  return (
    <FormDialog
      open
      onOpenChange={onClose}
      onBack={phone ? undefined : onBack}
      title={t(removed ? 'acp.form.restore' : 'acp.install.title', { agent: name })}
      hint={<>{t('acp.settings.hint')}{removed ? <><br /><br />{t('acp.install.restore.hint')}</> : null}</>}
      busy={install.isPending}
      onSubmit={() => submit(agent ? { to: 'edit', key: agent.key } : removed ? { to: 'restore', key: removed.key } : { to: 'add', asNew: false })}
      footer={
        <Sheet.Footer className={phone ? 'flex-wrap' : undefined} missing={held ? { text: t('acp.install.missing') } : null}>
          <Button type="button" size="sm" variant="ghost" disabled={install.isPending} onClick={onClose}>{t('common.cancel')}</Button>
          {answers()}
        </Sheet.Footer>
      }
    >
      {entry?.description ? <p className="text-sm break-words text-ink-soft">{entry.description}</p> : null}
      {impossible ? <Say tone="info">{impossible}</Say>
        : unread ? <Say>{unread.error?.message}</Say>
          : !entry || !plan ? !phone ? <SignInBusy>{t('acp.install.reading')}</SignInBusy> : (
            <LoadingStatus label={t('acp.install.reading')}>
              <div className="flex flex-col gap-3 py-1">{Array.from({ length: 4 }, (_, index) => <Skeleton key={index} className="h-4 w-2/3" />)}</div>
            </LoadingStatus>
          ) : <>
            <PlanFacts plan={plan} entry={entry} />
            {plan.node ? <Say tone="caution">{t('acp.install.node', plan.node)}</Say> : null}
            {consents.map((consent) => (
              <ConsentBox key={consent.kind} consent={consent} plan={plan} name={entry.name} checked={ticked.includes(consent.id)}
                onChange={(checked) => setTicked(checked ? [...ticked, consent.id] : ticked.filter((id) => id !== consent.id))} />
            ))}
            {refusal && MOVED.has(refusal.code) ? <Say tone="caution">{t('acp.install.moved')}</Say> : install.error ? (
              <Say tone={restorable ? 'caution' : 'critical'}>
                {install.error.message}
                {restorable ? <span className="mt-1 block text-xs">{t('acp.list.uses', restorable)}</span> : null}
              </Say>
            ) : null}
          </>}
    </FormDialog>
  )
}

/** What there is to know, in a block on a phone, as a line with its mark elsewhere. */
function Say({ tone = 'critical', children }: { tone?: 'info' | 'caution' | 'critical'; children: ReactNode }) {
  return usePhoneLayout() ? <Banner tone={tone}>{children}</Banner> : <RowCause live={tone === 'critical'} tone={tone}>{children}</RowCause>
}

/** Who publishes it, what is downloaded, and what vouches for the download. */
function PlanFacts({ plan: { version, kind, verified, from, authors }, entry: { license, website, repository } }: { plan: AcpInstallPlanDto; entry: AcpRegistryEntry }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const links = [{ address: website, label: t('acp.install.website') }, { address: repository, label: t('acp.install.repository') }]
  if (!phone) return (
    <dl className="desk-dl">
      <dt>{t('acp.install.publisher')}</dt><dd>{authors.join(', ') || t('acp.install.publisher.none')}</dd>
      <dt>{t('cliSettings.version.title')}</dt><dd className="tabular-nums">{version}</dd>
      <dt>{t('acp.install.from')}</dt><dd className="font-mono text-xs">{from}</dd>
      {verified ? <><dt>{t('acp.install.verified')}</dt><dd>{kind === 'npx' ? 'npm' : kind === 'uvx' ? 'uv' : t('acp.install.verified.checksum')}</dd></> : null}
      {license ? <><dt>{t('acp.install.license')}</dt><dd>{license}</dd></> : null}
      {website || repository ? <>
        <dt>{t('acp.install.links')}</dt>
        <dd className="flex flex-wrap gap-x-4">{links.map(({ address, label }) => address ? (
          <a key={label} href={address} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-(--sg-accent-text) hover:underline">{label}<ExternalLink size={12} aria-hidden /></a>
        ) : null)}</dd>
      </> : null}
    </dl>
  )
  return (
    <dl className="flex flex-col gap-1.5 text-sm">
      <Fact label={t('acp.install.publisher')}>{authors.join(', ') || t('acp.install.publisher.none')}</Fact>
      <Fact label={t('cliSettings.version.title')}><span className="tabular-nums">{version}</span></Fact>
      <Fact label={t('acp.install.from')}><span className="font-mono text-xs break-all">{from}</span></Fact>
      {verified ? <Fact label={t('acp.install.verified')}>{kind === 'npx' ? 'npm' : kind === 'uvx' ? 'uv' : t('acp.install.verified.checksum')}</Fact> : null}
      {license ? <Fact label={t('acp.install.license')}>{license}</Fact> : null}
      <div className="flex flex-wrap gap-x-4 gap-y-1 empty:hidden">
        {links.map(({ address, label }) => address ? (
          <a key={label} href={address} target="_blank" rel="noreferrer" className="inline-flex min-h-6 items-center gap-1 text-accent hover:underline pointer-coarse:min-h-11">
            {label}<ExternalLink size={13} aria-hidden />
          </a>
        ) : null)}
      </div>
    </dl>
  )
}

/** Why Sillage asks, then what is agreed to, never ticked beforehand. */
function ConsentBox({ consent, plan: { version, authors, from }, name, checked, onChange }: {
  consent: InstallConsent
  plan: AcpInstallPlanDto
  name: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  const t = useTranslate()
  const said = (): { why: ReactNode; accept: string } => {
    switch (consent.kind) {
      case 'unverified': {
        const about = { agent: name, version, address: from }
        return {
          why: t('acp.install.unverified'),
          accept: authors.length > 0 ? t('acp.install.unverified.accept', { ...about, publisher: authors.join(', ') }) : t('acp.install.unverified.unnamed', about),
        }
      }
      case 'changed':
        return {
          why: <>
            {t('acp.install.changed')}
            <dl className="mt-1 flex flex-col gap-1 text-xs">
              {[[t('acp.install.changed.former'), consent.former], [t('acp.install.changed.now'), consent.order.acceptDigest]].map(([label, digest]) => (
                <div key={label}><dt>{label}</dt><dd className="font-mono break-all">{digest}</dd></div>
              ))}
            </dl>
          </>,
          accept: t('acp.install.changed.accept'),
        }
      case 'scripts':
        return { why: t('acp.install.scripts'), accept: t('acp.install.scripts.accept', { packages: consent.order.scripts.join(', ') }) }
    }
  }
  const { why, accept } = said()
  if (!usePhoneLayout()) return (
    <div className="flex flex-col gap-2">
      <RowCause>{why}</RowCause>
      <CheckBox checked={checked} onChange={onChange}><span className="break-words">{accept}</span></CheckBox>
    </div>
  )
  return (
    <div className="flex flex-col gap-1">
      <Banner tone="caution">{why}</Banner>
      <label className="flex min-h-11 cursor-pointer items-center gap-3 py-1 text-sm">
        <input type="checkbox" required={consent.required} checked={checked} onChange={(event) => onChange(event.target.checked)} className="size-4 shrink-0 accent-accent" />
        <span className="min-w-0 break-words">{accept}</span>
      </label>
    </div>
  )
}
