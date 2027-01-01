import { conversationPath, MAX_SESSION_VIEWS } from '@sillage/protocol'
import { Activity, Gauge, LayoutGrid, List, MoreHorizontal, Pencil, Plus, RotateCcw, Save, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { PhoneActivityLinks } from '../machines/ActivityLinks'
import { activityForm } from '../../lib/activity-form'
import { useTranslate } from '../../lib/i18n'
import { MAX_WALL_TILES } from '../../lib/session-wall'
import { BarRow } from '../phone/PhoneScreen'
import { Button, cx, EmptyState, Menu, MenuItem, MenuSeparator, ScreenButton, ScreenHeader, ScrollArea, TabStrip } from '../ui'
import { QueryField } from './QueryField'
import { useWall } from './use-wall'
import { WallDialogs, type WallWindowKind } from './WallDialogs'
import { WallFilters } from './WallFilters'
import { WallIndicators } from './WallIndicators'
import { WallSessions } from './WallSession'
import { WallTiles } from './WallTiles'

const GAP = 12

/**
 * The wall on a phone: one column of tiles, reached from Activity's list. A session fills the screen
 * there, as a page of its own with the way back here.
 */
export function PhoneWall() {
  const t = useTranslate()
  const navigate = useNavigate()
  const wall = useWall({ gap: GAP, openPage: (conversation) => navigate('remote' in conversation ? conversation.path : conversationPath(conversation)) })
  const { view, section, away, placed, pinned, capped, query } = wall
  const [shown, setShown] = useState<WallWindowKind | null>(null)
  const here = placed.length - away.length

  return (
    <div className="wall-page">
      <div ref={wall.desk} className="wall-desk screen" data-screen inert={wall.asleep}>
        <ScreenHeader large flow title={t('shell.overview.heading')} actions={<>
        <PhoneActivityLinks />
          <ScreenButton label={t('activityList.list')} onClick={() => activityForm.apply('list')}><List /></ScreenButton>
          <Menu trigger={<ScreenButton label={t('toolbar.more')}><MoreHorizontal /></ScreenButton>}>
            {view ? <>
              <MenuItem icon={<Pencil size={14} />} onSelect={() => setShown('rename')}>{t('wall.views.rename')}</MenuItem>
              <MenuItem icon={<Trash2 size={14} />} onSelect={() => setShown('delete')}>{t('wall.views.delete')}</MenuItem>
              <MenuSeparator />
            </> : null}
            <MenuItem icon={<Plus size={14} />} disabled={wall.views.length >= MAX_SESSION_VIEWS} onSelect={() => setShown('create')}>{t(view ? 'wall.views.new' : 'wall.views.newTitle')}</MenuItem>
            <MenuItem icon={<LayoutGrid size={14} />} onSelect={() => setShown('cards')}>{t('wall.cards.settings.title')}</MenuItem>
            <MenuItem icon={<Gauge size={14} />} onSelect={() => setShown('indicators')}>{t('wall.indicators.label')}</MenuItem>
          </Menu>
        </>}>
          <BarRow>
            <TabStrip label={t('wall.views.label')} look="chips" value={wall.tab} onChange={wall.openTab}
              items={wall.tabs.map((tab) => ({
                value: tab.value, label: tab.label, divider: tab.divided, data: tab.data,
                badge: <>
                  {tab.modified ? <span className="wall-tab-modified" title={t('wall.views.modified')} /> : null}
                  <span className={cx('wall-tab-count', tab.attention && 'wall-tab-count-attention')} title={tab.attention ? t('wall.views.attention') : undefined}>{tab.count}</span>
                </>,
              }))} />
          </BarRow>
        </ScreenHeader>

        <WallIndicators />

        {/* Queries are the advanced way in: a section needs none, a saved view shows its own. */}
        {view ? <section className="wall-controls">
          <div className="wall-query-row">
            <QueryField ref={wall.queryInput} value={query} onChange={wall.setQuery} projects={wall.projectList} onHelp={() => setShown('help')} />
            {wall.modified ? <>
              <Button variant="ghost" size="sm" icon={<RotateCcw size={14} />} onClick={wall.revert}>{t('wall.views.revert')}</Button>
              <Button size="sm" icon={<Save size={14} />} onClick={wall.saveView}>{t('wall.views.save')}</Button>
            </> : null}
          </div>
          <WallFilters query={query} onChange={wall.setQuery} projects={wall.projectList} />
        </section> : null}

        {/* A section's tab already says what it holds and how much: the line is for what it cannot say. */}
        {view || capped ? <div className="wall-bar">
          <span className="min-w-0 truncate">
            <b>{t(here === 1 ? 'wall.bar.count.one' : 'wall.bar.count', { count: here })}</b>
            {wall.more ? ` ${t('wall.bar.of', { total: wall.total })}` : ''}
            {' · '}{wall.summary}
            {pinned.length ? ` · ${t('wall.bar.pinned', { count: pinned.length })}` : ''}
            {away.length && view ? <> · <span>{t('wall.bar.away', { count: away.length })} </span><button type="button" className="wall-link" onClick={wall.tidy}>{t('wall.bar.tidy')}</button></> : null}
          </span>
          {capped ? <span className="text-caution">{t('wall.bar.capped', { max: MAX_WALL_TILES })}</span> : null}
        </div> : null}

        <ScrollArea ref={wall.wall} as="main" className="wall-grid-area" memory={`wall:${wall.scope}`} restore="always" onRefresh={wall.refresh} refreshing={wall.refreshing}>
          {placed.length === 0 && !wall.loading ? (
            view
              ? <EmptyState icon={<LayoutGrid size={20} />} title={t('wall.empty.none')} description={query ? t('wall.empty.query', { query }) : t('wall.empty.hint')} />
              : <EmptyState icon={<Activity size={20} />} title={t(section ? 'wall.empty.section' : 'wall.empty.live')} description={t(section ? 'wall.empty.hint' : 'shell.activity.quiet')} />
          ) : <WallTiles wall={wall} gap={GAP} />}
        </ScrollArea>
      </div>

      <WallSessions wall={wall} />
      <WallDialogs wall={wall} shown={shown} onShow={setShown} />
    </div>
  )
}
