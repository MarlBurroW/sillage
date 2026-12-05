import { icons } from './icons.js'
import { marks } from './marks.js'
import * as seed from './data.js'

const app = document.getElementById('app')
const tip = document.getElementById('tip')
const phone = matchMedia('(max-width: 760px)')
const hoverless = matchMedia('(hover: none), (pointer: coarse)')

// Every variant draws the same sessions from the same data. A is the row as it ships; the others
// are proposals for a choice in Settings › Appearance, kept per account like the tool style.
// `line` is what the picker says of each: one short sentence, the sidebar shows the rest.
const VARIANTS = [
  { id: 'standard', short: 'A', label: 'Standard', hint: 'actuelle', line: 'La ligne d’aujourd’hui, sans changement.' },
  { id: 'compact', short: 'B', label: 'Compacte', line: 'Les mêmes repères sur des lignes plus basses : plus de sessions à l’écran.' },
  { id: 'detailed', short: 'C', label: 'Détaillée', line: 'Une deuxième ligne : l’état en mots, puis la branche du worktree.' },
  { id: 'preview', short: 'D', label: 'Aperçu', server: true, line: 'Le début du dernier message sous le titre, sur deux lignes.' },
  { id: 'badge', short: 'E', label: 'Pastille', line: 'L’état en pastille au coin du logo, comme une présence.' },
  { id: 'cards', short: 'F', label: 'Cartes', line: 'Une carte par session, titre sur deux lignes au besoin.' },
  { id: 'labels', short: 'G', label: 'Étiquettes', line: 'L’état en mots dans une étiquette colorée, à la place de l’âge.' },
  { id: 'gauge', short: 'H', label: 'Jauge', line: 'Le remplissage du contexte sous chaque titre : ambre à 75 %, rouge à 90 %.' },
  { id: 'chat', short: 'I', label: 'Messagerie', server: true, line: 'Logo dans un rond, présence au coin, une ligne du dernier message.' },
  { id: 'columns', short: 'J', label: 'Colonnes', line: 'Un tableau Session, Branche, Âge : fait pour une colonne large.' },
  { id: 'comfort', short: 'K', label: 'Confort', line: 'La ligne standard en plus grand, plus facile à lire.' },
  { id: 'console', short: 'L', label: 'Console', line: 'Police à chasse fixe et ligne façon invite de commande.' },
  { id: 'mosaic', short: 'M', label: 'Mosaïque', line: 'Deux tuiles par rangée, titres sur deux lignes.' },
]
// What a row can say about its session, by family. Each information proposal is a set of these.
// `line` places a field: on the title's line, or on one of
// the lines under it (A: state and Git, B: organisation, C: model and usage).
const FIELDS = [
  { group: 'Ligne du titre', items: [['age', 'Âge', 1], ['card', 'N° de carte', 1], ['star', 'Favori', 1]] },
  { group: 'État', items: [['state', 'État en mots', 'A'], ['since', 'Depuis quand', 'A']] },
  { group: 'Git', items: [['branch', 'Branche', 'A'], ['gitStats', 'Commits et fichiers', 'A'], ['pr', 'Pull request', 'A']] },
  { group: 'Organisation', items: [['cardTitle', 'Carte et titre', 'B'], ['origin', 'Origine', 'B'], ['owner', 'Propriétaire', 'B'], ['created', 'Création', 'B']] },
  { group: 'Modèle et usage', items: [['model', 'Modèle', 'C'], ['effort', 'Effort', 'C'], ['account', 'Compte', 'C'], ['cost', 'Coût', 'C'], ['tokens', 'Jetons', 'C'], ['context', 'Contexte', 'C'], ['turns', 'Tours', 'C']] },
  { group: 'Conversation', items: [['excerpt', 'Dernier message', 'excerpt']] },
]
const FIELD_LINE = Object.fromEntries(FIELDS.flatMap((group) => group.items.map(([key, , line]) => [key, line])))
// From the least to the most information. `server` marks what the list cannot show without a new
// field from the server.
const PRESETS = [
  { id: 'minimal', label: 'Minimale', line: 'Le titre, l’état et le worktree. Rien d’autre.', fields: [] },
  { id: 'standard', label: 'Standard', hint: 'actuelle', line: 'Ajoute l’âge, le numéro de carte et le favori.', fields: ['age', 'card', 'star'] },
  { id: 'status', label: 'État en clair', server: true, line: 'Ce que fait chaque session et depuis quand, en toutes lettres.', fields: ['card', 'star', 'state', 'since'] },
  { id: 'model', label: 'Modèle et compte', line: 'Le modèle, l’effort de raisonnement et le compte de chaque session.', fields: ['age', 'card', 'star', 'model', 'effort', 'account'] },
  { id: 'git', label: 'Git', line: 'La branche, les commits à fusionner, les fichiers modifiés et la pull request.', fields: ['age', 'card', 'star', 'branch', 'gitStats', 'pr'] },
  { id: 'usage', label: 'Usage', line: 'Ce que coûte chaque session : coût, jetons, contexte et tours.', fields: ['age', 'card', 'star', 'cost', 'tokens', 'context', 'turns'] },
  { id: 'organisation', label: 'Organisation', line: 'La carte et son titre, d’où vient la session, à qui elle est, quand elle a commencé.', fields: ['age', 'star', 'cardTitle', 'origin', 'owner', 'created'] },
  { id: 'message', label: 'Dernier message', server: true, line: 'Ce que l’agent a dit en dernier, ou la question qu’il te pose.', fields: ['age', 'card', 'star', 'excerpt'] },
  { id: 'complete', label: 'Complète', server: true, line: 'État, Git, modèle et usage : tout ce qui tient en trois lignes.', fields: ['age', 'card', 'star', 'state', 'since', 'branch', 'gitStats', 'pr', 'model', 'cost', 'context', 'turns'] },
]
const TABS = ['info', 'layout']
const VIEWS = ['single', 'settings']
const SCENARIOS = ['project', 'activity']
// The app lets the column be dragged from 200 to 480 px; 264 is its default.
const WIDTHS = ['264', '360', '440']

const params = new URLSearchParams(location.search)
const pick = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback)
const state = {
  // Study controls, not part of the proposal.
  // Two families of proposals: what a row says (info), or how it is laid out (layout).
  tab: pick(params.get('tab'), TABS, 'info'),
  preset: pick(params.get('p'), PRESETS.map((entry) => entry.id), 'standard'),
  variant: pick(params.get('v'), VARIANTS.map((entry) => entry.id), 'standard'),
  view: pick(params.get('view'), VIEWS, 'single'),
  scenario: pick(params.get('col'), SCENARIOS, 'project'),
  theme: pick(params.get('theme'), ['dark', 'light'], 'dark'),
  width: Number(pick(params.get('w'), WIDTHS, '360')),
  // Magnifies the sidebar alone, to read it comfortably; 100 % is the app's own size.
  zoom: Number(pick(params.get('zoom'), ['100', '125'], '100')),
  current: 's1',
  read: new Set(),
  folded: new Set(['site']),
}

const esc = (value) => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
const icon = (name, size = 16, cls = '') => `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`
const agentIcon = (agent, size = 16) => `<svg class="rs-agent" width="${size}" height="${size}" viewBox="${marks[agent].viewBox}" fill="${marks[agent].fill}" fill-rule="evenodd" aria-hidden="true">${marks[agent].body}</svg>`
const logo = (size, cls = 'logo') => `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 100 100" fill="currentColor" aria-hidden="true">${marks.logo}</svg>`
const tipAttr = (label, detail = '', side = 'right') => `data-tip="${esc(label)}|${esc(detail)}" data-tip-side="${side}"`
const initials = (name) => name.split(/\s+/).slice(0, 2).map((word) => word[0]).join('').toUpperCase()
const plural = (count, one, many) => `${count} ${count > 1 ? many : one}`
const AGENTS = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode', grok: 'Grok', antigravity: 'Antigravity', copilot: 'GitHub Copilot' }

function projectMark(p, size) {
  if (p.logo) return `<span class="pimg" style="width:${size}px;height:${size}px">${logo(size, 'pimg-logo')}</span>`
  return `<span class="nav-project-mark" style="--mark:${p.color};--mark-size:${size}px">${esc(initials(p.name))}</span>`
}

/* ---------- The row's vocabulary, as the app already draws it ---------- */

// Signals keep their families' colours (lib/signals.ts): accent works, amber waits, red is broken,
// the loop colour waits for a wake-up. Dots in the row, icon and label where words fit, as in the
// session's tooltip.
const SIGNALS = {
  running: { family: 'working', label: 'En cours', glyph: 'bot' },
  awaiting: { family: 'awaiting', label: 'Attente de réponse', glyph: 'hand' },
  error: { family: 'broken', label: 'Erreur', glyph: 'triangle-alert' },
  loop: { family: 'scheduled', glyph: 'repeat' },
}
function signalsOf(session) {
  const kinds = []
  if (session.status === 'running') kinds.push('running')
  if (session.status === 'awaiting') kinds.push('awaiting')
  if (session.status === 'error') kinds.push('error')
  if (session.loop) kinds.push('loop')
  return kinds.map((kind) => ({ kind, ...SIGNALS[kind], label: kind === 'loop' ? plural(session.loop, 'boucle', 'boucles') : SIGNALS[kind].label }))
}
const PILL_LABELS = { running: 'En cours', awaiting: 'Attente', error: 'Erreur', loop: 'Boucle', unread: 'Non lu' }
// Same priority as presentSignal: what is broken, then what waits, then what works.
const presentOf = (signals) => ['broken', 'awaiting', 'working'].map((family) => signals.find((signal) => signal.family === family)).find(Boolean) ?? null
const dot = (signal) => `<span class="rs-dot" data-family="${signal.family}" ${tipAttr(signal.label)}></span>`
const chip = (signal) => `<span class="rs-chip" data-family="${signal.family}">${icon(signal.glyph, 11)}<span>${esc(signal.label)}</span></span>`

// Worktree states with WorktreeTag's glyphs and colours: the same everywhere the state shows.
const GIT = {
  dirty: { glyph: 'pencil', label: 'Non commité', tone: 'caution' },
  unmerged: { glyph: 'git-pull-request-arrow', label: 'À fusionner', tone: 'accent' },
  merged: { glyph: 'check', label: 'Fusionné', tone: 'positive' },
  leftovers: { glyph: 'file-check', label: 'Fusionné, fichiers restants', tone: 'positive' },
  missing: { glyph: 'triangle-alert', label: 'Introuvable', tone: 'critical' },
  untouched: { glyph: 'square-dashed', label: 'Vierge', tone: 'faint' },
}
const gitGlyph = (session, size) => `<span class="rs-git" data-tone="${GIT[session.git].tone}">${icon(GIT[session.git].glyph, size)}</span>`
const gitDetail = (session) => [session.branch, session.ahead ? plural(session.ahead, 'commit à fusionner', 'commits à fusionner') : null, session.modified ? plural(session.modified, 'fichier modifié', 'fichiers modifiés') : null].filter(Boolean).join(' · ')

/* ---------- Rows: one function, every presentation ---------- */

/**
 * `wide` rows live in lists spanning projects (Activity) and say where the session lives.
 * `inert` rows are drawn inside a settings option, which is itself the button.
 */
function row(session, variant, { wide = false, inert = false } = {}) {
  const p = wide ? seed.projects[session.project] : null
  const signals = signalsOf(session)
  const present = presentOf(signals)
  const loop = signals.find((signal) => signal.kind === 'loop') ?? null
  const open = !inert && session.id === state.current
  const unread = Boolean(session.unread) && !open && !state.read.has(session.id)
  const tag = inert ? 'span' : 'button'
  const linkAttrs = inert ? '' : `type="button" data-act="open" data-arg="${session.id}"`
  const link = (content) => `<${tag} class="sidebar-session-link" ${linkAttrs}>${content}</${tag}>`

  const title = `<span class="sidebar-session-title">${esc(session.title)}</span>`
  const card = session.card ? `<span class="sidebar-session-card">#${session.card}</span>` : ''
  const star = session.favorite ? icon('star', 10, 'rs-star') : ''
  const dots = `<span class="sidebar-session-signals">${present ? dot(present) : ''}${loop ? dot(loop) : ''}</span>`
  const actions = `<span class="sidebar-session-actions"><time class="sidebar-session-age">${esc(session.age)}</time>${inert ? '' : `<button type="button" class="sidebar-session-menu" data-act="menu" aria-label="Actions de la session">${icon('ellipsis', 15)}</button>`}</span>`
  // The worktree symbol doubles as the details button, as in the app; without a tree, an ⓘ on hover.
  const details = (size = 15) => {
    const tagName = inert ? 'span' : 'button type="button" data-act="details"'
    const close = inert ? 'span' : 'button'
    return session.git
      ? `<${tagName} class="sidebar-session-details" ${tipAttr(GIT[session.git].label, gitDetail(session))} aria-label="Détails · ${GIT[session.git].label}">${gitGlyph(session, size)}</${close}>`
      : `<${tagName} class="sidebar-session-details sidebar-session-info" ${tipAttr('Détails de la session')} aria-label="Détails de la session">${icon('info', size)}</${close}>`
  }
  const projectLine = p ? `<span class="sidebar-session-project">${projectMark(p, 12)}<span>${esc(p.name)}</span></span>` : ''
  const inlineProject = p ? `<span class="rs-inline-project" ${tipAttr(p.name)}>${projectMark(p, 12)}</span>` : ''
  const metaGit = session.git ? `<span class="rs-meta-git" ${tipAttr(GIT[session.git].label, gitDetail(session))}>${gitGlyph(session, 12)}<code>${esc(session.branch)}</code></span>` : ''
  const metaProject = p ? `<span class="rs-meta-project">${projectMark(p, 12)}<span>${esc(p.name)}</span></span>` : ''
  const idle = `<span class="rs-meta-idle">${esc(session.model)} · ${plural(session.turns, 'tour', 'tours')}</span>`
  const meta = (parts) => `<span class="rs-meta">${parts.filter(Boolean).join('<span class="rs-sep" aria-hidden="true"></span>')}</span>`
  const li = (content, extra = '') => `<li class="sidebar-session ${extra} ${open ? 'sidebar-current' : ''} ${unread ? 'sidebar-unread' : ''}" data-row="${session.id}">${content}</li>`

  switch (variant) {
    case 'compact':
      // One line even across projects: the project's rail mark says where, its name is in the tooltip.
      return li(`${link(`${agentIcon(session.agent, 14)}${title}${inlineProject}${card}${star}${dots}`)}${actions}${details(14)}`)
    case 'detailed': {
      const parts = signals.length || session.git ? [metaProject, ...signals.map(chip), metaGit] : [metaProject, idle]
      return li(`${link(`${agentIcon(session.agent)}<span class="sidebar-session-text"><span class="rs-line">${title}${card}${star}</span>${meta(parts)}</span>`)}${actions}`, 'rs-two')
    }
    case 'preview': {
      const lead = present ?? loop
      const excerpt = `<span class="rs-excerpt">${lead ? chip(lead) : ''}${session.excerpt.from === 'user' ? '<span class="rs-you">Toi :</span> ' : ''}${esc(session.excerpt.text)}</span>`
      return li(`${link(`${agentIcon(session.agent)}<span class="sidebar-session-text"><span class="rs-line">${title}${inlineProject}${card}${star}</span>${excerpt}</span>`)}<span class="rs-side">${actions}${details(14)}</span>`, 'rs-two rs-preview')
    }
    case 'badge': {
      const lead = present ?? loop
      const avatar = `<span class="rs-avatar" ${lead ? tipAttr(lead.label) : ''}>${agentIcon(session.agent, 14)}${lead ? `<span class="rs-badge" data-family="${lead.family}"></span>` : ''}</span>`
      return li(`${link(`${avatar}${p ? `<span class="sidebar-session-text">${title}${projectLine}</span>` : title}${card}${star}`)}${actions}${details()}`, p ? 'sidebar-session-wide' : '')
    }
    case 'cards': {
      const parts = signals.length || session.git ? [metaProject, ...signals.map(chip), metaGit] : [metaProject, idle]
      return li(`${link(`${agentIcon(session.agent)}<span class="sidebar-session-text"><span class="rs-line">${title}</span>${meta([...parts, card || star ? `<span class="rs-meta-marks">${card}${star}</span>` : ''])}</span>`)}${actions}`, 'rs-card')
    }
    case 'labels': {
      // One tinted label: what is broken, waits or works, else a loop, else unread, in the family's colour.
      const lead = present ?? loop ?? (unread ? { kind: 'unread', family: 'unread', label: 'Non lu' } : null)
      // With a pointer the label takes the age's place, which matters less once a state shows; touch
      // keeps the age hidden and the menu in that place, so the label moves into the row.
      const pill = (where) => (lead ? `<span class="rs-pill rs-pill-${where}" data-family="${lead.family}" ${tipAttr(lead.label)}>${lead.glyph ? icon(lead.glyph, 11) : '<span class="rs-pill-dot"></span>'}<span>${PILL_LABELS[lead.kind]}</span></span>` : '')
      const side = lead ? `<span class="sidebar-session-actions rs-pill-actions">${pill('side')}${inert ? '' : `<button type="button" class="sidebar-session-menu" data-act="menu" aria-label="Actions de la session">${icon('ellipsis', 15)}</button>`}</span>` : actions
      return li(`${link(`${agentIcon(session.agent)}${p ? `<span class="sidebar-session-text">${title}${projectLine}</span>` : title}${card}${star}${pill('inline')}`)}${side}${details()}`, p ? 'sidebar-session-wide' : '')
    }
    case 'gauge': {
      // ContextMeter's thresholds: amber from 75 %, red from 90 %.
      const ratio = session.context
      const tone = ratio >= 0.9 ? 'critical' : ratio >= 0.75 ? 'caution' : 'accent'
      const gauge = typeof ratio === 'number' ? `<span class="rs-gauge" data-tone="${tone}" ${tipAttr(`Contexte : ${Math.round(ratio * 100)} %`, plural(session.turns, 'tour', 'tours'))}><span style="width:${Math.round(ratio * 100)}%"></span></span>` : ''
      return li(`${link(`${agentIcon(session.agent)}<span class="sidebar-session-text"><span class="rs-line">${title}${p ? inlineProject : ''}${card}${star}${dots}</span>${gauge}</span>`)}${actions}${details()}`, 'rs-gauged')
    }
    case 'chat': {
      const lead = present ?? loop
      const avatar = `<span class="rs-round" data-agent="${session.agent}" ${lead ? tipAttr(lead.label) : ''}>${agentIcon(session.agent, 15)}${lead ? `<span class="rs-badge" data-family="${lead.family}"></span>` : ''}</span>`
      const line = `<span class="rs-oneline">${p ? `<span class="rs-oneline-project">${projectMark(p, 11)}</span>` : ''}${session.excerpt.from === 'user' ? '<span class="rs-you">Toi :</span> ' : ''}${esc(session.excerpt.text)}</span>`
      return li(`${link(`${avatar}<span class="sidebar-session-text"><span class="rs-line">${title}${card}${star}</span>${line}</span>`)}<span class="rs-side">${actions}${details(14)}</span>`, 'rs-chat')
    }
    case 'columns': {
      // The middle column holds the branch with its symbol, or the project in lists spanning projects.
      const middle = p
        ? `<span class="rs-col-mid rs-col-project" ${tipAttr(p.name)}>${projectMark(p, 12)}<span>${esc(p.name)}</span></span>`
        : session.git
          ? `<span class="rs-col-mid" ${tipAttr(GIT[session.git].label, gitDetail(session))}>${gitGlyph(session, 13)}<code>${esc(session.branch)}</code></span>`
          : '<span class="rs-col-mid rs-col-none">—</span>'
      return li(`${link(`${agentIcon(session.agent)}${title}${card}${star}${dots}`)}${middle}${actions}${p ? details() : ''}`, 'rs-columns')
    }
    case 'comfort':
      return li(`${link(`${agentIcon(session.agent, 18)}${p ? `<span class="sidebar-session-text">${title}${projectLine}</span>` : title}${card}${star}${dots}`)}${actions}${details(16)}`, p ? 'sidebar-session-wide' : '')
    case 'console': {
      const tokens = [
        p ? `<span class="rs-token">${esc(p.name.toLowerCase())}</span>` : '',
        ...signals.map((signal) => `<span class="rs-token" data-family="${signal.family}">${icon(signal.glyph, 10)}${esc(signal.label.toLowerCase())}</span>`),
        session.git ? `<span class="rs-token rs-token-git" ${tipAttr(GIT[session.git].label, gitDetail(session))}>${gitGlyph(session, 11)}<code>${esc(session.branch)}</code></span>` : '',
        !signals.length && !session.git ? `<span class="rs-token">${esc(session.model.toLowerCase().replaceAll(' ', '-'))}</span>` : '',
      ].filter(Boolean)
      const prompt = `<span class="rs-prompt"><span class="rs-prompt-sign" aria-hidden="true">›</span>${tokens.join('')}</span>`
      return li(`${link(`${agentIcon(session.agent, 14)}<span class="sidebar-session-text"><span class="rs-line">${title}${card}${star}</span>${prompt}</span>`)}${actions}`, 'rs-two rs-console')
    }
    case 'mosaic': {
      const foot = `<span class="rs-tile-foot">${p ? `<span class="rs-inline-project" ${tipAttr(p.name)}>${projectMark(p, 11)}</span>` : ''}${session.git ? `<span class="rs-tile-git" ${tipAttr(GIT[session.git].label, gitDetail(session))}>${gitGlyph(session, 12)}</span>` : ''}${card}${star}<time class="rs-tile-age">${esc(session.age)}</time></span>`
      return li(`${link(`<span class="rs-tile-top">${agentIcon(session.agent, 14)}${dots}</span>${title}${foot}`)}${inert ? '' : `<button type="button" class="sidebar-session-menu rs-tile-menu" data-act="menu" aria-label="Actions de la session">${icon('ellipsis', 14)}</button>`}`, 'rs-tile')
    }
    default:
      return li(`${link(`${agentIcon(session.agent)}${p ? `<span class="sidebar-session-text">${title}${projectLine}</span>` : title}${card}${star}${dots}`)}${actions}${details()}`, p ? 'sidebar-session-wide' : '')
  }
}

/* ---------- Rows by information: the standard row, plus the lines the chosen fields need ---------- */

const money = (value) => `${value.toFixed(2).replace('.', ',')} $`
const compact = new Intl.NumberFormat('fr', { notation: 'compact', maximumFractionDigits: 1 })
const OWNER_COLORS = { Lou: '#e58fd0', Loïc: '#6bb8f5', Bardak: '#e0a64f' }
const ORIGIN_GLYPHS = { automation: 'zap', schedule: 'calendar-clock', handoff: 'arrow-right-left', fork: 'git-fork' }
const PR_STATES = { open: 'ouverte', draft: 'brouillon', merged: 'fusionnée', closed: 'fermée' }
const CHECKS = {
  success: { glyph: 'circle-check', tone: 'positive', label: 'Vérifications réussies' },
  failure: { glyph: 'circle-x', tone: 'critical', label: 'Vérifications en échec' },
  pending: { glyph: 'clock', tone: 'caution', label: 'Vérifications en cours' },
}
const item = (content, { tone = '', grow = false, tip = '' } = {}) => `<span class="rs-item ${grow ? 'rs-item-grow' : ''}" ${tone ? `data-tone="${tone}"` : ''} ${tip}>${content}</span>`

/** Fields shown for the current information proposal. */
function currentFields() {
  const preset = PRESETS.find((entry) => entry.id === state.preset)
  return new Set(preset.fields)
}

/** How many lines a set of fields gives a row, for the picker's density figure. */
function linesOf(fields) {
  const under = new Set([...fields].map((key) => FIELD_LINE[key]).filter((line) => line !== 1))
  return 1 + [...under].filter((line) => line !== 'excerpt').length + (under.has('excerpt') ? 2 : 0)
}

/**
 * One session showing the given fields. Same frame as the standard row: the CLI mark, the title,
 * the left-edge cues; state dots give way to words when the state line is on, and the worktree
 * symbol moves from the right into the Git line when the branch shows.
 */
function infoRow(session, fields, { wide = false, inert = false } = {}) {
  const has = (key) => fields.has(key)
  const p = wide ? seed.projects[session.project] : null
  const signals = signalsOf(session)
  const present = presentOf(signals)
  const loop = signals.find((signal) => signal.kind === 'loop') ?? null
  const lead = present ?? loop
  const open = !inert && session.id === state.current
  const unread = Boolean(session.unread) && !open && !state.read.has(session.id)
  const tag = inert ? 'span' : 'button'
  const linkAttrs = inert ? '' : `type="button" data-act="open" data-arg="${session.id}"`

  // Line A: what the session does, then its Git state.
  const lineA = []
  if (has('state') || has('since')) {
    const words = lead ? chip(lead) : unread ? item('<span class="rs-pill-dot"></span>Non lu', { tone: 'ink' }) : item('Au repos', { tone: 'faint' })
    const when = !has('since') ? ''
      : lead?.kind === 'running' || lead?.kind === 'awaiting' ? `depuis ${session.since}`
        : lead?.kind === 'error' ? `il y a ${session.since}`
          : lead?.kind === 'loop' ? session.since
            : unread ? `il y a ${session.age}` : `depuis ${session.age}`
    lineA.push(`<span class="rs-item">${has('state') ? words : ''}${when ? `<span class="rs-since">${esc(when)}</span>` : ''}</span>`)
  }
  if (has('branch')) {
    const tree = session.git
      ? item(`${gitGlyph(session, 12)}<code>${esc(session.branch)}</code>`, { grow: true, tip: tipAttr(GIT[session.git].label, gitDetail(session)) })
      : lineA.length ? '' : item('dossier du projet', { tone: 'faint' })
    if (tree) lineA.push(tree)
  }
  // One group for the counts, so a dirty tree's pencil is not repeated beside its file count.
  if (has('gitStats') && session.git) {
    const counts = [
      session.ahead ? `<span class="rs-item" ${tipAttr(plural(session.ahead, 'commit à fusionner', 'commits à fusionner'))}>${icon('arrow-up', 11)}${session.ahead}</span>` : '',
      session.behind ? `<span class="rs-item" ${tipAttr(plural(session.behind, 'commit de retard', 'commits de retard'))}>${icon('arrow-down', 11)}${session.behind}</span>` : '',
      session.modified ? `<span class="rs-item">${plural(session.modified, 'fichier', 'fichiers')}</span>` : '',
      session.conflicts ? `<span class="rs-item" data-tone="critical">${icon('triangle-alert', 11)}conflit</span>` : '',
    ].filter(Boolean)
    if (counts.length) lineA.push(`<span class="rs-item rs-counts">${counts.join('')}</span>`)
  }
  if (has('pr') && session.pr) {
    const pr = session.pr
    const checks = pr.state === 'merged' ? null : CHECKS[pr.checks]
    lineA.push(item(`${icon(pr.state === 'merged' ? 'git-merge' : 'git-pull-request', 11)}#${pr.number}${pr.state === 'open' ? '' : `<span class="rs-since">${PR_STATES[pr.state]}</span>`}${checks ? `<span class="rs-item" data-tone="${checks.tone}">${icon(checks.glyph, 11)}</span>` : ''}`,
      { tone: pr.state === 'merged' ? 'positive' : '', tip: tipAttr(`Pull request #${pr.number} ${PR_STATES[pr.state]}`, checks?.label ?? '') }))
  }

  // Line B: where the session sits in the work.
  const lineB = []
  if (has('cardTitle') && session.card) lineB.push(item(`<span class="sidebar-session-card">#${session.card}</span><span>${esc(session.cardTitle ?? '')}</span>`, { grow: true }))
  if (has('origin') && session.origin) lineB.push(item(`${icon(ORIGIN_GLYPHS[session.origin.kind], 11)}<span>${esc(session.origin.label)}</span>`, { grow: true }))
  if (has('owner') && session.owner) lineB.push(item(`<span class="rs-owner" style="--owner:${OWNER_COLORS[session.owner] ?? '#8f9bff'}">${esc(initials(session.owner))}</span>${esc(session.owner)}`))
  if (has('created') && session.created) lineB.push(item(`${icon('calendar', 11)}créée ${/^\d/.test(session.created) ? 'le ' : ''}${esc(session.created)}`))

  // Line C: what runs it and what it has used.
  const lineC = []
  if (has('model')) lineC.push(item(esc(session.model)))
  if (has('effort') && session.effort) lineC.push(item(`effort ${esc(session.effort)}`))
  if (has('account') && session.account) lineC.push(item(`${icon('key-round', 11)}${esc(session.account)}`))
  if (has('cost') && session.cost !== undefined) lineC.push(item(money(session.cost), { tip: tipAttr('Coût de la session', 'Tel que déclaré par le CLI') }))
  if (has('tokens') && session.tokens) lineC.push(item(`${compact.format(session.tokens)} jetons`))
  if (has('context') && typeof session.context === 'number') {
    const ratio = session.context
    const tone = ratio >= 0.9 ? 'critical' : ratio >= 0.75 ? 'caution' : 'accent'
    lineC.push(item(`<span class="rs-mini-gauge" data-tone="${tone}"><span style="width:${Math.round(ratio * 100)}%"></span></span>${Math.round(ratio * 100)} %`, { tone: tone === 'accent' ? '' : tone, tip: tipAttr('Contexte utilisé', `${Math.round(ratio * 100)} % de la fenêtre`) }))
  }
  if (has('turns')) lineC.push(item(plural(session.turns, 'tour', 'tours')))

  const meta = (parts) => (parts.length ? `<span class="rs-meta">${parts.join('<span class="rs-sep" aria-hidden="true"></span>')}</span>` : '')
  const excerpt = has('excerpt')
    ? `<span class="rs-excerpt">${lead && !has('state') ? chip(lead) : ''}${session.excerpt.from === 'user' ? '<span class="rs-you">Toi :</span> ' : ''}${esc(session.excerpt.text)}</span>`
    : ''
  const under = meta(lineA) + meta(lineB) + meta(lineC) + excerpt
  const dotsShown = !has('state')
  const line1 = `<span class="sidebar-session-title">${esc(session.title)}</span>${p ? `<span class="rs-inline-project" ${tipAttr(p.name)}>${projectMark(p, 12)}</span>` : ''}${has('card') && session.card ? `<span class="sidebar-session-card">#${session.card}</span>` : ''}${has('star') && session.favorite ? icon('star', 10, 'rs-star') : ''}${dotsShown ? `<span class="sidebar-session-signals">${present ? dot(present) : ''}${loop ? dot(loop) : ''}</span>` : ''}`
  const link = `<${tag} class="sidebar-session-link" ${linkAttrs}>${agentIcon(session.agent)}${under ? `<span class="sidebar-session-text"><span class="rs-line">${line1}</span>${under}</span>` : line1}</${tag}>`
  const actions = `<span class="sidebar-session-actions">${has('age') ? `<time class="sidebar-session-age">${esc(session.age)}</time>` : ''}${inert ? '' : `<button type="button" class="sidebar-session-menu" data-act="menu" aria-label="Actions de la session">${icon('ellipsis', 15)}</button>`}</span>`
  // The worktree symbol stays in sight: on the right, or in the Git line when the branch shows.
  const tagName = inert ? 'span' : 'button type="button" data-act="details"'
  const close = inert ? 'span' : 'button'
  const details = has('branch') ? '' : session.git
    ? `<${tagName} class="sidebar-session-details" ${tipAttr(GIT[session.git].label, gitDetail(session))} aria-label="Détails · ${GIT[session.git].label}">${gitGlyph(session, 15)}</${close}>`
    : `<${tagName} class="sidebar-session-details sidebar-session-info" ${tipAttr('Détails de la session')} aria-label="Détails de la session">${icon('info', 15)}</${close}>`
  return `<li class="sidebar-session rs-info ${under ? 'rs-two' : ''} ${open ? 'sidebar-current' : ''} ${unread ? 'sidebar-unread' : ''}" data-row="${session.id}">${link}${actions}${details}</li>`
}

/** The row for the proposal on screen: by information, or by layout. */
function drawRow(session, variant, options) {
  return variant === 'info' ? infoRow(session, options?.fields ?? currentFields(), options) : row(session, variant, options)
}

/* ---------- Columns: the project's list with its topics, and Activity across projects ---------- */

function banner(p) {
  const cell = (glyph, label, figure, tone = '') => `<li><button type="button" class="nav-view-cell" aria-label="${label}" ${tipAttr(label, '', 'bottom')}>${icon(glyph, 15)}${figure ? `<span class="nav-view-figure" ${tone ? `data-tone="${tone}"` : ''}>${figure}</span>` : ''}</button></li>`
  return `<div class="project-banner">
    <div class="nav-column-head">
      <span class="nav-column-mark">${projectMark(p, 34)}</span>
      <h2><span class="head-name">${esc(p.name)}</span><span class="project-banner-path">${icon('folder', 11)}<span>${esc(p.path)}</span></span></h2>
      <span class="nav-column-actions"><button type="button" class="ibtn" aria-label="Actions du projet">${icon('ellipsis', 16)}</button>${phone.matches ? `<button type="button" class="ibtn ibtn-md" aria-label="Fermer la navigation">${icon('x', 18)}</button>` : `<button type="button" class="ibtn" aria-label="Replier la colonne">${icon('panel-left-close', 17)}</button>`}</span>
    </div>
    <ul class="nav-view-bar">
      ${cell('square-kanban', 'Board', p.board.review, 'caution')}
      ${cell('folder-git-2', 'Worktrees', p.treesDone, 'positive')}
      ${cell('calendar-clock', 'Automatisations', p.automations)}
      ${cell('sliders-horizontal', 'Réglages du projet', 0)}
    </ul>
  </div>`
}

function sessionsHeading() {
  return `<div class="sidebar-sessions-heading"><span>Sessions<span class="nav-count">${seed.sessions.length}</span></span>
    <button type="button" class="ibtn ibtn-sm" aria-label="Filtrer les sessions" ${tipAttr('Filtrer les sessions', '', 'bottom')}>${icon('search', 14)}</button>
    <button type="button" class="ibtn ibtn-sm" aria-label="Nouveau topic" ${tipAttr('Nouveau topic', '', 'bottom')}>${icon('folder-plus', 15)}</button>
    <button type="button" class="sidebar-add-session" aria-label="Nouvelle session" ${tipAttr('Nouvelle session', '', 'bottom')}>${icon('plus', 16)}</button>
  </div>`
}

// Topic headings as they ship (B with its swatch); a folded one keeps the strongest state it hides.
function topicSection(topic, rows, variant) {
  const folded = state.folded.has(topic.id)
  const hidden = rows.filter((session) => session.id !== state.current)
  const tone = hidden.some((session) => session.status === 'awaiting') ? 'awaiting' : hidden.some((session) => session.status === 'running') ? 'running' : hidden.some((session) => session.unread && !state.read.has(session.id)) ? 'unread' : null
  const visible = folded ? rows.filter((session) => session.id === state.current) : rows
  return `<section class="nav-topic" data-topic="${topic.id}">
    <div class="nav-topic-head" data-folded="${folded}">
      <button type="button" class="nav-topic-toggle" data-act="fold" data-arg="${topic.id}" aria-expanded="${!folded}">
        <span aria-hidden="true" class="topic-mark" style="width:8px;height:8px;background:${topic.color}"></span>
        <span class="nav-topic-name">${esc(topic.name)}</span>
        <span class="nav-topic-count">${rows.length}</span>
        ${folded && tone ? `<span class="nav-inline-dot nav-tone-${tone}"></span>` : ''}
        <span class="nav-topic-rule"></span>
        ${icon('chevron-right', 12, 'nav-topic-chevron')}
      </button>
    </div>
    ${visible.length ? `<ul class="rs-list">${visible.map((session) => drawRow(session, variant)).join('')}</ul>` : ''}
  </section>`
}

// Headings of the table variant (J), aligned on the rows' cells.
const columnsHead = (wide) => `<span class="rs-colhead" aria-hidden="true"><span class="rs-colhead-title">Session</span><span class="rs-col-mid ${wide ? 'rs-col-project' : ''}">${wide ? 'Projet' : 'Branche'}</span><span class="rs-colhead-age">Âge</span>${wide ? '<span class="rs-colhead-git"></span>' : ''}</span>`

function projectList(variant) {
  const loose = seed.sessions.filter((session) => !session.topic)
  return `${variant === 'columns' ? columnsHead(false) : ''}<ul class="rs-list">${loose.map((session) => drawRow(session, variant)).join('')}</ul>
    ${seed.topics.map((topic) => topicSection(topic, seed.sessions.filter((session) => session.topic === topic.id), variant)).join('')}`
}

function activityList(variant) {
  return (variant === 'columns' ? columnsHead(true) : '') + seed.activity.map((section) => `<section>
    <div class="sidebar-sessions-heading"><span>${esc(section.label)}<span class="nav-count ${section.tone === 'caution' ? 'nav-count-caution' : ''}">${section.rows.length}</span></span></div>
    <ul class="rs-list">${section.rows.map((session) => drawRow(session, variant, { wide: true })).join('')}</ul>
  </section>`).join('')
}

function column(variant, frame) {
  const project = state.scenario === 'project'
  const head = frame === 'main'
    ? (project ? banner(seed.projects.sillage) : `<div class="nav-column-head"><h2>Activité</h2><span class="nav-column-actions"><button type="button" class="sidebar-add-session" aria-label="Historique des décisions">${icon('history', 15)}</button><button type="button" class="ibtn" aria-label="Replier la colonne">${icon('panel-left-close', 17)}</button></span></div>`)
    : ''
  return `<nav class="nav-column" data-rows="${variant}" data-frame="${frame}" aria-label="${project ? 'Navigation du projet' : 'Activité'}">
    ${head}
    ${project ? sessionsHeading() : ''}
    <div class="nav-column-scroll ${project ? '' : 'nav-column-sections'}" data-scroll>${project ? projectList(variant) : activityList(variant)}</div>
    ${project && frame === 'main' ? `<div class="sidebar-archives"><button type="button">${icon('archive', 14)}<span>Archivées (${seed.projects.sillage.archived})</span>${icon('chevron-right', 12, 'push')}</button></div>` : ''}
  </nav>`
}

/* ---------- Rail: context only ---------- */

function rail() {
  const entry = (glyph, label, extra = '', current = false) => `<button type="button" class="nav-rail-item" ${current ? 'aria-current="page"' : ''} aria-label="${label}" ${tipAttr(label)}>${icon(glyph, 18)}${extra}</button>`
  return `<div class="nav-rail">
    <span class="nav-rail-brand">${logo(22)}</span>
    ${entry('search', 'Rechercher')}
    <button type="button" class="nav-rail-item" data-act="set" data-arg="scenario=activity" ${state.scenario === 'activity' ? 'aria-current="page"' : ''} aria-label="Activité" ${tipAttr('Activité')}>${icon('activity', 18)}<span class="nav-rail-badge">2</span></button>
    ${entry('layout-grid', 'Mur')}
    ${entry('message-square', 'Discussions')}
    ${entry('flask-conical', 'Benchmarks')}
    <span class="nav-rail-rule"></span>
    <div class="nav-rail-projects">
      ${seed.railProjects.map((entry) => `<button type="button" class="nav-rail-item" ${entry.id === 'sillage' ? `data-act="set" data-arg="scenario=project" ${state.scenario === 'project' ? 'aria-current="page"' : ''}` : ''} aria-label="${esc(entry.name)}" ${tipAttr(entry.name)}>${projectMark(entry, 30)}${entry.dot ? `<span class="nav-rail-dot nav-tone-${entry.dot}"></span>` : ''}</button>`).join('')}
    </div>
    <div class="sidebar-utilities">
      ${entry('server', 'Services')}
      <button type="button" class="nav-rail-item" data-act="set" data-arg="view=settings" ${state.view === 'settings' ? 'aria-current="page"' : ''} aria-label="Réglages" ${tipAttr('Réglages')}>${icon('settings', 18)}</button>
      <button type="button" class="nav-rail-item" aria-label="Compte"><span class="sidebar-account-avatar">M</span></button>
    </div>
  </div>`
}

/* ---------- The page beside the sidebar: the list of variants, then the study's few options ---------- */

const segmented = (label, key, options) => `<div class="picker-option"><span>${label}</span><div class="segmented" role="group" aria-label="${label}">${options.map(([value, text]) => `<button type="button" data-act="set" data-arg="${key}=${value}" aria-pressed="${String(state[key]) === value}">${text}</button>`).join('')}</div></div>`
const linesLabel = (count) => (count > 1 ? `${count} lignes` : '1 ligne')

// The proposals of the open tab, as the picker and the arrow keys walk them.
const entries = () => (state.tab === 'info'
  ? PRESETS.map((entry, index) => ({ ...entry, short: String(index + 1), key: 'preset', selected: state.preset === entry.id }))
  : VARIANTS.map((entry) => ({ ...entry, key: 'variant', selected: state.variant === entry.id })))

function picker() {
  const info = state.tab === 'info'
  return `<div class="picker">
    <header class="picker-head">
      <h1>Affichage des sessions</h1>
      <p>Choisis une proposition : la sidebar à gauche change. <kbd>←</kbd> <kbd>→</kbd> pour passer de l’une à l’autre.</p>
    </header>
    <div class="picker-tabs" role="tablist">
      <button type="button" role="tab" data-act="set" data-arg="tab=info" aria-selected="${info}">Infos affichées<span>${PRESETS.length}</span></button>
      <button type="button" role="tab" data-act="set" data-arg="tab=layout" aria-selected="${!info}">Mises en page<span>${VARIANTS.length}</span></button>
    </div>
    ${info ? '<p class="picker-intro">De la plus sobre à la plus riche. Toutes gardent le logo du CLI, l’état et le worktree.</p>' : ''}
    <ol class="picker-list" aria-label="Propositions">
      ${entries().map((entry) => `<li><button type="button" class="picker-item" data-act="set" data-arg="${entry.key}=${entry.id}" aria-pressed="${entry.selected}">
        <span class="picker-letter">${entry.short}</span>
        <span class="picker-text">
          <span class="picker-name">${esc(entry.label)}${entry.hint ? `<span class="picker-hint">${esc(entry.hint)}</span>` : ''}${entry.server ? '<span class="picker-tag">ajout serveur</span>' : ''}${info ? `<span class="picker-lines">${linesLabel(linesOf(new Set(entry.fields)))}</span>` : ''}</span>
          <span class="picker-line">${esc(entry.line)}</span>
        </span>
      </button></li>`).join('')}
    </ol>
    <div class="picker-options">
      ${segmented('Colonne', 'scenario', [['project', 'Projet'], ['activity', 'Activité']])}
      ${segmented('Largeur', 'width', WIDTHS.map((value) => [value, `${value} px`]))}
      ${segmented('Taille', 'zoom', [['100', '100 %'], ['125', '125 %']])}
      ${segmented('Thème', 'theme', [['dark', 'Sombre'], ['light', 'Clair']])}
    </div>
    <button type="button" class="picker-link" data-act="set" data-arg="view=settings">Voir ce choix dans Réglages › Apparence ${icon('chevron-right', 14)}</button>
  </div>`
}

// Settings › Appearance › Interface with the proposed group. Each option draws real rows in its
// own style: the samples are the explanation, so the group needs no paragraph.
function settings() {
  const samples = ['s3', 's4', 's1'].map((id) => seed.sessions.find((session) => session.id === id))
  const tabs = [['palette', 'Interface'], ['text-quote', 'Lecture'], ['type', 'Polices'], ['activity', 'Animations'], ['code', 'Code'], ['bot', 'Agent']]
  const info = state.tab === 'info'
  const options = info
    ? PRESETS.map((entry) => `<button type="button" role="radio" class="rs-option" data-act="set" data-arg="preset=${entry.id}" aria-checked="${state.preset === entry.id}">
        <span class="rs-option-sample" data-rows="info"><ul class="rs-list">${samples.map((session) => infoRow(session, new Set(entry.fields), { inert: true })).join('')}</ul></span>
        <span class="rs-option-label">${entry.label}${entry.hint ? `<span class="faint"> · ${entry.hint}</span>` : ''}</span>
      </button>`)
    : VARIANTS.map((entry) => `<button type="button" role="radio" class="rs-option" data-act="set" data-arg="variant=${entry.id}" aria-checked="${state.variant === entry.id}">
        <span class="rs-option-sample" data-rows="${entry.id}">${entry.id === 'columns' ? columnsHead(false) : ''}<ul class="rs-list">${samples.map((session) => row(session, entry.id, { inert: true })).join('')}</ul></span>
        <span class="rs-option-label">${entry.label}${entry.hint ? `<span class="faint"> · ${entry.hint}</span>` : ''}</span>
      </button>`)
  return `<div class="main-head"><button type="button" class="picker-back" data-act="set" data-arg="view=single">${icon('chevron-right', 14, 'flip')}Propositions</button><span class="faint">/</span><span class="crumb">${icon('settings', 15)}Réglages</span><span class="faint">/</span><h1>Apparence</h1></div>
    <div class="page"><div class="settings-page">
      <header class="settings-header"><h2>Apparence</h2><p>Les préférences visuelles suivent ton compte. La langue se choisit sur chaque appareil.</p></header>
      <nav class="settings-tabs" aria-label="Catégories">${tabs.map(([glyph, label], index) => `<span ${index === 0 ? 'aria-current="page"' : ''}>${icon(glyph, 15)}${label}</span>`).join('')}</nav>
      <section class="settings-group"><div class="settings-group-card settings-row"><span class="faint">${icon('languages', 16)}</span><span class="settings-row-title">Langue</span><span class="settings-pair"><span>English</span><span aria-pressed="true">Français</span></span></div></section>
      <section class="settings-group">
        <div class="settings-group-head"><h3>Thème et couleurs</h3></div>
        <div class="settings-group-card settings-themes"><span aria-pressed="${state.theme === 'light'}">${icon('sun', 15)}Clair</span><span aria-pressed="${state.theme === 'dark'}">${icon('moon', 15)}Sombre</span><span>${icon('contrast', 15)}Contraste</span></div>
      </section>
      <section class="settings-group" data-setting="session-rows">
        <div class="settings-group-head"><h3>${info ? 'Infos dans la liste des sessions' : 'Liste des sessions'}</h3><span class="settings-info" ${tipAttr('Liste des sessions', 'Ce que chaque session montre dans la colonne de navigation. Suit ton compte sur tous tes appareils.', 'bottom')}>${icon('info', 13)}</span><span class="settings-new">Proposition</span></div>
        <div class="settings-group-card">
          <div class="rs-options" role="radiogroup" aria-label="Liste des sessions">${options.join('')}</div>
        </div>
      </section>
    </div></div>`
}

// Phone: the drawer fills the screen, so the proposal changes from a bar under it.
function phoneBar() {
  const entry = entries().find((candidate) => candidate.selected)
  return `<nav class="phone-bar" aria-label="Proposition">
    <button type="button" class="phone-step" data-act="step" data-arg="-1" aria-label="Proposition précédente">${icon('chevron-right', 20, 'flip')}</button>
    <span class="phone-name"><b>${entry.short} · ${esc(entry.label)}</b><span>${esc(entry.line)}</span></span>
    <button type="button" class="phone-step" data-act="step" data-arg="1" aria-label="Proposition suivante">${icon('chevron-right', 20)}</button>
  </nav>`
}

/* ---------- Render ---------- */

function syncUrl() {
  const next = new URLSearchParams({ tab: state.tab, p: state.preset, v: state.variant, view: state.view, col: state.scenario, theme: state.theme, w: String(state.width), zoom: String(state.zoom) })
  history.replaceState(null, '', `?${next}`)
}

function render() {
  document.documentElement.dataset.theme = state.theme
  const scroll = app.querySelector('.nav-column [data-scroll]')?.scrollTop ?? 0
  const list = app.querySelector('.picker, .page')?.scrollTop ?? 0
  app.innerHTML = `<div class="shell" data-view="${state.view}" style="--sidebar-desktop-width:${state.width}px">
      <aside class="nav-shell sidebar-layout" style="zoom:${state.zoom / 100}">${rail()}${column(state.tab === 'info' ? 'info' : state.variant, 'main')}</aside>
      <main class="main">${state.view === 'settings' ? settings() : picker()}</main>
    </div>${phone.matches ? phoneBar() : ''}`
  const column_ = app.querySelector('.nav-column [data-scroll]')
  if (column_) column_.scrollTop = scroll
  const page = app.querySelector('.picker, .page')
  if (page) page.scrollTop = list
  syncUrl()
}

function step(delta) {
  const list = entries()
  const index = list.findIndex((entry) => entry.selected)
  const next = list[(index + delta + list.length) % list.length]
  state[next.key] = next.id
  hideTip()
  render()
}

app.addEventListener('click', (event) => {
  const target = event.target.closest('[data-act]')
  if (!target) return
  const { act, arg } = target.dataset
  if (act === 'open') {
    state.current = arg
    state.read.add(arg)
  } else if (act === 'fold') {
    if (state.folded.has(arg)) state.folded.delete(arg)
    else state.folded.add(arg)
  } else if (act === 'set') {
    const [key, value] = arg.split('=')
    state[key] = key === 'width' || key === 'zoom' ? Number(value) : value
    // The rail's settings entry leads back to the proposals when pressed again.
    if (key === 'view' && target.classList.contains('nav-rail-item') && target.getAttribute('aria-current')) state.view = 'single'
  } else if (act === 'step') {
    step(Number(arg))
    return
  } else {
    // Menu and details exist in the app unchanged; the study leaves them out.
    return
  }
  hideTip()
  render()
})

addEventListener('keydown', (event) => {
  if (event.altKey || event.metaKey || event.ctrlKey || event.target.closest?.('input, textarea')) return
  if (event.key === 'ArrowRight') { event.preventDefault(); step(1) }
  if (event.key === 'ArrowLeft') { event.preventDefault(); step(-1) }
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
  if (!target || hoverless.matches) return
  clearTimeout(tipTimer)
  tipTimer = setTimeout(() => showTip(target), event.type === 'focusin' ? 0 : 150)
}
document.addEventListener('mouseover', armTip)
document.addEventListener('focusin', (event) => { if (event.target.matches?.(':focus-visible')) armTip(event) })
document.addEventListener('mouseout', (event) => { if (event.target.closest?.('[data-tip]')) hideTip() })
document.addEventListener('focusout', hideTip)
document.addEventListener('scroll', hideTip, true)

phone.addEventListener('change', render)
render()
