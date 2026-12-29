import { useMemo, useState, type ReactNode } from 'react'
import { Navigate, Outlet, useLocation, useSearchParams } from 'react-router-dom'
import { useTranslate } from '../lib/i18n'
import { builtinAgentSchema, cliSettingsPath, type AgentKind, type CliSettingsTab } from '@sillage/protocol'
import { useCurrentUser } from '../lib/session'
import { availabilityOf, builtinEntries, cliNeedsUpdate, useAgentAvailability } from '../lib/agents'
import { addedAgentPages, cliSettingsTabs } from '../lib/cli-settings'
import { useInstance } from '../lib/instance'
import { queryKeys } from '../lib/query-keys'
import { useAnswered } from '../lib/use-answered'
import { usePhoneLayout } from '../lib/viewport'
import { typedWords } from '../lib/typed-words'
import { PhoneSettings } from '../components/phone/PhoneSettings'
import { GROUPS, SECTIONS, addedAgentSection, sectionIcon, sectionLabel, sectionMatches, useSettingsSections, type Section } from '../components/settings/sections'
import { useShownSetting } from '../components/settings/shown-setting'
import { SettingsBarContext, SettingsHeader, SettingsPlaceContext, TabBones } from '../components/settings/SettingsKit'
import { BarPiece, Bone, Bones, ListBones, Page, PageBody, PageContext, PageStrip, Screen, ScrollArea, usePageFrame } from '../components/ui'
import { useKeptContent } from '../components/ui/KeptContent'
import { PageTabsContext } from '../components/ui/page-tabs'
import { LoadingStatus, Skeleton } from '../components/ui/Loading'

export { sectionLabel, visibleSections, type Section } from '../components/settings/sections'

/** A section whose code is on its way: its title is known already, and the lines its tabs and its filters take; the rest shows only if it takes time. */
export function SettingsSectionLoading() {
  const t = useTranslate()
  const { pathname } = useLocation()
  const [params] = useSearchParams()
  const phone = usePhoneLayout()
  const page = pathname.slice(pathname.lastIndexOf('/') + 1)
  // The agents an administrator added are in no table: the list of the server's is what names them.
  const { data: availability } = useAgentAvailability()
  const added = addedAgentPages(availability?.agents)
  const section = [...SECTIONS, ...added.map(addedAgentSection)].find((entry) => entry.to === page)
  const agent = added.find((agent) => agent === page) ?? section?.agent
  const tabbed = useTabbed(section, agent)
  return (
    <div className="flex flex-col gap-4" data-page-loading>
      <SettingsHeader title={section ? sectionLabel(section, t) : t('settings.title')}
        strip={!phone && section?.strip?.(params) ? <PageStrip><Bones><Bone className="h-(--sg-control-low) w-70 max-w-full" /></Bones></PageStrip> : undefined} />
      {tabbed && !phone ? <TabBones /> : null}
      {phone ? (
        <LoadingStatus label={t('project.loading')} className="sg-late">
          <Skeleton className="h-32 w-full rounded-xl" />
          <Skeleton className="mt-4 h-20 w-full rounded-xl" />
        </LoadingStatus>
      ) : <ListBones titled={section?.titled || (agent !== undefined && tabbed)} />}
    </div>
  )
}

/** Whether the page to come has tabs. */
function useTabbed(section: Section | undefined, agent: AgentKind | undefined): boolean {
  const admin = useCurrentUser().data?.isAdmin === true
  const { data: availability } = useAgentAvailability()
  const { data: instance } = useInstance()
  if (agent) {
    const cli = availabilityOf(builtinEntries(availability?.agents), agent)
    return cliSettingsTabs(agent, admin).length > 1 && !(cli?.enabled && !cli.installed)
  }
  return typeof section?.tabs === 'string' ? instance?.capabilities[section.tabs] !== false : section?.tabs === true
}

/**
 * The settings: categories, each a route: shareable, bookmarkable, and found again with the back
 * button.
 *
 * Their list is the navigation's column on larger screens (`SettingsColumn`), beside the category it
 * leads to; `/settings` alone then opens the first one. A phone has a screen for the list and one for
 * each category (`PhoneSettings`, `PhoneSection`).
 */
export function SettingsLayout() {
  const t = useTranslate()
  const { pathname } = useLocation()
  const [params] = useSearchParams()
  const { sections, updates } = useSettingsSections()
  const [query, setQuery] = useState('')
  const onIndex = pathname === '/settings' || pathname === '/settings/'
  const phone = usePhoneLayout()
  const { place, keep } = useKeptContent()
  const [bar, setBar] = useState<HTMLElement | null>(null)
  const [tabs, setTabs] = useState<HTMLElement | null>(null)
  const header = useMemo(() => ({ bar, tabs: setTabs }), [bar])
  const row = useMemo(() => ({ node: tabs }), [tabs])
  const page = usePageFrame()
  // Also one the list leaves out on this instance: its address still opens it.
  const shown = [...sections, ...SECTIONS].find((entry) => entry.to === pathname.split('/')[2])
  const mark = shown && sectionIcon(shown, phone)
  const placed = useMemo(() => ({ mark, context: <BarPiece>{t('settings.title')}</BarPiece> }), [mark, t])
  useShownSetting(!phone)
  // The section is the same one in both layouts: what it holds survives going from one to the other.
  const framed = (frame: ReactNode) => (
    <>
      {frame}
      {onIndex ? null : (
        <SettingsBarContext value={header}>
          <PageTabsContext value={row}>
            <SettingsPlaceContext value={placed}>
              <PageContext value={phone ? null : page.place}>{keep(<Outlet />, pathname)}</PageContext>
            </SettingsPlaceContext>
          </PageTabsContext>
        </SettingsBarContext>
      )}
    </>
  )
  if (phone) {
    const words = typedWords(query)
    const filtered = sections.filter((section) => sectionMatches(section, words, t))
    return framed(onIndex
      ? <PhoneSettings query={query} onQuery={setQuery} updates={updates}
          groups={GROUPS.map((group) => ({ title: group === 'about' ? undefined : t(`settings.group.${group}`), sections: filtered.filter((section) => section.group === group) })).filter((group) => group.sections.length > 0)} />
      : <PhoneSection key={pathname} bar={setBar}>{place}</PhoneSection>)
  }
  return framed(onIndex ? <Navigate to={sections[0]?.to ?? 'a-propos'} replace /> : (
    <Page key={pathname} frame={page}>
      {/* The bar is the section's own to fill (`SettingsHeader`), above what scrolls. */}
      <div ref={setBar} className="contents" />
      <PageBody memory={`${pathname}?${params.get('section') ?? ''}`} data-settings-page>{place}</PageBody>
    </Page>
  ))
}

/**
 * One section on a phone, from edge to edge under the bar its own header fills (`SettingsHeader`):
 * the frame holds that place, since a bar lies over the list instead of being part of it.
 */
function PhoneSection({ bar, children }: { bar: (node: HTMLElement | null) => void; children: ReactNode }) {
  const { pathname } = useLocation()
  const [params] = useSearchParams()
  return (
    <Screen data-settings-page>
      <div ref={bar} className="contents" />
      <ScrollArea memory={`${pathname}?${params.get('section') ?? ''}`} className="phone-section" contentClassName="px-4 pb-4">{children}</ScrollArea>
    </Screen>
  )
}

/**
 * The addresses CLI settings had before each CLI got its page: one accounts page per CLI, the
 * defaults with their CLI picker, the versions of every CLI. Notifications, the guide, older
 * builds' links and bookmarks still lead there. The query string carries over (`?reconnect=1`
 * starts the Claude sign-in).
 *
 * The versions page listed every CLI: an administrator lands on the first one to update, anyone
 * else on the first CLI, like the defaults page's picker did.
 */
export function LegacyCliSettingsRedirect({ agent, tab }: { agent?: AgentKind; tab: CliSettingsTab }) {
  const { search } = useLocation()
  const me = useCurrentUser()
  const pickOutdated = agent === undefined && tab === 'general' && me.data?.isAdmin === true
  const availability = useAgentAvailability(pickOutdated)
  const known = [useAnswered(queryKeys.auth.me()), useAnswered(queryKeys.agents.availability())]
  // Chosen once, so not from what the last visit left on the device (lib/local-store.ts).
  if (pickOutdated && [me, availability].some((query, index) => query.isFetching && !known[index])) return null
  const outdated = pickOutdated ? availability.data?.agents.find(cliNeedsUpdate)?.agent : undefined
  const target = agent ?? outdated ?? builtinAgentSchema.options[0]
  return <Navigate to={cliSettingsPath(target, tab, Object.fromEntries(new URLSearchParams(search)))} replace />
}
