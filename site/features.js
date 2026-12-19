(() => {
  const catalog = document.getElementById('catalog')
  const search = document.getElementById('feature-search')
  const topic = document.getElementById('feature-topic')
  const edition = document.getElementById('feature-edition')
  const resultCount = document.getElementById('catalog-result-count')
  const empty = document.querySelector('[data-catalog-empty]')
  const clearSearch = document.querySelector('[data-clear-search]')
  if (typeof normalizeSearch !== 'function' || !catalog || !search || !topic || !edition || !resultCount || !empty || !clearSearch) return

  const french = document.documentElement.lang === 'fr'
  const categories = [...document.querySelectorAll('[data-feature-category]')]
  const links = [...document.querySelectorAll('[data-category]')]
  for (const link of links) topic.add(new Option(link.textContent.trim(), link.dataset.category))

  // Eight subjects, eight points of the compass. Always take the short arc.
  const needle = document.querySelector('.bearing')
  let bearing = 31
  function pointTo(category) {
    const index = links.findIndex((link) => link.dataset.category === category)
    const target = index < 0 ? 31 : (index * 360) / links.length
    bearing += ((target - bearing) % 360 + 540) % 360 - 180
    needle?.style.setProperty('--bearing', bearing + 'deg')
  }
  for (const link of links) {
    link.addEventListener('pointerenter', () => pointTo(link.dataset.category))
    link.addEventListener('focus', () => pointTo(link.dataset.category))
    link.addEventListener('blur', () => pointTo(topic.value))
  }
  links[0]?.parentElement.addEventListener('pointerleave', () => pointTo(topic.value))
  const features = catalogEntries(catalog)
  const autoOpened = new Set()
  const rows = new Map(categories.map((group) => [group, [...group.querySelectorAll('[data-feature]')]]))

  // Sort within each topic, then promote the topic with the best match.
  // Sort from the original document order so a reset restores it exactly.
  function prioritize(items, scores) {
    if (items.length < 2) return
    const ordered = [...items].sort((a, b) => scores.get(b) - scores.get(a))
    const parent = ordered[0].parentElement
    ordered.forEach((element, index) => {
      const current = parent.children[index]
      if (current !== element) parent.insertBefore(element, current)
    })
  }

  function currentTarget() {
    try { return document.getElementById(decodeURIComponent(location.hash.slice(1))) } catch { return null }
  }

  function writeUrl({ push = false, hash } = {}) {
    const url = new URL(location.href)
    if (search.value.trim()) url.searchParams.set('q', search.value.trim())
    else url.searchParams.delete('q')
    if (edition.value !== 'all') url.searchParams.set('edition', edition.value)
    else url.searchParams.delete('edition')
    if (hash !== undefined) url.hash = hash
    if (url.href !== location.href) history[push ? 'pushState' : 'replaceState'](null, '', url)
    // Keep the subject, edition and exact feature, but not words from the other language.
    const anchor = currentTarget()?.matches('#catalog, [data-feature-category], [data-feature]') ? url.hash : ''
    syncLanguageLinks((edition.value === 'all' ? '' : '?edition=' + edition.value) + anchor)
  }

  function applyFilters() {
    const words = searchWords(search.value)
    // A single letter can match almost every row. Wait for a term we
    // can highlight before expanding all those explanations.
    const showDetails = words.some((word) => word.length > 1)
    const scores = new Map()
    const matches = []
    let total = 0
    catalog.toggleAttribute('data-catalog-searching', words.length > 0)
    for (const { element, content, category, edition: available, index } of features) {
      const score = featureRank(index, words)
      const visible = (topic.value === 'all' || topic.value === category)
        && (edition.value === 'all' || available === 'both' || available === edition.value)
        && score >= 0
      scores.set(element, visible ? score : 0)
      element.hidden = !visible
      if (visible) {
        if (showDetails) matches.push(...content)
        total++
      }
      // A word can occur only in the explanation. Leave manually opened rows open on reset.
      if (visible && showDetails && !element.open) {
        element.open = true
        autoOpened.add(element)
      } else if (!showDetails && autoOpened.has(element)) {
        element.open = false
        autoOpened.delete(element)
      }
    }
    for (const [group, items] of rows) {
      const count = items.filter((item) => !item.hidden).length
      group.hidden = !count
      if (count) group.querySelector('.category-size').textContent = featureCountLabel(count)
      scores.set(group, Math.max(...items.map((item) => scores.get(item))))
      prioritize(items, scores)
    }
    prioritize(categories, scores)
    links.forEach((link) => {
      if (link.dataset.category === topic.value) link.setAttribute('aria-current', 'true')
      else link.removeAttribute('aria-current')
    })
    pointTo(topic.value)
    highlightSearch(words, matches)
    const filtered = words.length > 0 || edition.value !== 'all' || topic.value !== 'all'
    resultCount.textContent = featureCountLabel(total) + (french
      ? filtered ? ` sur ${features.length}` : ' à découvrir'
      : filtered ? ` of ${features.length}` : ' to explore')
    empty.hidden = total > 0
    clearSearch.hidden = !search.value
    document.querySelector('.catalog-results-bar [data-reset-filters]').hidden = !filtered
  }

  function restoreUrl() {
    const params = new URL(location.href).searchParams
    search.value = params.get('q') || ''
    edition.value = ['desktop', 'server'].includes(params.get('edition')) ? params.get('edition') : 'all'
    const target = currentTarget()
    const feature = features.find(({ element }) => element === target)
    topic.value = categories.includes(target) ? target.id : feature?.category || 'all'
    if (feature) {
      // A permanent feature link must remain useful even after a filtered search.
      search.value = ''
      edition.value = 'all'
    }
    applyFilters()
    if (feature) feature.element.open = true
    writeUrl()
    if (target === catalog || feature || categories.includes(target)) {
      requestAnimationFrame(() => (feature ? target : catalog).scrollIntoView({ behavior: 'instant', block: 'start' }))
    }
  }

  function update(push = false) {
    writeUrl({ push, hash: topic.value === 'all' ? 'catalog' : topic.value })
    applyFilters()
    // Changing a filter halfway down a group should show the first match again.
    catalog.scrollIntoView({ behavior: 'instant', block: 'start' })
  }

  function resetSearch() {
    search.value = ''
    update()
    search.focus({ preventScroll: true })
  }

  // Firefox may leave a partly visible control behind the sticky bars on Shift+Tab.
  document.addEventListener('focusin', (event) => {
    if (event.target.matches(':is(.catalog-topics, .catalog-main) :focus-visible')) {
      event.target.scrollIntoView({ block: 'nearest', behavior: 'instant' })
    }
  })
  links.forEach((link) => link.addEventListener('click', (event) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    topic.value = link.dataset.category
    update(true)
    // Keep keyboard navigation with the filtered list instead of the offscreen topic links.
    if (event.detail === 0) topic.focus({ preventScroll: true })
  }))
  search.addEventListener('input', () => update())
  topic.addEventListener('change', () => update(true))
  edition.addEventListener('change', () => update(true))
  clearSearch.addEventListener('click', resetSearch)
  document.querySelectorAll('[data-reset-filters]').forEach((button) => button.addEventListener('click', () => {
    search.value = ''
    edition.value = 'all'
    topic.value = 'all'
    update(true)
    search.focus({ preventScroll: true })
  }))
  searchShortcuts(search, resetSearch)
  addEventListener('hashchange', restoreUrl)
  addEventListener('popstate', restoreUrl)
  document.documentElement.setAttribute('data-catalog-ready', '')
  restoreUrl()
})()
