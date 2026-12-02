import { icons } from './icons.js'
import { marks } from './marks.js'
import { projects, railProjects, sessions } from './data.js'

const app = document.getElementById('app')
const tip = document.getElementById('tip')
const phone = matchMedia('(max-width: 760px)')
const hoverless = matchMedia('(hover: none), (pointer: coarse)')

// Each variant renders everything above and below the session rows: identity, the project's views,
// the sessions heading and the column's foot. The rows themselves stay the app's, so the
// comparison isolates what surrounds them. The first study's A and C live in git history.
const VARIANTS = [
  { id: 'old', short: 'Avant', label: 'Avant · Quatre lignes', summary: 'Les lignes d’avant le 1er décembre, pour mémoire.' },
  { id: 'b', short: 'B', label: 'En ligne · Barre de vues (B)', summary: 'Ce qui tourne aujourd’hui : icônes chiffrées, noms en infobulle.' },
  { id: 'labelled', short: '1', label: '1 · Barre libellée', summary: 'La barre en ligne, avec le nom sous chaque icône : plus rien à deviner.' },
  { id: 'text', short: '2', label: '2 · Liens en texte', summary: 'Les vues en mots, le chiffre en exposant, comme des onglets de texte. Passe sur deux lignes si la colonne est étroite.' },
  { id: 'gauges', short: '3', label: '3 · Mini-jauges', summary: 'Trois lignes où un petit dessin remplace la phrase : colonnes du board, un carré par worktree, un point par automatisation. Réglages en icône.' },
  { id: 'fold', short: '4', label: '4 · Bloc repliable', summary: 'Les lignes complètes, repliables d’un clic sur le chevron. Repliées, seuls les chiffres à traiter restent à côté du nom.' },
  { id: 'menu', short: '5', label: '5 · Menu sur le nom', summary: 'Les vues passent dans le menu du nom du projet ; seuls les chiffres à traiter restent visibles. L’en-tête tient sur une ligne.' },
  { id: 'sessions', short: '6', label: '6 · Sessions dans la barre', summary: 'Sessions devient la première case de la barre : la ligne « Sessions » disparaît, recherche et + montent dans l’en-tête.' },
  { id: 'search', short: '7', label: '7 · Recherche d’abord', summary: 'La barre en ligne, puis un champ de filtre toujours visible à la place de la ligne « Sessions ».' },
  { id: 'action', short: '8', label: '8 · Nouvelle session d’abord', summary: 'Un bouton Nouvelle session en tête, la barre dessous, plus de ligne « Sessions ».' },
  { id: 'bottom', short: '9', label: '9 · Barre en bas', summary: 'L’en-tête ne garde que le projet ; les vues et les archives passent dans une barre au pied de la colonne.' },
  { id: 'banner', short: '10', label: '10 · Bannière', summary: 'Le projet en bannière à sa couleur, nom et dossier en grand, la barre posée dessous.' },
]

// Gradients for variant 10. They take the theme's accent hue, never the project's colour, held at a
// fixed dark lightness (light in the light theme) so the banner tints the column instead of
// lightening it; "Avant" keeps the first try's recipe.
const BANNERS = [
  { id: 'before', label: 'Avant', summary: 'La recette d’hier : la couleur mêlée au fond, qui éclaircit.' },
  { id: 'deep', label: 'Profond', summary: 'La teinte du thème, assombrie, qui s’efface vers le bas.' },
  { id: 'halo', label: 'Halo', summary: 'Une lueur sombre qui part du logo et s’éteint vers la droite et le bas.' },
  { id: 'diagonal', label: 'Diagonale', summary: 'Du coin du logo vers le bas à droite.' },
  { id: 'ink', label: 'Encre', summary: 'Plus dense et plus saturé, tenu sur presque toute la hauteur.' },
  { id: 'rule', label: 'Voile + filet', summary: 'Un voile léger, et un filet à la teinte du thème pour finir la bannière.' },
  { id: 'duo', label: 'Deux teintes', summary: 'La teinte du thème glisse vers sa voisine sur le cercle des couleurs.' },
]
// Theme hues to try, as Appearance sets them: yours first, then the default and a few others.
const HUES = [['266', 'Ta teinte (266°)'], ['318', 'Défaut (318°)'], ['200', 'Bleu-vert'], ['150', 'Vert'], ['45', 'Orange'], ['5', 'Rouge']]

const state = {
  // Study controls, not part of the proposal.
  variant: 'banner', compare: 'none', banner: 'deep', intensity: 'medium', hue: '266', scenario: 'busy', theme: 'dark', width: 264, controlsOpen: !phone.matches,
  view: { type: 'session', id: 's1' },
  popover: null,
  // Variant 4's own state, remembered per user in a real build.
  folded: true,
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
  return { review, open, todo: p.board.todo ?? 0, progress: p.board.in_progress ?? 0, active, done: p.trees.length - active, trees: p.trees.length }
}
const TREE_LABELS = { dirty: 'non commité', unmerged: 'à fusionner', merged: 'fusionné', leftovers: 'fichiers restants', untouched: 'vierge', missing: 'introuvable' }
const TREE_PLURALS = { dirty: 'non commités', unmerged: 'à fusionner', merged: 'fusionnés', leftovers: 'fichiers restants', untouched: 'vierges', missing: 'introuvables' }
function treeBreakdown(p) {
  const counts = {}
  for (const tree of p.trees) counts[tree] = (counts[tree] ?? 0) + 1
  return Object.entries(counts).map(([tree, count]) => `${count} ${count > 1 ? TREE_PLURALS[tree] : TREE_LABELS[tree]}`).join(' · ')
}
const boardDetail = (f) => (f.open ? `${f.open} ouvertes : ${f.todo} à faire · ${f.progress} en cours · ${f.review} à relire` : 'Aucune carte ouverte')
const treesDetail = (f) => `${f.active} en cours · ${f.done} terminé${f.done > 1 ? 's' : ''}`
const automationsDetail = (p) => (p.automations ? `${p.automations} tâches${p.paused ? ` dont ${p.paused} en pause` : ''} · prochaine à ${p.nextRun}` : 'Aucune tâche planifiée')

// The four views with the one figure worth a glance: what asks for action, else the plain total.
function views(p, f) {
  return [
    { type: 'board', glyph: 'square-kanban', label: 'Board', detail: boardDetail(f),
      figure: f.review ? { n: f.review, tone: 'caution', unit: 'à relire' } : f.open ? { n: f.open, unit: 'ouvertes' } : null },
    f.trees ? { type: 'worktrees', glyph: 'folder-git-2', label: 'Worktrees', detail: `${treesDetail(f)} — ${treeBreakdown(p)}`,
      figure: f.done ? { n: f.done, tone: 'positive', unit: 'terminés' } : { n: f.active, unit: 'en cours' } } : null,
    { type: 'automations', glyph: 'calendar-clock', label: 'Automatisations', detail: automationsDetail(p),
      figure: p.automations ? { n: p.automations, unit: 'tâches' } : null },
    { type: 'settings', glyph: 'sliders-horizontal', label: 'Réglages', detail: 'Réglages du projet', figure: null },
  ].filter(Boolean)
}
// Figures that ask for something: the only ones a folded or one-line head keeps.
const attention = (list) => list.filter((view) => view.figure?.tone)
const tone = (figure) => (figure?.tone ? `data-tone="${figure.tone}"` : '')
const figureHtml = (figure, cls = 'vb-fig') => (figure ? `<span class="${cls}" ${tone(figure)}>${figure.n}</span>` : '')

/* ---------- Marks ---------- */

// Before the view bar the head used ProjectAvatar (a colour dot); the rail and every proposal use
// ProjectMark (initials tile), so a project keeps one face.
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
const current = (type) => (isView(type) ? 'aria-current="page"' : '')
const fold = () => (phone.matches
  ? `<button type="button" class="ibtn ibtn-md" aria-label="Fermer la navigation">${icon('x', 18)}</button>`
  : `<button type="button" class="ibtn" aria-label="Replier la colonne" ${tipAttr('Replier la colonne', '', 'bottom')}>${icon('panel-left-close', 17)}</button>`)
const menuButton = (frame, p) => `<button type="button" class="ibtn" data-act="menu" data-arg="${frame}" aria-haspopup="menu" aria-expanded="${state.popover === frame}" aria-label="Actions du projet ${esc(p.name)}" ${tipAttr('Actions du projet', '', 'bottom')}>${icon('ellipsis', 16)}</button>`
const settingsButton = () => `<button type="button" class="ibtn ${isView('settings') ? 'is-on' : ''}" data-act="view" data-arg="settings" aria-label="Réglages du projet" ${tipAttr('Réglages du projet', '', 'bottom')}>${icon('sliders-horizontal', 15)}</button>`
const searchButton = () => `<button type="button" class="ibtn" aria-label="Filtrer les sessions" ${tipAttr('Filtrer les sessions', '', 'bottom')}>${icon('search', 14)}</button>`
const addButton = () => `<button type="button" class="sidebar-add-session" aria-label="Nouvelle session" ${tipAttr('Nouvelle session', '', 'bottom')}>${icon('plus', 16)}</button>`
const nameFlags = (p) => `${p.terminals ? `<span class="flag-terminal" ${tipAttr('Un terminal tourne dans ce projet', '', 'bottom')}>${icon('square-terminal', 12)}</span>` : ''}${p.visibility === 'shared' ? `<span class="faint" ${tipAttr('Projet partagé', `${p.members} membres`, 'bottom')}>${icon('users', 12)}</span>` : ''}`
const name = (p) => `<span class="head-name">${esc(p.name)}</span>${nameFlags(p)}`

function head({ lead, title, actions = '', frame, p, cls = '', menu = true }) {
  return `<div class="nav-column-head ${cls}">${lead}<h2>${title}</h2><span class="nav-column-actions">${actions}${menu ? menuButton(frame, p) : ''}${fold()}</span></div>${menu && state.popover === frame ? projectMenu() : ''}`
}
const plainHead = (frame, p, extra = {}) => head({ frame, p, lead: projectMark(p, 22), title: name(p), ...extra })

function projectMenu() {
  const item = (glyph, label, act = 'close') => `<button type="button" role="menuitem" data-act="${act}">${icon(glyph, 14)}${label}</button>`
  return `<div class="popover menu project-menu" role="menu">
    ${item('text-cursor', 'Renommer')}${item('image', 'Image du projet')}${item('sliders-horizontal', 'Réglages du projet', 'settings')}
    <span class="menu-sep"></span>${item('minus', 'Retirer du rail')}${item('refresh-cw', 'Actualiser')}
  </div>`
}

const sessionsHeading = (own) => `<div class="sidebar-sessions-heading"><span>Sessions<span class="nav-count">${own.length}</span></span>${searchButton()}${addButton()}</div>`
const archives = (p) => `<div class="sidebar-archives"><button type="button">${icon('archive', 14)}<span>Archivées (${p.archived})</span>${icon('chevron-right', 12, 'push')}</button></div>`
// The view bar in line today: icon and figure, names in the tooltip.
const iconBar = (list, { cls = '', side = 'bottom' } = {}) => `<div class="vbar ${cls}" style="--cells:${list.length}">${list.map((view) => `<button type="button" class="vb-cell" data-act="view" data-arg="${view.type}" ${current(view.type)} aria-label="${view.label}" ${tipAttr(view.label, view.detail, side)}>${icon(view.glyph, 15)}${figureHtml(view.figure)}</button>`).join('')}</div>`
const lineLink = (view, trail) => `<li><button type="button" class="sidebar-project-link ${isView(view.type) ? 'sidebar-current' : ''}" data-act="view" data-arg="${view.type}" ${tipAttr(view.label, view.detail)}>${icon(view.glyph, 14)}<span class="flex-1">${view.label}</span>${trail}</button></li>`
// Attention figures as small ghost buttons, for heads that hide the views themselves.
const badges = (list, { glyphs = true } = {}) => attention(list).map((view) => `<button type="button" class="mini-badge" data-act="view" data-arg="${view.type}" ${tone(view.figure)} aria-label="${view.label} : ${view.figure.n} ${view.figure.unit}" ${tipAttr(view.label, view.detail, 'bottom')}>${glyphs ? icon(view.glyph, 12) : ''}${view.figure.n}</button>`).join('')

/* ---------- Variants: { top, heading?, bottom? }; absent parts keep the app's ---------- */

const RENDER = {
  old(frame, p, f) {
    const trail = { board: f.open ? `<span class="trail-words">${f.open} ouvertes${f.review ? ` · <span class="caution">${f.review} à relire</span>` : ''}</span>` : '<span></span>',
      worktrees: `<span class="trail-words">${f.active ? `${f.active} en cours` : ''}${f.active && f.done ? ' · ' : ''}${f.done ? `<span class="caution">${f.done} terminés</span>` : ''}</span>`,
      automations: `<span>${p.automations}</span>`, settings: '<span></span>' }
    return { top: `${head({ frame, p, lead: `<span class="nav-column-mark">${projectAvatar(p, 20)}</span>`, title: name(p) })}
      <ul class="sidebar-project-links">${views(p, f).map((view) => lineLink(view, trail[view.type])).join('')}</ul>` }
  },

  b: (frame, p, f) => ({ top: plainHead(frame, p) + iconBar(views(p, f)) }),

  labelled(frame, p, f) {
    const cells = views(p, f).map((view) => `<button type="button" class="lb-cell" data-act="view" data-arg="${view.type}" ${current(view.type)} ${tipAttr(view.label, view.detail, 'bottom')}>
      <span class="lb-top">${icon(view.glyph, 15)}${figureHtml(view.figure)}</span><span class="lb-label">${view.label}</span></button>`)
    return { top: plainHead(frame, p) + `<div class="lbar">${cells.join('')}</div>` }
  },

  text(frame, p, f) {
    const links = views(p, f).map((view) => `<button type="button" class="tl-link" data-act="view" data-arg="${view.type}" ${current(view.type)} ${tipAttr(view.label, view.detail, 'bottom')}>${view.label}${view.figure ? `<sup ${tone(view.figure)}>${view.figure.n}</sup>` : ''}</button>`)
    return { top: plainHead(frame, p) + `<div class="tlinks">${links.join('')}</div>` }
  },

  gauges(frame, p, f) {
    const list = views(p, f).filter((view) => view.type !== 'settings')
    // Board columns keep their board colours; trees and tasks get one mark each.
    const segments = [['todo', f.todo], ['progress', f.progress], ['review', f.review]].filter(([, count]) => count)
    const trail = {
      board: f.open ? `<span class="gauge"><span class="gauge-bar">${segments.map(([kind, count]) => `<i class="g-${kind}" style="flex:${count}"></i>`).join('')}</span><b ${f.review ? 'data-tone="caution"' : ''}>${f.review || f.open}</b></span>` : '<span></span>',
      worktrees: `<span class="gauge"><span class="tree-marks">${p.trees.slice(0, 9).map((tree) => `<i class="tm tm-${tree}"></i>`).join('')}</span>${p.trees.length > 9 ? `<b>+${p.trees.length - 9}</b>` : ''}</span>`,
      automations: p.automations ? `<span class="gauge"><span class="dots">${Array.from({ length: p.automations }, (_, index) => `<i class="${index < p.automations - p.paused ? 'dot-on' : 'dot-off'}"></i>`).join('')}</span></span>` : '<span></span>',
    }
    return { top: `${plainHead(frame, p, { actions: settingsButton() })}<ul class="sidebar-project-links links-tight">${list.map((view) => lineLink(view, trail[view.type])).join('')}</ul>` }
  },

  fold(frame, p, f) {
    const list = views(p, f)
    const toggle = `<button type="button" class="ibtn ibtn-xs" data-act="fold" aria-expanded="${!state.folded}" aria-label="${state.folded ? 'Déplier les vues' : 'Replier les vues'}" ${tipAttr(state.folded ? 'Déplier les vues' : 'Replier les vues', '', 'bottom')}>${icon(state.folded ? 'chevron-right' : 'chevron-down', 15)}</button>`
    const trail = (view) => (view.figure ? `<span class="trail-words" ${tone(view.figure)}>${view.figure.n} ${view.figure.unit}</span>` : '<span></span>')
    return { top: `${plainHead(frame, p, { title: `${name(p)}${toggle}${state.folded ? `<span class="badges">${badges(list, { glyphs: false })}</span>` : ''}` })}
      ${state.folded ? '' : `<ul class="sidebar-project-links">${list.map((view) => lineLink(view, trail(view))).join('')}</ul>`}` }
  },

  menu(frame, p, f) {
    const list = views(p, f)
    const nameButton = `<button type="button" class="name-btn" data-act="menu" data-arg="${frame}" aria-haspopup="menu" aria-expanded="${state.popover === frame}"><span class="head-name">${esc(p.name)}</span>${icon('chevron-down', 13)}</button>${nameFlags(p)}`
    const item = (view) => `<button type="button" role="menuitem" data-act="view" data-arg="${view.type}">${icon(view.glyph, 14)}<span class="flex-1">${view.label}</span>${view.figure ? `<span class="menu-figure" ${tone(view.figure)}>${view.figure.n} ${view.figure.unit}</span>` : ''}</button>`
    const util = (glyph, label) => `<button type="button" role="menuitem" data-act="close">${icon(glyph, 14)}${label}</button>`
    const menu = state.popover === frame ? `<div class="popover menu name-menu" role="menu">${list.map(item).join('')}<span class="menu-sep"></span>${util('text-cursor', 'Renommer')}${util('image', 'Image du projet')}${util('minus', 'Retirer du rail')}${util('refresh-cw', 'Actualiser')}</div>` : ''
    return { top: `${head({ frame, p, menu: false, lead: projectMark(p, 22), title: nameButton, actions: `<span class="badges">${badges(list)}</span>` })}${menu}` }
  },

  sessions(frame, p, f, own) {
    const list = views(p, f)
    const sessionsCell = `<button type="button" class="vb-cell vb-wide" data-act="session" data-arg="${own[0].id}" ${isView('session') ? 'aria-current="page"' : ''} ${tipAttr('Sessions', `${own.length} sessions suivies`, 'bottom')}>${icon('message-square', 15)}<span class="vb-label-on">Sessions</span><span class="vb-fig">${own.length}</span></button>`
    const cells = list.map((view) => `<button type="button" class="vb-cell" data-act="view" data-arg="${view.type}" ${current(view.type)} aria-label="${view.label}" ${tipAttr(view.label, view.detail, 'bottom')}>${icon(view.glyph, 15)}${figureHtml(view.figure)}</button>`)
    return { top: plainHead(frame, p, { actions: searchButton() + addButton() }) + `<div class="vbar vbar-sessions" style="--cells:${list.length}">${sessionsCell}${cells.join('')}</div>`, heading: '' }
  },

  search(frame, p, f, own) {
    return { top: plainHead(frame, p) + iconBar(views(p, f)),
      heading: `<div class="search-row"><label class="search-field">${icon('search', 14)}<input type="search" placeholder="Filtrer ${own.length} sessions" aria-label="Filtrer les sessions"></label>${addButton()}</div>` }
  },

  action(frame, p, f) {
    return { top: `${plainHead(frame, p)}<div class="action-row"><button type="button" class="new-session" data-act="close">${icon('plus', 15)}<span>Nouvelle session</span></button>${searchButton()}</div>${iconBar(views(p, f))}`, heading: '' }
  },

  bottom(frame, p, f) {
    const list = [...views(p, f).slice(0, -1), { type: 'archives', glyph: 'archive', label: 'Archivées', detail: `${p.archived} sessions archivées`, figure: { n: p.archived } }, views(p, f).at(-1)]
    return { top: plainHead(frame, p), bottom: iconBar(list, { cls: 'vbar-bottom', side: 'top' }) }
  },

  banner(frame, p, f, own, options = {}) {
    return { top: `<div class="banner" data-banner="${options.banner ?? state.banner}" data-intensity="${state.intensity}">
      ${head({ frame, p, cls: 'banner-head', lead: projectMark(p, 34), title: `<span class="banner-text"><span class="banner-name">${name(p)}</span><span class="head-meta">${icon('folder', 11)}<span>${esc(p.path)}</span></span></span>` })}
      ${iconBar(views(p, f), { cls: 'vbar-banner' })}</div>` }
  },
}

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
  const open = isView('session') && state.view.id === session.id
  return `<li class="sidebar-session ${open ? 'sidebar-current' : ''} ${session.unread && !open ? 'sidebar-unread' : ''}">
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

function column(variant, frame, options = {}) {
  const p = project()
  const own = ownSessions()
  const parts = RENDER[variant](frame, p, figures(p), own, options)
  return `<nav class="nav-column" data-variant="${variant}" data-frame="${frame}" aria-label="Navigation du projet">
    <div class="head-zone ${parts.heading === '' ? 'ruled' : ''}">${parts.top}</div>
    ${parts.heading ?? sessionsHeading(own)}
    <div class="nav-column-scroll" data-scroll><ul class="session-list">${own.map(sessionRow).join('')}</ul></div>
    ${parts.bottom ?? archives(p)}
  </nav>`
}

/* ---------- Rail and main area: context only ---------- */

function rail() {
  const entry = (glyph, label, extra = '') => `<button type="button" class="nav-rail-item" aria-label="${label}" ${tipAttr(label)}>${icon(glyph, 18)}${extra}</button>`
  const currentId = project().id
  const shown = railProjects.some((item) => item.id === currentId) ? railProjects : [project(), ...railProjects]
  return `<div class="nav-rail">
    <span class="nav-rail-brand">${logo(22)}</span>
    ${entry('search', 'Rechercher')}
    ${entry('activity', 'Activité', '<span class="nav-rail-badge">2</span>')}
    ${entry('layout-grid', 'Mur')}
    ${entry('message-square', 'Discussions')}
    ${entry('flask-conical', 'Benchmarks')}
    <span class="nav-rail-rule"></span>
    <div class="nav-rail-projects">
      ${shown.map((item) => `<button type="button" class="nav-rail-item" ${item.id === currentId ? 'aria-current="page"' : ''} aria-label="${esc(item.name)}" ${tipAttr(item.name)}>${projectMark(item, 30)}${item.dot && state.scenario === 'busy' ? `<span class="nav-rail-dot nav-tone-${item.dot}"></span>` : ''}</button>`).join('')}
      <button type="button" class="nav-rail-item" aria-label="Ajouter un projet au rail"><span class="nav-rail-add">${icon('plus', 14)}</span></button>
    </div>
    <div class="sidebar-utilities">
      ${entry('server', 'Services')}
      ${entry('settings', 'Réglages')}
      <button type="button" class="nav-rail-item" aria-label="Compte"><span class="sidebar-account-avatar">M</span></button>
    </div>
  </div>`
}

const VIEW_TITLES = { board: 'Board', worktrees: 'Worktrees', automations: 'Automatisations', settings: 'Réglages du projet', archives: 'Archivées' }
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
      ${state.compare !== 'none' ? '' : `<div class="variant-grid" role="group" aria-label="Variante">${VARIANTS.map((item) => `<button type="button" data-act="set" data-arg="variant=${item.id}" aria-pressed="${state.variant === item.id}" title="${esc(item.label)}">${item.short}</button>`).join('')}</div>
      <p class="controls-note"><b>${esc(variant.label)}</b><br>${esc(variant.summary)}</p>`}
      ${state.variant === 'banner' || state.compare === 'banners' ? bannerControls() : ''}
      ${phone.matches ? '' : group('Affichage', 'compare', [['none', 'Une'], ['all', 'Toutes'], ['banners', 'Dégradés']])}
      ${group('Projet', 'scenario', [['busy', 'Chargé'], ['calm', 'Calme']])}
      ${phone.matches ? '' : group('Colonne', 'width', [['220', '220'], ['264', '264'], ['340', '340']])}
      ${group('Thème', 'theme', [['dark', 'Sombre'], ['light', 'Clair']])}
    </div>` : ''}
  </aside>`
}

function bannerControls() {
  const banner = BANNERS.find((item) => item.id === state.banner)
  return `<div class="banner-controls">
    ${state.compare === 'banners' ? '' : `<div class="variant-grid banner-grid" role="group" aria-label="Dégradé">${BANNERS.map((item) => `<button type="button" data-act="set" data-arg="banner=${item.id}" aria-pressed="${state.banner === item.id}">${esc(item.label)}</button>`).join('')}</div>
    <p class="controls-note"><b>Dégradé · ${esc(banner.label)}</b><br>${esc(banner.summary)}</p>`}
    <div class="control"><span>Intensité</span><div class="segmented" role="group" aria-label="Intensité">${[['soft', 'Douce'], ['medium', 'Moyenne'], ['strong', 'Forte']].map(([value, text]) => `<button type="button" data-act="set" data-arg="intensity=${value}" aria-pressed="${state.intensity === value}">${text}</button>`).join('')}</div></div>
    <div class="control"><span>Teinte du thème</span><div class="swatches" role="group" aria-label="Teinte du thème">${HUES.map(([value, text]) => `<button type="button" class="swatch" data-act="set" data-arg="hue=${value}" aria-pressed="${state.hue === value}" aria-label="${text}" title="${text}" style="--sw:oklch(0.71 0.17 ${value})"></button>`).join('')}</div></div>
  </div>`
}

/* ---------- Render ---------- */

function render() {
  document.documentElement.dataset.theme = state.theme
  // The whole interface follows the hue, as Appearance does in the app.
  document.documentElement.style.setProperty('--sg-hue', state.hue)
  if (state.compare === 'banners' && !phone.matches) {
    app.innerHTML = `<div class="compare compare-short" style="--sidebar-desktop-width:${state.width}px">${BANNERS.map((item) => `<section class="frame">
        <header class="frame-label"><b>10 · ${esc(item.label)}</b><span class="faint">${esc(item.summary)}</span></header>
        <div class="frame-body">${column('banner', `banner-${item.id}`, { banner: item.id })}</div>
      </section>`).join('')}</div>${controls()}`
  } else if (state.compare === 'all' && !phone.matches) {
    app.innerHTML = `<div class="compare" style="--sidebar-desktop-width:${state.width}px">${VARIANTS.map((item) => `<section class="frame">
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

// The two costs being traded: height spent around the list, and rows readable without scrolling.
function metricsOf(frame) {
  const nav = app.querySelector(`.nav-column[data-frame="${frame}"]`)
  if (!nav) return null
  const scroll = nav.querySelector('[data-scroll]').getBoundingClientRect()
  const rows = [...nav.querySelectorAll('.sidebar-session')].filter((row) => row.getBoundingClientRect().bottom <= scroll.bottom + 0.5).length
  return { rows, around: Math.round(nav.getBoundingClientRect().height - scroll.height) }
}
function measure() {
  if (state.compare === 'banners' && !phone.matches) return
  if (state.compare === 'all' && !phone.matches) {
    for (const item of VARIANTS) {
      const metrics = metricsOf(item.id)
      const slot = app.querySelector(`[data-frame-metric="${item.id}"]`)
      if (metrics && slot) slot.textContent = `${metrics.around} px hors liste · ${metrics.rows} sessions visibles`
    }
    return
  }
  const metrics = metricsOf('single')
  const slot = app.querySelector('[data-metric]')
  if (metrics && slot) slot.textContent = `${metrics.around} px hors liste · ${metrics.rows} sessions`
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
    state[key] = key === 'width' ? Number(value) : value
    if (key === 'scenario') state.view = { type: 'session', id: ownSessions()[0].id }
  } else if (act === 'view') {
    state.view = { type: arg }
  } else if (act === 'session') {
    state.view = { type: 'session', id: arg }
  } else if (act === 'menu') {
    state.popover = state.popover === arg ? null : arg
    render()
    return
  } else if (act === 'settings') {
    state.view = { type: 'settings' }
  } else if (act === 'fold') {
    state.folded = !state.folded
  } else if (act === 'controls') {
    state.controlsOpen = !state.controlsOpen
  }
  state.popover = null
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
  const side = target.dataset.tipSide
  const vertical = side === 'bottom' || side === 'top'
  const left = vertical ? rect.left + rect.width / 2 - box.width / 2 : rect.right + 8
  const top = side === 'bottom' ? rect.bottom + 6 : side === 'top' ? rect.top - box.height - 6 : rect.top + rect.height / 2 - box.height / 2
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
