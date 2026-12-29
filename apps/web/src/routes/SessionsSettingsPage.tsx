import type { AppSettingsDto } from '@sillage/protocol'
import { Layers, MemoryStick, ShieldCheck, Sigma } from 'lucide-react'
import { useEffect, useLayoutEffect, useState } from 'react'
import { AdminOnly } from '../components/settings/AdminOnly'
import { SettingsForm, SettingsHeader, SettingsStack } from '../components/settings/SettingsKit'
import { ShareCard, type Share } from '../components/settings/Shares'
import { Banner, EmptyState, Field, FieldRow, Figure, NumberField, PageState, RowBelow, RowCause } from '../components/ui'
import { ApiRequestError } from '../lib/api'
import { useAppSettings, useUpdateAppSettings } from '../lib/app-settings'
import { formatCount } from '../lib/format'
import { useTranslate } from '../lib/i18n'
import { memorySize, useResources } from '../lib/resources'
import { useCurrentUser } from '../lib/session'
import { usePhoneLayout } from '../lib/viewport'

/**
 * How many CLI sessions run at once, and the memory they may use.
 *
 * Instance settings protecting machine memory shared by all accounts. `config.toml` is only the
 * initial value of the first; this screen writes to the database.
 */
export function SessionsSettingsPage() {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const { data: me } = useCurrentUser()
  const isAdmin = me?.isAdmin === true
  const query = useAppSettings()
  const { data: settings } = query

  if (!isAdmin && !phone) return <AdminOnly page={t('sessions.section.title')} text={t('sessions.adminOnly.description')} />
  if (!isAdmin) {
    return (
      <EmptyState
        icon={<ShieldCheck size={22} />}
        title={t('sessions.adminOnly.title')}
        description={t('sessions.adminOnly.description')}
      />
    )
  }

  if (!phone) return (
    <>
      <SettingsHeader title={t('sessions.section.title')} description={t('sessions.section.description')} hint={t('sessions.limit.eviction')} />
      <PageState query={query} rows={3} failed={t('settings.loadError')}>
        {(settings) => (
          <SettingsStack>
            <SessionsNow settings={settings} />
            <LimitsForm settings={settings} />
          </SettingsStack>
        )}
      </PageState>
    </>
  )

  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader
        title={t('sessions.section.title')}
        description={t('sessions.section.description')}
        hint={t('sessions.limit.eviction')}
      />
      <ConcurrencyForm settings={settings} />
      {settings?.sessionMemoryDefaults ? <MemoryForm settings={settings} defaults={settings.sessionMemoryDefaults} /> : null}
    </div>
  )
}

const GB = 1024 ** 3
/** Beyond these the bar is a comb: the lightest ones are told together. */
const DRAWN = 12

/** What the sessions take now, on larger screens: what one looks at before choosing a limit. */
function SessionsNow({ settings: { maxConcurrentSessions, totalMemoryGb, sessionMemoryDefaults } }: { settings: AppSettingsDto }) {
  const t = useTranslate()
  const { data } = useResources()
  // A machine whose processes cannot be told apart (no /proc) has nothing to say here.
  if (data && !data.consumers) return null
  const running = (data?.consumers ?? []).filter(({ kind }) => kind === 'session' || kind === 'terminal').sort((a, b) => b.memory - a.memory)
  const sum = (list: { memory: number }[]) => list.reduce((total, { memory }) => total + memory, 0)
  // Of the sessions alone, only where the server has a group of its own: it is else in there with them.
  const held = Math.max(data?.envelope?.sessionCeiling ? data.envelope.held : 0, sum(running))
  const limit = sessionMemoryDefaults ? (totalMemoryGb ?? sessionMemoryDefaults.totalGb) * GB : null
  const drawn = running.slice(0, DRAWN)
  const shares: Share[] = drawn.map(({ id, name, memory }) => ({ key: id, label: name, value: memory, size: memorySize(memory) }))
  const others = held - sum(drawn)
  if (others > 0) shares.push({ key: 'others', label: t('sessions.now.others'), value: others, size: memorySize(others) })
  const free = (limit ?? data?.memory.total ?? 0) - held
  // Until they come, what the figures count is there without them, and the line of the bar: the limits under it stay where they are.
  const known = (figure: string, usual = figure) => data ? figure : <span className="invisible">{usual}</span>
  return (
    <ShareCard title={t('sessions.now.title')} empty={data ? t('sessions.now.none') : <div className="desk-shares-bar" />} shares={shares} free={{ value: free, label: t('sessions.now.free', { size: memorySize(Math.max(0, free)) }) }}
      figures={<>
        <Figure label={t('sessions.now.live')} value={known(formatCount(running.filter(({ kind }) => kind === 'session').length))} unit={t('sessions.now.of', { total: formatCount(maxConcurrentSessions) })} />
        <Figure label={t('sessions.now.memory')} value={known(memorySize(held), memorySize(1.2 * GB))} unit={limit === null ? undefined : t('sessions.now.of', { total: memorySize(limit, true) })} />
        <Figure label={t('sessions.now.machine')} value={known(memorySize(data?.memory.total ?? 0, true))} />
      </>} />
  )
}

/** The limits, saved together on larger screens: they answer one question, how much Sillage may take. */
function LimitsForm({ settings }: { settings: AppSettingsDto }) {
  const t = useTranslate()
  const update = useUpdateAppSettings()
  const { maxConcurrentSessions, sessionMemoryGb, totalMemoryGb, sessionMemoryDefaults: defaults } = settings
  const [limit, setLimit] = useState<number | null>(maxConcurrentSessions)
  const [session, setSession] = useState(sessionMemoryGb)
  const [total, setTotal] = useState(totalMemoryGb)
  const reset = () => {
    setLimit(maxConcurrentSessions)
    setSession(sessionMemoryGb)
    setTotal(totalMemoryGb)
  }
  useLayoutEffect(reset, [maxConcurrentSessions, sessionMemoryGb, totalMemoryGb])

  // The server would lower the first to the second without a word.
  const crossed = defaults !== null && (total ?? defaults.totalGb) < (session ?? defaults.sessionGb)
  const dirty = limit !== maxConcurrentSessions || session !== sessionMemoryGb || total !== totalMemoryGb
  return (
    <SettingsForm rows title={t('sessions.limits.title')} dirty={dirty} busy={update.isPending} invalid={limit === null || crossed} onReset={reset}
      onSubmit={() => limit !== null && update.mutate({ maxConcurrentSessions: limit, ...(defaults ? { sessionMemoryGb: session, totalMemoryGb: total } : null) })}>
      <FieldRow fit icon={<Layers size={16} />} label={t('sessions.limits.live')} hint={t('sessions.limit.hint')}>
        <NumberField value={limit} onChange={setLimit} min={1} max={100} unit={t('units.sessions')} />
      </FieldRow>
      {defaults ? (
        <>
          <FieldRow fit icon={<MemoryStick size={16} />} label={t('sessions.limits.each')} hint={<><p>{t('sessions.memory.hint')}</p><p className="mt-2">{t('sessions.memory.auto', { limit: defaults.sessionGb })}</p></>}>
            <NumberField optional value={session} onChange={setSession} min={1} max={4096} unit={t('units.gb')} placeholder={String(defaults.sessionGb)} />
          </FieldRow>
          <FieldRow fit icon={<Sigma size={16} />} label={t('sessions.limits.all')} hint={t('sessions.memory.auto', { limit: defaults.totalGb })} error={crossed ? t('sessions.memory.order') : undefined}>
            <NumberField optional value={total} onChange={setTotal} min={1} max={4096} unit={t('units.gb')} placeholder={String(defaults.totalGb)} />
          </FieldRow>
        </>
      ) : null}
      {update.error ? <RowBelow><RowCause live tone="critical">{update.error.message}</RowCause></RowBelow> : null}
    </SettingsForm>
  )
}

function ConcurrencyForm({ settings }: { settings: AppSettingsDto | undefined }) {
  const t = useTranslate()
  const update = useUpdateAppSettings()
  const [limit, setLimit] = useState('')
  const reset = () => { if (settings) setLimit(String(settings.maxConcurrentSessions)) }
  // The field follows the server until edited; otherwise it stays empty on first
  // render before the request returns.
  useEffect(reset, [settings])

  const parsed = Number(limit)
  const valid = Number.isInteger(parsed) && parsed >= 1 && parsed <= 100
  const dirty = settings !== undefined && parsed !== settings.maxConcurrentSessions

  return (
    <SettingsForm
      title={t('sessions.limit.title')}
      dirty={dirty}
      busy={update.isPending}
      invalid={!valid}
      onSubmit={() => update.mutate({ maxConcurrentSessions: parsed })}
      onReset={reset}
      // A disabled button does not prove success: it also disables when restoring the original value.
      extra={update.isSuccess && !dirty ? <span className="text-xs text-positive">{t('settings.saved')}</span> : null}
    >
      <Field
        label={t('sessions.limit.label')}
        hint={t('sessions.limit.hint')}
        error={valid ? undefined : t('sessions.limit.invalid')}
        type="number"
        min={1}
        max={100}
        value={limit}
        onChange={(event) => setLimit(event.target.value)}
      />
      {update.error instanceof ApiRequestError ? <Banner tone="critical">{update.error.message}</Banner> : null}
    </SettingsForm>
  )
}

/** Empty follows the machine. `NaN` for anything that is not a whole number of GB. */
function parseGb(value: string): number | null {
  if (value.trim() === '') return null
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 4096 ? parsed : NaN
}

/** Shown only where each session can have a limit of its own. */
function MemoryForm({ settings, defaults }: { settings: AppSettingsDto; defaults: { sessionGb: number; totalGb: number } }) {
  const t = useTranslate()
  const update = useUpdateAppSettings()
  const [session, setSession] = useState('')
  const [total, setTotal] = useState('')
  const reset = () => {
    setSession(settings.sessionMemoryGb === null ? '' : String(settings.sessionMemoryGb))
    setTotal(settings.totalMemoryGb === null ? '' : String(settings.totalMemoryGb))
  }
  useEffect(reset, [settings.sessionMemoryGb, settings.totalMemoryGb])

  const sessionGb = parseGb(session)
  const totalGb = parseGb(total)
  const invalid = Number.isNaN(sessionGb) || Number.isNaN(totalGb)
  // The server would lower the first to the second without a word.
  const crossed = !invalid && (totalGb ?? defaults.totalGb) < (sessionGb ?? defaults.sessionGb)
  const dirty = sessionGb !== settings.sessionMemoryGb || totalGb !== settings.totalMemoryGb

  return (
    <SettingsForm
      title={t('sessions.memory.title')}
      hint={t('sessions.memory.hint')}
      dirty={dirty}
      busy={update.isPending}
      invalid={invalid || crossed}
      onSubmit={() => update.mutate({ sessionMemoryGb: sessionGb, totalMemoryGb: totalGb })}
      onReset={reset}
      extra={update.isSuccess && !dirty ? <span className="text-xs text-positive">{t('settings.saved')}</span> : null}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label={t('sessions.memory.each')}
          hint={t('sessions.memory.auto', { limit: defaults.sessionGb })}
          error={Number.isNaN(sessionGb) ? t('sessions.memory.invalid') : undefined}
          type="number"
          min={1}
          max={4096}
          placeholder={String(defaults.sessionGb)}
          value={session}
          onChange={(event) => setSession(event.target.value)}
        />
        <Field
          label={t('sessions.memory.total')}
          hint={t('sessions.memory.auto', { limit: defaults.totalGb })}
          error={Number.isNaN(totalGb) ? t('sessions.memory.invalid') : crossed ? t('sessions.memory.order') : undefined}
          type="number"
          min={1}
          max={4096}
          placeholder={String(defaults.totalGb)}
          value={total}
          onChange={(event) => setTotal(event.target.value)}
        />
      </div>
      {update.error instanceof ApiRequestError ? <Banner tone="critical">{update.error.message}</Banner> : null}
    </SettingsForm>
  )
}
