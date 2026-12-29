import { BookOpen, Lock, Search } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'
import { useAwaitedCount, wasEmpty } from '../../lib/awaited-count'
import { useCarriedState } from '../../lib/carried-state'
import { useTranslate } from '../../lib/i18n'
import { useCurrentUser } from '../../lib/session'
import { useSkillLibrary } from '../../lib/skill-library'
import { hasWords, typedWords } from '../../lib/typed-words'
import { Ago } from '../settings/Ago'
import { SettingsHeader } from '../settings/SettingsKit'
import { Bone, Bones, Button, InfoHint, ListCard, PageNotice, PageState, PageStrip, Segmented, StripSearch, StripSpace, Tabs } from '../ui'
import { AddSkillMenu } from './AddSkillMenu'
import { DiscoveryResults, useSkillDiscovery } from './SkillDiscovery'
import { SkillRows } from './SkillList'
import { SkillSourcesSection } from './SkillSourcesSection'
import { CheckUpdates, DeskUpdates, useSkillUpdates } from './SkillUpdates'

const TABS = ['installed', 'discover', 'sources', 'updates'] as const
type Tab = typeof TABS[number]

/**
 * The library on larger screens: a tab per task, what filters it in the strip under the bar. The
 * address holds the tab, so that the page of a skill leads back to it.
 */
export function DeskLibrary() {
  const t = useTranslate()
  const { data: me } = useCurrentUser()
  const isAdmin = me?.isAdmin === true
  const query = useSkillLibrary(null)
  const skills = query.data?.skills ?? []
  const [params, setParams] = useSearchParams()
  const tab: Tab = TABS.find((value) => value === params.get('tab')) ?? 'installed'
  const setTab = (value: Tab) => setParams((previous) => { const next = new URLSearchParams(previous); next.set('tab', value); return next }, { replace: true })
  const [filter, setFilter] = useCarriedState('skills.query', '')
  const wanted = typedWords(filter)
  const filtered = skills.filter((skill) => hasWords(wanted, skill.name, skill.description))
  // Both are kept above the tabs: a search typed, or a check that runs, outlives a look at another one.
  const discovery = useSkillDiscovery('global', null, tab === 'discover')
  const updates = useSkillUpdates(skills)
  /** Whether there is anything to check is not known yet: the line for it is kept. */
  const asking = query.isPending ? !wasEmpty('skills.linked') : updates.linked > 0 && updates.sources.isPending
  // Not drawn anywhere: how many a source follows only tells the next visit whether that line comes.
  useAwaitedCount('skills.linked', query.data && updates.linked)
  const checkedAt = Math.min(...updates.relevant.map((source) => source.lastFetchedAt ?? Infinity))
  const counts = {
    installed: useAwaitedCount('skills', query.data && skills.length),
    updates: useAwaitedCount('skills.updates', query.data && skills.filter((skill) => skill.updateAvailable).length, true),
  }

  const strip = tab === 'installed' ? (query.data ? skills.length > 0 : !wasEmpty('skills')) ? (
    <PageStrip label={t('skills.tabs.installed')}>
      <StripSearch key="installed" label={t('skills.installed.filter')} value={filter} onChange={setFilter} />
    </PageStrip>
  ) : null : tab === 'discover' ? (
    <PageStrip label={t('skills.tabs.discover')}>
      <StripSearch key="discover" label={t('skills.discovery.search')} maxLength={100} value={discovery.query} onChange={discovery.setQuery} />
      {isAdmin ? <Segmented low label={t('skills.discovery.where')} value={discovery.directory ? 'directory' : 'sources'} onChange={discovery.setWhere} options={[
        { value: 'directory', label: t('skills.library.directory') }, { value: 'sources', label: t('skills.discovery.sources') },
      ]} /> : null}
      <InfoHint label={t('skills.discovery.where')}>{t(discovery.directory ? 'skills.discovery.directoryHint' : 'skills.discovery.sourcesHint')}</InfoHint>
    </PageStrip>
  ) : tab === 'updates' && (asking || updates.relevant.length > 0) ? (
    <PageStrip label={t('skills.tabs.updates')}>
      {asking ? <Bones><Bone className="h-(--sg-control-low) w-40" /></Bones>
        : <span className="text-xs text-ink-faint">{Number.isFinite(checkedAt) ? <Ago at={checkedAt}>{(when) => t('skills.library.checked', { when })}</Ago> : t('skills.library.neverChecked')}</span>}
      <StripSpace />
      <CheckUpdates updates={updates} />
    </PageStrip>
  ) : null

  return (
    <>
      <SettingsHeader title={t('skills.desk.title')} description={t('skills.navigation.description')} strip={strip}
        action={isAdmin ? <AddSkillMenu scope="global" projectId={null} /> : null}
        notice={<>
          {query.data && !query.data.enabled ? <PageNotice tone="caution">{t('skills.instanceDisabled')}</PageNotice> : null}
          {me && !isAdmin ? <PageNotice tone="info" icon={<Lock size={16} className="text-ink-faint" />}>{t('skills.readonly')}</PageNotice> : null}
        </>} />
      <Tabs label={t('skills.section.title')} value={tab} onChange={setTab} tabs={TABS.map((value) => ({
        value, label: t(`skills.tabs.${value}`), count: value === 'installed' || value === 'updates' ? counts[value] : undefined,
      }))}>
        {tab === 'installed' ? (
          <PageState query={query} tall failed={t('skills.desk.libraryFailed')} icon={<BookOpen size={22} />}
            empty={query.data?.skills.length === 0 && {
              title: t('skills.empty.title'), text: isAdmin ? t('skills.empty.description') : undefined,
              action: isAdmin ? <Button size="sm" variant="secondary" icon={<Search size={16} />} onClick={() => setTab('discover')}>{t('skills.tabs.discover')}</Button> : undefined,
            }}
            filter={filtered.length === 0 && wanted.length > 0 ? { text: filter.trim(), onClear: () => setFilter('') } : undefined}>
            <ListCard aria-label={t('skills.tabs.installed')}><SkillRows skills={filtered} /></ListCard>
          </PageState>
        ) : tab === 'discover' ? <div className="flex flex-col gap-4"><DiscoveryResults discovery={discovery} /></div>
          : tab === 'sources' ? <SkillSourcesSection isAdmin={isAdmin} />
            : (
              <PageState query={query} tall failed={t('skills.desk.libraryFailed')} icon={<BookOpen size={22} />}>
                <DeskUpdates updates={updates} checkElsewhere />
              </PageState>
            )}
      </Tabs>
    </>
  )
}
