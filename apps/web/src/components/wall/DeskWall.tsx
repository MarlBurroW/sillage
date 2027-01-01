import { MAX_SESSION_VIEWS } from '@sillage/protocol'
import { Activity, Check, Ellipsis, Gauge, LayoutGrid, Pencil, Plus, RotateCcw, Save, SearchX, SlidersHorizontal, Trash2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useTranslate } from '../../lib/i18n'
import { viewName } from '../../lib/session-views'
import { MAX_WALL_TILES } from '../../lib/session-wall'
import { Bone, Bones, Button, cx, LoadFailed, MenuItem, MenuLabel, MenuSeparator, Page, PageBar, PageBody, PageNotice, PageStrip, StaleLine, StateTile, StripSpace, useAfterMenu, type BarKey, type PageTab } from '../ui'
import { useActivityLinks } from '../machines/ActivityLinks'
import { DeskIndicators } from './DeskIndicators'
import { QueryField } from './QueryField'
import { LAYOUTS, useWall, type Wall } from './use-wall'
import { WallDialogs, type WallWindowKind } from './WallDialogs'
import { WallFilters } from './WallFilters'
import { WallSessions } from './WallSession'
import { WallTiles } from './WallTiles'

const GAP = 16
/** The margins of a page that surveys, on both sides. */
const MARGINS = 32

/**
 * Activity: every session that is followed, working side by side, and any of them over the wall at a
 * click. The only page with a second line under its strip: a saved view says its query, then its
 * filters.
 */
export function DeskWall() {
  const t = useTranslate()
  const wall = useWall({ gap: GAP, inset: MARGINS })
  const { view, layoutMode } = wall
  const [shown, setShown] = useState<WallWindowKind | null>(null)
  const away = wall.away.length ? <OutOfView wall={wall} /> : null
  const tabs = wall.tabs.map(({ value, label, count, attention, modified, divided, data }): PageTab => ({
    value, label, count, tone: attention ? 'caution' : undefined, divider: divided, data,
    badge: modified ? <span role="img" aria-label={t('wall.views.modified')} title={t('wall.views.modified')} className="wall-tab-modified" /> : undefined,
  }))
  const links = useActivityLinks()
  const keys: BarKey[] = [
    ...links ? [links] : [],
    ...view ? [{
      id: 'view', icon: <Ellipsis size={18} />, label: t('wall.views.actions', { name: viewName(view, t) }),
      menu: <>
        <Opens icon={<Pencil size={16} />} onOpen={() => setShown('rename')}>{t('wall.views.rename')}</Opens>
        <Opens icon={<Trash2 size={16} />} tone="critical" onOpen={() => setShown('delete')}>{t('wall.views.delete')}</Opens>
      </>,
    }] : [],
    // All that changes how the wall looks, in one place: its columns, its cards and the band above them.
    {
      id: 'display', icon: <SlidersHorizontal size={18} />, label: t('wall.display.label'), data: { 'data-wall-layout': layoutMode },
      menu: <>
        <MenuLabel>{t('wall.layout.label')}</MenuLabel>
        {LAYOUTS.map((mode) => (
          <MenuItem key={mode} icon={<Check size={16} className={cx(layoutMode === mode ? 'text-accent' : 'invisible')} />} onSelect={() => wall.setLayout(mode)}>
            {mode === 'auto' ? t('wall.layout.auto') : t('wall.layout.columns', { count: mode })}
          </MenuItem>
        ))}
        <MenuSeparator />
        <Opens icon={<LayoutGrid size={16} />} onOpen={() => setShown('cards')}>{t('wall.cards.settings.title')}</Opens>
        <Opens icon={<Gauge size={16} />} onOpen={() => setShown('indicators')}>{t('wall.indicators.label')}</Opens>
      </>,
    },
  ]

  return (
    <div className="wall-page">
      <Page ref={wall.desk} className="wall-desk" inert={wall.asleep}>
        <PageBar mark={<Activity size={20} className="text-accent" />} title={t('shell.overview.heading')}
          tabs={tabs} tabsLabel={t('wall.views.label')} tab={wall.tab} onTab={wall.openTab}
          afterTabs={{
            id: 'new', icon: <Plus size={18} />, label: t(view ? 'wall.views.new' : 'wall.views.newTitle'), disabled: wall.views.length >= MAX_SESSION_VIEWS, onSelect: () => setShown('create'),
            // Beside the tabs: a line that comes above the cards and goes would move them all.
            wrap: (key) => <>{key}{view ? null : away}</>,
          }}
          keys={keys} />

        <DeskIndicators />

        {/* Queries are the advanced way in: a section needs none, a saved view shows its own. */}
        {view ? <>
          <PageStrip keep label={viewName(view, t)} className="wall-query-strip">
            <QueryField ref={wall.queryInput} value={wall.query} onChange={wall.setQuery} projects={wall.projectList} onHelp={() => setShown('help')} />
            <Summary wall={wall} />
            <StripSpace />
            {away}
            {wall.modified ? <>
              <Button variant="ghost" size="low" icon={<RotateCcw size={14} />} onClick={wall.revert}>{t('wall.views.revert')}</Button>
              <Button variant="secondary" size="low" icon={<Save size={14} />} onClick={wall.saveView}>{t('wall.views.save')}</Button>
            </> : null}
          </PageStrip>
          <PageStrip keep className="wall-filters-strip"><WallFilters query={wall.query} onChange={wall.setQuery} projects={wall.projectList} /></PageStrip>
        </> : null}
        {wall.capped ? <PageNotice>{t('wall.bar.capped', { max: MAX_WALL_TILES })}</PageNotice> : null}

        <PageBody ref={wall.wall} as="main" width="survey" className="wall-grid-area" memory={`wall:${wall.scope}`} restore="always" onRefresh={wall.refresh} refreshing={wall.refreshing}>
          <Content wall={wall} />
        </PageBody>
      </Page>

      <WallSessions wall={wall} />
      <WallDialogs wall={wall} shown={shown} onShow={setShown} />
    </div>
  )
}

/** An entry that opens a window, once its menu is gone: the focus then comes back to the menu's button. */
function Opens({ icon, tone, onOpen, children }: { icon: ReactNode; tone?: 'critical'; onOpen: () => void; children: ReactNode }) {
  const after = useAfterMenu()
  return <MenuItem icon={icon} tone={tone} onSelect={() => after(onOpen)}>{children}</MenuItem>
}

/** How many cards no longer answer what is asked, and what puts them away. */
function OutOfView({ wall }: { wall: Wall }) {
  const t = useTranslate()
  return (
    <span className="wall-out-of-view">
      {t('wall.bar.away', { count: wall.away.length })}
      <Button variant="ghost" size="low" onClick={wall.tidy}>{t('wall.bar.tidy')}</Button>
    </span>
  )
}

/** What a saved view holds: how many, then its query in words. */
function Summary({ wall }: { wall: Wall }) {
  const t = useTranslate()
  const here = wall.placed.length - wall.away.length
  return (
    <span className="wall-summary">
      <span className="shrink-0"><b>{t(here === 1 ? 'wall.bar.count.one' : 'wall.bar.count', { count: here })}</b>{wall.more ? ` ${t('wall.bar.of', { total: wall.total })}` : ''}</span>
      <span className="truncate">{wall.summary}</span>
      {wall.pinned.length ? <span className="shrink-0">{t(wall.pinned.length === 1 ? 'wall.bar.pinned.one' : 'wall.bar.pinned', { count: wall.pinned.length })}</span> : null}
    </span>
  )
}

/** The cards, or what stands in their place. */
function Content({ wall }: { wall: Wall }) {
  const t = useTranslate()
  const { view, section, query, list } = wall
  // As a `PageState` does: asked again, a list that never came forgets its failure, and the button just pressed would leave with the focus.
  const [failure, setFailure] = useState<unknown>(null)
  if (list.isError && list.error !== failure) setFailure(list.error)
  if (wall.placed.length > 0) return <>{list.isError ? <StaleLine query={list} /> : null}<WallTiles wall={wall} gap={GAP} /></>
  // A list kept on the device tells nothing of what goes on now: neither a card, nor « all is quiet ».
  if (list.isError || (failure !== null && list.data === undefined)) return <LoadFailed title={t('wall.failed')} error={list.error ?? failure} retry={list.refetch} />
  if (wall.loading) return <Bones><div className="wall-bones">{[0, 1, 2, 3].map((one) => <TileBones key={one} />)}</div></Bones>
  if (!view) return <StateTile icon={<Activity size={22} />} title={t(section ? 'wall.empty.section' : 'wall.empty.live')} text={t(section ? 'wall.empty.hint' : 'shell.activity.quiet')} />
  return (
    <StateTile icon={query ? <SearchX size={22} /> : <LayoutGrid size={22} />} title={t('wall.empty.none')} text={query ? t('wall.empty.query', { query }) : t('wall.empty.hint')}
      action={wall.modified ? <Button variant="secondary" size="sm" onClick={wall.revert}>{t('wall.views.revert')}</Button> : undefined} />
  )
}

function TileBones() {
  return (
    <div className="wall-bone">
      <span className="wall-bone-head"><Bone className="size-7" /><span className="grid gap-2"><Bone className="h-2.5 w-24" /><Bone className="h-3 w-44" /></span></span>
      <span className="grid gap-3 p-4"><Bone className="ml-auto h-8 w-3/5" /><Bone className="h-3 w-4/5" /><Bone className="h-3 w-3/5" /></span>
      <Bone className="mx-2.5 mt-auto mb-2.5 h-8" />
    </div>
  )
}
