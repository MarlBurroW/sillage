import { Check, ChevronRight, CloudOff, RotateCw, Search } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { agentInitials, cliSettingsPath } from '@sillage/protocol'
import { searchRegistry, useAcpRegistry, useRefreshAcpRegistry, type AcpRegistryEntry } from '../../lib/acp-registry'
import { formatDateTime } from '../../lib/dates'
import { fieldAttributes } from '../../lib/field-kind'
import { useTranslate } from '../../lib/i18n'
import { useRovingFocus } from '../../lib/roving-focus'
import { usePhoneLayout } from '../../lib/viewport'
import { AgentDrawing } from '../AgentIcon'
import { FormDialog } from '../settings/SettingsKit'
import { Badge, Banner, Button, EmptyState, ListBones, LoadFailed, NoMatch, RowCause, StripSearch, buttonClass } from '../ui'
import { useFinePointer } from '../ui/InfoHint'
import { LoadingStatus, Skeleton } from '../ui/Loading'
import * as Sheet from '../ui/Sheet'
import { InstallDialog, UNAVAILABLE } from './InstallDialog'

/** The agents of the official registry, to choose one and read what installing it does. Mounted per opening. */
export function RegistryDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const fine = useFinePointer()
  const rows = useRovingFocus<HTMLUListElement>()
  const { data, error, refetch, isFetching } = useAcpRegistry()
  const refresh = useRefreshAcpRegistry()
  const [query, setQuery] = useState('')
  const [chosen, setChosen] = useState<string | null>(null)
  /** The row to come back to, with the keyboard. */
  const [left, setLeft] = useState<string | null>(null)

  const back = () => { setLeft(chosen); setChosen(null) }
  if (chosen) return <InstallDialog registryId={chosen} onBack={back} onClose={phone ? back : onClose} />

  const found = searchRegistry(data?.entries ?? [], query)
  if (!phone) return (
    <FormDialog open width="parts" dirty={false} onOpenChange={onClose} title={t('acp.registry.title')} hint={t('acp.registry.hint')}
      footer={<Sheet.Footer><Sheet.Close asChild><Button size="sm" variant="ghost">{t('common.close')}</Button></Sheet.Close></Sheet.Footer>}>
      <div className="desk-entries-head">
        <StripSearch label={t('acp.registry.search')} value={query} onChange={setQuery} className="w-full" autoFocus={fine && left === null}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowDown') return
            event.preventDefault()
            document.querySelector<HTMLElement>('.desk-entries :is(a, button)')?.focus()
          }} />
        {data?.stale ? (
          <RowCause action={<Button size="low" variant="secondary" busy={refresh.isPending} onClick={() => refresh.mutate()}>{t('agent.install.retry')}</Button>}>{t('acp.registry.stale', { date: formatDateTime(data.fetchedAt) })}</RowCause>
        ) : null}
      </div>
      {/* A steady height: the search field must not move as the list shrinks. */}
      <div className="desk-entries-room">
        {data ? found.length > 0 ? (
          <ul ref={rows} className="desk-entries">{found.map((entry) => <DeskEntry key={entry.id} entry={entry} focused={entry.id === left} onChoose={() => setChosen(entry.id)} />)}</ul>
        ) : <NoMatch text={query} onClear={() => setQuery('')} />
          : error ? <LoadFailed title={t('acp.registry.failed')} error={error} retry={refetch} /> : <ListBones rows={8} tall />}
      </div>
    </FormDialog>
  )
  return (
    <FormDialog open onOpenChange={onClose} title={t('acp.registry.title')} hint={t('acp.registry.hint')} footer={null} wide>
      {/* Stays in view while the list scrolls under it. */}
      <div className="sticky -top-4 z-10 -mx-5 -mt-4 border-b border-line bg-surface px-5 pt-4 pb-3">
        <div className="flex items-center gap-2 rounded-lg border border-line bg-sunken px-3 focus-within:border-accent">
          <Search size={15} className="shrink-0 text-ink-faint" />
          {/* Not on touch: the keyboard would cover the list before anything was asked. */}
          <input {...fieldAttributes('search')} type="search" value={query} onChange={(event) => setQuery(event.target.value)} autoFocus={fine && left === null}
            aria-label={t('acp.registry.search')} placeholder={t('acp.registry.search')}
            className="h-9 min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-ink-faint pointer-coarse:h-11 pointer-coarse:text-base" />
        </div>
      </div>
      {data?.stale ? (
        <Banner tone="caution">
          {t('acp.registry.stale', { date: formatDateTime(data.fetchedAt) })}{' '}
          <button type="button" className="underline underline-offset-2 phone:hit" disabled={refresh.isPending} onClick={() => refresh.mutate()}>{t('agent.install.retry')}</button>
        </Banner>
      ) : null}
      {/* A steady height: the search field must not move as the list shrinks. */}
      <div className="min-h-[min(30rem,60dvh)]">
        {data ? found.length > 0 ? (
          <ul className="-mx-5 -my-4 divide-y divide-line">
            {found.map((entry) => <EntryRow key={entry.id} entry={entry} focused={entry.id === left} onChoose={() => setChosen(entry.id)} />)}
          </ul>
        ) : <p role="status" className="py-8 text-center text-sm text-ink-faint">{t('common.picker.empty')}</p>
          : error ? (
            <div role="alert"><EmptyState icon={<CloudOff size={22} />} title={error.message}
              action={<Button variant="secondary" icon={<RotateCw size={15} />} busy={isFetching} onClick={() => void refetch()}>{t('agent.install.retry')}</Button>} /></div>
          ) : (
            <LoadingStatus label={t('acp.registry.loading')}>
              <div className="flex flex-col gap-5">{Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="h-9 w-full" />)}</div>
            </LoadingStatus>
          )}
      </div>
    </FormDialog>
  )
}

/** The same on larger screens: one line is one button, whose look is at its end. */
function DeskEntry({ entry, focused, onChoose }: { entry: AcpRegistryEntry; focused: boolean; onChoose: () => void }) {
  const t = useTranslate()
  const { name, version, authors, description, mark, builtin, installed, unavailable } = entry
  const here = builtin ?? installed
  const content = (
    <>
      <span aria-hidden className="desk-entry-mark"><AgentDrawing label={name} mark={mark} initials={agentInitials(name)} size={16} /></span>
      <span className="min-w-0 flex-1">
        <span className="desk-entry-name">{name}</span>
        {/* That of a built-in CLI is another program's: Sillage runs its own. */}
        <span className="desk-entry-detail" title={unavailable ? undefined : description}>{unavailable && !here ? t(UNAVAILABLE[unavailable]) : [[authors.join(', '), builtin ? null : version].filter(Boolean).join(', '), description].filter(Boolean).join(' · ')}</span>
      </span>
      {here ? <span className="desk-entry-end">{builtin ? null : <Check size={14} aria-hidden className="text-positive" />}{t(builtin ? 'acp.registry.builtin' : 'acp.registry.added')}</span>
        : unavailable ? null : <span className={buttonClass({ variant: 'secondary', size: 'low' })}>{t('acp.version.install')}</span>}
    </>
  )
  if (here) return <li><Link to={cliSettingsPath(here)} className="desk-entry">{content}</Link></li>
  if (unavailable) return <li><div className="desk-entry" data-off="">{content}</div></li>
  return <li><button type="button" autoFocus={focused} onClick={onChoose} className="desk-entry">{content}</button></li>
}

// The margin: with the keyboard, a row further up must not stop under the search.
const ROW = 'flex min-h-14 w-full scroll-mt-20 items-center gap-3 px-5 py-2.5 text-left'

/** An entry leads to its installation, or to its page when it is here; one that cannot be installed says why. */
function EntryRow({ entry, focused, onChoose }: { entry: AcpRegistryEntry; focused: boolean; onChoose: () => void }) {
  const t = useTranslate()
  const { name, version, description, mark, builtin, installed, unavailable } = entry
  const here = builtin ?? installed
  const content = (
    <>
      <span aria-hidden className="flex size-5 shrink-0 items-center justify-center"><AgentDrawing label={name} mark={mark} initials={agentInitials(name)} size={18} /></span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-2 text-sm font-medium phone:type-16 phone:font-normal">
          <span className="min-w-0 truncate">{name}</span>
          {here ? <span className="shrink-0"><Badge tone={builtin ? 'neutral' : 'positive'}>{t(builtin ? 'acp.registry.builtin' : 'acp.registry.added')}</Badge></span> : null}
          {/* That of a built-in CLI is another program's: Sillage runs its own. */}
          {builtin ? null : <span className="ml-auto max-w-[40%] shrink-0 truncate text-xs font-normal text-ink-faint tabular-nums phone:type-13">{version}</span>}
        </span>
        {description ? <span className="line-clamp-2 text-xs break-words text-ink-faint phone:type-13">{description}</span> : null}
        {!here && unavailable ? <span className="text-xs text-caution phone:type-13">{t(UNAVAILABLE[unavailable])}</span> : null}
      </span>
      {here || !unavailable ? <ChevronRight size={16} aria-hidden className="shrink-0 text-ink-faint" /> : <span aria-hidden className="w-4 shrink-0" />}
    </>
  )
  if (here) return <li><Link to={cliSettingsPath(here)} className={`${ROW} transition-colors hover:bg-surface-high`}>{content}</Link></li>
  if (unavailable) return <li className={ROW}>{content}</li>
  return <li><button type="button" autoFocus={focused} onClick={onChoose} className={`${ROW} transition-colors hover:bg-surface-high`}>{content}</button></li>
}
