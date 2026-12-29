import { ArrowLeft, Ellipsis, PanelRight } from 'lucide-react'
import { useId, useLayoutEffect, useRef, type ComponentPropsWithRef, type ReactElement, type ReactNode } from 'react'
import { Link, useNavigate, type To } from 'react-router-dom'
import type { CountValue } from '../../lib/awaited-count'
import { useBarFit } from '../../lib/bar-fit'
import { useTranslate } from '../../lib/i18n'
import { useNamePage } from '../../lib/page-title'
import { panelAhead, setPanelOpen, usePanelInPlace, usePanelOpen } from '../../lib/panel'
import { useRovingIn } from '../../lib/roving-focus'
import { shortcutKeys } from '../../lib/shortcuts'
import { NavColumnUnfoldButton } from '../NavColumnUnfoldButton'
import { tourAnchor } from '../tour/anchors'
import { buttonClass } from './Button'
import { ContextMenu } from './ContextMenu'
import { Count } from './Count'
import { InfoHint } from './InfoHint'
import { Menu, MenuItem, MenuSeparator, MenuSub, useAfterMenu } from './Menu'
import { usePagePlace } from './page-place'
import { Bone } from './PageState'
import { FADED, STANDS_DOWN, useStandDown } from './stand-down'
import { TabStrip, tabId, type TabItem } from './TabStrip'
import { KeyTip, Tooltip } from './Tooltip'
import { cx } from './cx'

type DataAttributes = Record<`data-${string}`, string | boolean | undefined>

export type PageTab<T extends string = string> = TabItem<T>

export type KeyTone = 'accent' | 'positive' | 'caution' | 'critical'

/** A key of a page's bar: an icon, its name in a tooltip. */
export interface BarKey {
  id: string
  /** Drawn at 18 px. */
  icon: ReactNode
  /** Its name: in the tooltip, to a screen reader, and in « Plus » when it goes there. */
  label: string
  /** Caps after its name, as `shortcutKeys` gives them. */
  shortcut?: string
  /** A figure at its corner: how many changes, how many runs. */
  count?: number
  /** A state worth a look: the colour of that figure, or a dot when there is none. */
  tone?: KeyTone
  /** Says that state, after the name. */
  state?: string
  /** A switch that is on, or a panel it has open. */
  pressed?: boolean
  disabled?: boolean
  busy?: boolean
  onSelect?: () => void
  /** Its address: the key is a link. */
  to?: To
  /** An address outside the app, opened in a tab of its own. */
  href?: string
  /** What the menu it opens holds: `MenuItem`s. */
  menu?: ReactNode
  /** Its own menu, on a right click or ⇧F10: `ContextMenuItem`s. */
  contextMenu?: ReactNode
  /** One the account pinned: on a narrow page it joins « Plus », the last ones first. */
  pinned?: boolean
  /** Once in « Plus », it opens a panel of its own there: `onSelect` runs when the menu is gone. */
  afterClose?: boolean
  /** Wraps the key in what it opens: a popover with its own trigger. In « Plus », `onSelect` stands in for it. */
  wrap?: (key: ReactElement) => ReactNode
  data?: DataAttributes
}

/** The page's one main action, in words. */
export interface BarPrimary {
  /** What is left of it on a narrow page. None for « Save », which then keeps its word. */
  icon: ReactNode | null
  label: string
  onSelect?: () => void
  to?: To
  /** What the menu it opens holds, when there are several ways to do it. */
  menu?: ReactNode
  count?: number
  busy?: boolean
  disabled?: boolean
  /** It cannot be done for now, and why: said in its tooltip, so the button still answers the pointer and the keyboard. */
  reason?: string
  /** What is worth knowing before pressing it: these words in its tooltip, and a dot at its corner when it is `secondary` (the other one is cut along its rim). */
  state?: string
  /** What pressing it does, where its words alone do not tell. */
  hint?: string
  /** `secondary`: something to do here, but not what the page is for (« Relancer », a preset). */
  variant?: 'primary' | 'secondary'
  data?: DataAttributes
}

export interface PageBarProps<T extends string = string> extends Omit<ComponentPropsWithRef<'header'>, 'title' | 'children'> {
  /** The page's own glyph at 20 px, or the logo of a CLI. */
  mark?: ReactNode
  /** Over the title: where this belongs. A string, or `BarPiece`s side by side. */
  context?: ReactNode
  /**
   * For one thing out of a list no column keeps beside it: the way back to that list, as a key before
   * everything else. Its name in the context line leads there too, too small to be what one aims at.
   */
  back?: { to: To; label: string }
  /** Where it belongs, in the browser's tab: needed only when `context` is more than a string. */
  belongs?: string
  /** The page's name: its `h1`, and that of the browser's tab. */
  title: string
  /** Drawn in place of the title: a field while it is renamed, a bone while it loads. */
  heading?: ReactNode
  /** How many there are of what the page lists; `useAwaitedCount` where the page asks for it first. */
  count?: CountValue
  /** What it is for, behind an information icon. */
  hint?: ReactNode
  /** After the title: a state of the whole page. */
  badge?: ReactNode
  /** Where one is in the page. */
  tabs?: PageTab<T>[]
  tab?: T | null
  onTab?: (tab: T) => void
  /** Names the tabs for a screen reader; the page's title otherwise. */
  tabsLabel?: string
  /** Id of what the tabs show, where that is not the page's `PageBody`, which takes one by itself. */
  tabsPanel?: string
  /** Where tabs rendered elsewhere in the page go (`PageTabs`): the place, given once it is there. */
  tabsSlot?: (node: HTMLElement | null) => void
  /** Right after the tabs: one more of them. */
  afterTabs?: BarKey
  /** What applies here and now, then the pinned ones (`pinned`). */
  keys?: BarKey[]
  /** What « Plus » holds: `MenuItem`s. Keys that found no room are put before it. */
  more?: ReactNode
  /** A state inside « Plus » worth a look. */
  moreTone?: KeyTone
  moreState?: string
  primary?: BarPrimary | null
  /** There is a panel on its right: its toggle, always last, in a page as in a window over one. `own`: this is that panel's bar, whose key closes it. */
  panel?: boolean | 'own'
  /** Between the keys and the main action: rarely, what is neither (a run's progress). */
  children?: ReactNode
  /** The bar of a window over the page, or of a part of it: its title is no `h1` and does not name the page. */
  within?: boolean
}

/**
 * The one bar at the top of a page: 52 px and a rule, on every page, whatever it holds. It says where
 * one is, holds the page's tabs, what one can do here and the panel's toggle. It never wraps: on a
 * narrow page its parts give way in a set order (lib/bar-fit.ts).
 *
 * The way back to a folded column is its first element, by itself.
 */
export function PageBar<T extends string = string>({
  mark, back, context, belongs, title, heading, count, hint, badge, tabs, tab = null, onTab, tabsLabel, tabsPanel, tabsSlot, afterTabs,
  keys = [], more, moreTone, moreState, primary, panel = false, within = false, children, className, ...props
}: PageBarProps<T>) {
  const t = useTranslate()
  const bar = useRef<HTMLDivElement>(null)
  // All but its tabs is one Tab stop, entered by its keys: ← then goes back to the words before them (a place, the « ? »).
  useRovingIn(bar, { axis: 'x', first: '.desk-bar-keys *' })
  const page = usePagePlace()
  const panelOpen = usePanelOpen()
  const panelInPlace = usePanelInPlace()
  const pinned = keys.filter((key) => key.pinned)
  const fit = useBarFit(bar, { movable: pinned.length, more: Boolean(more) })
  const shown = pinned.slice(0, Math.min(fit.keys, pinned.length))
  const spare = pinned.slice(shown.length)
  const hasTabs = Boolean(tabs?.length || tabsSlot)
  useNamePage(within ? null : title, belongs ?? (typeof context === 'string' ? context : undefined))

  const setTabs = page?.setTabs
  useLayoutEffect(() => {
    if (within || !setTabs) return
    setTabs(hasTabs)
    return () => setTabs(false)
  }, [hasTabs, setTabs, within])

  // The body of the page is what they show, unless it says otherwise: an id that leads nowhere says nothing.
  const own = useId()
  const shows = tabs?.length && !within && page?.head && !tabsPanel ? own : undefined
  const shownBy = shows && tab !== null ? tabId(shows, tab) : undefined
  const setPanel = page?.setPanel
  useLayoutEffect(() => {
    if (!shows || !setPanel) return
    setPanel({ id: shows, tab: shownBy })
    return () => setPanel(null)
  }, [shows, shownBy, setPanel])

  const Title = within ? 'h2' : 'h1'
  /** Its tabs stay beside its name however narrow it is: a line of their own is a page's, whose strip they take. */
  const inPanel = panel === 'own'
  const tone = moreTone ?? spare.find((key) => key.tone)?.tone
  return (
    <header {...props} data-window-top="" data-in-panel={inPanel ? '' : undefined} className={cx('desk-bar', hasTabs && 'desk-bar-tabbed', className)}>
      <div ref={bar} className="desk-bar-in" data-bare={fit.tabIcons ? undefined : ''} data-lean={fit.secondary ? undefined : ''} data-slim={fit.words ? undefined : ''} data-tight={fit.tight ? '' : undefined}>
        {within ? null : <NavColumnUnfoldButton />}
        {back ? <PageKey icon={<ArrowLeft size={18} />} label={back.label} to={back.to} className="desk-bar-back" data-page-back="" /> : null}
        {mark ? <span aria-hidden="true" className="desk-bar-mark">{mark}</span> : null}
        <div className="desk-bar-titles" data-fit="titles">
          {context ? <div className="desk-bar-context" data-fit="context">{typeof context === 'string' ? <BarPiece>{context}</BarPiece> : context}</div> : null}
          <div className="desk-bar-title" data-fit="title">
            {/* The name alone: what stands after it is no part of the heading. */}
            <Title className={heading ? 'flex min-w-0 items-center' : 'truncate'}>{heading ?? title}</Title>
            {count === undefined ? null : <Count>{count}</Count>}
            {badge}
            {hint ? <InfoHint label={title}>{hint}</InfoHint> : null}
          </div>
        </div>
        {tabs?.length ? (
          <TabStrip<T> look="bar" label={tabsLabel ?? title} items={tabs} value={tab} onChange={onTab} panel={tabsPanel ?? shows} className="desk-bar-tabs" />
        ) : tabsSlot ? <div ref={tabsSlot} data-fit="tabs" className="desk-bar-tabs desk-bar-slot" /> : null}
        {afterTabs ? <Key {...afterTabs} /> : null}
        <span className="flex-1" data-fit-space="" />
        <div role="toolbar" aria-label={title} className="desk-bar-keys">
          {keys.filter((key) => !key.pinned).map((key) => <Key key={key.id} {...key} />)}
          {shown.map((key) => <Key key={key.id} {...key} fit />)}
          {more || spare.length > 0 ? (
            <Menu align="end" trigger={
              <PageKey icon={<Ellipsis size={18} />} label={t('toolbar.more')} state={moreState ?? spare.find((key) => key.state)?.state} tone={tone} data-fit="more" data-toolbar-more="" />
            }>
              {spare.map((key) => <SpareKey key={key.id} {...key} />)}
              {spare.length > 0 && more ? <MenuSeparator /> : null}
              {more}
            </Menu>
          ) : null}
          {children}
          {primary ? <Primary {...primary} slim={!fit.words} /> : null}
          {inPanel ? (
            <PageKey icon={<PanelRight size={18} />} label={t('conversation.panel.close')} shortcut={shortcutKeys('togglePanel')} aria-pressed
              onClick={() => setPanelOpen(false)} data-panel-toggle="" data-panel-initial-focus="" className="desk-key-apart" />
          ) : panel && !panelInPlace ? (
            // Pressed before the panel can be drawn, it looks as the panel's own key will, in the same place.
            <PageKey {...tourAnchor('panel')} icon={<PanelRight size={18} />} label={t(panelOpen ? 'conversation.panel.close' : 'conversation.panel.open')} shortcut={shortcutKeys('togglePanel')}
              aria-pressed={panelOpen || undefined} aria-busy={panelOpen || undefined} onPointerEnter={panelAhead} onFocus={panelAhead}
              onClick={() => setPanelOpen(!panelOpen)} data-panel-toggle="" className="desk-key-apart" />
          ) : null}
        </div>
      </div>
    </header>
  )
}

/** The bar of a page still to come: its place, its height and the way back to the column are there at once. */
export function BarBones({ still = false }: { still?: boolean }) {
  return (
    <header data-window-top="" className="desk-bar">
      <div className="desk-bar-in">
        <NavColumnUnfoldButton />
        {still ? null : <span aria-hidden="true" className="desk-bones flex items-center">
          <span className="desk-bar-mark"><Bone className="size-5" /></span>
          <span className="desk-bar-titles">
            <span className="desk-bar-context"><Bone className="h-2 w-20" /></span>
            <span className="desk-bar-title"><Bone className="h-3 w-40" /></span>
          </span>
        </span>}
      </div>
    </header>
  )
}

/**
 * One piece of a bar's context line: a place, a branch with its state, a card. A link with `to`, a
 * button with `onSelect`, words otherwise. `secondary` ones leave first on a narrow page; the
 * `wide` one is cut first, and the others then keep their words.
 */
export function BarPiece({ icon, to, onSelect, label, secondary = false, wide = false, tone, children, ...data }: {
  /** Drawn at 12 to 14 px. */
  icon?: ReactNode
  to?: To
  onSelect?: () => void
  /** What pressing it does, where the words alone do not tell. */
  label?: string
  secondary?: boolean
  wide?: boolean
  tone?: KeyTone
  children?: ReactNode
} & DataAttributes) {
  const shared = {
    ...data, 'data-secondary': secondary ? '' : undefined, 'data-wide': wide ? '' : undefined, 'data-tone': tone, className: 'desk-bar-piece',
  }
  const content = <>{icon ? <span className="flex shrink-0">{icon}</span> : null}{children === undefined ? null : <span className="truncate">{children}</span>}</>
  const piece = to !== undefined ? <Link {...shared} to={to} aria-label={label}>{content}</Link>
    : onSelect ? <button type="button" {...shared} onClick={onSelect} aria-label={label}>{content}</button>
    : <span {...shared}>{content}</span>
  return label ? <Tooltip label={label} side="bottom">{piece}</Tooltip> : piece
}

/** A key as a page gives it. */
function Key({ fit = false, id, icon, label, shortcut, count, tone, state, pressed, disabled, busy, onSelect, to, href, menu, contextMenu, wrap, data }: BarKey & { fit?: boolean }) {
  const key = (
    <PageKey {...data} icon={icon} label={label} shortcut={shortcut} count={count} tone={tone} state={state} aria-pressed={pressed} disabled={disabled}
      aria-busy={busy || undefined} to={to} href={href} onClick={onSelect} data-fit={fit ? 'key' : undefined} data-key={id} />
  )
  const opening = menu ? <Menu align="end" trigger={key}>{menu}</Menu> : wrap ? wrap(key) : key
  if (!contextMenu) return opening
  // A box of its own: some keys bring a trigger of theirs, which would not take the menu's.
  return <ContextMenu trigger={<span className="contents">{opening}</span>}>{contextMenu}</ContextMenu>
}

/** The same key once « Plus » took it. */
function SpareKey({ icon, label, shortcut, state, disabled, onSelect, to, href, menu, afterClose = false }: BarKey) {
  const navigate = useNavigate()
  const after = useAfterMenu()
  const run = () => { if (to !== undefined) void navigate(to); else if (href !== undefined) window.open(href, '_blank', 'noreferrer'); else onSelect?.() }
  if (menu) return <MenuSub icon={icon} label={label}>{menu}</MenuSub>
  return <MenuItem icon={icon} shortcut={shortcut} disabled={disabled} onSelect={() => { if (afterClose) after(run); else run() }}>{label}{state ? <span className="text-ink-faint">{state}</span> : null}</MenuItem>
}

/**
 * The key itself: 36 px in a pitch of 44, for the mouse and the finger alike. Also what a panel's or
 * a window's own head is made of.
 */
export function PageKey({ icon, label, shortcut, count, tone, state, to, href, className, ...props }: Omit<ComponentPropsWithRef<'button'>, 'children'> & {
  icon: ReactNode
  label: string
  shortcut?: string
  count?: number
  tone?: KeyTone
  state?: string
  to?: To
  href?: string
}) {
  const content = <>
    {icon}
    {count === undefined ? tone ? <span aria-hidden="true" className="desk-key-dot" data-tone={tone} /> : null
      : <span aria-hidden="true" className="desk-key-count" data-tone={tone}>{count > 99 ? '99+' : count}</span>}
  </>
  const shared = {
    'aria-label': [label, count === undefined ? null : String(count), state].filter(Boolean).join(', '),
    className: cx('desk-key', className),
  }
  return (
    <Tooltip label={<KeyTip label={label} detail={state} shortcut={shortcut} />} side="bottom">
      {to !== undefined
        ? <Link {...(props as object)} {...shared} to={to}>{content}</Link>
        : href !== undefined ? <a {...(props as object)} {...shared} href={href} target="_blank" rel="noreferrer">{content}</a>
        : <button type="button" {...props} {...shared}>{content}</button>}
    </Tooltip>
  )
}

function Primary({ icon, label, onSelect, to, menu, count, busy = false, disabled = false, reason, state, hint, variant = 'primary', data, slim }: BarPrimary & { slim: boolean }) {
  const button = <PrimaryButton {...data} icon={icon} label={label} count={count} variant={variant} slim={slim} to={to} busy={busy} disabled={disabled} reason={reason} state={state} hint={hint} onClick={reason ? undefined : onSelect} />
  return menu && !reason ? <Menu align="end" trigger={button}>{menu}</Menu> : button
}

function PrimaryButton({ icon, label, count, variant, slim, busy, to, reason, state, hint, className, ...given }: Omit<ComponentPropsWithRef<'button'>, 'children'> & {
  icon: ReactNode
  label: string
  count?: number
  variant: 'primary' | 'secondary'
  slim: boolean
  busy: boolean
  to?: To
  reason?: string
  state?: string
  hint?: string
}) {
  const props = useStandDown(given, busy)
  const detail = reason ?? state ?? hint
  // A sentence goes under the name, and stands alone where the name is read already.
  const tip = reason ?? state ? <KeyTip label={label} detail={detail} /> : !hint ? label : slim ? <><b className="block font-medium">{label}</b>{hint}</> : hint
  const content = <>
    {icon ? <span className="flex shrink-0">{icon}</span> : null}
    {/* Without an icon its words are all it has: they never leave. */}
    <span data-fit={icon ? 'words' : undefined} className={icon ? 'desk-primary-words' : undefined}>{label}</span>
    {count === undefined ? null : <Count>{count}</Count>}
  </>
  const look = buttonClass({ variant, size: 'sm', className: cx('desk-primary', reason ? 'opacity-45' : STANDS_DOWN, !busy && FADED, className) })
  return (
    <Tooltip label={tip} side="bottom" disabled={!(slim && icon) && !detail}>
      {to !== undefined
        ? <Link {...(props as object)} to={to} className={look}>{content}</Link>
        : <button type="button" {...props} {...(reason ? { 'aria-disabled': true } : null)} aria-description={detail} data-due={state && variant === 'secondary' ? '' : undefined} className={look}>{content}</button>}
    </Tooltip>
  )
}
