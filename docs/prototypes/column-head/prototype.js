import { icons } from './icons.js'
import { marks } from './marks.js'
import { projects, railProjects, sessions } from './data.js'

const app = document.getElementById('app')
const tip = document.getElementById('tip')
const phone = matchMedia('(max-width: 760px)')
const hoverless = matchMedia('(hover: none), (pointer: coarse)')

// Each variant is a complete head: identity row plus the project's views. The session list below
// stays the app's, so the comparison isolates the head.
const VARIANTS = [
  { id: 'current', label: 'Actuel', summary: 'Ce qui est en ligne aujourd’hui (main).' },
  { id: 'a', label: 'A · Un chiffre par ligne', summary: 'Trois lignes, un seul chiffre chacune. Réglages passe en icône dans l’en-tête.' },
  { id: 'b', label: 'B · Barre de vues', summary: 'Les quatre vues sur une seule rangée d’icônes chiffrées, noms en infobulle. Rend le plus de hauteur aux sessions.' },
  { id: 'c', label: 'C · Fiche projet', summary: 'Identité du projet (dossier, état) et quatre tuiles lisibles d’un coup d’œil.' },
]

const state = {
  // Study controls, not part of the proposal.
  variant: 'a', compare: false, scenario: 'busy', theme: 'dark', width: 264, controlsOpen: !phone.matches,
  view: { type: 'session', id: 's1' },
  popover: null,
}

const esc = (value) => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
const icon = (name, size = 16, cls = '') => `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`
const agentIcon = (agent, size = 16) => `<svg width="${size}" height="${size}" viewBox="${marks[agent].viewBox}" fill="${marks[agent].fill}" fill-rule="evenodd" aria-hidden="true">${marks[agent].body}</svg>`
const logo = (size, cls = 'logo') => `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 100 100" fill="currentColor" aria-hidden="true">${marks.logo}</svg>`
const tipAttr = (label, detail = '', side = 'right') => `data-tip="${esc(label)}|${esc(detail)}" data-tip-side="${side}"`
const initials = (name) => name.split(/\s+/).slice(0, 2).map((word) => word[0]).join('').toUpperCase()

const project = () => projects[state.scenario]
const ownSessions = () => sessions[state.scenario]

/* ---------- Project figures, from the data ProjectColumn already reads ---------- */

const ACTIVE = new Set(['dirty', 'unmerged', 'untouched'])
function figures(p) {
  const review = p.board.review ?? 0
  const open = (p.board.todo ?? 0) + (p.board.in_progress ?? 0) + review
  const active = p.trees.filter((tree) => ACTIVE.has(tree)).length
  return { review, open, todo: p.board.todo ?? 0, active, done: p.trees.length - active, trees: p.trees.length }
}
const TREE_LABELS = { dirty: 'non commité', unmerged: 'à fusionner', merged: 'fusionné', leftovers: 'fichiers restants', untouched: 'vierge', missing: 'introuvable' }
const TREE_PLURALS = { dirty: 'non commités', unmerged: 'à fusionner', merged: 'fusionnés', leftovers: 'fichiers restants', untouched: 'vierges', missing: 'introuvables' }
function treeBreakdown(p) {
  const counts = {}
  for (const tree of p.trees) counts[tree] = (counts[tree] ?? 0) + 1
  return Object.entries(counts).map(([tree, count]) => `${count} ${count > 1 ? TREE_PLURALS[tree] : TREE_LABELS[tree]}`).join(' · ')
}
const boardDetail = (f) => (f.open ? `${f.open} ouvertes : ${f.todo} à faire · ${f.review} à relire` : 'Aucune carte ouverte')
const treesDetail = (f) => `${f.active} en cours · ${f.done} terminé${f.done > 1 ? 's' : ''}`
const automationsDetail = (p) => (p.automations ? `${p.automations} tâche${p.automations > 1 ? 's' : ''} · prochaine à ${p.nextRun}` : 'Aucune tâche planifiée')
const visibilityText = (p) => (p.visibility === 'shared' ? `Partagé · ${p.members}` : 'Privé')

/* ---------- Marks ---------- */

// The column head today uses ProjectAvatar (a colour dot), the rail uses ProjectMark (initials
// tile): proposals take the rail's mark so the same project looks the same in both places.
function projectAvatar(p, size) {
  if (p.logo) return `<span class="pimg" style="width:${size}px;height:${size}px">${logo(size, 'pimg-logo')}</span>`
  return `<span class="pdot" style="width:${size}px;height:${size}px"><span style="background:${p.color}"></span></span>`
}
function projectMark(p, size) {
  if (p.logo) return `<span class="pimg" style="width:${size}px;height:${size}px">${logo(size, 'pimg-logo')}</span>`
  return `<span class="nav-project-mark" style="--mark:${p.color};--mark-size:${size}px">${esc(initials(p.name))}</span>`
}

/* ---------- Shared pieces ---------- */

const isView = (type) => state.view.type === type
const fold = () => (phone.matches
  ? `<button type="button" class="ibtn ibtn-md" aria-label="Fermer la navigation">${icon('x', 18)}</button>`
  : `<button type="button" class="ibtn" aria-label="Replier la colonne" ${tipAttr('Replier la colonne', '', 'bottom')}>${icon('panel-left-close', 17)}</button>`)
const menuButton = (frame, p) => `<button type="button" class="ibtn" data-act="menu" data-arg="${frame}" aria-haspopup="menu" aria-expanded="${state.popover === frame}" aria-label="Actions du projet ${esc(p.name)}" ${tipAttr('Actions du projet', '', 'bottom')}>${icon('ellipsis', 16)}</button>`
const settingsButton = () => `<button type="button" class="ibtn ${isView('settings') ? 'is-on' : ''}" data-act="view" data-arg="settings" aria-label="Réglages du projet" ${tipAttr('Réglages du projet', '', 'bottom')}>${icon('settings', 15)}</button>`
const nameFlags = (p) => `${p.terminals ? `<span class="flag-terminal" ${tipAttr('Un terminal tourne dans ce projet', '', 'bottom')}>${icon('square-terminal', 12)}</span>` : ''}${p.visibility === 'shared' ? `<span class="faint" ${tipAttr('Projet partagé', `${p.members} membres`, 'bottom')}>${icon('users', 12)}</span>` : ''}`

function head({ lead, title, actions, frame, p, cls = '' }) {
  return `<div class="nav-column-head ${cls}">${lead}<h2>${title}</h2><span class="nav-column-actions">${actions}${menuButton(frame, p)}${fold()}</span></div>${state.popover === frame ? projectMenu() : ''}`
}

function projectMenu() {
  const item = (glyph, label, act = 'close') => `<button type="button" role="menuitem" data-act="${act}">${icon(glyph, 14)}${label}</button>`
  return `<div class="popover menu project-menu" role="menu">
    ${item('text-cursor', 'Renommer')}${item('image', 'Image du projet')}${item('sliders-horizontal', 'Réglages du projet', 'settings')}
    <span class="menu-sep"></span>${item('minus', 'Retirer du rail')}${item('refresh-cw', 'Actualiser')}
  </div>`
}

/* ---------- The four heads ---------- */

function headCurrent(frame, p, f) {
  const link = (type, glyph, label, trail) => `<li><button type="button" class="sidebar-project-link ${isView(type) ? 'sidebar-current' : ''}" data-act="view" data-arg="${type}">${icon(glyph, 14)}<span class="flex-1">${label}</span>${trail}</button></li>`
  const board = f.open ? `<span class="trail-words">${f.open} ouvertes${f.review ? ` · <span class="caution">${f.review} à relire</span>` : ''}</span>` : '<span></span>'
  const trees = `<span class="trail-words">${f.active ? `${f.active} en cours` : ''}${f.active && f.done ? ' · ' : ''}${f.done ? `<span class="caution">${f.done} terminés</span>` : ''}</span>`
  return `${head({
    frame, p,
    lead: `<button type="button" class="nav-column-mark" data-act="view" data-arg="settings" aria-label="Réglages du projet" ${tipAttr('Réglages du projet', '', 'bottom')}>${projectAvatar(p, 20)}</button>`,
    title: `<span class="head-name">${esc(p.name)}</span>${nameFlags(p)}`,
    actions: '',
  })}
  <ul class="sidebar-project-links">
    ${link('board', 'square-kanban', 'Board', board)}
    ${f.trees ? link('worktrees', 'folder-git-2', 'Worktrees', trees) : ''}
    ${link('automations', 'calendar-clock', 'Automatisations', `<span>${p.automations}</span>`)}
    ${link('settings', 'sliders-horizontal', 'Réglages', '<span></span>')}
  </ul>`
}

function headA(frame, p, f) {
  // One figure per line: the one asking for something, otherwise the plain total. The rest of the
  // breakdown lives in the line's tooltip.
  const line = (type, glyph, label, figure, detail) => `<li><button type="button" class="sidebar-project-link line-a ${isView(type) ? 'sidebar-current' : ''}" data-act="view" data-arg="${type}" ${tipAttr(label, detail)}>${icon(glyph, 14)}<span class="flex-1">${label}</span>${figure}</button></li>`
  const board = f.review ? `<span class="fig caution"><b>${f.review}</b> à relire</span>` : f.open ? `<span class="fig"><b>${f.open}</b> ouvertes</span>` : '<span></span>'
  const trees = f.done ? `<span class="fig positive">${icon('check', 12)}<b>${f.done}</b> terminés</span>` : `<span class="fig"><b>${f.active}</b> en cours</span>`
  const automations = p.automations ? `<span class="fig"><b>${p.automations}</b></span>` : '<span></span>'
  return `${head({
    frame, p,
    lead: projectMark(p, 22),
    title: `<span class="head-name">${esc(p.name)}</span>${nameFlags(p)}`,
    actions: settingsButton(),
  })}
  <ul class="sidebar-project-links links-a">
    ${line('board', 'square-kanban', 'Board', board, boardDetail(f))}
    ${f.trees ? line('worktrees', 'folder-git-2', 'Worktrees', trees, treesDetail(f)) : ''}
    ${line('automations', 'calendar-clock', 'Automatisations', automations, automationsDetail(p))}
  </ul>`
}

function headB(frame, p, f) {
  const cell = (type, glyph, label, figure, detail) => `<button type="button" class="vb-cell" data-act="view" data-arg="${type}" ${isView(type) ? 'aria-current="page"' : ''} aria-label="${esc(label)}" ${tipAttr(label, detail, 'bottom')}>${icon(glyph, 15)}<span class="vb-label">${label}</span>${figure}</button>`
  const board = f.review ? `<span class="vb-fig caution">${f.review}</span>` : f.open ? `<span class="vb-fig">${f.open}</span>` : ''
  const trees = f.done ? `<span class="vb-fig positive">${f.done}</span>` : `<span class="vb-fig">${f.active}</span>`
  const cells = [
    cell('board', 'square-kanban', 'Board', board, boardDetail(f)),
    f.trees ? cell('worktrees', 'folder-git-2', 'Worktrees', trees, treesDetail(f)) : '',
    cell('automations', 'calendar-clock', 'Automatisations', p.automations ? `<span class="vb-fig">${p.automations}</span>` : '', automationsDetail(p)),
    cell('settings', 'settings', 'Réglages', '', 'Réglages du projet'),
  ].filter(Boolean)
  return `${head({
    frame, p,
    lead: projectMark(p, 22),
    title: `<span class="head-name">${esc(p.name)}</span>${nameFlags(p)}`,
    actions: '',
  })}
  <div class="vbar" style="--cells:${cells.length}">${cells.join('')}</div>`
}

function headC(frame, p, f) {
  const tile = (type, glyph, label, body, detail) => `<button type="button" class="tile-c" data-act="view" data-arg="${type}" ${isView(type) ? 'aria-current="page"' : ''} ${tipAttr(label, detail)}><span class="tile-top">${icon(glyph, 13)}${label}</span><span class="tile-body">${body}</span></button>`
  const board = f.review ? `<b class="caution">${f.review}</b><span>à relire</span>` : f.open ? `<b>${f.open}</b><span>ouvertes</span>` : '<span>Rien d’ouvert</span>'
  // One square per tree, in the state colours of the conversation's worktree bar.
  const shown = p.trees.slice(0, 9)
  const trees = f.trees ? `<span class="tree-marks">${shown.map((tree) => `<i class="tm tm-${tree}"></i>`).join('')}${p.trees.length > shown.length ? `<span>+${p.trees.length - shown.length}</span>` : ''}</span>` : '<span>Aucun</span>'
  const automations = p.automations ? `<b>${p.automations}</b><span>· ${p.nextRun}</span>` : '<span>Aucune</span>'
  const settings = `<span class="tile-text">${p.visibility === 'shared' ? icon('users', 12) : ''}${visibilityText(p)}</span>`
  return `${head({
    frame, p, cls: 'head-c',
    lead: projectMark(p, 30),
    title: `<span class="head-c-text"><span class="head-name">${esc(p.name)}</span><span class="head-meta" ${tipAttr('Dossier du projet', p.path, 'bottom')}>${icon('folder', 11)}<span>${esc(p.path)}</span>${p.terminals ? `<span class="flag-terminal">${icon('square-terminal', 11)}</span>` : ''}</span></span>`,
    actions: '',
  })}
  <div class="tiles-c">
    ${tile('board', 'square-kanban', 'Board', board, boardDetail(f))}
    ${tile('worktrees', 'folder-git-2', 'Worktrees', trees, f.trees ? `${treesDetail(f)} — ${treeBreakdown(p)}` : 'Aucun worktree en plus du dossier principal')}
    ${tile('automations', 'calendar-clock', 'Automatisations', automations, automationsDetail(p))}
    ${tile('settings', 'settings', 'Réglages', settings, 'Réglages du projet')}
  </div>`
}

const HEADS = { current: headCurrent, a: headA, b: headB, c: headC }

/* ---------- Session list: the app's rows, unchanged ---------- */

const GIT = {
  merged: { glyph: 'check', label: 'Fusionné' },
  dirty: { glyph: 'pencil', label: 'Non commité' },
  unmerged: { glyph: 'git-pull-request-arrow', label: 'À fusionner' },
  leftovers: { glyph: 'file-check', label: 'Fusionné, fichiers restants' },
  missing: { glyph: 'triangle-alert', label: 'Introuvable' },
}
function sessionRow(session) {
  const git = session.git ? GIT[session.git] : null
  const signal = session.status === 'awaiting' ? `<span class="signal signal-awaiting">${icon('message-circle-question-mark', 13)}</span>` : session.status === 'running' ? '<span class="signal signal-running"></span>' : ''
  const current = isView('session') && state.view.id === session.id
  return `<li class="sidebar-session ${current ? 'sidebar-current' : ''} ${session.unread && !current ? 'sidebar-unread' : ''}">
    <button type="button" class="sidebar-session-link" data-act="session" data-arg="${session.id}">
      ${agentIcon(session.agent)}
      <span class="sidebar-session-title">${esc(session.title)}</span>
      ${session.card ? `<span class="sidebar-session-card">#${session.card}</span>` : ''}
      ${session.favorite ? icon('star', 10, 'faint') : ''}
      <span class="sidebar-session-signals">${signal}</span>
    </button>
    <span class="sidebar-session-actions"><time class="sidebar-session-age">${esc(session.age)}</time><button type="button" class="sidebar-session-menu" aria-label="Actions de la session">${icon('ellipsis', 15)}</button></span>
    <span class="git-mark git-${session.git ?? 'none'}" ${git ? tipAttr(git.label, session.branch, 'right') : ''}>${git ? icon(git.glyph, 15) : ''}</span>
  </li>`
}

function column(variant, frame) {
  const p = project()
  const f = figures(p)
  const own = ownSessions()
  return `<nav class="nav-column" data-variant="${variant}" data-frame="${frame}" aria-label="Navigation du projet">
    <div class="head-zone">${HEADS[variant](frame, p, f)}</div>
    <div class="sidebar-sessions-heading"><span>Sessions<span class="nav-count">${own.length}</span></span>
      <button type="button" class="ibtn" aria-label="Filtrer les sessions" ${tipAttr('Filtrer les sessions', '', 'bottom')}>${icon('search', 14)}</button>
      <button type="button" class="sidebar-add-session" aria-label="Nouvelle session" ${tipAttr('Nouvelle session', '', 'bottom')}>${icon('plus', 16)}</button>
    </div>
    <div class="nav-column-scroll" data-scroll><ul class="session-list">${own.map(sessionRow).join('')}</ul></div>
    <div class="sidebar-archives"><button type="button">${icon('archive', 14)}<span>Archivées (${p.archived})</span>${icon('chevron-right', 12, 'push')}</button></div>
  </nav>`
}

/* ---------- Rail and main area: context only ---------- */

function rail() {
  const entry = (glyph, label, extra = '') => `<button type="button" class="nav-rail-item" aria-label="${label}" ${tipAttr(label)}>${icon(glyph, 18)}${extra}</button>`
  const current = project().id
  const shown = railProjects.some((item) => item.id === current) ? railProjects : [project(), ...railProjects]
  return `<div class="nav-rail">
    <span class="nav-rail-brand">${logo(22)}</span>
    ${entry('search', 'Rechercher')}
    ${entry('activity', 'Activité', '<span class="nav-rail-badge">2</span>')}
    ${entry('layout-grid', 'Mur')}
    ${entry('message-square', 'Discussions')}
    ${entry('flask-conical', 'Benchmarks')}
    <span class="nav-rail-rule"></span>
    <div class="nav-rail-projects">
      ${shown.map((item) => `<button type="button" class="nav-rail-item" ${item.id === current ? 'aria-current="page"' : ''} aria-label="${esc(item.name)}" ${tipAttr(item.name)}>${projectMark(item, 30)}${item.dot && state.scenario === 'busy' ? `<span class="nav-rail-dot nav-tone-${item.dot}"></span>` : ''}</button>`).join('')}
      <button type="button" class="nav-rail-item" aria-label="Ajouter un projet au rail"><span class="nav-rail-add">${icon('plus', 14)}</span></button>
    </div>
    <div class="sidebar-utilities">
      ${entry('server', 'Services')}
      ${entry('settings', 'Réglages')}
      <button type="button" class="nav-rail-item" aria-label="Compte"><span class="sidebar-account-avatar">M</span></button>
    </div>
  </div>`
}

const VIEW_TITLES = { board: 'Board', worktrees: 'Worktrees', automations: 'Automatisations', settings: 'Réglages du projet' }
function main() {
  const p = project()
  const session = ownSessions().find((item) => item.id === state.view.id)
  const title = isView('session') ? session?.title ?? '' : VIEW_TITLES[state.view.type]
  const lines = (count) => `<div class="skeleton">${Array.from({ length: count }, (_, index) => `<span style="width:${[92, 78, 85, 60, 88, 70][index % 6]}%"></span>`).join('')}</div>`
  return `<div class="main-head"><span class="crumb">${projectMark(p, 16)}${esc(p.name)}</span><span class="faint">/</span><h1>${esc(title)}</h1></div>
    <div class="page"><div class="page-inner">${isView('session') ? `${lines(3)}<div class="tool">${icon('search', 13)} Lecture de ProjectColumn.tsx</div>${lines(5)}` : lines(8)}</div></div>`
}

/* ---------- Study controls: a workshop tool, never app chrome ---------- */

function controls() {
  const group = (label, key, options) => `<div class="control"><span>${label}</span><div class="segmented" role="group" aria-label="${label}">${options.map(([value, text]) => `<button type="button" data-act="set" data-arg="${key}=${value}" aria-pressed="${String(state[key]) === value}">${text}</button>`).join('')}</div></div>`
  const variant = VARIANTS.find((item) => item.id === state.variant)
  return `<aside class="controls ${state.controlsOpen ? '' : 'is-closed'}" aria-label="Réglages de la maquette">
    <button type="button" class="controls-toggle" data-act="controls" aria-expanded="${state.controlsOpen}">${icon('sliders-horizontal', 14)}Maquette<span class="faint" data-metric></span></button>
    ${state.controlsOpen ? `<div class="controls-body">
      ${group('Variante', 'variant', VARIANTS.map((item) => [item.id, item.id === 'current' ? 'Actuel' : item.id.toUpperCase()]))}
      ${state.compare ? '' : `<p class="controls-note"><b>${esc(variant.label)}</b><br>${esc(variant.summary)}</p>`}
      ${phone.matches ? '' : group('Affichage', 'compare', [['false', 'Seule'], ['true', 'Comparer']])}
      ${group('Projet', 'scenario', [['busy', 'Chargé'], ['calm', 'Calme']])}
      ${phone.matches ? '' : group('Colonne', 'width', [['220', '220'], ['264', '264'], ['340', '340']])}
      ${group('Thème', 'theme', [['dark', 'Sombre'], ['light', 'Clair']])}
    </div>` : ''}
  </aside>`
}

/* ---------- Render ---------- */

function render() {
  document.documentElement.dataset.theme = state.theme
  const compare = state.compare && !phone.matches
  if (compare) {
    app.innerHTML = `<div class="compare">${VARIANTS.map((item) => `<section class="frame" style="--sidebar-desktop-width:${state.width}px">
        <header class="frame-label"><b>${esc(item.label)}</b><span class="faint" data-frame-metric="${item.id}"></span></header>
        <div class="frame-body">${column(item.id, item.id)}</div>
      </section>`).join('')}</div>${controls()}`
  } else {
    app.innerHTML = `<div class="shell" style="--sidebar-desktop-width:${state.width}px">
      <aside class="nav-shell sidebar-layout">${rail()}${column(state.variant, 'single')}</aside>
      <main class="main">${main()}</main>
    </div>${controls()}`
  }
  measure()
}

// Rows fully readable without scrolling, and the head's own height: the two costs being traded.
function metricsOf(frame) {
  const nav = app.querySelector(`.nav-column[data-frame="${frame}"]`)
  if (!nav) return null
  const scroll = nav.querySelector('[data-scroll]').getBoundingClientRect()
  const rows = [...nav.querySelectorAll('.sidebar-session')].filter((row) => row.getBoundingClientRect().bottom <= scroll.bottom + 0.5).length
  const headHeight = Math.round(nav.querySelector('.head-zone').getBoundingClientRect().height)
  return { rows, headHeight }
}
function measure() {
  if (state.compare && !phone.matches) {
    for (const item of VARIANTS) {
      const metrics = metricsOf(item.id)
      const slot = app.querySelector(`[data-frame-metric="${item.id}"]`)
      if (metrics && slot) slot.textContent = `en-tête ${metrics.headHeight} px · ${metrics.rows} sessions visibles`
    }
    const slot = app.querySelector('[data-metric]')
    if (slot) slot.textContent = ''
    return
  }
  const metrics = metricsOf('single')
  const slot = app.querySelector('[data-metric]')
  if (metrics && slot) slot.textContent = `${metrics.headHeight} px · ${metrics.rows} sessions`
}

app.addEventListener('click', (event) => {
  const target = event.target.closest('[data-act]')
  if (!target) {
    if (state.popover && !event.target.closest('.popover')) { state.popover = null; render() }
    return
  }
  const { act, arg } = target.dataset
  hideTip()
  if (act === 'set') {
    const [key, value] = arg.split('=')
    state[key] = key === 'width' ? Number(value) : key === 'compare' ? value === 'true' : value
    if (key === 'scenario') state.view = { type: 'session', id: ownSessions()[0].id }
    state.popover = null
  } else if (act === 'view') {
    state.view = { type: arg }
    state.popover = null
  } else if (act === 'session') {
    state.view = { type: 'session', id: arg }
  } else if (act === 'menu') {
    state.popover = state.popover === arg ? null : arg
  } else if (act === 'settings') {
    state.view = { type: 'settings' }
    state.popover = null
  } else if (act === 'close') {
    state.popover = null
  } else if (act === 'controls') {
    state.controlsOpen = !state.controlsOpen
  }
  render()
})
addEventListener('keydown', (event) => { if (event.key === 'Escape' && state.popover) { state.popover = null; render() } })

/* ---------- Tooltips: one floating element, placed outside every scroll container ---------- */

let tipTimer = 0
function hideTip() { clearTimeout(tipTimer); tip.hidden = true }
function showTip(target) {
  const [label, detail] = target.dataset.tip.split('|')
  tip.innerHTML = `<strong>${esc(label)}</strong>${detail ? `<span>${esc(detail)}</span>` : ''}`
  tip.hidden = false
  const rect = target.getBoundingClientRect()
  const box = tip.getBoundingClientRect()
  const below = target.dataset.tipSide === 'bottom'
  const left = below ? rect.left + rect.width / 2 - box.width / 2 : rect.right + 8
  const top = below ? rect.bottom + 6 : rect.top + rect.height / 2 - box.height / 2
  tip.style.left = `${Math.max(6, Math.min(left, innerWidth - box.width - 6))}px`
  tip.style.top = `${Math.max(6, Math.min(top, innerHeight - box.height - 6))}px`
}
function armTip(event) {
  const target = event.target.closest?.('[data-tip]')
  if (!target || hoverless.matches) return
  clearTimeout(tipTimer)
  tipTimer = setTimeout(() => showTip(target), event.type === 'focusin' ? 0 : 120)
}
document.addEventListener('mouseover', armTip)
document.addEventListener('focusin', (event) => { if (event.target.matches?.(':focus-visible')) armTip(event) })
document.addEventListener('mouseout', (event) => { if (event.target.closest?.('[data-tip]')) hideTip() })
document.addEventListener('focusout', hideTip)
document.addEventListener('scroll', hideTip, true)

addEventListener('resize', measure)
phone.addEventListener('change', render)
render()
