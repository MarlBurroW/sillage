// Releases are already sorted by publication time. A version is an exclusive
// boundary in that list, including when two releases share the same day.
(() => {
  const section = document.getElementById('releases')
  const search = document.getElementById('release-search')
  const since = document.getElementById('release-since')
  const clear = section?.querySelector('[data-clear-search]')
  const status = document.getElementById('release-search-status')
  const empty = document.querySelector('[data-changelog-empty]')
  if (typeof normalizeSearch !== 'function' || !section || !search || !since || !clear || !status || !empty) return

  const french = document.documentElement.lang === 'fr'
  const entries = [...document.querySelectorAll('.release-entry')].map((element) => {
    since.add(new Option((french ? 'Depuis ' : 'Since ') + element.id, element.id))
    return {
      element,
      day: Number(element.querySelector('time').dateTime.slice(-2)),
      folded: element.querySelector('details.release-more'),
      text: normalizeSearch(element.textContent),
    }
  })
  const opened = new Set()

  function countLabel(count) {
    return count + (french ? ' version' : ' release') + (count === 1 ? '' : 's')
  }

  // The text links work on their own. Enhance each with a small chart drawn
  // from the dates on the page, one slot per day, newest month first.
  const months = [...section.querySelectorAll('.changelog-jump a')].map((link) => {
    const group = document.getElementById(link.hash.slice(1))
    const [year, month] = group.id.slice('month-'.length).split('-').map(Number)
    const days = new Date(Date.UTC(year, month, 0)).getUTCDate()
    const label = link.textContent
    const total = document.createElement('span')
    const plot = document.createElement('span')
    plot.setAttribute('aria-hidden', 'true')
    plot.className = 'release-days'
    for (let day = 0; day < days; day++) plot.append(document.createElement('i'))
    link.append(' ', total, plot)
    return { link, group, label, plot, total, releases: entries.filter((entry) => group.contains(entry.element)) }
  })

  function drawMonths() {
    for (const { link, group, label, plot, total, releases } of months) {
      const shown = releases.filter((entry) => !entry.element.hidden)
      group.hidden = link.hidden = !shown.length
      if (!shown.length) continue
      const count = countLabel(shown.length)
      group.querySelector('.month-heading span').textContent = count
      link.setAttribute('aria-label', label + ' ' + count)
      total.textContent = shown.length
      const counts = Array(plot.childElementCount).fill(0)
      for (const entry of shown) counts[entry.day - 1]++
      counts.forEach((value, i) => {
        plot.children[i].style.setProperty('--releases', value)
        plot.children[i].toggleAttribute('data-published', value > 0)
      })
    }
  }

  function apply() {
    const words = searchWords(search.value)
    const limit = since.value ? since.selectedIndex - 1 : entries.length
    const visible = []
    entries.forEach((entry, index) => {
      const match = index < limit && words.every((word) => entry.text.includes(word))
      entry.element.hidden = !match
      if (match) visible.push(entry.element)
      // A match may sit in folded notes. Fold back only the notes opened by the search.
      if (entry.folded && match && words.length && !entry.folded.open) {
        entry.folded.open = true
        opened.add(entry.folded)
      } else if (opened.has(entry.folded) && (!words.length || !match)) {
        entry.folded.open = false
        opened.delete(entry.folded)
      }
    })
    drawMonths()
    clear.hidden = !search.value
    empty.hidden = visible.length > 0
    const [noMatch, latest] = empty.querySelectorAll('h2')
    noMatch.hidden = !limit
    latest.hidden = Boolean(limit)
    status.textContent = countLabel(visible.length)
    highlightSearch(words, visible)
  }

  function syncLinks() {
    const target = document.getElementById(location.hash.slice(1))
    const anchor = target?.matches('.release-entry, .release-month') ? location.hash : ''
    syncLanguageLinks((since.value ? '?since=' + since.value : '') + anchor)
  }

  function restore() {
    const url = new URL(location.href)
    search.value = url.searchParams.get('q') || ''
    const version = url.searchParams.get('since')
    since.value = entries.some(({ element }) => element.id === version) ? version : ''
    apply()
    const target = document.getElementById(location.hash.slice(1))
    if (target?.matches('.release-entry, .release-month') && target.hidden) {
      // A link to a specific release takes priority over stale filters.
      since.value = search.value = ''
      apply()
    }
    writeUrl({ keepHash: true })
    const notes = target?.querySelector(':scope > .release-body .release-more')
    if (notes) notes.open = true
  }

  function writeUrl({ push = false, keepHash = false }) {
    const url = new URL(location.href)
    const query = search.value.trim()
    if (query) url.searchParams.set('q', query)
    else url.searchParams.delete('q')
    if (since.value) url.searchParams.set('since', since.value)
    else url.searchParams.delete('since')
    if (!keepHash) url.hash = ''
    if (url.href !== location.href) history[push ? 'pushState' : 'replaceState'](null, '', url)
    syncLinks()
  }

  function update(push) {
    writeUrl({ push })
    apply()
    if (section.getBoundingClientRect().top < 0 || matchMedia('(max-width: 760px)').matches) {
      section.scrollIntoView({ behavior: 'instant', block: 'start' })
    }
  }

  function resetSearch() {
    search.value = ''
    update()
    search.focus({ preventScroll: true })
  }

  search.addEventListener('input', () => update())
  since.addEventListener('change', () => update(true))
  searchShortcuts(search, resetSearch)
  clear.addEventListener('click', resetSearch)
  empty.querySelector('[data-reset-search]').addEventListener('click', () => {
    since.value = ''
    resetSearch()
  })
  addEventListener('popstate', restore)
  addEventListener('hashchange', restore)
  document.documentElement.setAttribute('data-catalog-ready', '')
  restore()
})()
