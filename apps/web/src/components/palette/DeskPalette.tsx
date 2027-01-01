import { Loader, Plus, Search, X } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { SEARCH_MIN_QUERY, type ProjectDto } from '@sillage/protocol'
import { fieldAttributes } from '../../lib/field-kind'
import { useTranslate, type MessageKey } from '../../lib/i18n'
import {
  ATTENTION_GROUP,
  AWAY_GROUP,
  CARDS_GROUP,
  CONVERSATIONS_GROUP,
  CREATE_GROUP,
  DISCUSSIONS_GROUP,
  FILES_GROUP,
  MESSAGES_GROUP,
  PALETTE_FILES_MIN_QUERY,
  PALETTE_MODIFIER,
  PALETTE_SHORTCUT,
  PROJECTS_GROUP,
  RUNS_GROUP,
  SCHEDULES_GROUP,
  SESSION_GROUP,
  TOOLS_GROUP,
  type PaletteGroup,
  type PalettePrefix,
} from '../../lib/palette'
import { modPressed } from '../../lib/keys'
import { capOf } from '../../lib/shortcuts'
import { ProjectAvatar } from '../ProjectAvatar'
import { Caps, KeyTip } from '../ui'
import { MachineSearch, MachineSearchStatus } from './MachineSearch'
import * as Sheet from '../ui/Sheet'
import { Tooltip } from '../ui/Tooltip'
import { DeskHit, DeskLine } from './desk-rows'
import type { Palette, PaletteRow } from './use-palette'

const GROUPS: Record<string, MessageKey> = {
  [ATTENTION_GROUP]: 'search.group.attention',
  [CONVERSATIONS_GROUP]: 'search.group.conversations',
  [DISCUSSIONS_GROUP]: 'discussions.title',
  [SESSION_GROUP]: 'search.group.session',
  [CARDS_GROUP]: 'search.group.cards',
  [SCHEDULES_GROUP]: 'schedule.title',
  [RUNS_GROUP]: 'search.group.runs',
  [TOOLS_GROUP]: 'search.group.tools',
  [FILES_GROUP]: 'search.group.files',
  [MESSAGES_GROUP]: 'search.group.messages',
  [PROJECTS_GROUP]: 'search.group.projects',
  [CREATE_GROUP]: 'search.group.create',
  [AWAY_GROUP]: 'search.group.away',
}

const PREFIXES: { prefix: PalettePrefix; label: MessageKey }[] = [
  { prefix: '>', label: 'search.prefix.commands' },
  { prefix: '#', label: 'search.prefix.cards' },
  { prefix: '/', label: 'search.prefix.files' },
]

/** A press on anything beside the field leaves the caret in it: the next letter belongs to the search. */
const keepCaret = (event: React.MouseEvent) => event.preventDefault()

/**
 * The search as a computer shows it: one window whose height never changes, results by kind, and at
 * its foot what the keys do with the line in hand. The caret never leaves the field.
 */
export function DeskPalette({ open, onOpenChange, palette }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  palette: Palette
}) {
  const t = useTranslate()
  const {
    query, changeQuery, live, step, notice, placeholder, typed, pending, none,
    input, list, listId, blocks, rows, active, activeIndex, view,
    scopeProject, homeProject, projectsById,
    setActiveKey, choose, showMore, enterScope,
    onKeyDown, onShortcut, onEscape, onCloseAutoFocus, filesFailed,
  } = palette
  const said = live.text.length > 40 ? `${live.text.slice(0, 39).trimEnd()}…` : live.text

  /** Said by its own group already, or by the token. */
  const placeOf = (row: PaletteRow & { type: 'hit' }, group: PaletteGroup | null): string | undefined => {
    const { item } = row.hit
    if (item.kind === 'project' || item.group === CREATE_GROUP || (group && group.projectId === item.projectId && item.projectId !== null)) return undefined
    if (item.projectId !== null) return item.projectId === (scopeProject ?? homeProject)?.id ? undefined : projectsById.get(item.projectId)?.name
    return item.session && group?.key !== DISCUSSIONS_GROUP ? t('discussions.title') : undefined
  }

  const line = (row: PaletteRow, group: PaletteGroup | null) => {
    const common = {
      id: `${listId}-${rows.indexOf(row)}`,
      selected: row.key === active?.key,
      onHover: () => setActiveKey(row.key),
    }
    return row.type === 'hit'
      ? <DeskHit key={row.key} {...common} hit={row.hit} place={placeOf(row, group)} hot={row.hit.item.group === ATTENTION_GROUP} narrows={row.hit.item.kind === 'project' && row.hit.item.projectId !== null && row.hit.item.projectId !== scopeProject?.id} onSelect={(aside) => choose(row, aside)} />
      : row.type === 'more' ? null
        : <DeskLine key={row.key} {...common} row={row} onSelect={() => choose(row)} />
  }

  return (
    <Sheet.Root open={open} onOpenChange={onOpenChange}>
      <Sheet.Content
        aria-describedby={undefined}
        width="parts"
        // Opened to type in, and closed without a question: a search is not worth one.
        initialFocus="field"
        dirty={false}
        onKeyDown={onShortcut}
        onEscapeKeyDown={onEscape}
        onCloseAutoFocus={onCloseAutoFocus}
        data-palette=""
        className="desk-palette"
      >
        <Sheet.Title className="sr-only">{t('search.title')}</Sheet.Title>

        <div className="desk-palette-field">
          <Search size={18} aria-hidden className="shrink-0 text-ink-faint" />
          <Token palette={palette} />
          <input
            ref={input}
            autoFocus
            role="combobox"
            aria-label={step ? step.title : t('search.dialog.label')}
            aria-expanded="true"
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={active ? `${listId}-${activeIndex}` : undefined}
            value={query}
            maxLength={200}
            onChange={(event) => changeQuery(event.target.value)}
            onKeyDown={onKeyDown}
            {...fieldAttributes('search')}
            placeholder={placeholder}
          />
          <MachineSearch palette={palette} />
          {pending && typed ? <Loader size={16} aria-hidden className="shrink-0 animate-spin text-ink-faint" /> : null}
        </div>

        <MachineSearchStatus machines={palette.machines} />
        <div ref={list} id={listId} role="listbox" aria-label={t('search.results')} onMouseDown={keepCaret} className="desk-palette-list scroll-y">
          {notice ? <p role="status" className="desk-palette-says" data-tone={notice.error ? 'critical' : 'positive'}>{notice.text}</p> : null}
          {view.fallback && scopeProject ? <p role="status" className="desk-palette-says">{t('search.away', { name: scopeProject.name, query: said })}</p> : null}
          {none && !step ? <Nothing palette={palette} said={said} /> : null}
          {step && step.type === 'pick' && rows.length === 0 && !pending ? <p role="status" className="desk-palette-none"><strong>{t('search.none', { query: said })}</strong></p> : null}
          {blocks.map((block) => {
            if (block.type === 'single') return block.key === 'notice' || block.key === 'widen' || block.key === 'submit' ? line(block.rows[0], null) : null
            const { group, hidden = 0 } = block
            const project = group.projectId ? projectsById.get(group.projectId) : undefined
            const name = step ? step.title : project ? project.name : t(group.key === PROJECTS_GROUP && !homeProject ? 'search.group.allProjects' : GROUPS[group.key] ?? 'search.group.general')
            // What a step or a sentence above has named already.
            const bare = step !== null || group.key === AWAY_GROUP
            const rest = hidden > 0 ? (
              <button type="button" tabIndex={-1} onClick={() => showMore(group.key, false)}>{t('search.more', { count: hidden })}</button>
            ) : null
            return (
              <section key={block.key} role="group" aria-label={name} data-palette-group={group.key}>
                {bare ? null : (
                  <h3 role="presentation">
                    {project && project.id !== scopeProject?.id ? (
                      <Tooltip label={t('search.group.narrow', { name })}>
                        <button type="button" tabIndex={-1} onClick={() => enterScope(project.id, false)} className="desk-palette-into">{name}</button>
                      </Tooltip>
                    ) : <span>{name}</span>}
                    {rest}
                  </h3>
                )}
                {block.rows.map((row) => line(row, group))}
                {bare && rest ? <p className="desk-palette-rest">{rest}</p> : null}
              </section>
            )
          })}
          {filesFailed && !none ? <p role="alert" className="desk-palette-says" data-tone="critical">{t('search.files.error')}</p> : null}
        </div>

        <Foot palette={palette} />
      </Sheet.Content>
    </Sheet.Root>
  )
}

/** Why the list is empty: not enough was typed yet, or it is nowhere. */
function Nothing({ palette: { live, filesFailed }, said }: { palette: Palette; said: string }) {
  const t = useTranslate()
  const early = live.prefix === '/' && live.text.length < PALETTE_FILES_MIN_QUERY ? t('search.empty.file')
    : live.prefix === null && live.text.length < SEARCH_MIN_QUERY ? t('search.empty.moreChars', { count: SEARCH_MIN_QUERY - live.text.length })
      : null
  // Files that could not be asked for are not files that are not there.
  if (filesFailed && !early) return <p role="alert" className="desk-palette-none"><strong>{t('search.files.error')}</strong></p>
  return (
    <p role="status" className="desk-palette-none">
      {early ?? <><strong>{live.text ? t('search.none', { query: said }) : t('search.empty.none')}</strong>{live.text ? <span>{t('search.none.hint')}</span> : null}</>}
    </p>
  )
}

/** What the field asks: a second question, or a project held as one piece; once lifted, its mark offers it again. */
function Token({ palette: { step, scopeProject, homeProject, leaveStep, leaveScope, enterScope } }: { palette: Palette }) {
  const t = useTranslate()
  const token = (label: string, tip: ReactNode, onClick: () => void, look: 'step' | 'scope' | 'offer', children: ReactNode) => (
    <Tooltip label={tip} side="bottom">
      <button type="button" tabIndex={-1} aria-label={label} onMouseDown={keepCaret} onClick={onClick} data-look={look} className="desk-palette-token">{children}</button>
    </Tooltip>
  )
  const mark = (project: ProjectDto) => <ProjectAvatar project={project} className="size-4 shrink-0" />
  if (step) {
    return token(t('search.step.backNamed', { name: step.title }), <KeyTip label={t('search.desk.back')} shortcut={capOf('escape')} />, leaveStep, 'step',
      <><span>{step.title}</span><X size={12} aria-hidden /></>)
  }
  if (scopeProject) {
    return token(t('search.scope.removeNamed', { name: scopeProject.name }), <KeyTip label={t('search.widen')} shortcut={PALETTE_SHORTCUT} />, leaveScope, 'scope',
      <>{mark(scopeProject)}<span>{scopeProject.name}</span><X size={12} aria-hidden /></>)
  }
  if (homeProject) {
    const label = t('search.scope.add', { name: homeProject.name })
    return token(label, <KeyTip label={label} shortcut={PALETTE_SHORTCUT} />, () => enterScope(homeProject.id, false), 'offer',
      <>{mark(homeProject)}<Plus size={12} aria-hidden /></>)
  }
  return null
}

/** Whether the platform's modifier is down: the foot then says what Enter does with it. */
function useModHeld(): boolean {
  const [held, setHeld] = useState(false)
  useEffect(() => {
    const follow = (event: KeyboardEvent) => setHeld(modPressed(event))
    const forget = () => setHeld(false)
    window.addEventListener('keydown', follow, { capture: true })
    window.addEventListener('keyup', follow, { capture: true })
    window.addEventListener('blur', forget)
    return () => {
      window.removeEventListener('keydown', follow, { capture: true })
      window.removeEventListener('keyup', follow, { capture: true })
      window.removeEventListener('blur', forget)
    }
  }, [])
  return held
}

/** The three signs as buttons, and what the keys do with the line in hand. */
function Foot({ palette }: { palette: Palette }) {
  const t = useTranslate()
  const { step, active, blocks, live, more, scopeTarget, canOpenAside, scopeProject, homeProject, inWindow, togglePrefix } = palette
  const item = active?.type === 'hit' ? active.hit.item : null
  const held = useModHeld()
  const hidden = more?.type === 'group' ? more.hidden ?? 0 : 0
  const verb = !active ? null
    : step ? 'search.hint.confirm'
      : item?.target.type === 'step' ? 'search.hint.continue'
        : item?.group === CREATE_GROUP ? 'search.hint.create'
          : item && (item.target.type === 'run' || item.target.type === 'stay') && !item.key.startsWith('decision:') ? 'search.hint.run'
            : active.type === 'widen' ? 'search.hint.widen' : 'search.hint.open'
  const hint = (keys: string, label: ReactNode) => <span key={keys}><Caps keys={keys} />{typeof label === 'string' ? <span className="desk-palette-does">{label}</span> : label}</span>
  return (
    <footer onMouseDown={keepCaret} className="desk-palette-foot">
      {step ? null : (
        <div role="group" aria-label={t('search.prefix.label')} className="desk-palette-signs">
          {PREFIXES.map(({ prefix, label }) => (
            <button key={prefix} type="button" tabIndex={-1} aria-pressed={live.prefix === prefix} onClick={() => togglePrefix(prefix)}><kbd>{prefix}</kbd>{t(label)}</button>
          ))}
        </div>
      )}
      <div className="desk-palette-hints">
        {held && canOpenAside ? hint(`${PALETTE_MODIFIER} ${capOf('enter')}`, t(inWindow ? 'search.hint.window' : 'search.hint.tab'))
          : verb ? hint(capOf('enter'), t(verb)) : null}
        {step ? hint(capOf('escape'), t('search.hint.back')) : <>
          {hidden > 0 ? hint('→', t('search.hint.more', { count: hidden })) : null}
          {scopeTarget ? hint('Tab', t('search.hint.into')) : blocks.length > 1 ? hint('Tab', t('search.hint.group')) : null}
          {/* There is room for three: the token of the field says this one too. */}
          {hidden > 0 ? null : scopeProject ? hint(PALETTE_SHORTCUT, t('search.hint.everywhere')) : homeProject ? hint(PALETTE_SHORTCUT, <span>{homeProject.name}</span>) : null}
        </>}
      </div>
    </footer>
  )
}
