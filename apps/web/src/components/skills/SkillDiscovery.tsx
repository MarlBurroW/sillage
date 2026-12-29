import { SkillLoading, SkillSpinner } from './SkillLoading'
import { BookOpen, CloudOff, Check, Download, ExternalLink, Globe, Search } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { LibrarySkillScope } from '@sillage/protocol'
import { formatCount } from '../../lib/format'
import { useTranslate } from '../../lib/i18n'
import { useDiscoveryDescription, useSavedSkillSearch, useSkillSearch, type DiscoverableSkill } from '../../lib/skill-sources'
import { usePhoneLayout } from '../../lib/viewport'
import { Badge, Banner, Button, EmptyState, Field, FieldRow, IconLink, Input, ListBones, ListCard, ListRow, PageNotice, Select, StateTile, Tooltip } from '../ui'
import { GitHubMark } from '../board/GitHubMark'
import { InstallSkillDialog } from './InstallSkillDialog'
import { useSkillPermissions } from './permissions'
import { SkillSource } from './SkillList'

/**
 * What a search for skills holds: the words, where they are looked for, what came back. Apart from
 * its drawing, for a page that has a strip to type in as for a group that has two lines for it.
 */
export function useSkillDiscovery(scope: LibrarySkillScope, projectId: string | null, shown = true) {
  const permissions = useSkillPermissions()
  const [where, setWhere] = useState('directory')
  const directory = permissions.isAdmin && where === 'directory'
  const [query, setQuery] = useState('')
  const [settled, setSettled] = useState('')
  const [chosen, setChosen] = useState<DiscoverableSkill | null>(null)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(query), 300)
    return () => clearTimeout(timer)
  }, [query])
  const remote = useSkillSearch(settled, directory)
  const saved = useSavedSkillSearch(query, shown && !directory)
  const results: DiscoverableSkill[] = directory
    ? (remote.data?.results ?? []).map((result) => ({ kind: 'directory', result }))
    : saved.results
  const searching = query.trim().length >= 2
  const waiting = directory && searching && (query !== settled || remote.isFetching)
  const loading = waiting || (!directory && saved.loading)
  return { scope, projectId, permissions, directory, setWhere, query, setQuery, chosen, setChosen, remote, saved, results, waiting, loading }
}

/** A skill to find by what it does, then to install: in a public directory, or in the sources already there. */
export function SkillDiscovery({ scope, projectId }: { scope: LibrarySkillScope; projectId: string | null }) {
  const discovery = useSkillDiscovery(scope, projectId)
  return usePhoneLayout() ? <PhoneDiscovery discovery={discovery} /> : <DeskDiscovery discovery={discovery} />
}

type Discovery = ReturnType<typeof useSkillDiscovery>

/** What the directory is searched for most, and the same words in every language. */
const EXAMPLES = ['PDF', 'tests', 'design', 'SQL']

const useSearchPlaces = ({ permissions }: Discovery) => {
  const t = useTranslate()
  return [
    ...(permissions.isAdmin ? [{ value: 'directory', label: t('skills.discovery.directory') }] : []),
    { value: 'sources', label: t('skills.discovery.sources') },
  ]
}

function DeskDiscovery({ discovery }: { discovery: Discovery }) {
  const t = useTranslate()
  const { directory, setWhere, query, setQuery } = discovery
  const places = useSearchPlaces(discovery)
  return (
    <div className="flex flex-col gap-4">
      <ListCard aria-label={t('skills.discovery.search')}>
        <FieldRow icon={<Search size={16} />} label={t('skills.discovery.search')} hint={t(directory ? 'skills.discovery.directoryHint' : 'skills.discovery.sourcesHint')}>
          <Input kind="search" value={query} maxLength={100} data-kept="" onChange={(event) => setQuery(event.target.value)} placeholder={t('skills.search.placeholder')} />
        </FieldRow>
        <FieldRow icon={<Globe size={16} />} label={t('skills.discovery.where')}>
          <Select value={directory ? 'directory' : 'sources'} onChange={setWhere} options={places} />
        </FieldRow>
      </ListCard>
      <DiscoveryResults discovery={discovery} />
    </div>
  )
}

/** What a search found, on larger screens, with its window to install one: under two lines, or a strip. */
export function DiscoveryResults({ discovery }: { discovery: Discovery }) {
  const t = useTranslate()
  const { scope, projectId, directory, query, setQuery, chosen, setChosen, remote, saved, results, waiting, loading } = discovery
  const failure = directory ? !waiting && remote.error ? remote.error.message : null : saved.errors[0]?.message
  const away = directory && !waiting && remote.data?.available === false
  return <>
    {!directory && saved.unfetched > 0 ? <PageNotice box tone="info">{t('skills.discovery.unfetched', { count: saved.unfetched })}</PageNotice> : null}
    {failure && results.length > 0 ? <PageNotice box tone="critical">{failure}</PageNotice> : null}
    {directory && query.trim().length < 2 ? <StateTile icon={<Search size={22} />} title={t('skills.discovery.prompt')} text={t('skills.discovery.promptHint')}
      action={<span className="flex gap-2">{EXAMPLES.map((word) => <Button key={word} size="low" variant="secondary" onClick={() => setQuery(word)}>{word}</Button>)}</span>} />
      : loading && results.length === 0 ? <ListBones tall rows={3} label={t(directory ? 'skills.loading.search' : 'skills.loading.catalog')} />
        : away ? <StateTile alert icon={<CloudOff size={22} />} title={t('skills.desk.directoryAway')} text={t('skills.discovery.unavailable')} />
          : failure && results.length === 0 ? <StateTile alert icon={<CloudOff size={22} />} title={t('skills.desk.searchFailed')} text={failure}
            action={directory ? <Button size="sm" variant="secondary" onClick={() => void remote.refetch()}>{t('editor.retry')}</Button> : undefined} />
            : results.length === 0 ? <StateTile icon={<Search size={22} />} title={query.trim() ? t('desk.state.noMatch', { text: query.trim() }) : t('skills.desk.nothingInSources')}
              action={query ? <Button size="sm" variant="secondary" onClick={() => setQuery('')}>{t('desk.state.clearSearch')}</Button> : undefined} />
              : (
                <ListCard oneStop aria-label={t('skills.loading.results', { count: results.length })} aria-busy={loading || undefined}>
                  {results.map((candidate) => <FoundSkill key={foundKey(candidate)} candidate={candidate} discovery={discovery} />)}
                </ListCard>
              )}
    <span role="status" className="sr-only">{!loading && results.length > 0 ? t('skills.loading.results', { count: results.length }) : ''}</span>
    {chosen ? <InstallSkillDialog candidate={chosen} scope={scope} projectId={projectId} onClose={() => setChosen(null)} /> : null}
  </>
}

const foundKey = (candidate: DiscoverableSkill) =>
  candidate.kind === 'source' ? `${candidate.source.id}:${candidate.skill.path}` : `${candidate.result.repository}:${candidate.result.name}`

const encoded = (path: string) => path.split('/').map(encodeURIComponent).join('/')

function FoundSkill({ candidate, discovery }: { candidate: DiscoverableSkill; discovery: Discovery }) {
  const t = useTranslate()
  const { scope, projectId, permissions, setChosen } = discovery
  const result = candidate.kind === 'directory' ? candidate.result : null
  const details = useDiscoveryDescription(result)
  const name = result ? result.name : candidate.kind === 'source' ? candidate.skill.name : ''
  const repository = candidate.kind === 'source' ? candidate.source.name : candidate.result.repository
  const installed = candidate.kind === 'source' && candidate.skill.installed.some((entry) => entry.scope === scope && entry.projectId === projectId)
  const unreadable = candidate.kind === 'source' && candidate.skill.problem === 'skill_unreadable'
  const description = candidate.kind === 'source' ? candidate.skill.description : details.data?.description
  const off = permissions.destinations.length === 0 || unreadable
  return (
    <ListRow
      icon={<BookOpen size={16} />}
      onClick={off ? undefined : () => setChosen(candidate)}
      title={<span className="truncate font-mono text-13">{name}</span>}
      tag={result ? (
        <Tooltip label={t('skills.discovery.installs', { count: formatCount(result.installs) })}>
          <span data-above="" className="flex items-center gap-1 text-xs font-normal text-ink-faint tabular-nums"><Download size={12} aria-hidden="true" />{formatCount(result.installs)}</span>
        </Tooltip>
      ) : null}
      detail={<>
        {/* Whole in the window the row opens. */}
        <span className="truncate">{description || t(result && details.isLoading ? 'skills.discovery.descriptionLoading' : 'skills.discovery.noDescription')}</span>
        <SkillSource name={repository} label={result ? t(result.sourceId ? 'skills.discovery.knownSource' : 'skills.desk.newSource') : undefined} />
      </>}
      trailing={<>
        {installed ? <span className="flex items-center gap-1.5 text-xs text-ink-faint"><Check size={14} aria-hidden="true" className="text-positive" />{t('skills.catalog.installed')}</span> : null}
        <Button size="sm" variant="secondary" disabled={off} onClick={() => setChosen(candidate)}>{t('skills.catalog.install')}</Button>
        {result ? <>
          <IconLink size="sm" target="_blank" rel="noopener noreferrer" label={t('skills.discovery.directoryPage')} to={`https://skills.sh/${encoded(result.repository)}/${encodeURIComponent(result.slug ?? result.name)}`}><ExternalLink size={16} /></IconLink>
          <IconLink size="sm" target="_blank" rel="noopener noreferrer" label={t('skills.discovery.repository')} to={`https://github.com/${encoded(result.repository)}`}><GitHubMark size={16} /></IconLink>
        </> : null}
      </>}
    />
  )
}

function PhoneDiscovery({ discovery }: { discovery: Discovery }) {
  const t = useTranslate()
  const { scope, projectId, permissions, directory, setWhere, query, setQuery, chosen, setChosen, remote, saved, results, waiting, loading } = discovery
  const places = useSearchPlaces(discovery)
  return <section className="flex flex-col gap-4">
    <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(180px,auto)]">
      <Field label={t('skills.discovery.search')} kind="search" icon={loading ? <SkillSpinner size={15} /> : <Search size={15} />} value={query} maxLength={100}
        onChange={(event) => setQuery(event.target.value)} placeholder={t('skills.search.placeholder')} />
      <Select label={t('skills.discovery.where')} value={directory ? 'directory' : 'sources'} onChange={setWhere}
        options={places} />
    </div>
    <p className="text-sm text-ink-faint">{t(directory ? 'skills.discovery.directoryHint' : 'skills.discovery.sourcesHint')}</p>
    {!directory && saved.unfetched > 0 ? <Banner tone="info">{t('skills.discovery.unfetched', { count: saved.unfetched })}</Banner> : null}
    {directory && !waiting && remote.error ? <Banner>{remote.error.message}</Banner> : null}
    {!directory ? saved.errors.map((error, index) => <Banner key={index}>{error.message}</Banner>) : null}
    {directory && !waiting && remote.data?.available === false ? <Banner tone="caution">{t('skills.discovery.unavailable')}</Banner> : null}
    {loading ? <SkillLoading label={t(directory ? 'skills.loading.search' : 'skills.loading.catalog')}
      detail={directory ? t('skills.loading.searchQuery', { query: query.trim() }) : t('skills.discovery.sourcesHint')} rows={3} /> : null}
    {directory && query.trim().length < 2 ? <EmptyState icon={<Search size={22} />}
      title={t('skills.discovery.prompt')} description={t('skills.discovery.promptHint')} /> : !loading ? <>
      {results.length > 0 ? <p role="status" className="text-sm text-ink-soft">{t('skills.loading.results', { count: results.length })}</p> : null}
      <ul className="divide-y divide-line">
        {results.map((candidate) => {
          const name = candidate.kind === 'source' ? candidate.skill.name : candidate.result.name
          const repository = candidate.kind === 'source' ? candidate.source.name : candidate.result.repository
          const installed = candidate.kind === 'source' && candidate.skill.installed.some((entry) => entry.scope === scope && entry.projectId === projectId)
          return <li key={candidate.kind === 'source' ? `${candidate.source.id}:${candidate.skill.path}` : `${repository}:${name}`}
            className="flex flex-wrap items-start gap-3 py-5 sm:flex-nowrap">
            <div className="min-w-0 flex-1">
              <p className="break-words text-sm font-medium">{name}</p>
              <p className="mt-1 break-words text-xs text-ink-faint">{repository}</p>
              <DiscoveryInfo candidate={candidate} />
              {candidate.kind === 'directory' && candidate.result.sourceId ? <Badge>{t('skills.discovery.knownSource')}</Badge> : null}
              {installed ? <Badge tone="positive">{t('skills.catalog.installed')}</Badge> : null}
            </div>
            <Button size="sm" variant="secondary" className="shrink-0" onClick={() => setChosen(candidate)}
              disabled={permissions.destinations.length === 0 || (candidate.kind === 'source' && candidate.skill.problem === 'skill_unreadable')}>
              {t('skills.search.install')}
            </Button>
          </li>
        })}
      </ul>
      {!loading && results.length === 0 && !(directory && (remote.error || remote.data?.available === false)) ? <p className="py-8 text-center text-sm text-ink-faint">{t('skills.search.empty')}</p> : null}
    </> : null}
    {chosen ? <InstallSkillDialog candidate={chosen} scope={scope} projectId={projectId} onClose={() => setChosen(null)} /> : null}
  </section>
}

function DiscoveryInfo({ candidate }: { candidate: DiscoverableSkill }) {
  const t = useTranslate()
  const result = candidate.kind === 'directory' ? candidate.result : null
  const details = useDiscoveryDescription(result)
  const [expanded, setExpanded] = useState(false)
  const description = candidate.kind === 'source' ? candidate.skill.description : details.data?.description
  const directoryUrl = result ? 'https://skills.sh/' + result.repository.split('/').map(encodeURIComponent).join('/') + '/' + encodeURIComponent(result.slug ?? result.name) : null
  return <div className="mt-2 flex flex-col items-start gap-2">
    {description ? <>
      <p className={`whitespace-pre-line break-words text-sm leading-relaxed text-ink-soft ${expanded ? '' : 'line-clamp-3'}`}>{description}</p>
      <button type="button" className="text-xs text-accent hover:underline" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {t(expanded ? 'skills.discovery.less' : 'skills.discovery.more')}
      </button>
    </> : result && details.isLoading ? <div role="status" className="w-full py-1">
      <span className="sr-only">{t('skills.discovery.descriptionLoading')}</span>
      <div aria-hidden="true" className="space-y-2 motion-safe:animate-pulse">
        <div className="h-3 w-5/6 rounded-sm bg-ink/10" /><div className="h-3 w-2/3 rounded-sm bg-ink/5" />
      </div>
    </div> : <p className="text-sm text-ink-faint">{t('skills.discovery.noDescription')}</p>}
    {result ? <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-ink-faint">
      <span>{t('skills.discovery.installs', { count: formatCount(result.installs) })}</span>
      <a href={directoryUrl!} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-ink-soft hover:underline">
        {t('skills.discovery.directoryPage')}<ExternalLink size={12} />
      </a>
      <a href={`https://github.com/${result.repository.split('/').map(encodeURIComponent).join('/')}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-ink-soft hover:underline">
        {t('skills.discovery.repository')}<ExternalLink size={12} />
      </a>
    </div> : null}
  </div>
}
