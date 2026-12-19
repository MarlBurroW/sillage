// Keep the full set of links and explanations available before enhancement.
(() => {
  const filter = document.querySelector('[data-platform-filter]')
  if (!filter || typeof syncLanguageLinks !== 'function') return
  const options = [...filter.querySelectorAll('[data-platform]')]
  const rows = document.querySelectorAll('[data-platform-group], [data-platform-note]')
  const instructions = document.querySelectorAll('.package-setup')
  let lastPlatform
  const share = document.querySelector('.install-share')
  const editions = filter.closest('[data-tabs]')
  const stacked = matchMedia('(max-width: 19em)')
  const direction = () => editions.querySelector('[role="tablist"]').setAttribute('aria-orientation', stacked.matches ? 'vertical' : 'horizontal')
  stacked.addEventListener('change', direction)
  direction()
  let query = ''
  // Keep the packages, prerequisites and first-launch notes in sync.
  function applyPlatform() {
    const requested = new URL(location.href).searchParams.get('platform')
    const selected = options.some((option) => option.dataset.platform === requested) ? requested : 'all'
    options.forEach((option) => option.setAttribute('aria-pressed', String(option.dataset.platform === selected)))
    rows.forEach((row) => {
      row.hidden = selected !== 'all' && (row.dataset.platformGroup || row.dataset.platformNote) !== selected
    })
    // A single-platform link brings its instructions along. Leave the
    // reader's disclosure choices alone when only the edition changes.
    if (selected !== lastPlatform) {
      instructions.forEach((note) => { note.open = note.dataset.platformNote === selected })
      lastPlatform = selected
    }
    // Both translations share the edition and comparison anchors.
    query = selected === 'all' ? '' : '?platform=' + selected
    if (share) share.querySelector('[role="status"]').textContent = ''
    const anchor = ['#install', '#install-desktop', '#compare'].includes(location.hash) ? location.hash : ''
    syncLanguageLinks(query + anchor)
  }

  if (share) {
    bindShare(share.querySelector('button'), share.querySelector('[role="status"]'), () => {
      const edition = editions.querySelector('[aria-selected="true"]').getAttribute('aria-controls')
      return (edition === 'install-desktop' ? query : '') + '#' + edition
    })
    share.hidden = false
  }
  editions.addEventListener('tabselect', (event) => {
    replaceAddress('#' + event.detail)
    applyPlatform()
  })
  filter.addEventListener('click', (event) => {
    const button = event.target.closest('[data-platform]')
    if (!button) return
    const url = new URL(location.href)
    if (button.dataset.platform === 'all') url.searchParams.delete('platform')
    else url.searchParams.set('platform', button.dataset.platform)
    url.hash = 'install-desktop'
    replaceAddress(url)
    applyPlatform()
  })
  addEventListener('popstate', applyPlatform)
  addEventListener('hashchange', applyPlatform)
  applyPlatform()
  filter.hidden = false
})()

// The six step links use the same tabs, keys and touch handling as the gallery.
// A shared stop opens directly, without replaying the trip up to it.
const sessionRoute = typeof tabGroups !== 'undefined' && tabGroups.find(({ group }) => group.matches('.first-session'))
if (sessionRoute) {
  const { group, panels, tabs, select } = sessionRoute
  const list = group.querySelector('[role="tablist"]')
  const compact = matchMedia('(max-width: 53.125em)')
  const keys = group.querySelector('.step-keys')
  const share = group.querySelector('.step-share')
  const feedback = share.querySelector('[role="status"]')
  const [back, next] = keys.querySelectorAll('button')
  const current = () => panels.findIndex((panel) => !panel.hidden)
  const direction = () => list.setAttribute('aria-orientation', compact.matches ? 'horizontal' : 'vertical')
  compact.addEventListener('change', direction)
  direction()
  bindShare(share.querySelector('button'), feedback, () => '#' + panels[current()].id)
  share.hidden = false

  function update() {
    const index = current()
    feedback.textContent = ''
    back.setAttribute('aria-disabled', String(index === 0))
    next.setAttribute('aria-disabled', String(index === panels.length - 1))
    const { hash } = location
    const target = document.getElementById(hash.slice(1))
    syncLanguageLinks(target?.matches('#start, .first-step, #guides, .guide-group') ? hash : '')
  }

  function move(delta) {
    const tab = tabs[current() + delta]
    if (!tab) return false
    select(tab, false, true)
    return true
  }
  back.addEventListener('click', () => move(-1))
  next.addEventListener('click', () => move(1))
  onSwipe(group.querySelector('.crossing'), move)
  // Follow the moving shoreline. Reduced motion skips the transition, and
  // several quick steps share one gentle roll instead of restarting it.
  const boat = group.querySelector('.sailboat')
  group.querySelector('.banks').addEventListener('transitionstart', () => {
    if (!boat.animate || boat.getAnimations().length) return
    boat.animate([
      { transform: 'none' },
      { transform: 'translateY(-2%) rotate(-3deg)', offset: .36 },
      { transform: 'translateY(.5%) rotate(1deg)', offset: .75 },
      { transform: 'none' },
    ], { duration: 1100, easing: 'ease-in-out' })
  })
  group.addEventListener('tabselect', (event) => {
    replaceAddress('#' + event.detail)
    update()
  })
  addEventListener('hashchange', () => {
    if (location.hash === '#start') select(tabs[0])
    update()
  })
  update()
  keys.hidden = false
}
