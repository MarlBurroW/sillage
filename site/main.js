// The page's language picks the words this script writes; the pages themselves are translated at build time.
const STRINGS = {
  en: {
    light: 'Switch to the light theme',
    dark: 'Switch to the dark theme',
    openMenu: 'Open navigation',
    closeMenu: 'Close navigation',
    anchor: 'Link to this section: ',
    fit: 'Fit to screen',
    zoom: 'Zoom in',
    loadingCapture: 'Loading screenshot…',
    missingCapture: 'Screenshot unavailable.',
    copied: 'Copied',
    manualCopy: 'Copy manually',
    copyDone: 'Copied to the clipboard.',
    copyFailed: 'Could not access the clipboard. Copy the text manually.',
    megabytes: 'MB',
  },
  fr: {
    light: 'Passer au thème clair',
    dark: 'Passer au thème sombre',
    openMenu: 'Ouvrir la navigation',
    closeMenu: 'Fermer la navigation',
    anchor: 'Lien vers cette section\u00a0: ',
    fit: 'Ajuster à l’écran',
    zoom: 'Agrandir',
    loadingCapture: 'Chargement de la capture…',
    missingCapture: 'Capture indisponible.',
    copied: 'Copié',
    manualCopy: 'Copie manuelle',
    copyDone: 'Copié dans le presse-papiers.',
    copyFailed: 'Presse-papiers inaccessible. Copie le texte à la main.',
    megabytes: 'Mo',
  },
}
const t = STRINGS[document.documentElement.lang] || STRINGS.en

const THEME_KEY = 'sillage-site-theme'
const root = document.documentElement
const systemDark = matchMedia('(prefers-color-scheme: dark)')
const themeToggles = document.querySelectorAll('[data-theme-toggle], [data-daylight]')
const darkSources = [...document.querySelectorAll('picture source[media*="dark"]')].map((source) => ({
  source,
  media: source.media.replace(/(?: and )?\(prefers-color-scheme: dark\)/, '') || 'all',
}))
const darkMeta = document.querySelector('meta[name="theme-color"][media*="dark"]')
const lightMeta = document.querySelector('meta[name="theme-color"][media*="light"]')

function storedTheme() {
  try {
    const theme = localStorage.getItem(THEME_KEY)
    return theme === 'dark' || theme === 'light' ? theme : null
  } catch {
    return null
  }
}

function applyTheme(theme) {
  const dark = theme === 'dark'
  root.dataset.theme = theme
  // Picture and browser chrome otherwise follow the OS, ignoring our switch.
  darkSources.forEach(({ source, media }) => { source.media = dark ? media : 'not all' })
  if (darkMeta) darkMeta.media = dark ? 'all' : 'not all'
  if (lightMeta) lightMeta.media = dark ? 'not all' : 'all'
  for (const themeToggle of themeToggles) {
    const label = dark ? t.light : t.dark
    themeToggle.setAttribute('aria-label', label)
    themeToggle.title = label
  }
}

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')

/**
 * The new theme spreads from the toggle as a circle, like a ring on water. Browsers without view
 * transitions, and readers who ask for less motion, get the switch at once.
 */
let switching
function switchTheme(next, origin, sky) {
  if (!document.startViewTransition || reducedMotion.matches) {
    applyTheme(next)
    return
  }
  // Set before the old state is captured: the whole page, top bar included, is one picture.
  const echoes = sky && 'registerProperty' in CSS
  root.dataset.themeSwitching = echoes ? 'sky' : 'bar'
  if (echoes) {
    root.style.setProperty('--echo-center', origin.x + 'px ' + origin.y + 'px')
  }
  const transition = document.startViewTransition(() => applyTheme(next))
  switching = transition
  transition.ready.then(() => {
    const radius = Math.hypot(Math.max(origin.x, innerWidth - origin.x), Math.max(origin.y, innerHeight - origin.y))
    const center = origin.x + 'px ' + origin.y + 'px'
    const frames = echoes
      ? { '--echo-radius': ['0px', radius + 64 + 'px'] }
      : { clipPath: [`circle(0px at ${center})`, `circle(${radius}px at ${center})`] }
    root.animate(frames, {
      duration: echoes ? 1040 : 560,
      easing: echoes ? 'cubic-bezier(.58,.1,.18,1)' : 'cubic-bezier(.25,.7,.2,1)',
      pseudoElement: '::view-transition-new(root)',
    })
  }).catch(() => { /* Skipped transitions still applied the theme. */ })
  transition.finished.finally(() => {
    if (switching !== transition) return
    root.removeAttribute('data-theme-switching')
    root.style.removeProperty('--echo-center')
    switching = null
  })
}

applyTheme(storedTheme() || (systemDark.matches ? 'dark' : 'light'))
for (const themeToggle of themeToggles) {
  themeToggle.addEventListener('click', () => {
    const next = root.dataset.theme === 'dark' ? 'light' : 'dark'
    const bounds = themeToggle.getBoundingClientRect()
    switchTheme(next, { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 }, themeToggle.hasAttribute('data-daylight'))
    try {
      localStorage.setItem(THEME_KEY, next)
    } catch { /* The choice still works for this visit. */ }
  })
  if (themeToggle.hasAttribute('data-daylight')) themeToggle.disabled = false
  else themeToggle.hidden = false
}
systemDark.addEventListener('change', (event) => {
  if (!storedTheme()) applyTheme(event.matches ? 'dark' : 'light')
})

const topbar = document.querySelector('.topbar')
const menuToggle = document.querySelector('[data-menu-toggle]')
const navigation = document.getElementById('site-nav')

if (topbar) {
  const onScroll = () => topbar.toggleAttribute('data-stuck', window.scrollY > 8)
  addEventListener('scroll', onScroll, { passive: true })
  onScroll()
}

if (topbar && menuToggle && navigation) {
  const setMenuOpen = (open) => {
    topbar.toggleAttribute('data-open', open)
    if (open) navigation.scrollTop = 0
    menuToggle.setAttribute('aria-expanded', String(open))
    menuToggle.setAttribute('aria-label', open ? t.closeMenu : t.openMenu)
  }
  menuToggle.addEventListener('click', (event) => {
    const opening = !topbar.hasAttribute('data-open')
    setMenuOpen(opening)
    if (opening && event.detail === 0) navigation.querySelector('a').focus({ preventScroll: true })
  })
  topbar.addEventListener('click', (event) => {
    if (event.target === topbar && topbar.hasAttribute('data-open')) setMenuOpen(false)
  })
  document.addEventListener('focusin', (event) => {
    if (topbar.hasAttribute('data-open') && !topbar.contains(event.target)) setMenuOpen(false)
  })
  navigation.addEventListener('click', (event) => {
    if (event.target.closest('a')) setMenuOpen(false)
  })
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || menuToggle.getAttribute('aria-expanded') !== 'true') return
    setMenuOpen(false)
    menuToggle.focus({ preventScroll: true })
  })
  matchMedia('(max-width: 53.125em)').addEventListener('change', (event) => {
    if (!event.matches) setMenuOpen(false)
  })
  setMenuOpen(false)
  topbar.setAttribute('data-enhanced', '')
  menuToggle.hidden = false
}

// Holding an arrow key down can outpace the browser's history limit.
// Keep the controls and the explicit share link working in that case.
function replaceAddress(url, state = history.state) {
  if (state === history.state && new URL(url, location.href).href === location.href) return
  try {
    history.replaceState(state, '', url)
  } catch (error) {
    if (error.name !== 'SecurityError') throw error
  }
}

// WebKit limits history writes in a burst. Always filter immediately, but
// coalesce rapid edits and never write a pending query after navigation.
let pendingFilter, lastFilterEdit = 0, quickEdits = 0
function writeFilterAddress(url, push) {
  clearTimeout(pendingFilter)
  const previous = location.href
  if (url.href === previous) return
  const now = performance.now()
  quickEdits = !push && now - lastFilterEdit < 150 ? quickEdits + 1 : 0
  lastFilterEdit = now
  if (quickEdits > 20) {
    pendingFilter = setTimeout(() => {
      if (location.href === previous) replaceAddress(url, null)
    }, 150)
  } else if (push) {
    try { history.pushState(null, '', url) } catch (error) {
      if (error.name !== 'SecurityError') throw error
    }
  } else replaceAddress(url, null)
}

// A fragment can be empty, malformed or point at a missing section.
function fragmentTarget(hash = location.hash) {
  if (hash.length < 2) return null
  try { return document.getElementById(decodeURIComponent(hash.slice(1))) } catch { return null }
}

// Keep only the selected options and anchors that exist in both translations.
function syncLanguageLinks(suffix) {
  document.querySelectorAll('[data-lang-switch], [data-lang-menu] a').forEach((link) => {
    const path = link.getAttribute('href').split(/[?#]/)[0]
    link.setAttribute('href', path + suffix)
  })
}

function normalizeSearch(text) {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('œ', 'oe').replaceAll('’', "'")
}

function searchWords(value) {
  return [...new Set(normalizeSearch(value).split(/\s+/).filter(Boolean))]
}

// Questions in the guide and the feature catalog use the same vocabulary.
// Keep literal searches (including code and version numbers) in the tour
// transcript and release notes independent of this normalization.
const noiseWords = new Set((document.documentElement.lang === 'fr'
  ? 'comment est ce que qu quoi pourquoi combien c ca je j ai peux puis ou un une le la les des de du a l d sur avec dans mon ma mes me se depuis pour et en au sont il peut on sillage'
  : 'how much can could do does did have i you it what why where is are a an the my in to of on from with for and sillage'
).split(' '))

function questionWords(value) {
  const tokens = searchWords(value.replace(/[^\p{L}\p{M}\d]+/gu, ' '))
  const words = tokens.filter((word) => !noiseWords.has(word))
  return words.length ? words : tokens
}

// One unmatched word in three is enough to tolerate a detail like
// “morning” without turning “project xyz” into a search for “project”.
function enoughTerms(found, total, subjects = total) {
  return found >= total - Math.floor(subjects / 3)
}

// Index the permanent slug as well as the localized copy. A visitor can
// type "terminal" even when the heading says "Terminaux".
function featureIndex(id, title, keywords = '', body = '') {
  const text = normalizeSearch([id, title, keywords, body].join(' '))
  return {
    id, text, title: normalizeSearch(title), tags: searchWords(keywords),
    prefixes: ' ' + text.replace(/[^\p{L}\d]+/gu, ' '),
  }
}

function featureRank({ id, text, title, tags, prefixes }, words) {
  let score = 0
  let found = 0
  for (let word of words) {
    // Short queries like "git" may match GitHub, but never "agit".
    if (word.length >= 5 && word.endsWith('s') && !text.includes(word)) word = word.slice(0, -1)
    if (word.length <= 3 ? !prefixes.includes(' ' + word) : !text.includes(word)) continue
    found++
    if (id === word || id === word + 's') score += 10
    else if (tags.includes(word)) score += 5
    else if (id.startsWith(word) || tags.some((tag) => tag.startsWith(word))) score++
    if (title.startsWith(word)) score += 4
    else if (title.includes(word)) score += 2
  }
  return enoughTerms(found, words.length) ? score + found * 4 : -1
}

// Keep the full catalog and the home finder searchable by the same words.
// The finder reads an inert copy of features.html, including its keywords.
function catalogEntries(scope) {
  return [...scope.querySelectorAll('[data-feature]')].map((element) => {
    const content = [...element.querySelectorAll('.feature-title, .feature-description, .feature-detail p')]
    return {
      element, content,
      category: element.closest('[data-feature-category]').id,
      edition: element.dataset.editions,
      index: featureIndex(element.id, content[0].firstChild.textContent.trim(), element.dataset.keywords,
        content.slice(1).map((node) => node.textContent).join(' ')),
    }
  })
}

function featureCountLabel(count) {
  return document.documentElement.lang === 'fr'
    ? `${count} ${count <= 1 ? 'fonctionnalité' : 'fonctionnalités'}`
    : `${count} ${count === 1 ? 'feature' : 'features'}`
}

// Highlight in the original text so a search for "resume" also marks "résumé".
// A ligature or an ellipsis can expand to several characters when normalized.
function highlightSearch(words, elements, name = 'search-match') {
  if (typeof Highlight !== 'function' || typeof StaticRange !== 'function' || !('highlights' in CSS)) return
  CSS.highlights.delete(name)
  // Filter on the first keystroke, but avoid painting tens of thousands of single letters.
  const terms = words.filter((word) => word.length > 1)
  if (!terms.length) return
  const matches = new Highlight()
  for (const element of elements) {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = normalizeSearch(node.data)
      let offsets
      if (text.length !== node.length) {
        offsets = []
        for (const part of node.data.matchAll(/\P{M}\p{M}*/gu)) {
          const length = normalizeSearch(part[0]).length
          for (let i = 0; i < length; i++) offsets.push({ start: part.index, end: part.index + part[0].length })
        }
      }
      for (const word of terms) {
        for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + word.length)) {
          const end = at + word.length
          matches.add(new StaticRange({
            startContainer: node, startOffset: offsets ? offsets[at].start : at,
            endContainer: node, endOffset: offsets ? offsets[end - 1].end : end,
          }))
        }
      }
    }
  }
  CSS.highlights.set(name, matches)
}

function searchShortcuts(search, reset) {
  search.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && search.value) {
      event.preventDefault()
      reset()
    }
  })
  addEventListener('keydown', (event) => {
    if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || document.querySelector('dialog[open]')) return
    const target = event.target
    if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return
    event.preventDefault()
    search.focus()
    search.select()
  })
}

// Panels remain readable without JavaScript. Only complete tab groups are enhanced.
const tabGroups = []
document.querySelectorAll('[data-tabs]').forEach((group) => {
  const tabs = [...group.querySelectorAll('[role="tab"]')]
    .filter((tab) => tab.closest('[data-tabs]') === group)
  const panels = tabs.map((tab) => document.getElementById(tab.getAttribute('aria-controls')))
  if (!tabs.length || panels.some((panel) => !panel)) return

  // A panel the reader chose comes in with a short motion; the one shown at load is simply there.
  const select = (tab, focus = false, chosen = false) => {
    // Move just the gallery highlight. The buttons retain their focus and hit areas.
    if (group.id === 'gallery' && chosen && !reducedMotion.matches) {
      const current = tabs.find((item) => item.getAttribute('aria-selected') === 'true')
      if (current && current !== tab) {
        const from = current.getBoundingClientRect()
        const to = tab.getBoundingClientRect()
        const dx = from.left - to.left
        const dy = from.top - to.top
        tab.style.setProperty('--tab-from', `translate(${dx}px, ${dy}px) scaleX(${from.width / to.width})`)
        group.style.setProperty('--panel-from', dx > 0 ? '-14px' : '14px')
      }
    } else if (group.id === 'gallery') {
      tab.style.removeProperty('--tab-from')
    }
    tabs.forEach((other, index) => {
      const selected = other === tab
      // Mark the choice first. Changing tabIndex on the focused tab can
      // resolve styles immediately, including the first panorama transition.
      panels[index].toggleAttribute('data-chosen', selected && chosen)
      other.setAttribute('aria-selected', String(selected))
      other.tabIndex = selected ? 0 : -1
      panels[index].hidden = !selected
    })
    if (focus) tab.focus({ preventScroll: true })
    if (chosen) group.dispatchEvent(new CustomEvent('tabselect', { detail: tab.getAttribute('aria-controls') }))
  }

  tabs.forEach((tab, index) => {
    tab.disabled = false
    tab.addEventListener('click', () => select(tab, false, true))
    tab.addEventListener('keydown', (event) => {
      const vertical = tab.closest('[role="tablist"]')?.getAttribute('aria-orientation') === 'vertical'
      const previous = vertical ? 'ArrowUp' : 'ArrowLeft'
      const next = vertical ? 'ArrowDown' : 'ArrowRight'
      let target
      if (event.key === previous) target = tabs[(index - 1 + tabs.length) % tabs.length]
      if (event.key === next) target = tabs[(index + 1) % tabs.length]
      if (event.key === 'Home') target = tabs[0]
      if (event.key === 'End') target = tabs[tabs.length - 1]
      if (!target) return
      event.preventDefault()
      select(target, true, true)
    })
  })
  select(tabs.find((tab) => tab.getAttribute('aria-selected') === 'true') || tabs[0])
  group.setAttribute('data-enhanced', '')
  tabGroups.push({ group, tabs, panels, select })
})

function revealHash(hash, follow = false) {
  const target = fragmentTarget(hash)
  if (!target) return
  tabGroups.forEach(({ tabs, panels, select }) => {
    const index = panels.findIndex((panel) => panel === target || panel.contains(target))
    if (index === -1) return
    const wasHidden = panels[index].hidden
    select(tabs[index])
    // A pasted fragment can target a hidden tab. The browser has already
    // tried to scroll to it by the time it fires hashchange.
    if (follow && wasHidden && !target.matches('[data-zoom]')) {
      target.scrollIntoView({ behavior: 'instant', block: 'start' })
    }
  })
}

revealHash(location.hash)
addEventListener('hashchange', () => revealHash(location.hash, true))
// Reveal before the browser follows an anchor, including repeated same-hash clicks.
document.addEventListener('click', (event) => {
  const anchor = event.target.closest('a[href^="#"]')
  if (anchor) revealHash(anchor.getAttribute('href'))
})

// Home has two sets of the same six marks. Only take the set the visitor
// can see, and only for a trip between the overview and an agent profile.
function carryMarks(transition, destination) {
  if (!transition || reducedMotion.matches || !destination) return
  const to = new URL(destination)
  const profiles = document.querySelector('.agent-tabs .tabs')
  const home = document.querySelector('.hero-agents')
  if (home && (!to.pathname.endsWith('/agents.html') || !to.hash.startsWith('#agent-'))) return
  if (profiles && (!location.hash.startsWith('#agent-') || !/\/(index\.html)?$/.test(to.pathname))) return
  const groups = profiles ? [profiles] : [home, document.querySelector('.agent-table')]
  const group = groups.find((list) => {
    const rect = list?.getBoundingClientRect()
    return rect && rect.top >= 0 && rect.bottom <= innerHeight
  })
  if (!group) return
  root.setAttribute('data-carry', '')
  const icons = [...group.querySelectorAll('a > svg:first-child, button > svg:first-child, .yacht svg')]
  for (const icon of icons) {
    const item = icon.closest('a, button')
    const id = item.hash?.slice(1) || item.getAttribute('aria-controls')
    icon.style.viewTransitionName = id
    icon.style.viewTransitionClass = 'agent-mark'
  }
  transition.finished.finally(() => {
    root.removeAttribute('data-carry')
    for (const icon of icons) {
      icon.style.viewTransitionName = ''
      icon.style.viewTransitionClass = ''
    }
  })
}
if (document.querySelector('.hero-agents, .agent-tabs')) {
  addEventListener('pageswap', (event) => carryMarks(event.viewTransition, event.activation?.entry?.url))
  addEventListener('pagereveal', (event) => carryMarks(event.viewTransition, window.navigation?.activation?.from?.url))
}

// Only lift the boat out of the book when the book is on screen. The
// footer also links to the first step, several screens further down.
const guideBoat = document.querySelector('.guidebook .sailboat')
if (guideBoat) {
  addEventListener('pageswap', ({ viewTransition, activation }) => {
    if (!viewTransition || reducedMotion.matches || !activation?.entry?.url) return
    const to = new URL(activation.entry.url)
    if (!to.pathname.endsWith('/docs.html') || !['#start', '#start-open'].includes(to.hash)) return
    const bounds = guideBoat.getBoundingClientRect()
    if (bounds.top < 0 || bounds.bottom > innerHeight) return
    root.dataset.carry = 'boat'
    viewTransition.finished.finally(() => root.removeAttribute('data-carry'))
  })
}

// Long pages: each section heading links to itself, so a reader can share where they are.
if (!document.querySelector('.hero')) {
  document.querySelectorAll('main section[id]:not(.release-month):not(.feature-category)').forEach((section) => {
    const heading = section.querySelector('h2')
    if (!heading || heading.closest('section[id]') !== section || heading.querySelector('.anchor') || section.querySelector('.step-share')) return
    const link = document.createElement('a')
    link.className = 'anchor'
    link.href = `#${section.id}`
    link.textContent = '#'
    link.setAttribute('aria-label', `${t.anchor}${heading.textContent.trim()}`)
    heading.append(link)
  })
}

const guideCard = document.querySelector('.guide-card-toggle')
if (guideCard) {
  guideCard.addEventListener('click', () => {
    guideCard.setAttribute('aria-expanded', String(guideCard.getAttribute('aria-expanded') !== 'true'))
  })
  const menus = document.querySelectorAll('.guide-nav > details')
  function closeMenus(event) {
    for (const menu of menus) {
      if (!menu.open) continue
      if (event.type === 'keydown') menu.querySelector('summary').focus({ preventScroll: true })
      else if (menu.contains(event.target) && !(event.type === 'click' && event.target.closest('a'))) continue
      menu.open = false
    }
  }
  document.addEventListener('click', closeMenus)
  document.addEventListener('focusin', closeMenus)
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeMenus(event)
  })
  function translateHeading() {
    const alternate = fragmentTarget()?.dataset.alternate
    syncLanguageLinks(alternate ? '#' + alternate : '')
  }
  addEventListener('hashchange', translateHeading)
  translateHeading()
}

// Long articles mark the last heading above a third of the screen.
const contents = document.querySelector('[data-guide-toc], [data-devblog-toc], .chapter-nav')
if (contents) {
  const entries = [...contents.querySelectorAll('a[href^="#"]')]
    .map((link) => ({
      link,
      compact: document.querySelector(`.guide-section-fold a[href="${link.hash}"]`),
      heading: document.getElementById(decodeURIComponent(link.hash.slice(1))),
    }))
    .filter(({ heading }) => heading)
  let picker
  if (contents.matches('.chapter-nav')) {
    // A native picker fits even the longest translated chapter on a narrow phone.
    const label = contents.getAttribute('aria-label')
    picker = document.createElement('select')
    picker.setAttribute('aria-label', label)
    picker.add(new Option(label, '#main'))
    for (const { link } of entries) picker.add(new Option(link.textContent, link.hash))
    picker.addEventListener('change', () => { location.hash = picker.value })
    contents.querySelector('.wrap').append(picker)
  }
  if (!guideCard) {
    const sync = () => syncLanguageLinks(entries.some(({ link }) => link.hash === location.hash) ? location.hash : '')
    addEventListener('hashchange', sync)
    sync()
  }
  let active
  let queued = false
  const mark = () => {
    queued = false
    const line = Math.max(innerHeight / 3, topbar.offsetHeight + (picker ? contents.offsetHeight : 64) + 32)
    const current = entries.filter(({ heading }) => heading.getBoundingClientRect().top <= line).at(-1)
    if (active === current) return
    active?.link.removeAttribute('aria-current')
    active?.compact?.removeAttribute('aria-current')
    current?.link.setAttribute('aria-current', 'true')
    current?.compact?.setAttribute('aria-current', 'true')
    if (picker) picker.value = current?.link.hash || '#main'
    active = current
  }
  const queueMark = () => {
    if (!queued) requestAnimationFrame(mark)
    queued = true
  }
  addEventListener('scroll', queueMark, { passive: true })
  addEventListener('resize', queueMark)
  mark()
}

// Keep the results still through a tap until the keyboard actually
// retreats. The visual viewport may shrink without a change to 100dvh.
function fitSearchDialog(dialog, search) {
  const viewport = window.visualViewport
  if (!viewport) return
  function fitSearch() {
    if (viewport.scale !== 1 || innerHeight - viewport.height < 100 || !search.getClientRects().length) {
      dialog.removeAttribute('data-keyboard')
      return
    }
    dialog.dataset.keyboard = viewport.height < 280 ? 'short' : 'open'
    dialog.style.setProperty('--visible-top', viewport.offsetTop + 'px')
    dialog.style.setProperty('--visible-height', viewport.height + 'px')
  }
  search.addEventListener('focus', () => {
    viewport.addEventListener('resize', fitSearch)
    viewport.addEventListener('scroll', fitSearch)
    fitSearch()
  })
  dialog.addEventListener('close', () => {
    if (dialog.open) return
    viewport.removeEventListener('resize', fitSearch)
    viewport.removeEventListener('scroll', fitSearch)
    dialog.removeAttribute('data-keyboard')
  })
}

function enhanceDialog(dialog, onClose) {
  if (!dialog || typeof dialog.showModal !== 'function') return false
  dialog.querySelectorAll('[data-dialog-close], [data-dialog-close-link]').forEach((control) => {
    control.addEventListener('click', () => dialog.close())
  })
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return
    const bounds = dialog.getBoundingClientRect()
    if (event.clientX < bounds.left || event.clientX > bounds.right ||
        event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close()
  })
  // On a direct link the browser follows the fragment *after* showModal,
  // sometimes dropping focus back on the body. Leave user focus alone.
  addEventListener('pageshow', () => {
    if (dialog.open && !dialog.contains(document.activeElement)) {
      dialog.querySelector('[data-dialog-close]')?.focus({ preventScroll: true })
    }
  })
  // A queued close can arrive after the player has opened at a new time.
  if (onClose) dialog.addEventListener('close', () => {
    if (!dialog.open) onClose()
  })
  return true
}

function isPlainClick(event) {
  return !event.defaultPrevented && event.button === 0 &&
    !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
}

const zoomDialog = document.querySelector('[data-zoom-dialog]')
const zoomImage = zoomDialog?.querySelector('[data-zoom-image]')
const zoomTitle = zoomDialog?.querySelector('[data-zoom-title]')
const zoomSize = zoomDialog?.querySelector('[data-zoom-size]')
const zoomViewport = zoomDialog?.querySelector('.zoom-viewport')
const zoomFrame = zoomDialog?.querySelector('.zoom-frame')
const zoomPosition = zoomDialog?.querySelector('[data-zoom-position]')
const zoomMessage = zoomDialog?.querySelector('[data-zoom-message]')
const gallery = tabGroups.find(({ group }) => group.id === 'gallery')
const zoomStatus = zoomDialog?.querySelector('.share-status')
const sharedCapture = () => {
  const target = fragmentTarget()
  return target?.matches('#gallery [data-zoom]') ? target : null
}
let zoomTrigger, zoomPoint

// Keep vertical scrolling and pinch zoom native. Only a deliberate horizontal
// gesture replaces a tap, which would otherwise open the image just swiped away.
function onSwipe(area, move) {
  let start
  area.addEventListener('touchstart', (event) => {
    start = event.touches.length === 1 ? event.touches[0] : null
  }, { passive: true })
  area.addEventListener('touchcancel', () => { start = null })
  area.addEventListener('touchend', (event) => {
    if (!start) return
    const end = event.changedTouches[0]
    const dx = end.clientX - start.clientX
    const dy = end.clientY - start.clientY
    start = null
    if (Math.abs(dx) < Math.max(45, Math.abs(dy) * 1.5)) return
    // Chromium can already have discarded the tap when it delivers touchend.
    if (move(dx < 0 ? 1 : -1) && event.cancelable) event.preventDefault()
  }, { passive: false })
}

function syncZoomImage() {
  const image = zoomTrigger.querySelector('img')
  // A slow tab must not show the previous capture under the new title.
  if (zoomMessage) {
    const ready = image.complete && image.naturalWidth > 0
    zoomMessage.hidden = ready
    zoomImage.hidden = !ready
    zoomSize.disabled = !ready
    if (!ready) {
      zoomMessage.textContent = image.complete ? t.missingCapture + ' ' + image.alt : t.loadingCapture
      return
    }
  }
  let url = image.currentSrc
  let width
  if (zoomDialog.hasAttribute('data-actual-size')) {
    // The last candidate in each capture is its 2x original. Load it only on
    // demand: a 480px preview can otherwise shrink when zoomed on a 1x phone.
    const source = [...zoomTrigger.querySelectorAll('source')].find((item) => matchMedia(item.media).matches) || image
    const [file, size] = source.srcset.split(',').at(-1).trim().split(/\s+/)
    url = file || url
    // Enlarge the preview immediately. A late original can then sharpen it
    // without resizing the viewport or resetting a pan already in progress.
    if (size?.endsWith('w')) width = parseInt(size, 10)
    if (size?.endsWith('x')) width = parseFloat(size) * Number(image.getAttribute('width'))
  }
  zoomImage.style.width = width ? width + 'px' : ''
  if (url) zoomImage.src = url
  else zoomImage.removeAttribute('src')
}

// The fitted picture can have letterboxing on either axis. Remember a point
// in the picture itself so the 2x asset can arrive after the tap.
function pointInCapture(event) {
  const rect = zoomImage.getBoundingClientRect()
  const scale = Math.min(rect.width / zoomImage.naturalWidth, rect.height / zoomImage.naturalHeight)
  const x = .5 + (event.clientX - rect.x - rect.width / 2) / (zoomImage.naturalWidth * scale)
  const y = .5 + (event.clientY - rect.y - rect.height / 2) / (zoomImage.naturalHeight * scale)
  return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : null
}

// With the toolbar button there's no tap position. Start where the subject of
// the thumbnail begins, even if it is far from the top left of the original.
function captureOrigin() {
  if (!zoomTrigger.matches('.crop, [data-zoom-crop]')) return zoomPosition ? { x: .5, y: .5 } : null
  const narrow = zoomTrigger.hasAttribute('data-narrow') && matchMedia('(max-width: 600px)').matches
  const style = getComputedStyle(zoomTrigger)
  const read = (key) => Number(style.getPropertyValue((narrow ? '--n' : '--') + key))
  return { x: read('x'), y: read('y'), width: read('w') }
}

function centerCapture() {
  if (!zoomPoint || !zoomImage.naturalWidth) return
  const { x, y, width } = zoomPoint
  const left = width ? Math.max(0, zoomViewport.clientWidth - width * zoomImage.clientWidth) / 2 : zoomViewport.clientWidth / 2
  zoomViewport.scrollTo(
    x * zoomImage.clientWidth - left,
    y * zoomImage.clientHeight - (width ? 0 : zoomViewport.clientHeight / 2),
  )
  if (zoomImage.complete || zoomImage.style.width) zoomPoint = null
}

function setZoomSize(actualSize, point) {
  // A portrait dialog would shrink to a postage stamp inside a desktop
  // capture on phones. Start at its crop, keep the full image for zoom.
  if (zoomFrame) {
    const crop = zoomTrigger?.dataset.zoomCrop
    if (crop) zoomFrame.dataset.zoomCrop = crop
    else delete zoomFrame.dataset.zoomCrop
    zoomFrame.classList.toggle('crop', !!crop && !actualSize)
  }
  zoomPoint = actualSize ? point ?? captureOrigin() : null
  zoomDialog.toggleAttribute('data-actual-size', actualSize)
  if (actualSize) zoomViewport.tabIndex = 0
  else zoomViewport.removeAttribute('tabindex')
  if (zoomTrigger) syncZoomImage()
  if (zoomSize) {
    const label = zoomSize.querySelector('span')
    zoomSize.setAttribute('aria-pressed', String(actualSize))
    label.textContent = actualSize ? t.fit : t.zoom
    zoomSize.title = label.textContent
  }
  if (zoomPoint) centerCapture()
  else if (zoomViewport) zoomViewport.scrollTo(0, 0)
}

function showCapture(trigger) {
  zoomTrigger = trigger
  const image = trigger.querySelector('img')
  // A tab just revealed can still be waiting for its responsive source.
  image.loading = 'eager'
  zoomImage.alt = image.alt
  if (zoomPosition && gallery?.group.contains(trigger)) {
    const index = gallery.panels.findIndex((panel) => panel.contains(trigger))
    zoomPosition.textContent = `${index + 1} / ${gallery.tabs.length}`
    zoomTitle.textContent = gallery.tabs[index].innerText.trim()
    zoomDialog.dataset.layout = trigger.dataset.layout
    if (zoomStatus) zoomStatus.textContent = ''
    if (sharedCapture()) replaceAddress('#' + trigger.id)
    zoomDialog.querySelectorAll('[data-view]').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.view === trigger.dataset.layout))
    })
  } else if (zoomTitle) {
    zoomTitle.textContent = trigger.closest('figure')?.querySelector('figcaption')?.textContent.trim() || image.alt
  }
  setZoomSize(false)
}

if (gallery) {
  const { group, tabs, panels, select } = gallery
  const panelHash = () => panels.some((item) => location.hash === '#' + item.id)
  group.addEventListener('tabselect', (event) => {
    const hash = '#' + event.detail
    if (panelHash()) replaceAddress(hash)
    syncLanguageLinks(hash)
  })
  const syncPanel = () => {
    const section = fragmentTarget()?.matches('main > section[id]')
    syncLanguageLinks(panelHash() || section ? location.hash : '')
  }
  addEventListener('hashchange', syncPanel)
  syncPanel()
  const move = (delta) => {
    const current = panels.findIndex((panel) => !panel.hidden)
    const next = (current + delta + tabs.length) % tabs.length
    select(tabs[next], false, !zoomDialog?.open)
    if (zoomDialog?.open) showCapture(panels[next].querySelector('[data-layout="' + zoomDialog.dataset.layout + '"]'))
    return true
  }
  // Swiping from a pin should page just like swiping from the image behind it.
  group.querySelectorAll('[data-zoom], .landmarks').forEach((area) => onSwipe(area, move))
  if (zoomPosition) {
    // Both captures belong to the same tab, even on a narrow device where
    // there's only room for one of them on the page.
    zoomDialog.querySelectorAll('[data-view]').forEach((button) => {
      button.addEventListener('click', () => {
        if (button.dataset.view === zoomDialog.dataset.layout) return
        showCapture(zoomTrigger.closest('figure').querySelector('[data-layout="' + button.dataset.view + '"]'))
      })
    })
    const share = zoomDialog.querySelector('[data-zoom-share]')
    if (share && zoomStatus) bindShare(share, zoomStatus, () => '#' + zoomTrigger.id)
    zoomDialog.querySelector('[data-zoom-prev]').addEventListener('click', () => move(-1))
    zoomDialog.querySelector('[data-zoom-next]').addEventListener('click', () => move(1))
    onSwipe(zoomViewport, (delta) => !zoomDialog.hasAttribute('data-actual-size') && move(delta))
    zoomDialog.addEventListener('keydown', (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey || zoomDialog.hasAttribute('data-actual-size')) return
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      event.preventDefault()
      move(event.key === 'ArrowRight' ? 1 : -1)
    })
  }
}

if (zoomImage && enhanceDialog(zoomDialog, () => {
  // Paging, changing devices or rotating the phone can hide the original button.
  const target = zoomTrigger?.getClientRects().length ? zoomTrigger :
    [...(zoomTrigger?.closest('figure')?.querySelectorAll('[data-zoom]') ?? [])].find((item) => item.getClientRects().length)
  if (sharedCapture() && target) {
    replaceAddress('#' + target.closest('[role="tabpanel"]').id)
    gallery.group.scrollIntoView({ behavior: 'instant', block: 'start' })
  }
  if (gallery && target) syncLanguageLinks('#' + target.closest('[role="tabpanel"]').id)
  target?.focus({ preventScroll: true })
  zoomTrigger = null
  setZoomSize(false)
  zoomImage.removeAttribute('src')
  zoomImage.style.width = ''
  zoomImage.alt = ''
  if (zoomTitle) zoomTitle.textContent = ''
})) {
  document.querySelectorAll('[data-zoom]').forEach((trigger) => {
    const image = trigger.querySelector('img')
    if (!image) return
    const refresh = () => {
      if (zoomTrigger === trigger) syncZoomImage()
    }
    image.addEventListener('load', refresh)
    image.addEventListener('error', refresh)
    trigger.addEventListener('click', (event) => {
      if (!isPlainClick(event)) return
      event.preventDefault()
      showCapture(trigger)
      zoomDialog.showModal()
      if (zoomPosition && !reducedMotion.matches && zoomDialog.animate) {
        const from = trigger.getBoundingClientRect()
        const to = zoomDialog.getBoundingClientRect()
        const dx = from.left + from.width / 2 - to.left - to.width / 2
        const dy = from.top + from.height / 2 - to.top - to.height / 2
        const scale = Math.min(1, from.width / to.width)
        zoomDialog.animate([
          { transform: 'translate(' + dx + 'px, ' + dy + 'px) scale(' + scale + ')', opacity: .48 },
          { transform: 'none', opacity: 1 },
        ], { duration: 340, easing: 'cubic-bezier(.2,.8,.2,1)' })
      }
    })
    trigger.disabled = false
  })
  if (gallery) {
    // revealHash has already selected the tab. A link can ask for either
    // device, even when the thumbnail for that device is hidden.
    function openSharedCapture() {
      const trigger = sharedCapture()
      if (trigger) {
        showCapture(trigger)
        if (!zoomDialog.open) zoomDialog.showModal()
      } else if (zoomDialog.open) zoomDialog.close()
    }
    addEventListener('hashchange', openSharedCapture)
    openSharedCapture()
  }
  let drag, moved
  zoomImage.draggable = false
  zoomViewport.addEventListener('pointerdown', (event) => {
    moved = false
    if (event.pointerType !== 'mouse' || event.button || event.target !== zoomImage ||
        !zoomDialog.hasAttribute('data-actual-size')) return
    zoomViewport.setPointerCapture(event.pointerId)
    drag = { x: event.clientX, y: event.clientY, left: zoomViewport.scrollLeft, top: zoomViewport.scrollTop }
  })
  zoomViewport.addEventListener('pointermove', (event) => {
    if (drag && zoomViewport.hasPointerCapture(event.pointerId)) {
      const dx = drag.x - event.clientX
      const dy = drag.y - event.clientY
      if (Math.hypot(dx, dy) > 4) moved = true
      if (moved) zoomViewport.scrollTo(drag.left + dx, drag.top + dy)
    }
  })
  zoomViewport.addEventListener('lostpointercapture', () => { drag = null })
  zoomViewport.addEventListener('click', (event) => {
    if (moved || zoomSize.disabled || !isPlainClick(event)) return
    if (zoomDialog.hasAttribute('data-actual-size')) {
      setZoomSize(false)
    } else if (event.target === zoomImage) {
      const point = pointInCapture(event)
      if (point) setZoomSize(true, point)
    }
  })
  // Arrow keys pan even when the zoom button still has keyboard focus.
  zoomDialog.addEventListener('keydown', (event) => {
    if (!zoomDialog.hasAttribute('data-actual-size') || event.altKey || event.ctrlKey || event.metaKey) return
    const dx = (event.key === 'ArrowRight') - (event.key === 'ArrowLeft')
    const dy = (event.key === 'ArrowDown') - (event.key === 'ArrowUp')
    if (!dx && !dy) return
    event.preventDefault()
    zoomViewport.scrollBy(dx * zoomViewport.clientWidth * .6, dy * zoomViewport.clientHeight * .6)
  })
  zoomImage.addEventListener('load', centerCapture)
  zoomImage.addEventListener('error', () => {
    // The preview is still useful if the high-resolution asset fails.
    if (zoomTrigger && zoomDialog.hasAttribute('data-actual-size')) setZoomSize(false)
  })
  zoomSize?.addEventListener('click', () => {
    setZoomSize(!zoomDialog.hasAttribute('data-actual-size'))
  })
}

// The films (the narrated tour, the two-minute film) play in one dialog. Each <video data-film>
// moves there; a link with data-film-open="<name>" opens its film, and so does its hash.
const filmSection = document.getElementById('film')
const films = new Map([...(filmSection?.querySelectorAll('video[data-film]') ?? [])].map((video) => [video.dataset.film, video]))
const filmDialog = document.querySelector('[data-film-dialog]')
const filmContent = filmDialog?.querySelector('.film-modal-content')
const pauseFilms = () => films.forEach((video) => video.pause())

// WebKit can reset a time set before the first metadata arrives. Start loading
// in the user's click handler and seek only to the last requested position.
const pendingSeeks = new WeakMap()
const filmTime = (film) => pendingSeeks.get(film) ?? film.currentTime
const filmClock = (seconds) => Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0')
function tourStart(hash) {
  const match = /^#tour=(\d{1,4})$/.exec(hash)
  return match ? Number(match[1]) : undefined
}
function seekFilm(film, time) {
  if (!film.readyState) {
    pendingSeeks.set(film, time)
    film.preload = 'metadata'
    return
  }
  pendingSeeks.delete(film)
  film.currentTime = Math.min(time, film.duration)
}

if (films.size && filmContent && enhanceDialog(filmDialog, pauseFilms)) {
  films.forEach((video) => {
    filmContent.append(video)
    video.addEventListener('loadedmetadata', () => {
      if (pendingSeeks.has(video)) seekFilm(video, pendingSeeks.get(video))
    })
    // Pausing in the middle of the first seek can land Chromium back at
    // zero. Restore just that seek, unless another one has superseded it.
    let pausedAt
    video.addEventListener('seeking', () => { pausedAt = undefined })
    video.addEventListener('pause', () => {
      if (video.seeking && !video.played.length) pausedAt = video.currentTime
    })
    video.addEventListener('seeked', () => {
      if (pausedAt && video.paused && video.currentTime === 0) seekFilm(video, pausedAt)
      pausedAt = undefined
    })
  })
  filmSection.setAttribute('data-film-enhanced', '')
  const openFilm = (name, autoplay = false, start) => {
    const film = films.get(name)
    if (!film) return
    pauseFilms()
    films.forEach((video) => { video.hidden = video !== film })
    filmDialog.querySelectorAll('[data-film-title]').forEach((title) => { title.hidden = title.dataset.filmTitle !== name })
    // The still is fetched when the film opens, not on every visit to the page.
    if (!film.poster && film.dataset.poster) film.poster = film.dataset.poster
    filmDialog.dispatchEvent(new CustomEvent('filmopen', { detail: name }))
    if (!filmDialog.open) filmDialog.showModal()
    if (start !== undefined) seekFilm(film, start)
    if (autoplay) film.play().catch(() => { /* Native controls remain available if playback is blocked. */ })
  }
  document.querySelectorAll('a[data-film-open]').forEach((trigger) => {
    trigger.addEventListener('click', (event) => {
      if (!isPlainClick(event)) return
      event.preventDefault()
      openFilm(trigger.dataset.filmOpen || 'film', true, tourStart(trigger.hash))
    })
  })
  // The narration has its own timings in each language. Seek to the displayed time,
  // even on the first play, before the browser has fetched the metadata.
  filmSection.querySelectorAll('[data-chapter]').forEach((button) => {
    const [minutes, seconds] = button.querySelector('span').textContent.split(':').map(Number)
    const start = minutes * 60 + seconds
    button.dataset.start = start
    button.addEventListener('click', () => openFilm('tour', true, start))
  })
  const revealFilmHash = () => {
    const name = location.hash.slice(1)
    const moment = tourStart(location.hash)
    if (moment !== undefined) openFilm('tour', false, moment)
    else if (films.has(name)) openFilm(name)
  }
  addEventListener('hashchange', revealFilmHash)
  revealFilmHash()
}

// The drawing and answers use native radios. Only the address and the
// language switch need scripting, including a direct link from the FAQ.
const situations = document.querySelector('.situations')
if (situations) {
  const choices = [...situations.querySelectorAll('input')]
  const anchor = (radio) => '#' + (radio.id || 'get')
  function restoreSituation() {
    const selected = choices.find((radio) => anchor(radio) === location.hash)
    if (!selected) return
    selected.checked = true
    syncLanguageLinks(location.hash)
  }
  situations.addEventListener('change', (event) => {
    const hash = anchor(event.target)
    replaceAddress(hash)
    syncLanguageLinks(hash)
  })
  addEventListener('hashchange', restoreSituation)
  restoreSituation()
}

// The drawings wait off screen, and each starts its story once it is well in view.
// Without motion or a script the drawings show the end of each run.
const drawings = document.querySelectorAll('.tile-art, .flow, .screens, .guidebook, .relay-scene')
if (drawings.length) {
  const sheets = document.querySelectorAll('.flow, .tile-art, .studio, .harbour, .guidebook')
  const boats = document.querySelectorAll('.agent-table, .relay-scene')
  if ('IntersectionObserver' in window) {
    // These background sheets are several screens below the lake.
    // Load each a screen ahead, then keep it even when its motion pauses.
    function preload(items, rootMargin) {
      if (!items.length) return
      const observer = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          entry.target.setAttribute('data-art-ready', '')
          observer.unobserve(entry.target)
        }
      }, { rootMargin })
      items.forEach((item) => observer.observe(item))
    }
    preload(sheets, '1000px 0px')
    // The fleet sits directly below the gallery. Leave the first screen's
    // bandwidth to the hero and the real product screenshots.
    preload(boats, '480px 0px')
    const watcher = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.intersectionRatio >= 0.4) entry.target.setAttribute('data-running', '')
        else if (!entry.isIntersecting) entry.target.removeAttribute('data-running')
      }
    }, { threshold: [0, 0.4] })
    drawings.forEach((drawing) => watcher.observe(drawing))
  } else {
    for (const drawing of [...sheets, ...boats]) drawing.setAttribute('data-art-ready', '')
    drawings.forEach((drawing) => drawing.setAttribute('data-running', ''))
  }
}

// The catalog's count runs up the first time it comes into view. A reader who arrives with it
// already on screen, or who asked for less motion, simply reads the number.
const featureCount = document.querySelector('.tile-figure span')
if (featureCount && 'IntersectionObserver' in window && !reducedMotion.matches) {
  const total = Number(featureCount.textContent)
  let first = true
  const counter = new IntersectionObserver(([entry]) => {
    if (first) {
      first = false
      if (entry.isIntersecting) return counter.disconnect()
      featureCount.textContent = '0'
      return
    }
    if (entry.intersectionRatio < 0.5) return
    counter.disconnect()
    const start = performance.now()
    const step = (now) => {
      const progress = Math.min((now - start) / 1400, 1)
      featureCount.textContent = String(Math.round(total * (1 - (1 - progress) ** 3)))
      if (progress < 1) requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
  }, { threshold: [0, 0.5] })
  counter.observe(featureCount)
}

// The fallback also supports a private HTTP preview, where Clipboard is unavailable.
async function copyText(value) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value)
      return
    } catch { /* A denied Clipboard permission may still allow a user-initiated copy. */ }
  }
  const focused = document.activeElement
  const field = document.createElement('textarea')
  field.value = value
  field.setAttribute('readonly', '')
  field.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none'
  // Elements outside a modal dialog are inert, including a temporary copy field.
  const container = document.querySelector('dialog[open]') || document.body
  container.append(field)
  field.select()
  try {
    if (!document.execCommand('copy')) throw new Error('Copy unavailable')
  } finally {
    field.remove()
    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true })
  }
}

// Share a stable view without leaking unrelated parameters from the current URL.
function bindShare(button, status, suffix) {
  let reset
  status.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    button.focus({ preventScroll: true })
  })
  status.addEventListener('blur', () => {
    status.textContent = ''
    status.removeAttribute('tabindex')
  })
  button.addEventListener('click', async () => {
    const link = new URL(location.pathname + suffix(), location.href)
    clearTimeout(reset)
    try {
      await copyText(link.href)
      status.textContent = t.copied
    } catch {
      // Leave the whole address selected for a single manual copy. Moving
      // focus away dismisses the address, even inside a modal viewer.
      status.textContent = link.href
      status.tabIndex = -1
      status.focus({ preventScroll: true })
      window.getSelection()?.selectAllChildren(status)
      return
    }
    reset = setTimeout(() => {
      status.textContent = ''
    }, 2500)
  })
}

const copyStatus = document.getElementById('copy-status')
document.querySelectorAll('[data-copy]').forEach((button) => {
  const selector = button.dataset.copy || ''
  const source = document.getElementById(selector.replace(/^#/, ''))
  if (!source) return
  const label = button.querySelector('[data-copy-label]')
  const originalLabel = label?.textContent
  let reset
  button.addEventListener('click', async () => {
    clearTimeout(reset)
    button.removeAttribute('data-copied')
    if (copyStatus) copyStatus.textContent = ''
    try {
      await copyText(source.textContent.trimEnd())
      if (label) label.textContent = t.copied
      button.setAttribute('data-copied', '')
      if (copyStatus) copyStatus.textContent = t.copyDone
    } catch {
      // Keep the command or prompt ready for a manual copy if the browser
      // blocked both clipboard methods, even inside a scrollable code block.
      if (source.getClientRects().length) window.getSelection()?.selectAllChildren(source)
      if (label) label.textContent = t.manualCopy
      if (copyStatus) copyStatus.textContent = t.copyFailed
    }
    reset = setTimeout(() => {
      if (label) label.textContent = originalLabel
      button.removeAttribute('data-copied')
    }, 2500)
  })
  button.disabled = false
  button.hidden = false
})

function githubUrl(value) {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && url.hostname === 'github.com' &&
      !url.username && !url.password && !url.port &&
      url.pathname.startsWith('/MarlBurroW/sillage/releases/') ? url.href : null
  } catch {
    return null
  }
}

// Stable links remain usable if GitHub's public API is unavailable or rate-limited.
async function updateReleaseLinks() {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 5000)
  try {
    const response = await fetch('https://api.github.com/repos/MarlBurroW/sillage/releases/latest', {
      signal: controller.signal,
      headers: { Accept: 'application/vnd.github+json' },
    })
    if (!response.ok) return
    const release = await response.json()
    if (typeof release?.tag_name !== 'string') return
    const assets = Array.isArray(release.assets) ? release.assets : []
    const find = (suffix) => assets.find((candidate) => typeof candidate?.name === 'string' && candidate.name.endsWith(suffix))
    document.querySelectorAll('[data-asset]').forEach((link) => {
      const asset = link.dataset.asset && find(link.dataset.asset)
      const href = asset && githubUrl(asset.browser_download_url)
      if (href) link.href = href
    })
    // Sizes as GitHub lists them, in MiB written MB, like the page's own fallback.
    document.querySelectorAll('[data-asset-size]').forEach((label) => {
      const asset = find(label.dataset.assetSize)
      if (Number.isFinite(asset?.size) && asset.size > 0) label.textContent = `${Math.round(asset.size / 1048576)}\u00a0${t.megabytes}`
    })
  } catch { /* Release information is optional; the page already has working links. */ }
  finally {
    clearTimeout(timeout)
  }
}

if (document.querySelector('[data-asset], [data-asset-size]')) updateReleaseLinks()

// Leave the transfer to the browser. The matching instructions stay
// within reach even if the user cancels or GitHub cannot serve the file.
const setupGuides = [...document.querySelectorAll('.setup-guide a')]
for (const link of document.querySelectorAll('a[data-asset]')) {
  const guide = setupGuides.find((item) => item.dataset.guideFor === link.dataset.asset)
  const steps = link.closest('.package-group')?.querySelector('.package-setup')
  link.addEventListener('click', (event) => {
    if (!isPlainClick(event)) return
    if (steps) steps.open = true
    if (guide) setupGuides.forEach((item) => item.toggleAttribute('data-current', item === guide))
  })
}
