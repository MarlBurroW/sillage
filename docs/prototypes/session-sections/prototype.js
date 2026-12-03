import { icons } from './icons.js'
import { marks } from './marks.js'
import * as seed from './data.js'

const app = document.getElementById('app')
const tip = document.getElementById('tip')
const phone = matchMedia('(max-width: 760px)')
const hoverless = matchMedia('(hover: none), (pointer: coarse)')

// Every variant shares the behaviour (fold, move, create, rename, drag, filter); only the way a
// section shows itself in the list changes. E drops headings altogether and filters instead.
const VARIANTS = [
  { id: 'label', short: 'A', label: 'A · Libellé', summary: 'Un chevron, le nom et le nombre, en petit. Les sessions restent alignées comme aujourd’hui.' },
  { id: 'rule', short: 'B', label: 'B · Filet', summary: 'Le nom en petites capitales, puis un filet qui sépare les groupes. Le chevron n’apparaît qu’au survol, ou quand le topic est replié.' },
  { id: 'folder', short: 'C', label: 'C · Dossier', summary: 'Le topic a la hauteur d’une ligne, avec un dossier à la place du logo ; ses sessions sont décalées le long d’un trait.' },
  { id: 'color', short: 'D', label: 'D · Couleur', summary: 'Chaque topic porte une couleur, choisie dans son menu, en pastille devant le nom. Le board reprend la pastille.' },
  { id: 'chips', short: 'E', label: 'E · Puces de filtre', summary: 'Pas d’en-têtes dans la liste : une rangée de puces la filtre sur un topic. Une nouvelle session va dans le topic affiché.' },
]
// Where B puts a topic's colour, without giving up its small capitals and rule.
const B_COLORS = [
  { id: 'none', label: 'Aucune', summary: 'B tel quel : pas de couleur.' },
  { id: 'swatch', label: 'Pastille', summary: 'Un petit carré de couleur devant le nom ; le nom et le filet restent discrets.' },
  { id: 'rule', label: 'Filet', summary: 'Le filet prend la couleur du topic ; le nom reste discret.' },
  { id: 'name', label: 'Nom', summary: 'Le nom en petites capitales prend la couleur ; le filet reste neutre.' },
  { id: 'both', label: 'Pastille + filet', summary: 'Le carré devant le nom, et le filet teinté de la même couleur.' },
]
const colored = () => state.variant === 'color' || (state.variant === 'rule' && state.bColor !== 'none')
const COLORS = ['#6bb8f5', '#e0a64f', '#e5727a', '#6fd3a8', '#b18cf2', '#e58fd0', '#d9c36a', '#8f9bff']

const clone = (value) => JSON.parse(JSON.stringify(value))
const store = { sections: clone(seed.sections), sessions: clone(seed.sessions), cards: clone(seed.cards) }

const state = {
  // Study controls, not part of the proposal.
  variant: 'rule', bColor: 'swatch', compare: 'none', scenario: 'work', loose: 'top', theme: 'dark', width: 264, controlsOpen: !phone.matches,
  current: { work: 'w7', sillage: 's1' },
  // Remembered per account in a real build: folding is personal, sections are shared.
  collapsed: { work: new Set(['tooling']), sillage: new Set(['site']) },
  chip: 'all',
  filterOpen: false, filter: '',
  editing: null,
  popover: null,
  toast: null,
  // Main area: the open conversation, or the board with its topic filter and open card.
  main: 'session', boardTopic: 'all', openCard: null, panelTab: 'details', boardColumn: 'in_progress',
  // Where a card shows its topic on the board (study control).
  tileTopic: 'meta',
  launchTopic: null,
}
let created = 0
let lastFrame = 'single'
let pendingFocus = null

const esc = (value) => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
const icon = (name, size = 16, cls = '') => `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`
const agentIcon = (agent, size = 16) => `<svg width="${size}" height="${size}" viewBox="${marks[agent].viewBox}" fill="${marks[agent].fill}" fill-rule="evenodd" aria-hidden="true">${marks[agent].body}</svg>`
const logo = (size, cls = 'logo') => `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 100 100" fill="currentColor" aria-hidden="true">${marks.logo}</svg>`
const tipAttr = (label, detail = '', side = 'right') => `data-tip="${esc(label)}|${esc(detail)}" data-tip-side="${side}"`
const initials = (name) => name.split(/\s+/).slice(0, 2).map((word) => word[0]).join('').toUpperCase()
const plural = (count, one, many) => `${count} ${count > 1 ? many : one}`

const project = () => seed.projects[state.scenario]
const sectionsOf = () => store.sections[state.scenario]
const sessionsOf = () => store.sessions[state.scenario]
const currentId = () => state.current[state.scenario]
const collapsedSet = () => state.collapsed[state.scenario]
const sectionById = (id) => sectionsOf().find((section) => section.id === id)
const rowsOf = (sectionId, list = sessionsOf()) => list.filter((session) => (session.section ?? null) === sectionId)
const cardsOf = () => store.cards[state.scenario]
const cardByNumber = (number) => cardsOf().find((card) => card.number === Number(number))
const cardOf = (sessionId) => cardsOf().find((card) => card.sessions.includes(sessionId))
const tagById = (id) => seed.tags[state.scenario].find((tag) => tag.id === id)
// A topic keeps one mark everywhere: the swatch of variant D, else the folder of its heading.
const topicMark = (section, size = 13) => (colored()
  ? `<span class="tp-mark" style="width:${size}px;height:${size}px"><span class="sec-swatch" style="--sec-color:${section.color};width:${Math.round(size * 0.72)}px;height:${Math.round(size * 0.72)}px"></span></span>`
  : icon('folder', size, 'tp-folder'))

function projectMark(p, size) {
  if (p.logo) return `<span class="pimg" style="width:${size}px;height:${size}px">${logo(size, 'pimg-logo')}</span>`
  return `<span class="nav-project-mark" style="--mark:${p.color};--mark-size:${size}px">${esc(initials(p.name))}</span>`
}

/* ---------- Column head: the banner and view bar as they ship ---------- */

function banner(p) {
  const review = p.board.review ?? 0
  const open = (p.board.todo ?? 0) + (p.board.in_progress ?? 0) + review
  const done = p.trees.filter((tree) => tree === 'merged').length
  const cell = (glyph, label, figure, tone = '') => `<li><button type="button" class="nav-view-cell" ${glyph === 'square-kanban' ? `data-act="board" data-arg="all" ${state.main === 'board' ? 'aria-current="page"' : ''}` : ''} aria-label="${label}" ${tipAttr(label, '', 'bottom')}>${icon(glyph, 15)}${figure ? `<span class="nav-view-figure" ${tone ? `data-tone="${tone}"` : ''}>${figure}</span>` : ''}</button></li>`
  return `<div class="project-banner">
    <div class="nav-column-head">
      <span class="nav-column-mark">${projectMark(p, 34)}</span>
      <h2><span class="head-name">${esc(p.name)}</span><span class="project-banner-path">${icon('folder', 11)}<span>${esc(p.path)}</span></span></h2>
      <span class="nav-column-actions"><button type="button" class="ibtn" aria-label="Actions du projet">${icon('ellipsis', 16)}</button>${phone.matches ? `<button type="button" class="ibtn ibtn-md" aria-label="Fermer la navigation">${icon('x', 18)}</button>` : `<button type="button" class="ibtn" aria-label="Replier la colonne">${icon('panel-left-close', 17)}</button>`}</span>
    </div>
    <ul class="nav-view-bar">
      ${cell('square-kanban', 'Board', review || open, review ? 'caution' : '')}
      ${cell('folder-git-2', 'Worktrees', done || p.trees.length, done ? 'positive' : '')}
      ${cell('calendar-clock', 'Automatisations', p.automations)}
      ${cell('sliders-horizontal', 'Réglages du projet', 0)}
    </ul>
  </div>`
}

// One heading as today, with one more icon: a folder with a plus creates a section.
function heading(variant, frame) {
  const target = variant === 'chips' && state.chip !== 'all' ? state.chip : ''
  return `<div class="sidebar-sessions-heading"><span>Sessions<span class="nav-count">${sessionsOf().length}</span></span>
    <button type="button" class="ibtn ibtn-sm" data-act="filter" aria-expanded="${state.filterOpen}" aria-label="Filtrer les sessions" ${tipAttr('Filtrer les sessions', '', 'bottom')}>${icon('search', 14)}</button>
    <button type="button" class="ibtn ibtn-sm" data-act="new-section" aria-label="Nouveau topic" ${tipAttr('Nouveau topic', '', 'bottom')}>${icon('folder-plus', 15)}</button>
    <button type="button" class="sidebar-add-session" data-act="new" data-arg="${target}" aria-label="Nouvelle session" ${tipAttr(target ? `Nouvelle session dans ${sectionById(target)?.name ?? 'ce topic'}` : 'Nouvelle session', '', 'bottom')}>${icon('plus', 16)}</button>
  </div>${state.filterOpen ? `<div class="sidebar-session-filter">${icon('search', 14)}<input type="search" data-filter data-frame="${frame}" value="${esc(state.filter)}" aria-label="Filtrer les sessions" placeholder="Filtrer les sessions"><button type="button" class="ibtn ibtn-sm" data-act="filter-clear" aria-label="Effacer">${icon('x', 13)}</button></div>` : ''}`
}

/* ---------- Rows: the app's, unchanged, plus the drag handle the whole row already is ---------- */

const GIT = {
  merged: { glyph: 'check', label: 'Fusionné' },
  dirty: { glyph: 'pencil', label: 'Non commité' },
  unmerged: { glyph: 'git-pull-request-arrow', label: 'À fusionner' },
  leftovers: { glyph: 'file-check', label: 'Fusionné, fichiers restants' },
}
function row(session) {
  const git = session.git ? GIT[session.git] : null
  const signal = session.status === 'awaiting' ? `<span class="signal signal-awaiting">${icon('message-circle-question-mark', 13)}</span>` : session.status === 'running' ? '<span class="signal signal-running"></span>' : ''
  const open = session.id === currentId()
  const menuOpen = state.popover?.kind === 'session' && state.popover.id === session.id
  const card = cardOf(session.id)
  return `<li class="sidebar-session ${open ? 'sidebar-current' : ''} ${session.unread && !open ? 'sidebar-unread' : ''}" data-row="${session.id}" ${hoverless.matches ? '' : 'draggable="true"'}>
    <button type="button" class="sidebar-session-link" data-act="open" data-arg="${session.id}">
      ${agentIcon(session.agent)}
      <span class="sidebar-session-title">${esc(session.title)}</span>
      ${card ? `<span class="sidebar-session-card">#${card.number}</span>` : ''}
      <span class="sidebar-session-signals">${signal}</span>
    </button>
    <span class="sidebar-session-actions"><time class="sidebar-session-age">${esc(session.age)}</time><button type="button" class="sidebar-session-menu" data-act="row-menu" data-arg="${session.id}" aria-haspopup="menu" ${menuOpen ? 'data-state="open"' : ''} aria-label="Actions de la session">${icon('ellipsis', 15)}</button></span>
    <span class="git-mark git-${session.git ?? 'none'}" ${git ? tipAttr(git.label, session.branch) : ''}>${git ? icon(git.glyph, 15) : ''}</span>
  </li>`
}

// A folded section keeps what asks for attention on its heading, in the row signals' colours:
// amber question waiting for an answer, accent dot working, ink dot unread.
function summary(all) {
  // The open session stays visible under a folded heading: it has its own signals there.
  const rows = all.filter((session) => session.id !== currentId())
  const awaiting = rows.filter((session) => session.status === 'awaiting').length
  const running = rows.filter((session) => session.status === 'running').length
  const unread = rows.filter((session) => session.unread).length
  if (!awaiting && !running && !unread) return ''
  const detail = [awaiting ? plural(awaiting, 'attend ta réponse', 'attendent ta réponse') : null, running ? plural(running, 'en cours', 'en cours') : null, unread ? plural(unread, 'non lue', 'non lues') : null].filter(Boolean).join(' · ')
  return `<span class="sec-signals" ${tipAttr('Dans ce topic', detail, 'bottom')}>${awaiting ? `<span class="signal signal-awaiting">${icon('message-circle-question-mark', 12)}</span>` : ''}${running ? '<span class="nav-inline-dot nav-tone-running"></span>' : ''}${unread ? '<span class="nav-inline-dot nav-tone-unread"></span>' : ''}</span>`
}

/* ---------- Section headings, A to D ---------- */

function sectionHead(variant, section, rows, collapsed, { loose = false } = {}) {
  const editing = state.editing === section.id
  const chevron = `<span class="sec-chev">${icon(collapsed ? 'chevron-right' : 'chevron-down', 13)}</span>`
  // The lead sits in the 16 px column of the CLI marks, so headings and rows line up.
  const lead = {
    label: `<span class="sec-lead">${icon(collapsed ? 'chevron-right' : 'chevron-down', 13)}</span>`,
    rule: loose ? '' : '<span class="sec-bswatch"></span>',
    folder: `<span class="sec-lead">${icon(collapsed ? 'folder' : 'folder-open', 16)}</span>`,
    color: `<span class="sec-lead"><span class="sec-swatch" style="--sec-color:${loose ? 'transparent' : section.color}"></span></span>`,
  }[variant]
  const tail = variant === 'rule' ? `<span class="sec-line"></span>${chevron}` : variant === 'color' ? `<span class="sec-fill"></span>${chevron}` : ''
  const name = editing
    ? `<input class="sec-rename" data-rename="${section.id}" data-frame="FRAME" value="${esc(section.name)}" aria-label="Nom du topic">`
    : `<span class="sec-name">${esc(section.name)}</span>`
  const menuOpen = state.popover?.kind === 'section' && state.popover.id === section.id
  const body = `${lead}${name}<span class="sec-count">${rows.length}</span>${collapsed ? summary(rows) : ''}${tail}`
  return `<div class="sec-head" ${loose ? 'data-drop-head=""' : `data-drop-head="${section.id}"`} data-collapsed="${collapsed}" ${loose ? '' : `style="--sec-color:${section.color}"`}>
    ${editing ? `<span class="sec-toggle">${body}</span>` : `<button type="button" class="sec-toggle" data-act="toggle" data-arg="${loose ? '' : section.id}" aria-expanded="${!collapsed}">${body}</button>`}
    ${loose ? '' : `<span class="sec-actions">
      <button type="button" class="sec-btn sec-add" data-act="new" data-arg="${section.id}" aria-label="Nouvelle session dans ${esc(section.name)}" ${tipAttr('Nouvelle session ici', '', 'bottom')}>${icon('plus', 14)}</button>
      <button type="button" class="sec-btn" data-act="sec-menu" data-arg="${section.id}" aria-haspopup="menu" aria-expanded="${menuOpen}" aria-label="Actions du topic ${esc(section.name)}" ${tipAttr('Actions du topic', '', 'bottom')}>${icon('ellipsis', 14)}</button>
    </span>`}
  </div>`
}

function grouped(variant, match, filtering) {
  const list = sessionsOf()
  const loose = rowsOf(null, list).filter(match)
  const looseKey = ''
  // While a session is dragged, an empty zone takes it out of every section.
  const dropLoose = `<li class="drop-loose" data-drop-head="">${icon('minus', 12)}Sans topic</li>`
  const looseBlock = state.loose === 'top'
    ? (loose.length ? `<li class="sec sec-loose"><ul class="session-list" data-drop-section="">${loose.map(row).join('')}</ul></li>` : dropLoose)
    : (loose.length ? (() => {
      const collapsed = !filtering && collapsedSet().has(looseKey)
      const visible = collapsed ? loose.filter((session) => session.id === currentId()) : loose
      return `<li class="sec sec-loose-bottom">${sectionHead(variant, { id: looseKey, name: 'Sans topic' }, loose, collapsed, { loose: true })}<ul class="sec-body session-list" data-drop-section="">${visible.map(row).join('')}</ul></li>`
    })() : dropLoose)
  const blocks = sectionsOf().map((section) => {
    const all = rowsOf(section.id, list)
    const rows = all.filter(match)
    if (filtering && !rows.length) return ''
    const collapsed = !filtering && collapsedSet().has(section.id)
    // The open session stays in sight under a folded heading, as a channel does in Slack.
    const visible = collapsed ? rows.filter((session) => session.id === currentId()) : rows
    const empty = !collapsed && !rows.length
      ? `<button type="button" class="sec-empty" data-act="new" data-arg="${section.id}">${icon('plus', 13)}Nouvelle session</button>`
      : ''
    return `<li class="sec" data-sec="${section.id}">${sectionHead(variant, section, all, collapsed)}${visible.length ? `<ul class="sec-body session-list" data-drop-section="${section.id}">${visible.map(row).join('')}</ul>` : empty}</li>`
  }).join('')
  const noResult = filtering && !loose.length && !blocks ? '<li class="sec-none" role="status">Aucune session ne correspond.</li>' : ''
  return `<ul class="sec-root">${state.loose === 'top' ? looseBlock + blocks : blocks + looseBlock}${noResult}</ul>`
}

/* ---------- E: chips that filter the list ---------- */

function chipsBar() {
  const list = sessionsOf()
  const loose = rowsOf(null, list)
  const chips = [
    { id: 'all', name: 'Toutes', rows: list },
    ...sectionsOf().map((section) => ({ id: section.id, name: section.name, rows: rowsOf(section.id, list) })),
    ...(loose.length ? [{ id: 'none', name: 'Sans topic', rows: loose }] : []),
  ]
  const selected = state.chip !== 'all' && state.chip !== 'none' ? sectionById(state.chip) : null
  const menuOpen = state.popover?.kind === 'section' && state.popover.id === selected?.id
  return `<div class="sec-chips-row"><div class="sec-chips" role="tablist" aria-label="Topics">${chips.map((chip) => state.editing === chip.id
    ? `<input class="sec-rename sec-chip-rename" data-rename="${chip.id}" data-frame="FRAME" value="${esc(chip.name)}" aria-label="Nom du topic">`
    : `<button type="button" role="tab" class="sec-chip" aria-selected="${state.chip === chip.id}" data-act="chip" data-arg="${chip.id}" ${chip.id === 'all' ? '' : `data-drop-head="${chip.id === 'none' ? '' : chip.id}"`}>
      <span class="sec-name">${esc(chip.name)}</span><span class="sec-count">${chip.rows.length}</span>${chip.id === 'all' || state.chip === chip.id ? '' : summary(chip.rows)}</button>`).join('')}</div>
    ${selected ? `<button type="button" class="sec-btn" data-act="sec-menu" data-arg="${selected.id}" aria-haspopup="menu" aria-expanded="${menuOpen}" aria-label="Actions du topic ${esc(selected.name)}" ${tipAttr('Actions du topic', '', 'bottom')}>${icon('ellipsis', 14)}</button>` : ''}
  </div>`
}

function chipsList(match) {
  const list = sessionsOf()
  const rows = state.chip === 'all' ? list : rowsOf(state.chip === 'none' ? null : state.chip, list)
  const shown = rows.filter(match)
  const target = state.chip === 'all' || state.chip === 'none' ? '' : state.chip
  if (!rows.length) return `<ul class="sec-root"><li><button type="button" class="sec-empty" data-act="new" data-arg="${target}">${icon('plus', 13)}Nouvelle session</button></li></ul>`
  if (!shown.length) return '<ul class="sec-root"><li class="sec-none" role="status">Aucune session ne correspond.</li></ul>'
  return `<ul class="sec-root"><li class="sec"><ul class="session-list" data-drop-section="${state.chip === 'all' ? '*' : target}">${shown.map(row).join('')}</ul></li></ul>`
}

/* ---------- Column ---------- */

function column(variant, frame, { bColor = state.bColor } = {}) {
  const p = project()
  const query = state.filter.trim().toLocaleLowerCase()
  const filtering = state.filterOpen && Boolean(query)
  const match = (session) => !filtering || session.title.toLocaleLowerCase().includes(query)
  const list = variant === 'chips' ? chipsList(match) : grouped(variant, match, filtering)
  return `<nav class="nav-column" data-variant="${variant}" data-bcolor="${bColor}" data-frame="${frame}" aria-label="Navigation du projet">
    ${banner(p)}
    ${heading(variant, frame)}
    ${variant === 'chips' ? chipsBar() : ''}
    <div class="nav-column-scroll" data-scroll>${list}</div>
    <div class="sidebar-archives"><button type="button">${icon('archive', 14)}<span>Archivées (${p.archived})</span>${icon('chevron-right', 12, 'push')}</button></div>
  </nav>`.replaceAll('data-frame="FRAME"', `data-frame="${frame}"`)
}

/* ---------- Menus ---------- */

const item = (glyph, label, act, arg = '', extra = '') => `<button type="button" role="menuitem" data-act="${act}" data-arg="${esc(arg)}" ${extra}>${glyph ? icon(glyph, 14) : '<span class="menu-gap"></span>'}<span class="flex-1">${label}</span></button>`
const sectionGlyph = (section) => (colored() ? `<span class="menu-lead"><span class="sec-swatch" style="--sec-color:${section.color}"></span></span>` : icon('folder', 14))

function popover() {
  const pop = state.popover
  if (!pop) return ''
  let body = ''
  if (pop.kind === 'session') {
    const session = sessionsOf().find((entry) => entry.id === pop.id)
    if (!session) return ''
    if (pop.page === 'move') {
      const choice = (id, lead, label) => `<button type="button" role="menuitemradio" aria-checked="${(session.section ?? '') === id}" data-act="move-to" data-arg="${id}">${lead}<span class="flex-1">${esc(label)}</span><span class="menu-check">${icon('check', 14)}</span></button>`
      body = `<button type="button" class="menu-back" data-act="move-back">${icon('chevron-left', 14)}<span class="flex-1">Déplacer vers</span></button>
        <span class="menu-sep"></span>
        ${sectionsOf().map((section) => choice(section.id, sectionGlyph(section), section.name)).join('')}
        ${choice('', icon('minus', 14), 'Sans topic')}
        <span class="menu-sep"></span>
        ${item('folder-plus', 'Nouveau topic…', 'move-new')}`
    } else {
      const where = session.section ? sectionById(session.section)?.name : null
      body = `${item('text-cursor', 'Renommer', 'close')}${item('star', 'Ajouter aux favoris', 'close')}${item('git-fork', 'Bifurquer', 'close')}
        <button type="button" role="menuitem" data-act="move-page">${icon('folder-input', 14)}<span class="flex-1">Déplacer vers</span><span class="menu-hint">${esc(where ?? 'Sans topic')}</span>${icon('chevron-right', 13)}</button>
        <span class="menu-sep"></span>${item('archive', 'Archiver', 'close')}`
    }
  } else if (pop.kind === 'section') {
    const section = sectionById(pop.id)
    if (!section) return ''
    const index = sectionsOf().indexOf(section)
    const last = sectionsOf().length - 1
    const swatches = colored()
      ? `<div class="menu-swatches" role="group" aria-label="Couleur">${COLORS.map((color) => `<button type="button" class="menu-swatch" data-act="color" data-arg="${section.id}|${color}" aria-pressed="${section.color === color}" style="--sw:${color}" aria-label="Couleur ${color}"></button>`).join('')}</div><span class="menu-sep"></span>`
      : ''
    const cardCount = cardsOf().filter((card) => card.topic === section.id).length
    body = `${item('plus', 'Nouvelle session ici', 'new', section.id)}${item('square-kanban', `Voir ses cartes<span class="menu-count">${cardCount}</span>`, 'board', section.id)}${item('text-cursor', 'Renommer', 'rename', section.id)}
      ${state.variant === 'chips' ? '' : `${item('arrow-up', 'Monter', 'move-sec', `${section.id}|-1`, index === 0 ? 'disabled' : '')}${item('arrow-down', 'Descendre', 'move-sec', `${section.id}|1`, index === last ? 'disabled' : '')}`}
      <span class="menu-sep"></span>${swatches}
      ${item('trash-2', 'Supprimer le topic', 'delete-sec', section.id, 'data-tone="critical"')}`
  }
  if (pop.kind === 'board-topic') body = boardTopicMenu()
  if (pop.kind === 'card-topic') body = cardTopicMenu(cardByNumber(pop.id))
  if (pop.kind === 'launch') return launchPanel(cardByNumber(pop.id))
  return `<div class="popover menu" role="menu" data-popover style="left:-999px;top:0">${body}</div>`
}

// Placed once rendered, against the trigger's box saved when it opened: the menu lives outside the
// scrolling column, like the app's Radix menus.
function placePopover() {
  const pop = state.popover
  const element = app.querySelector('[data-popover]')
  if (!pop || !element) return
  const box = element.getBoundingClientRect()
  const { anchor } = pop
  let left = anchor.right - box.width
  if (['section', 'board-topic', 'card-topic'].includes(pop.kind) && left < anchor.left - box.width + 40) left = anchor.left
  left = Math.max(6, Math.min(left, innerWidth - box.width - 6))
  let top = anchor.bottom + 4
  if (top + box.height > innerHeight - 6) top = Math.max(6, anchor.top - box.height - 4)
  element.style.left = `${left}px`
  element.style.top = `${top}px`
}

/* ---------- Board: the app's page, plus a topic filter, a topic per card, and launches that
   follow it. Class names are the components' own, styled by the app's built stylesheet. ---------- */

const COLUMNS = [
  { id: 'todo', label: 'À faire', dot: 'bg-ink-faint', badge: 'bg-surface-high text-ink-faint' },
  { id: 'in_progress', label: 'En cours', dot: 'bg-accent', badge: 'bg-accent-wash text-accent' },
  { id: 'review', label: 'À vérifier', dot: 'bg-caution', badge: 'bg-caution/15 text-caution' },
  { id: 'done', label: 'Terminé', dot: 'bg-positive', badge: 'bg-positive/15 text-positive' },
]
const BUTTON = 'inline-flex items-center justify-center rounded-md font-medium whitespace-nowrap'
const SIZE_SM = 'h-11 px-3 text-sm gap-1.5 md:h-9 pointer-coarse:h-11'
const GHOST = 'text-ink-soft hover:bg-surface-high hover:text-ink'
const SECONDARY = 'surface border border-line text-ink hover:border-line-strong'
const ICON_BUTTON = 'inline-flex shrink-0 items-center justify-center rounded-md text-ink-faint transition-colors hover:bg-surface-high hover:text-ink size-11 md:size-7 pointer-coarse:size-11'

const tagChip = (tag) => `<span class="inline-flex max-w-40 items-center gap-1 rounded-full px-1.5 py-px text-[0.6875rem] font-medium text-ink-soft" style="background-color:color-mix(in oklch, ${tag.color} 16%, transparent)"><span aria-hidden="true" class="size-1.5 shrink-0 rounded-full" style="background-color:${tag.color}"></span><span class="truncate">${esc(tag.name)}</span></span>`
const topicLabel = (section) => (state.variant === 'rule'
  ? `<span class="tp-label tp-caps" data-bcolor="${state.bColor}" style="--sec-color:${section.color}"><span class="sec-bswatch"></span><span class="truncate">${esc(section.name)}</span><span class="tp-dash"></span></span>`
  : `<span class="tp-label">${topicMark(section, 11)}<span class="truncate">${esc(section.name)}</span></span>`)
const matchesTopic = (card) => state.boardTopic === 'all' || (state.boardTopic === 'none' ? !card.topic : card.topic === state.boardTopic)
const sessionById = (id) => sessionsOf().find((session) => session.id === id)

function tile(card) {
  const topic = card.topic ? sectionById(card.topic) : null
  // Filtered on a topic, every card shows the same one: the tile drops it.
  const showTopic = topic && state.tileTopic !== 'hidden' && state.boardTopic === 'all'
  const sessions = card.sessions.map(sessionById).filter(Boolean)
  const working = sessions.some((session) => session.status === 'running' || session.status === 'awaiting')
  const agents = [...new Set(sessions.map((session) => session.agent))]
  const tree = sessions.findLast((session) => session.git)
  const open = state.openCard === card.number
  const launchable = card.column !== 'done'
  const meta = [
    showTopic && state.tileTopic === 'meta' ? topicLabel(topic) : '',
    working ? '<span class="inline-flex items-center"><span aria-hidden="true" class="size-1.5 animate-pulse rounded-full bg-accent"></span></span>' : '',
    agents.map((agent) => agentIcon(agent, 11)).join(''),
    sessions.length ? `<span class="inline-flex items-center gap-1">${icon('message-square', 11)}${sessions.length}</span>` : '',
    tree ? `<span class="inline-flex min-w-0 items-center gap-1"><span class="git-${tree.git} inline-flex">${icon(GIT[tree.git].glyph, 13)}</span><span class="max-w-28 truncate font-mono">${esc(tree.branch)}</span></span>` : '',
  ].filter(Boolean).join('')
  return `<div class="surface relative rounded-xl border shadow-sm ${open ? 'border-accent' : 'border-line'} ${sessions.some((session) => session.status === 'running') ? 'sg-card-comet' : ''} group/card transition-colors hover:border-line-strong" data-card-tile="${card.number}">
    <button type="button" class="w-full p-3.5 text-left" data-act="open-card" data-arg="${card.number}">
      <div class="flex items-baseline gap-1.5 ${launchable ? 'pr-[5.5rem] md:pr-14' : 'pr-9 md:pr-5'}"><span class="shrink-0 text-[0.6875rem] font-medium text-ink-faint">#${card.number}</span><p class="min-w-0 flex-1 text-sm font-semibold leading-relaxed text-ink">${esc(card.title)}</p></div>
      ${showTopic && state.tileTopic === 'top' ? `<p class="mt-1.5 flex min-w-0 items-center text-[0.6875rem] text-ink-faint">${topicLabel(topic)}</p>` : ''}
      ${card.tags.length ? `<div class="mt-2 flex flex-wrap gap-1">${card.tags.map((id) => tagChip(tagById(id))).join('')}</div>` : ''}
      ${card.excerpt ? `<p class="mt-2 line-clamp-2 text-xs leading-relaxed text-ink-faint">${esc(card.excerpt)}</p>` : ''}
      ${meta ? `<div class="mt-3 flex flex-wrap border-t border-line/60 pt-2.5 items-center gap-x-2.5 gap-y-1 text-[0.6875rem] text-ink-faint">${meta}</div>` : ''}
    </button>
    <div class="absolute top-0 right-0 flex items-center md:top-1.5 md:right-1">
      ${launchable ? `<div class="opacity-0 transition-opacity group-hover/card:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100 ${state.popover?.kind === 'launch' && state.popover.id === card.number ? 'opacity-100' : ''}"><button type="button" data-act="launch-menu" data-arg="${card.number}" aria-label="Lancer la carte #${card.number}" ${tipAttr('Lancer', topic ? `Dans ${topic.name}` : 'Sans topic', 'bottom')} class="flex size-11 items-center justify-center rounded text-ink-faint hover:bg-surface-high hover:text-accent md:size-6">${icon('play', 14)}</button></div>` : ''}
    </div>
  </div>`
}

function boardColumn(column, list) {
  return `<section class="flex h-full max-h-full w-full shrink-0 flex-col rounded-2xl border border-line/60 bg-sunken/60 md:w-72 md:min-w-64 md:flex-1" aria-label="${column.label}">
    <header class="flex shrink-0 items-center gap-2.5 px-3.5 pt-3 pb-2.5">
      <span class="size-2 shrink-0 rounded-full ${column.dot}"></span>
      <h2 class="text-sm font-semibold text-ink-soft">${column.label}</h2>
      <span class="rounded-md bg-surface-high px-1.5 py-0.5 text-xs text-ink-faint">${list.length}</span>
      <div class="flex-1"></div>
      <button type="button" class="${ICON_BUTTON}" data-act="new-card" data-arg="${column.id}" aria-label="Nouvelle carte" ${tipAttr('Nouvelle carte', state.boardTopic !== 'all' && state.boardTopic !== 'none' ? `Dans ${sectionById(state.boardTopic)?.name}` : '', 'bottom')}>${icon('plus', 14)}</button>
    </header>
    <div class="flex min-h-24 flex-1 flex-col gap-2 overflow-y-auto rounded-md px-2 pb-2">${list.map(tile).join('') || '<p class="px-2 py-3 text-xs text-ink-faint">Rien ici.</p>'}</div>
  </section>`
}

function topicFilterButton() {
  const chosen = state.boardTopic !== 'all' && state.boardTopic !== 'none' ? sectionById(state.boardTopic) : null
  const label = state.boardTopic === 'all' ? 'Topics' : state.boardTopic === 'none' ? 'Sans topic' : chosen.name
  const open = state.popover?.kind === 'board-topic'
  return `<button type="button" class="${BUTTON} ${state.boardTopic === 'all' ? GHOST : SECONDARY} ${SIZE_SM} tp-filter" data-act="board-topic-menu" aria-haspopup="menu" aria-expanded="${open}" aria-label="Filtrer par topic">${chosen ? topicMark(chosen, 14) : icon('folder', 14)}<span class="hidden sm:inline">${esc(label)}</span>${state.boardTopic === 'all' ? '' : `<span class="tp-filter-clear" data-act="board" data-arg="all" role="button" aria-label="Effacer le filtre">${icon('x', 13)}</span>`}</button>`
}

function boardTopicMenu() {
  const cards = cardsOf()
  const choice = (id, lead, label, count) => `<button type="button" role="menuitemradio" aria-checked="${state.boardTopic === id}" data-act="board" data-arg="${id}">${lead}<span class="flex-1">${esc(label)}</span><span class="menu-count">${count}</span><span class="menu-check">${icon('check', 14)}</span></button>`
  return `${choice('all', icon('layout-grid', 14), 'Tous les topics', cards.length)}<span class="menu-sep"></span>
    ${sectionsOf().map((section) => choice(section.id, topicMark(section, 14), section.name, cards.filter((card) => card.topic === section.id).length)).join('')}
    ${choice('none', icon('minus', 14), 'Sans topic', cards.filter((card) => !card.topic).length)}`
}

function cardTopicMenu(card) {
  if (!card) return ''
  const choice = (id, lead, label) => `<button type="button" role="menuitemradio" aria-checked="${(card.topic ?? '') === id}" data-act="card-topic" data-arg="${card.number}|${id}">${lead}<span class="flex-1">${esc(label)}</span><span class="menu-check">${icon('check', 14)}</span></button>`
  return `${sectionsOf().map((section) => choice(section.id, topicMark(section, 14), section.name)).join('')}
    ${choice('', icon('minus', 14), 'Sans topic')}
    <span class="menu-sep"></span>${item('folder-plus', 'Nouveau topic…', 'card-topic-new', String(card.number))}`
}

// The launch panel, cut down to what the topic changes: the app's has the CLI, its settings, the
// working folder and an instruction. The topic comes from the card and can be changed for this launch.
function launchPanel(card) {
  if (!card) return ''
  const topic = state.launchTopic ?? card.topic ?? ''
  return `<div class="popover tp-launch" role="dialog" aria-label="Lancer la carte #${card.number}" data-popover style="left:-999px;top:0">
    <div class="tp-launch-head"><b>Lancer la carte #${card.number}</b><button type="button" class="ibtn" data-act="close" aria-label="Fermer">${icon('x', 14)}</button></div>
    <p class="tp-launch-title">${esc(card.title)}</p>
    <div class="tp-launch-row"><span>CLI</span><div class="segmented"><button type="button" aria-pressed="true">${agentIcon('claude', 13)} Claude</button><button type="button" aria-pressed="false">${agentIcon('codex', 13)} Codex</button></div></div>
    <div class="tp-launch-row"><span>Dossier de travail</span><div class="segmented"><button type="button" aria-pressed="true">Worktree de la carte</button><button type="button" aria-pressed="false">Dossier du projet</button></div></div>
    <label class="tp-launch-row"><span>Topic</span><select class="tp-select" data-launch-topic>
      ${sectionsOf().map((section) => `<option value="${section.id}" ${topic === section.id ? 'selected' : ''}>${esc(section.name)}${card.topic === section.id ? ' (celui de la carte)' : ''}</option>`).join('')}
      <option value="" ${topic === '' ? 'selected' : ''}>Sans topic</option>
    </select></label>
    <textarea class="tp-launch-text" rows="2" placeholder="Consigne en plus (facultatif), par ex. fusionne et pousse quand tu as fini"></textarea>
    <button type="button" class="${BUTTON} sg-primary ${SIZE_SM} tp-launch-go" data-act="launch" data-arg="${card.number}">${icon('play', 14)}Lancer</button>
  </div>`
}

function cardPanel(card) {
  const column = COLUMNS.find((entry) => entry.id === card.column)
  const topic = card.topic ? sectionById(card.topic) : null
  const sessions = card.sessions.map(sessionById).filter(Boolean)
  const latest = sessions[0]
  const tab = state.panelTab
  const topicOpen = state.popover?.kind === 'card-topic'
  // The topic sits beside the column: both say where the card lives, and both change from a menu.
  const topicButton = topic
    ? `<button type="button" class="tp-card-topic" data-act="card-topic-menu" data-arg="${card.number}" aria-haspopup="menu" aria-expanded="${topicOpen}" ${tipAttr('Topic de la carte', 'Ses sessions y sont lancées', 'bottom')}>${topicMark(topic, 13)}<span class="truncate">${esc(topic.name)}</span>${icon('chevron-down', 13)}</button>`
    : `<button type="button" class="tp-card-topic tp-card-topic-empty" data-act="card-topic-menu" data-arg="${card.number}" aria-haspopup="menu" aria-expanded="${topicOpen}">${icon('folder-plus', 12)}Topic</button>`
  const details = `<div class="flex flex-col gap-4">
      <div class="flex flex-col items-start gap-3 sm:flex-row">
        <h2 class="min-w-0 flex-1 break-words text-2xl font-semibold leading-snug tracking-tight text-ink">${esc(card.title)}</h2>
        <button type="button" class="${BUTTON} ${SECONDARY} ${SIZE_SM}">${icon('pencil', 14)}Modifier la carte</button>
      </div>
      <section class="flex flex-wrap items-center gap-1.5">${card.tags.map((id) => tagChip(tagById(id))).join('')}<button type="button" class="inline-flex min-h-7 items-center gap-1 rounded-full border border-dashed border-line-strong px-2 text-[0.6875rem] text-ink-faint hover:border-accent hover:text-accent">${icon('plus', 11)}Modifier les tags</button></section>
      <div class="rounded-xl border border-line p-4"><h3 class="mb-3 text-sm font-semibold text-ink-soft">Description</h3><p class="text-sm leading-relaxed text-ink-soft">${esc(card.excerpt || 'Pas de description.')}</p></div>
    </div>`
  // A session moved to another topic keeps its card: the list says where it went.
  const sessionList = sessions.length ? `<ul class="flex flex-col gap-0.5">${sessions.map((session) => {
      const elsewhere = (session.section ?? null) !== (card.topic ?? null)
      const where = session.section ? sectionById(session.section) : null
      return `<li><button type="button" data-act="open" data-arg="${session.id}" class="flex w-full items-center gap-2 rounded-md px-2 py-1.5 hover:bg-surface-high">${agentIcon(session.agent, 13)}<span class="min-w-0 flex-1 truncate text-left text-sm text-ink-soft">${esc(session.title)}</span>${elsewhere ? `<span class="tp-elsewhere" ${tipAttr('Dans un autre topic que la carte', '', 'bottom')}>${where ? topicLabel(where) : '<span class="tp-label">Sans topic</span>'}</span>` : ''}</button></li>`
    }).join('')}</ul>` : '<p class="text-sm text-ink-faint">Aucune session pour l’instant.</p>'
  const tabButton = (value, label, count) => `<button type="button" data-act="panel-tab" data-arg="${value}" aria-pressed="${tab === value}" class="flex min-h-12 items-center gap-2 border-b-2 text-sm font-medium transition-colors ${tab === value ? 'border-accent text-accent' : 'border-transparent text-ink-faint hover:text-ink'}">${label}${count === undefined ? '' : `<span class="rounded-md bg-sunken px-1.5 py-0.5 text-xs">${count}</span>`}</button>`
  return `<aside class="surface z-20 flex flex-col border-l border-line shadow-pop absolute inset-0 md:left-auto md:w-[min(var(--card-panel-width,40rem),calc(100vw-10rem))] tp-panel" aria-label="Carte #${card.number}">
    <div class="flex min-h-0 min-w-0 flex-1 flex-col">
      <header class="flex shrink-0 items-center gap-2 border-b border-line px-5 py-3">
        <span class="text-xs font-medium text-ink-faint">#${card.number}</span>
        <button type="button" class="flex min-h-11 items-center gap-1 rounded-md px-1 text-ink-faint hover:bg-surface-high md:min-h-9"><span class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${column.badge}">${column.label}</span>${icon('chevron-down', 13)}</button>
        ${topicButton}
        <div class="flex-1"></div>
        <button type="button" class="${ICON_BUTTON}" data-act="close-card" aria-label="Fermer">${icon('x', 15)}</button>
      </header>
      <div class="flex shrink-0 flex-wrap items-center gap-2 border-b border-line bg-sunken/50 px-5 py-3">
        <span class="min-w-0 flex-1 truncate text-sm font-medium">${esc(card.title)}</span>
        ${latest ? `<button type="button" class="${BUTTON} ${SECONDARY} ${SIZE_SM}" data-act="open" data-arg="${latest.id}">${icon('play', 14)}Reprendre la session</button>` : ''}
        <button type="button" class="${BUTTON} sg-primary ${SIZE_SM}" data-act="launch-menu" data-arg="${card.number}" ${tipAttr(latest ? 'Nouvelle session' : 'Lancer une session', topic ? `Dans ${topic.name}` : 'Sans topic', 'bottom')}>${icon('plus', 14)}${latest ? 'Nouvelle session' : 'Lancer une session'}</button>
      </div>
      <nav class="flex shrink-0 gap-5 border-b border-line px-5">${tabButton('details', 'Détails')}${tabButton('activity', 'Activité', 0)}${tabButton('sessions', 'Sessions', sessions.length)}</nav>
      <div class="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-5 sm:p-6">${tab === 'sessions' ? `<div class="flex flex-col gap-1.5"><h3 class="text-xs font-medium tracking-wide text-ink-faint uppercase">Sessions</h3>${sessionList}</div>` : tab === 'activity' ? '<p class="text-sm text-ink-faint">Aucune note.</p>' : details}</div>
    </div>
  </aside>`
}

function board() {
  const p = project()
  const cards = cardsOf()
  const shown = cards.filter(matchesTopic)
  const wide = !phone.matches
  const columns = wide ? COLUMNS : COLUMNS.filter((column) => column.id === state.boardColumn)
  const open = state.openCard ? cardByNumber(state.openCard) : null
  return `<div class="relative flex h-full min-h-0 flex-col overflow-clip">
    <div class="flex min-h-0 min-w-0 flex-1 flex-col">
      <header class="flex shrink-0 flex-wrap items-center gap-3 border-b border-line py-4 pr-1 pl-5">
        ${phone.matches ? `<button type="button" class="${ICON_BUTTON}" data-act="nav" aria-label="Navigation">${icon('menu', 18)}</button>` : ''}
        <div class="min-w-0"><p class="truncate text-xs text-ink-faint">${esc(p.name)}</p><h1 class="text-xl font-semibold tracking-tight">Board</h1></div>
        <span class="rounded-full bg-surface-high px-1.5 py-0.5 text-[0.6875rem] text-ink-faint">${cards.length} cartes</span>
        <div class="flex-1"></div>
        <button type="button" class="${BUTTON} ${GHOST} ${SIZE_SM}"><span class="hidden sm:inline">Nouvelle conversation</span></button>
        <div class="ml-auto flex items-center gap-2 pr-3"><button type="button" class="${BUTTON} sg-primary tap-target px-4 text-sm gap-2" data-act="new-card" data-arg="todo">${icon('plus', 16)}<span class="hidden sm:inline">Nouvelle carte</span></button></div>
      </header>
      <div class="flex shrink-0 flex-wrap items-center gap-3 border-b border-line px-5 py-3">
        <div class="flex min-w-48 flex-1 items-center gap-2 rounded-lg border border-line bg-sunken px-3 sm:max-w-sm">${icon('search', 15, 'shrink-0 text-ink-faint')}<input type="search" aria-label="Rechercher" placeholder="Rechercher" class="min-h-10 min-w-0 w-full bg-transparent text-sm outline-none placeholder:text-ink-faint"></div>
        ${topicFilterButton()}
        <button type="button" class="${BUTTON} ${GHOST} ${SIZE_SM}">${icon('tag', 14)}<span class="hidden sm:inline">Tags</span></button>
        <button type="button" class="${BUTTON} ${GHOST} ${SIZE_SM}">${icon('arrow-down-up', 14)}<span class="hidden sm:inline">Ordre manuel</span></button>
        <button type="button" class="${BUTTON} ${GHOST} ${SIZE_SM}">${icon('list-checks', 14)}<span class="hidden sm:inline">Sélectionner</span></button>
      </div>
      ${wide ? '' : `<nav class="flex shrink-0 gap-1 overflow-x-auto border-b border-line px-2 py-1.5">${COLUMNS.map((column) => `<button type="button" data-act="board-column" data-arg="${column.id}" aria-pressed="${column.id === state.boardColumn}" class="flex min-h-11 shrink-0 items-center gap-1.5 rounded-md px-3 py-2 text-sm font-medium transition-colors ${column.id === state.boardColumn ? 'bg-accent-wash text-accent' : 'text-ink-faint hover:text-ink'}">${column.label}<span class="text-[0.6875rem] opacity-70">${shown.filter((card) => card.column === column.id).length}</span></button>`).join('')}</nav>`}
      <div class="flex min-h-0 flex-1 gap-4 overflow-x-auto p-3 md:p-5" data-board-columns>${columns.map((column) => boardColumn(column, shown.filter((card) => card.column === column.id))).join('')}</div>
    </div>
    ${open ? cardPanel(open) : ''}
  </div>`
}

/* ---------- Rail and main area: context only ---------- */

function rail() {
  const entry = (glyph, label, extra = '') => `<button type="button" class="nav-rail-item" aria-label="${label}" ${tipAttr(label)}>${icon(glyph, 18)}${extra}</button>`
  const currentProject = project().id
  return `<div class="nav-rail">
    <span class="nav-rail-brand">${logo(22)}</span>
    ${entry('search', 'Rechercher')}
    ${entry('activity', 'Activité', '<span class="nav-rail-badge">2</span>')}
    ${entry('layout-grid', 'Mur')}
    ${entry('message-square', 'Discussions')}
    ${entry('flask-conical', 'Benchmarks')}
    <span class="nav-rail-rule"></span>
    <div class="nav-rail-projects">
      ${seed.railProjects.map((entry) => `<button type="button" class="nav-rail-item" data-act="set" data-arg="scenario=${entry.id === 'sillage' ? 'sillage' : 'work'}" ${entry.id === currentProject ? 'aria-current="page"' : ''} aria-label="${esc(entry.name)}" ${tipAttr(entry.name)}>${projectMark(entry, 30)}${entry.dot ? `<span class="nav-rail-dot nav-tone-${entry.dot}"></span>` : ''}</button>`).join('')}
    </div>
    <div class="sidebar-utilities">
      ${entry('server', 'Services')}
      ${entry('settings', 'Réglages')}
      <button type="button" class="nav-rail-item" aria-label="Compte"><span class="sidebar-account-avatar">M</span></button>
    </div>
  </div>`
}

function main() {
  if (state.main === 'board') return board()
  const p = project()
  const session = sessionsOf().find((entry) => entry.id === currentId())
  const lines = (count) => `<div class="skeleton">${Array.from({ length: count }, (_, index) => `<span style="width:${[92, 78, 85, 60, 88, 70][index % 6]}%"></span>`).join('')}</div>`
  return `<div class="main-head"><span class="crumb">${projectMark(p, 16)}${esc(p.name)}</span><span class="faint">/</span><h1>${esc(session?.title ?? '')}</h1></div>
    <div class="page"><div class="page-inner">${lines(3)}<div class="tool">${icon('search', 13)} Lecture du code</div>${lines(5)}</div></div>`
}

/* ---------- Study controls: a workshop tool, never app chrome ---------- */

function controls() {
  const group = (label, key, options) => `<div class="control"><span>${label}</span><div class="segmented" role="group" aria-label="${label}">${options.map(([value, text]) => `<button type="button" data-act="set" data-arg="${key}=${value}" aria-pressed="${String(state[key]) === value}">${text}</button>`).join('')}</div></div>`
  const variant = VARIANTS.find((entry) => entry.id === state.variant)
  return `<aside class="controls ${state.controlsOpen ? '' : 'is-closed'}" aria-label="Réglages de la maquette">
    <button type="button" class="controls-toggle" data-act="controls" aria-expanded="${state.controlsOpen}">${icon('sliders-horizontal', 14)}Maquette · topics</button>
    ${state.controlsOpen ? `<div class="controls-body">
      ${state.compare !== 'none' && !phone.matches ? '' : `<div class="variant-grid" role="group" aria-label="Variante">${VARIANTS.map((entry) => `<button type="button" data-act="set" data-arg="variant=${entry.id}" aria-pressed="${state.variant === entry.id}" title="${esc(entry.label)}">${entry.short}</button>`).join('')}</div>
      <p class="controls-note"><b>${esc(variant.label)}</b><br>${esc(variant.summary)}</p>`}
      ${state.variant === 'rule' || state.compare === 'bcolors' ? `<div class="control control-wrap"><span>Couleur (B)</span><div class="segmented" role="group" aria-label="Couleur (B)">${B_COLORS.map((entry) => `<button type="button" data-act="set" data-arg="bColor=${entry.id}" aria-pressed="${state.bColor === entry.id}">${entry.label}</button>`).join('')}</div></div>
      ${state.compare === 'bcolors' ? '' : `<p class="controls-note">${esc(B_COLORS.find((entry) => entry.id === state.bColor).summary)}</p>`}` : ''}
      ${phone.matches ? '' : group('Affichage', 'compare', [['none', 'Une'], ['all', 'Toutes'], ['bcolors', 'Couleurs B']])}
      ${group('Projet', 'scenario', [['work', 'Plusieurs repos'], ['sillage', 'sillage']])}
      ${group('Vue', 'main', [['session', 'Conversation'], ['board', 'Board']])}
      ${state.main === 'board' ? group('Topic sur les cartes', 'tileTopic', [['meta', 'En pied'], ['top', 'En tête'], ['hidden', 'Masqué']]) : ''}
      ${state.variant === 'chips' && state.compare !== 'all' ? '' : group('Sans topic', 'loose', [['top', 'En haut'], ['bottom', 'En bas']])}
      ${phone.matches ? '' : group('Colonne', 'width', [['220', '220'], ['264', '264'], ['340', '340']])}
      ${group('Thème', 'theme', [['dark', 'Sombre'], ['light', 'Clair']])}
      <details class="controls-try"><summary>À essayer</summary><ul>
        <li>Clic sur un topic : le replier. Ce qui attend ou travaille reste signalé, et la session ouverte reste visible.</li>
        <li>Glisser une session sur un autre topic ou entre deux lignes.</li>
        <li>« … » d’une session › Déplacer vers.</li>
        <li>Dossier + dans l’en-tête Sessions : nouveau topic.</li>
        <li>Double-clic sur un nom de topic : le renommer.</li>
        <li>« … » d’un topic : session ici, ses cartes, ordre, couleur (D), suppression.</li>
        <li>Board : filtre Topics, topic d’une carte à côté de sa colonne, ▶ d’une carte (la session va dans son topic).</li>
      </ul></details>
      <button type="button" class="controls-reset" data-act="reset">Remettre les données de départ</button>
    </div>` : ''}
  </aside>`
}

/* ---------- Render ---------- */

function render() {
  document.documentElement.dataset.theme = state.theme
  const width = `--sidebar-desktop-width:${state.width}px`
  // innerHTML rebuilds the columns: keep each one's scroll so folding at the bottom stays put.
  const scrolls = Object.fromEntries([...app.querySelectorAll('.nav-column')].map((nav) => [nav.dataset.frame, nav.querySelector('[data-scroll]')?.scrollTop ?? 0]))
  const extras = `${controls()}${popover()}${state.toast ? `<div class="toast" role="status">${esc(state.toast)}</div>` : ''}`
  if (state.compare === 'bcolors' && !phone.matches) {
    app.innerHTML = `<div class="compare" style="${width}">${B_COLORS.map((entry) => `<section class="frame">
        <header class="frame-label"><b>B · ${esc(entry.label)}</b><span class="faint">${esc(entry.summary)}</span></header>
        <div class="frame-body">${column('rule', `b-${entry.id}`, { bColor: entry.id })}</div>
      </section>`).join('')}</div>${extras}`
  } else if (state.compare === 'all' && !phone.matches) {
    app.innerHTML = `<div class="compare" style="${width}">${VARIANTS.map((entry) => `<section class="frame">
        <header class="frame-label"><b>${esc(entry.label)}</b><span class="faint">${esc(entry.summary)}</span></header>
        <div class="frame-body">${column(entry.id, entry.id)}</div>
      </section>`).join('')}</div>${extras}`
  } else {
    app.innerHTML = `<div class="shell" style="${width}">
      <aside class="nav-shell sidebar-layout ${phone.matches && state.main === 'board' ? 'phone-hidden' : ''}">${rail()}${column(state.variant, 'single')}</aside>
      <main class="main ${state.main === 'board' ? 'main-board' : ''}">${main()}</main>
    </div>${extras}`
  }
  for (const nav of app.querySelectorAll('.nav-column')) {
    const scroll = nav.querySelector('[data-scroll]')
    if (scroll && scrolls[nav.dataset.frame]) scroll.scrollTop = scrolls[nav.dataset.frame]
  }
  // A chip chosen off-screen (or just created) is brought into the row.
  for (const chips of app.querySelectorAll('.sec-chips')) {
    const chosen = chips.querySelector('[aria-selected=true], .sec-chip-rename')
    if (chosen && (chosen.offsetLeft < chips.scrollLeft || chosen.offsetLeft + chosen.offsetWidth > chips.scrollLeft + chips.clientWidth * 0.85)) chips.scrollLeft = chosen.offsetLeft - 8
  }
  placePopover()
  if (pendingFocus) {
    const target = app.querySelector(`${pendingFocus}[data-frame="${lastFrame}"]`) ?? app.querySelector(pendingFocus)
    pendingFocus = null
    if (target) {
      target.focus()
      if (target.matches('[data-rename]')) target.select()
      else target.setSelectionRange?.(target.value.length, target.value.length)
    }
  }
}

let toastTimer = 0
function toast(text) {
  state.toast = text
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { state.toast = null; render() }, 2800)
}

/* ---------- Mutations, as the server would apply them ---------- */

// Places a session in a section, before or after a row, else first in the section.
function place(sessionId, sectionId, { before, after } = {}) {
  const list = sessionsOf()
  const index = list.findIndex((entry) => entry.id === sessionId)
  if (index === -1) return
  const [session] = list.splice(index, 1)
  session.section = sectionId || null
  let at
  if (before || after) {
    at = list.findIndex((entry) => entry.id === (before ?? after))
    if (after) at += 1
  } else {
    at = list.findIndex((entry) => (entry.section ?? null) === session.section)
  }
  list.splice(at === -1 ? list.length : at, 0, session)
}

function createSection(frame) {
  created += 1
  const used = new Set(sectionsOf().map((section) => section.color))
  const section = { id: `new-${created}`, name: 'Nouveau topic', color: COLORS.find((color) => !used.has(color)) ?? COLORS[created % COLORS.length] }
  // First among sections, right under the loose sessions: where the eye already is.
  sectionsOf().unshift(section)
  state.editing = section.id
  if (state.variant === 'chips' || frame === 'chips') state.chip = section.id
  pendingFocus = '[data-rename]'
  return section
}

function newSession(sectionId) {
  created += 1
  const session = { id: `n${created}`, section: sectionId || null, agent: 'claude', title: 'Nouvelle session', age: 'maintenant' }
  const list = sessionsOf()
  const at = list.findIndex((entry) => (entry.section ?? null) === session.section)
  list.splice(at === -1 ? list.length : at, 0, session)
  state.current[state.scenario] = session.id
  if (sectionId) collapsedSet().delete(sectionId)
}

function commitRename(id, value) {
  if (state.editing !== id) return
  state.editing = null
  const section = sectionById(id)
  if (section && value.trim()) section.name = value.trim()
  render()
}

/* ---------- Events ---------- */

app.addEventListener('click', (event) => {
  const target = event.target.closest('[data-act]')
  lastFrame = event.target.closest('[data-frame]')?.dataset.frame ?? lastFrame
  if (!target) {
    if (state.popover && !event.target.closest('[data-popover]')) { state.popover = null; render() }
    return
  }
  if (target.disabled) return
  const { act } = target.dataset
  const arg = target.dataset.arg ?? ''
  hideTip()
  const anchor = () => { const rect = target.getBoundingClientRect(); return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom } }
  switch (act) {
    case 'set': {
      const [key, value] = arg.split('=')
      state[key] = key === 'width' ? Number(value) : value
      if (key === 'scenario') { state.chip = 'all'; state.editing = null; state.openCard = null; state.boardTopic = 'all' }
      break
    }
    case 'controls': state.controlsOpen = !state.controlsOpen; break
    case 'reset':
      store.sections = clone(seed.sections); store.sessions = clone(seed.sessions); store.cards = clone(seed.cards)
      state.collapsed = { work: new Set(['tooling']), sillage: new Set(['site']) }
      state.current = { work: 'w7', sillage: 's1' }; state.chip = 'all'; state.editing = null
      break
    case 'open': {
      state.main = 'session'
      state.current[state.scenario] = arg
      const session = sessionsOf().find((entry) => entry.id === arg)
      if (session) session.unread = false
      break
    }
    case 'toggle': {
      const set = collapsedSet()
      if (set.has(arg)) set.delete(arg); else set.add(arg)
      break
    }
    case 'chip': state.chip = arg; break
    case 'filter': state.filterOpen = !state.filterOpen; state.filter = ''; if (state.filterOpen) pendingFocus = '[data-filter]'; break
    case 'filter-clear': state.filter = ''; pendingFocus = '[data-filter]'; break
    case 'new-section': createSection(lastFrame); break
    case 'new': newSession(arg); if (state.variant === 'chips' && arg) state.chip = arg; break
    case 'row-menu': {
      const open = state.popover?.kind === 'session' && state.popover.id === arg
      state.popover = open ? null : { kind: 'session', id: arg, page: 'main', anchor: anchor() }
      render()
      return
    }
    case 'sec-menu': {
      const open = state.popover?.kind === 'section' && state.popover.id === arg
      state.popover = open ? null : { kind: 'section', id: arg, anchor: anchor() }
      render()
      return
    }
    case 'move-page': state.popover.page = 'move'; render(); return
    case 'move-back': state.popover.page = 'main'; render(); return
    case 'move-to': {
      const session = sessionsOf().find((entry) => entry.id === state.popover.id)
      if (session && (session.section ?? '') !== arg) {
        place(session.id, arg)
        if (arg) collapsedSet().delete(arg)
        toast(`Déplacée dans ${arg ? sectionById(arg).name : 'Sans topic'}`)
      }
      break
    }
    case 'move-new': {
      const id = state.popover.id
      const section = createSection(lastFrame)
      place(id, section.id)
      break
    }
    case 'rename': state.editing = arg; pendingFocus = '[data-rename]'; break
    case 'move-sec': {
      const [id, step] = arg.split('|')
      const list = sectionsOf()
      const from = list.findIndex((section) => section.id === id)
      const to = from + Number(step)
      if (from !== -1 && to >= 0 && to < list.length) list.splice(to, 0, list.splice(from, 1)[0])
      break
    }
    case 'color': {
      const [id, color] = arg.split('|')
      const section = sectionById(id)
      if (section) section.color = color
      render()
      return
    }
    case 'delete-sec': {
      const section = sectionById(arg)
      const rows = rowsOf(arg)
      for (const session of rows) session.section = null
      for (const card of cardsOf()) if (card.topic === arg) card.topic = null
      if (state.boardTopic === arg) state.boardTopic = 'all'
      store.sections[state.scenario] = sectionsOf().filter((entry) => entry.id !== arg)
      if (state.chip === arg) state.chip = 'all'
      toast(`« ${section.name} » supprimé · ${rows.length ? `${plural(rows.length, 'session remise', 'sessions remises')} sans section` : 'il était vide'}`)
      break
    }
    case 'board':
      state.main = 'board'
      state.boardTopic = arg || 'all'
      if (state.openCard && !matchesTopic(cardByNumber(state.openCard))) state.openCard = null
      break
    case 'nav': state.main = 'session'; break
    case 'board-column': state.boardColumn = arg; break
    case 'board-topic-menu': {
      if (event.target.closest('.tp-filter-clear')) { state.boardTopic = 'all'; break }
      state.popover = state.popover?.kind === 'board-topic' ? null : { kind: 'board-topic', anchor: anchor() }
      render()
      return
    }
    case 'open-card': state.openCard = Number(arg); state.panelTab = 'details'; break
    case 'close-card': state.openCard = null; break
    case 'panel-tab': state.panelTab = arg; break
    case 'card-topic-menu': {
      state.popover = state.popover?.kind === 'card-topic' ? null : { kind: 'card-topic', id: Number(arg), anchor: anchor() }
      render()
      return
    }
    case 'card-topic': {
      const [number, topic] = arg.split('|')
      const card = cardByNumber(number)
      if (card) card.topic = topic || null
      break
    }
    case 'card-topic-new': {
      const card = cardByNumber(arg)
      const section = createSection(lastFrame)
      if (card) card.topic = section.id
      break
    }
    case 'new-card': {
      const numbers = cardsOf().map((card) => card.number)
      const topic = state.boardTopic !== 'all' && state.boardTopic !== 'none' ? state.boardTopic : null
      const card = { number: Math.max(...numbers) + 1, column: arg || 'todo', title: 'Nouvelle carte', topic, tags: [], excerpt: '', sessions: [] }
      cardsOf().unshift(card)
      state.openCard = card.number
      state.panelTab = 'details'
      toast(topic ? `Carte créée dans ${sectionById(topic).name}` : 'Carte créée sans topic')
      break
    }
    case 'launch-menu': {
      const number = Number(arg)
      const open = state.popover?.kind === 'launch' && state.popover.id === number
      state.launchTopic = null
      state.popover = open ? null : { kind: 'launch', id: number, anchor: anchor() }
      render()
      return
    }
    case 'launch': {
      const card = cardByNumber(arg)
      const topic = state.launchTopic ?? card.topic ?? ''
      created += 1
      const session = { id: `n${created}`, section: topic || null, agent: 'claude', title: card.title, status: 'running', age: 'maintenant' }
      const list = sessionsOf()
      const at = list.findIndex((entry) => (entry.section ?? null) === session.section)
      list.splice(at === -1 ? list.length : at, 0, session)
      card.sessions.unshift(session.id)
      if (card.column === 'todo') card.column = 'in_progress'
      if (topic) collapsedSet().delete(topic)
      state.launchTopic = null
      toast(`Session lancée dans ${topic ? sectionById(topic).name : 'Sans topic'}`)
      break
    }
    case 'close': break
    default: return
  }
  state.popover = null
  render()
})

app.addEventListener('dblclick', (event) => {
  const toggle = event.target.closest('.sec-toggle[data-act="toggle"], .sec-chip')
  const id = toggle?.dataset.arg
  if (!id || id === 'all' || id === 'none' || !sectionById(id)) return
  // The first click of the pair toggled the fold: put it back before renaming.
  if (toggle.classList.contains('sec-toggle')) { const set = collapsedSet(); if (set.has(id)) set.delete(id); else set.add(id) }
  lastFrame = event.target.closest('[data-frame]')?.dataset.frame ?? lastFrame
  state.editing = id
  pendingFocus = '[data-rename]'
  render()
})

app.addEventListener('change', (event) => {
  if (event.target.matches('[data-launch-topic]')) state.launchTopic = event.target.value
})
app.addEventListener('input', (event) => {
  if (!event.target.matches('[data-filter]')) return
  state.filter = event.target.value
  lastFrame = event.target.dataset.frame
  pendingFocus = '[data-filter]'
  render()
})
app.addEventListener('keydown', (event) => {
  const input = event.target
  if (input.matches?.('[data-rename]')) {
    if (event.key === 'Enter') commitRename(input.dataset.rename, input.value)
    if (event.key === 'Escape') { state.editing = null; render() }
  } else if (input.matches?.('[data-filter]') && event.key === 'Escape') {
    state.filterOpen = false; state.filter = ''; render()
  }
})
app.addEventListener('focusout', (event) => {
  if (event.target.matches?.('[data-rename]')) commitRename(event.target.dataset.rename, event.target.value)
})
addEventListener('keydown', (event) => { if (event.key === 'Escape' && state.popover) { state.popover = null; render() } })
document.addEventListener('scroll', (event) => {
  hideTip()
  if (state.popover && !event.target.closest?.('[data-popover]')) { state.popover = null; render() }
}, true)

/* ---------- Drag and drop: classes only while dragging, a render on drop ---------- */

let dragged = null
const clearDrop = () => app.querySelectorAll('.drop-before, .drop-after, .drop-into').forEach((element) => element.classList.remove('drop-before', 'drop-after', 'drop-into'))
app.addEventListener('dragstart', (event) => {
  const source = event.target.closest?.('[data-row]')
  if (!source) return
  dragged = source.dataset.row
  event.dataTransfer.effectAllowed = 'move'
  event.dataTransfer.setData('text/plain', dragged)
  hideTip()
  requestAnimationFrame(() => { source.classList.add('is-dragged'); app.classList.add('is-dragging') })
})
function dropTarget(event) {
  const head = event.target.closest?.('[data-drop-head]')
  if (head) return { kind: 'into', element: head, section: head.dataset.dropHead }
  const over = event.target.closest?.('[data-row]')
  if (over && over.dataset.row !== dragged) {
    const rect = over.getBoundingClientRect()
    const list = over.closest('[data-drop-section]')
    const section = list?.dataset.dropSection === '*' ? sessionsOf().find((entry) => entry.id === over.dataset.row)?.section ?? '' : list?.dataset.dropSection ?? ''
    return { kind: event.clientY < rect.top + rect.height / 2 ? 'before' : 'after', element: over, section, row: over.dataset.row }
  }
  return null
}
app.addEventListener('dragover', (event) => {
  if (!dragged) return
  const target = dropTarget(event)
  clearDrop()
  if (!target) return
  event.preventDefault()
  event.dataTransfer.dropEffect = 'move'
  target.element.classList.add(target.kind === 'into' ? 'drop-into' : `drop-${target.kind}`)
})
app.addEventListener('drop', (event) => {
  if (!dragged) return
  const target = dropTarget(event)
  event.preventDefault()
  if (target) {
    const session = sessionsOf().find((entry) => entry.id === dragged)
    const moved = (session.section ?? '') !== target.section
    if (target.kind === 'into') place(dragged, target.section)
    else place(dragged, target.section, { [target.kind]: target.row })
    if (moved) toast(`Déplacée dans ${target.section ? sectionById(target.section).name : 'Sans topic'}`)
  }
  dragged = null
  app.classList.remove('is-dragging')
  render()
})
app.addEventListener('dragend', () => {
  if (!dragged) return
  dragged = null
  clearDrop()
  app.classList.remove('is-dragging')
  app.querySelectorAll('.is-dragged').forEach((element) => element.classList.remove('is-dragged'))
})

/* ---------- Tooltips: one floating element, placed outside every scroll container ---------- */

let tipTimer = 0
function hideTip() { clearTimeout(tipTimer); tip.hidden = true }
function showTip(target) {
  const [label, detail] = target.dataset.tip.split('|')
  tip.innerHTML = `<strong>${esc(label)}</strong>${detail ? `<span>${esc(detail)}</span>` : ''}`
  tip.hidden = false
  const rect = target.getBoundingClientRect()
  const box = tip.getBoundingClientRect()
  const side = target.dataset.tipSide
  const vertical = side === 'bottom' || side === 'top'
  const left = vertical ? rect.left + rect.width / 2 - box.width / 2 : rect.right + 8
  const top = side === 'bottom' ? rect.bottom + 6 : side === 'top' ? rect.top - box.height - 6 : rect.top + rect.height / 2 - box.height / 2
  tip.style.left = `${Math.max(6, Math.min(left, innerWidth - box.width - 6))}px`
  tip.style.top = `${Math.max(6, Math.min(top, innerHeight - box.height - 6))}px`
}
function armTip(event) {
  const target = event.target.closest?.('[data-tip]')
  if (!target || hoverless.matches || dragged) return
  clearTimeout(tipTimer)
  tipTimer = setTimeout(() => showTip(target), event.type === 'focusin' ? 0 : 150)
}
document.addEventListener('mouseover', armTip)
document.addEventListener('focusin', (event) => { if (event.target.matches?.(':focus-visible')) armTip(event) })
document.addEventListener('mouseout', (event) => { if (event.target.closest?.('[data-tip]')) hideTip() })
document.addEventListener('focusout', hideTip)

phone.addEventListener('change', render)
addEventListener('resize', () => { if (state.popover) { state.popover = null; render() } })
render()
