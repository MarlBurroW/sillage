import { useContext, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { PanelLeftClose } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router-dom'
import { backTarget } from '../../lib/back-target'
import { formatDateTime } from '../../lib/dates'
import { giveFocus } from '../../lib/focus-ring'
import { focusRegion } from '../../lib/frame-focus'
import { useTranslate } from '../../lib/i18n'
import { ariaKeys, shortcutKeys } from '../../lib/shortcuts'
import { typedWords } from '../../lib/typed-words'
import { NavChromeContext } from '../nav/chrome'
import { IconButton, KeyTip, SideDot, SideHead, SideHeading, SideLink, SideList, SideScroll, StripSearch, cx } from '../ui'
import { Tooltip } from '../ui/Tooltip'
import { GROUPS, sectionIcon, sectionLabel, useSettingsSections, type Section } from './sections'
import { settingsFound, type SettingFound } from './setting-index'

/**
 * The settings' own list, in the navigation's column: its categories by group, or what a search
 * finds in them, down to the single setting. It stays beside each category, so the search keeps its
 * words and the list its place from one to the next.
 */
export function SettingsColumn() {
  const t = useTranslate()
  const { onFold } = useContext(NavChromeContext)
  const { sections, searcher, updates } = useSettingsSections()
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<string | null>(null)
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const names = useId()
  const box = useRef<HTMLDivElement>(null)
  const words = useMemo(() => typedWords(query), [query])
  const found = useMemo(() => words.length > 0 ? settingsFound(sections, words, t, searcher) : null, [searcher, sections, t, words])
  const lines = found?.flatMap(({ section, settings }) => [lineOf(section), ...settings.map((setting) => lineOf(section, setting))]) ?? []
  // The one Enter opens: the arrows choose it, else the first, or a setting whose own name was typed.
  const at = lines.find((line) => line.id === picked) ?? lines.find((line) => line.setting && !found?.[0]?.named) ?? lines[0]
  const id = (line: string) => `${names}-${line.replace(/\W+/g, '-')}`
  // A skill and a browser profile have pages of their own, which one opens from their category.
  const above = /^\/(skills|browser-profiles)\//.test(pathname) ? backTarget(pathname)?.to : undefined
  const current = (above ?? pathname).split('/')[2]

  // Opened from the palette, a notification or an address, a category far down the list is brought into view.
  useLayoutEffect(() => {
    if (!found) box.current?.querySelector('[aria-current=page]')?.scrollIntoView({ block: 'nearest' })
  }, [current, found, sections.length])

  const search = (value: string) => { setQuery(value); setPicked(null) }
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' && !found) {
      const list = box.current
      giveFocus(list?.querySelector<HTMLElement>('[aria-current=page]') ?? list?.querySelector<HTMLElement>('a'))
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && at) {
      const next = lines[(lines.indexOf(at) + (event.key === 'ArrowDown' ? 1 : -1) + lines.length) % lines.length]!
      setPicked(next.id)
      document.getElementById(id(next.id))?.scrollIntoView({ block: 'nearest' })
    } else if (event.key === 'Enter' && at) {
      void navigate(at.to, { state: at.state })
      // A single setting takes the focus itself once its page shows it (`useShownSetting`).
      if (!at.setting) requestAnimationFrame(() => focusRegion('page'))
    } else return
    event.preventDefault()
  }

  const link = (line: Line, content: { icon?: Section['icon']; words: string; waits?: boolean }) => (
    <SideLink key={line.id} id={id(line.id)} to={line.to} state={line.state} icon={content.icon} holds={!line.setting && above === line.to}
      // Several lines lead to one category: only its own says that it is the page.
      aria-current={line.setting ? 'false' : 'page'} data-setting={line.setting ? '' : undefined}
      className={cx(line.setting && 'min-h-8! pl-[33px]!', found && line === at && current !== line.section && 'bg-surface-high text-ink')}
      dot={content.waits ? <SideDot label={t('about.badge.updateAvailable')} color="var(--sg-accent)" /> : undefined}>
      {content.words}
    </SideLink>
  )

  return (
    <>
      <SideHead title={t('settings.title')}>
        <Tooltip label={<KeyTip label={t('shell.column.fold')} shortcut={shortcutKeys('toggleColumn')} />} side="bottom">
          <IconButton size="sm" label={t('shell.column.fold')} tooltipDisabled aria-keyshortcuts={ariaKeys('toggleColumn')} onClick={onFold} data-nav-fold=""><PanelLeftClose size={16} /></IconButton>
        </Tooltip>
      </SideHead>
      <div className="desk-side-search">
        <StripSearch label={t('settings.search')} value={query} onChange={search} onKeyDown={onKeyDown}
          aria-controls={found ? `${names}-found` : undefined} aria-activedescendant={found && at ? id(at.id) : undefined} />
      </div>
      <div ref={box} className="flex min-h-0 flex-1 flex-col">
        <SideScroll key={found ? 'found' : 'all'} memory={found ? undefined : 'column:settings'} sight id={`${names}-found`} data-settings-list="">
          {found ? <>
            {found.map(({ section, settings }) => (
              <SideList key={section.to} aria-label={sectionLabel(section, t)} className="not-first:mt-1">
                {link(lineOf(section), { icon: sectionIcon(section, false), words: sectionLabel(section, t), waits: updates(section) })}
                {settings.map((setting) => link(lineOf(section, setting), { words: setting.name }))}
              </SideList>
            ))}
            {found.length === 0 ? (
              <div role="status" className="px-[11px] py-2">
                <p className="text-13 font-medium wrap-anywhere">{t('settings.search.none', { text: query.trim() })}</p>
                <p className="mt-1 text-xs text-ink-faint">{t('settings.search.try')}</p>
              </div>
            ) : null}
          </> : <>
            {GROUPS.map((group) => {
              const entries = sections.filter((section) => section.group === group)
              if (entries.length === 0) return null
              const heading = `${names}-${group}`
              return (
                <section key={group} aria-labelledby={group === 'about' ? undefined : heading} className={group === 'about' ? 'mt-3' : undefined}>
                  {group === 'about' ? null : <SideHeading id={heading}>{t(`settings.group.${group}`)}</SideHeading>}
                  <SideList aria-labelledby={group === 'about' ? undefined : heading}>
                    {entries.map((section) => link(lineOf(section), { icon: sectionIcon(section, false), words: sectionLabel(section, t), waits: updates(section) }))}
                  </SideList>
                </section>
              )
            })}
            {/* Without it, « I cannot see the fix » is impossible to resolve: nothing says which build runs. */}
            <p className="mt-4 pl-[11px] text-11 text-ink-faint">
              {t('settings.buildInfo', { version: __APP_VERSION__ })}{' '}
              <time dateTime={__BUILD_TIME__}>{formatDateTime(__BUILD_TIME__)}</time>
            </p>
          </>}
        </SideScroll>
      </div>
    </>
  )
}

interface Line { id: string; section: string; to: string; state?: { setting: string }; setting: boolean }

/** A category, or one setting of it: the tab it is under is part of its address, its name is what the page looks for. */
function lineOf(section: Section, setting?: SettingFound): Line {
  const path = `/settings/${section.to}`
  if (!setting) return { id: section.to, section: section.to, to: path, setting: false }
  return { id: `${section.to}/${setting.id}`, section: section.to, to: setting.tab ? `${path}?section=${setting.tab}` : path, state: { setting: setting.name }, setting: true }
}
