import { logo } from './marks.js'
import { NOTES } from './notes.js'

// Study of the window shown after an update: highlighted features as slides, then the notes of
// every release since the last one this account saw. Strings are French only: the mockup is read
// by one person and never shipped.

const HIGHLIGHTS = {
  extension: {
    version: '0.52',
    title: 'Tes agents dans ton navigateur',
    body: "Avec l'extension Sillage, tes agents travaillent dans ton propre navigateur, déjà connecté à tes comptes. Tu reprends la main d'un clic.",
    action: "Installer l'extension",
    destination: 'Réglages › Navigateur',
    alt: "Le popup de l'extension, ouvert au-dessus d'une page où travaille un agent",
  },
  topics: {
    version: '0.52',
    title: 'Range tes sessions par topics',
    body: "Regroupe les sessions et les cartes d'un projet par sujet. Glisse une session sous un topic, ou filtre le board pour n'en voir qu'un.",
    alt: 'La liste des sessions rangée sous les topics Astreinte et Migration, à côté du board filtré sur Astreinte',
  },
  oauth: {
    version: '0.50',
    title: 'Serveurs MCP avec OAuth',
    body: 'Connecte tes agents à Linear, Notion, Sentry ou Atlassian avec ton propre compte. Sillage garde les jetons et les renouvelle.',
    action: 'Voir les serveurs MCP',
    destination: 'Réglages › Serveurs MCP',
    alt: "Deux serveurs MCP OAuth : l'un connecté, l'autre avec son bouton Se connecter",
  },
}

const SCENARIOS = [
  { id: 'highlights', label: 'Mises en avant', hint: '0.51 → 0.52', from: '0.51.0', to: '0.52.0', slides: ['extension', 'topics'], notes: ['0.52.0'] },
  { id: 'skipped', label: 'Versions sautées', hint: '0.49 → 0.52', from: '0.49.0', to: '0.52.0', slides: ['extension', 'topics', 'oauth'], notes: ['0.52.0', '0.51.0', '0.50.0'] },
  { id: 'notes', label: 'Notes seules', hint: '0.50 → 0.51', from: '0.50.0', to: '0.51.0', slides: [], notes: ['0.51.0'] },
  { id: 'patch', label: 'Correctif', hint: '0.52.0 → 0.52.1', from: '0.52.0', to: '0.52.1', toast: true, notes: ['0.52.1'] },
]

const LAYOUTS = [
  { id: 'top', label: 'A · image en haut' },
  { id: 'side', label: 'B · image à gauche' },
]
const DEVICES = [
  { id: 'desktop', label: 'Grand écran' },
  { id: 'phone', label: 'Téléphone' },
]
const THEMES = [
  { id: 'dark', label: 'Sombre' },
  { id: 'light', label: 'Clair' },
]

const icon = (body, size = 16) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`
const ICONS = {
  x: icon('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>'),
  chevron: icon('<path d="m9 18 6-6-6-6"/>', 14),
  arrow: icon('<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>', 15),
  external: icon('<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>', 13),
}
const LOGO = `<svg viewBox="0 0 100 100" fill="currentColor" aria-hidden="true">${logo}</svg>`

// The study's choices live in the address, so a reload or a shared link shows the same screen.
const params = new URLSearchParams(location.search)
const pick = (key, list, fallback) => (list.some((item) => item.id === params.get(key)) ? params.get(key) : fallback)
const state = {
  scenario: pick('s', SCENARIOS, 'highlights'),
  layout: pick('l', LAYOUTS, 'top'),
  device: pick('d', DEVICES, 'desktop'),
  theme: pick('t', THEMES, 'dark'),
  open: true,
  /** The patch toast's "Voir les notes" opened the notes window. */
  toastNotes: false,
  closedBecause: null,
  slide: 0,
  /** Releases unfolded in the notes; the newest starts open each time the case changes. */
  expanded: new Set(),
  expandedFor: null,
}

const study = document.getElementById('study')
const stage = document.getElementById('stage')
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
const narrow = matchMedia('(max-width: 720px)')

const scenario = () => SCENARIOS.find((item) => item.id === state.scenario)
const escapeHtml = (text) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const short = (version) => version.replace(/\.0$/, '')

/** The few Markdown forms release notes use: a lead sentence, bold section lines, bullets, code. */
function markdown(body) {
  const inline = (text) =>
    escapeHtml(text)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  const html = []
  let list = false
  for (const line of body.split('\n')) {
    const bullet = line.match(/^- (.*)/)
    if (bullet) {
      if (!list) html.push('<ul>')
      list = true
      html.push(`<li>${inline(bullet[1])}</li>`)
      continue
    }
    if (list) html.push('</ul>')
    list = false
    const heading = line.match(/^\*\*([^*]+)\*\*$/)
    if (heading) html.push(`<h3>${escapeHtml(heading[1])}</h3>`)
    else if (line.trim()) html.push(`<p${html.length === 0 ? ' class="wn-lead"' : ''}>${inline(line)}</p>`)
  }
  if (list) html.push('</ul>')
  return html.join('')
}

/** First sentence of the lead, as `releaseSummary` does for folded releases. */
const summary = (body) => body.split('\n')[0].replace(/\*\*|`/g, '')

function studyBar() {
  const group = (label, key, items, extra = () => '') => `
    <div class="st-group">
      <span class="st-label">${label}</span>
      <div class="st-seg" role="group" aria-label="${label}">
        ${items.map((item) => `<button type="button" data-set="${key}" data-value="${item.id}" aria-pressed="${state[key] === item.id}">${item.label}${extra(item)}</button>`).join('')}
      </div>
    </div>`
  const current = scenario()
  study.innerHTML = `
    <strong class="st-title">Nouveautés après une mise à jour</strong>
    ${group('Cas', 'scenario', SCENARIOS, (item) => `<small>${item.hint}</small>`)}
    ${current.slides?.length ? group('Disposition', 'layout', LAYOUTS) : ''}
    ${narrow.matches ? '' : group('Écran', 'device', DEVICES)}
    ${group('Thème', 'theme', THEMES)}
    <button type="button" class="st-replay" data-reopen>Rejouer</button>`
  document.documentElement.style.setProperty('--study-h', `${study.offsetHeight}px`)
}

function slideMedia(id) {
  const theme = state.theme
  const { alt } = HIGHLIGHTS[id]
  if (id === 'extension') {
    return `<div class="wn-shot-ext" role="img" aria-label="${escapeHtml(alt)}">
      <img class="wn-shot-page" src="media/ext-page-${theme}.webp" alt="">
      <img class="wn-shot-popup" src="media/ext-popup-${theme}.webp" alt="">
    </div>`
  }
  // Only light captures exist yet for these two: the capture mode will make both themes.
  return `<img class="wn-shot-img" src="media/${id}-light.webp" alt="${escapeHtml(alt)}">`
}

function slide(id, index, total) {
  const item = HIGHLIGHTS[id]
  return `<section class="wn-slide" aria-roledescription="diapositive" aria-label="${index + 1} sur ${total}">
    <figure class="wn-stage">${slideMedia(id)}</figure>
    <div class="wn-copy">
      <p class="wn-kicker">Nouveau · ${item.version}</p>
      <h2>${item.title}</h2>
      <p class="wn-body">${item.body}</p>
      ${item.action ? `<button type="button" class="wn-btn wn-secondary wn-try" data-try="${id}">${item.action}${ICONS.arrow}</button>` : ''}
    </div>
  </section>`
}

function release(version, { latest, foldable }) {
  const note = NOTES[version]
  const open = !foldable || state.expanded.has(version)
  const row = `${foldable ? `<span class="wn-chevron">${ICONS.chevron}</span>` : ''}
    <span class="wn-release-name">Sillage ${version}</span>
    <span class="wn-release-date">${note.date}</span>
    ${latest ? '<span class="wn-badge">Installée</span>' : ''}`
  return `<article class="wn-release${open ? ' is-open' : ''}${foldable ? ' is-foldable' : ''}" data-release="${version}">
    ${foldable ? `<button type="button" class="wn-release-row" data-toggle="${version}" aria-expanded="${open}">${row}</button>` : `<div class="wn-release-row">${row}</div>`}
    <div class="wn-release-body">${open ? markdown(note.body) : `<p class="wn-summary">${escapeHtml(summary(note.body))}</p>`}</div>
  </article>`
}

function releases(versions) {
  return versions.map((version, index) => release(version, { latest: index === 0, foldable: versions.length > 1 })).join('')
}

const allNotesLink = `<a class="wn-link" href="#" data-all-notes>Toutes les notes de version${ICONS.external}</a>`

function header(current) {
  return `<header class="wn-head">
    <span class="wn-logo">${LOGO}</span>
    <h1 id="wn-title">Nouveautés</h1>
    <span class="wn-range">${current.from} → ${current.to}</span>
    <button type="button" class="wn-icon-btn" data-close aria-label="Fermer">${ICONS.x}</button>
  </header>`
}

function sliderDialog(current) {
  const total = current.slides.length + 1
  const dots = Array.from({ length: total }, (_, index) =>
    `<button type="button" class="wn-dot" data-dot="${index}" aria-label="${index === total - 1 ? 'Et aussi' : HIGHLIGHTS[current.slides[index]].title}"></button>`).join('')
  return `<div class="wn-overlay" data-close></div>
  <div class="wn-dialog wn-layout-${state.layout}" role="dialog" aria-modal="true" aria-labelledby="wn-title">
    ${header(current)}
    <div class="wn-track">
      ${current.slides.map((id, index) => slide(id, index, total)).join('')}
      <section class="wn-slide wn-notes-slide" aria-roledescription="diapositive" aria-label="${total} sur ${total}">
        <div class="wn-notes-head"><h2>Et aussi</h2>${allNotesLink}</div>
        <div class="wn-notes">${releases(current.notes)}</div>
      </section>
    </div>
    <footer class="wn-foot">
      <div class="wn-dots">${dots}</div>
      <div class="wn-nav">
        <button type="button" class="wn-btn wn-ghost" data-prev>Précédent</button>
        <button type="button" class="wn-btn sg-primary" data-next>Suivant</button>
      </div>
    </footer>
  </div>`
}

function notesDialog(current) {
  return `<div class="wn-overlay" data-close></div>
  <div class="wn-dialog wn-notes-only" role="dialog" aria-modal="true" aria-labelledby="wn-title">
    ${header(current)}
    <div class="wn-notes-scroll"><div class="wn-notes">${releases(current.notes)}</div></div>
    <footer class="wn-foot">
      ${allNotesLink}
      <div class="wn-nav"><button type="button" class="wn-btn sg-primary" data-close>C'est noté</button></div>
    </footer>
  </div>`
}

function toast(current) {
  return `<div class="wn-toaster">
    <div class="wn-toast" role="status">
      <span class="wn-toast-icon">${LOGO}</span>
      <div class="wn-toast-main">
        <p class="wn-toast-label">Mise à jour installée</p>
        <p class="wn-toast-title">Sillage ${current.to}</p>
        <p class="wn-toast-text">${escapeHtml(summary(NOTES[current.to].body))}</p>
        <div class="wn-toast-actions"><button type="button" class="wn-btn wn-secondary wn-sm" data-toast-notes>Voir les notes</button></div>
      </div>
      <button type="button" class="wn-icon-btn wn-toast-close" data-close aria-label="Fermer">${ICONS.x}</button>
    </div>
  </div>`
}

function closedCard(current) {
  const because = state.closedBecause ?? `Fermé : ${current.to} est notée comme vue sur ce compte, sur tous ses appareils.`
  return `<div class="wn-closed">
    <p>${because}</p>
    <p>Réglages › Notes de version › <em>Revoir les nouveautés</em> la rouvre.</p>
    <button type="button" class="wn-btn wn-secondary wn-sm" data-reopen>Rouvrir</button>
  </div>`
}

function content() {
  const current = scenario()
  if (!state.open) return closedCard(current)
  if (current.toast && !state.toastNotes) return toast(current)
  if (current.slides?.length) return sliderDialog(current)
  return notesDialog(current)
}

const phoneMode = () => narrow.matches || state.device === 'phone'

function render() {
  document.documentElement.dataset.theme = state.theme
  history.replaceState(null, '', `?s=${state.scenario}&l=${state.layout}&d=${state.device}&t=${state.theme}`)
  studyBar()
  if (state.expandedFor !== state.scenario) {
    state.expanded = new Set([scenario().notes[0]])
    state.expandedFor = state.scenario
  }
  const kind = phoneMode() ? 'phone' : 'desktop'
  const screen = `<div class="wn-screen wn-${kind}" style="background-image:url(media/backdrop-${kind}-${state.theme}.webp)">${content()}</div>`
  stage.innerHTML = narrow.matches || kind === 'desktop'
    ? screen
    : `<div class="wn-device-wrap"><div class="wn-device">${screen}</div></div>`
  fitDevice()
  state.slide = 0
  const track = stage.querySelector('.wn-track')
  if (track) track.addEventListener('scroll', () => syncSlide(track), { passive: true })
  syncFooter()
}

/** Scales the phone frame to the height left under the study bar. */
function fitDevice() {
  const device = stage.querySelector('.wn-device')
  if (!device) return
  const available = stage.clientHeight - 32
  device.style.setProperty('--s', String(Math.min(1, available / 868)))
}

function syncSlide(track) {
  const index = Math.round(track.scrollLeft / track.clientWidth)
  if (index === state.slide) return
  state.slide = index
  syncFooter()
}

function syncFooter() {
  const dots = [...stage.querySelectorAll('.wn-dot')]
  if (!dots.length) return
  dots.forEach((dot, index) => dot.setAttribute('aria-current', String(index === state.slide)))
  const last = state.slide === dots.length - 1
  const prev = stage.querySelector('[data-prev]')
  const next = stage.querySelector('[data-next]')
  prev.style.visibility = state.slide === 0 ? 'hidden' : 'visible'
  next.textContent = last ? "C'est noté" : 'Suivant'
}

function go(index) {
  const track = stage.querySelector('.wn-track')
  if (!track) return
  const bounded = Math.max(0, Math.min(index, track.children.length - 1))
  track.scrollTo({ left: bounded * track.clientWidth, behavior: reducedMotion.matches ? 'auto' : 'smooth' })
}

function close(because = null) {
  state.open = false
  state.toastNotes = false
  state.closedBecause = because
  render()
}

study.addEventListener('click', (event) => {
  const button = event.target.closest('button')
  if (!button) return
  if (button.dataset.set) {
    state[button.dataset.set] = button.dataset.value
    state.open = true
    state.toastNotes = false
  }
  if (button.dataset.reopen !== undefined) {
    state.open = true
    state.toastNotes = false
  }
  render()
})

stage.addEventListener('click', (event) => {
  const target = event.target.closest('[data-close], [data-next], [data-prev], [data-dot], [data-toggle], [data-try], [data-toast-notes], [data-reopen], [data-all-notes]')
  if (!target) return
  const data = target.dataset
  if (data.allNotes !== undefined) {
    event.preventDefault()
    close(`« Toutes les notes de version » mène à Réglages › Notes de version ; ${scenario().to} est notée comme vue.`)
  } else if (data.close !== undefined) close()
  else if (data.next !== undefined) {
    const dots = stage.querySelectorAll('.wn-dot').length
    if (state.slide >= dots - 1) close()
    else go(state.slide + 1)
  } else if (data.prev !== undefined) go(state.slide - 1)
  else if (data.dot !== undefined) go(Number(data.dot))
  else if (data.try) close(`« ${HIGHLIGHTS[data.try].action} » mène à ${HIGHLIGHTS[data.try].destination} et ferme la fenêtre ; ${scenario().to} est notée comme vue.`)
  else if (data.toastNotes !== undefined) {
    state.toastNotes = true
    render()
  } else if (data.reopen !== undefined) {
    state.open = true
    state.toastNotes = false
    render()
  } else if (data.toggle) {
    const version = data.toggle
    if (state.expanded.has(version)) state.expanded.delete(version)
    else state.expanded.add(version)
    const article = stage.querySelector(`[data-release="${version}"]`)
    const index = scenario().notes.indexOf(version)
    article.outerHTML = release(version, { latest: index === 0, foldable: true })
  }
})

document.addEventListener('keydown', (event) => {
  if (!state.open) return
  if (event.key === 'Escape') close()
  if (!stage.querySelector('.wn-track')) return
  if (event.key === 'ArrowRight') go(state.slide + 1)
  if (event.key === 'ArrowLeft') go(state.slide - 1)
})

narrow.addEventListener('change', render)
addEventListener('resize', () => {
  document.documentElement.style.setProperty('--study-h', `${study.offsetHeight}px`)
  fitDevice()
})

render()
