// Shared by the documentation index and every article. The localized index
// is fetched once, only when the reader opens the finder.
(() => {
  const dialog = document.querySelector('.guide-search')
  const trigger = document.querySelector('.guide-search-open')
  const slot = document.querySelector('.guide-search-slot')
  if (!slot || !trigger || typeof enhanceDialog !== 'function' || !enhanceDialog(dialog)) return

  const input = dialog.querySelector('input')
  const list = dialog.querySelector('.guide-results')
  const status = dialog.querySelector('[role="status"]')
  const browse = dialog.querySelector('.guide-browse')
  const base = new URL('guide/', browse.href)
  const french = document.documentElement.lang === 'fr'
  const topic = document.querySelector('.guide-hero')?.dataset.section
  const normalize = (text) => normalizeSearch(text).replace(/[^a-z0-9]+/g, ' ').trim()
  let pages
  let loading = false
  let selected = 0

  // Return one link per guide. A match in a more specific heading can take
  // the reader straight there, using the same id as the table of contents.
  function match(page, words, phrase) {
    const title = normalize(page.title)
    const terms = normalize(page.terms)
    const detail = normalize(page.topic + ' ' + page.summary)
    let best = 0
    let heading
    for (const section of page.headings) {
      const text = normalize(section.text)
      const score = words.filter((word) => text.includes(word)).length
      if (score > best) {
        best = score
        heading = section
      }
    }
    const section = normalize(heading?.text || '')
    // The short label leads the terms. Prefer “Projects” over an incidental
    // mention of “project” in another title.
    const named = terms.startsWith(phrase)
    let score = (title.includes(phrase) ? 10 : 0) + (named ? 14 : 0)
    for (const word of words) {
      if (title.includes(word)) score += 6
      else if (section.includes(word)) score += 4
      else if (terms.includes(word)) score += 3
      else if (detail.includes(word)) score++
      else return null
    }
    const specific = best === words.length && !title.includes(phrase) && !named
    return { page, heading: specific ? heading : null, score }
  }

  function select(index) {
    const options = list.querySelectorAll('a')
    if (!options.length) return
    options[selected]?.setAttribute('aria-selected', 'false')
    selected = (index + options.length) % options.length
    const option = options[selected]
    option.setAttribute('aria-selected', 'true')
    input.setAttribute('aria-activedescendant', option.id)
    option.scrollIntoView({ block: 'nearest', behavior: 'instant' })
  }

  function render() {
    if (!pages) return
    const phrase = normalize(input.value)
    const words = phrase ? [...new Set(phrase.split(' '))] : []
    // In an article, the empty finder offers the other pages of its topic.
    // On the main docs page it starts with the first steps.
    const group = pages.find((page) => page.section === topic) || pages[0]
    const matches = phrase
      ? pages.map((page) => match(page, words, phrase)).filter(Boolean).sort((a, b) => b.score - a.score)
      : pages.filter((page) => page.topic === group.topic && !location.pathname.endsWith('/' + page.slug + '.html')).map((page) => ({ page }))
    const items = matches.map(({ page, heading }, index) => {
      const item = document.createElement('li')
      item.setAttribute('role', 'presentation')
      const link = document.createElement('a')
      link.href = new URL(page.slug + '.html' + (heading ? '#' + heading.id : ''), base)
      link.id = 'guide-result-' + index
      link.tabIndex = -1
      link.setAttribute('role', 'option')
      link.setAttribute('aria-selected', 'false')
      const title = document.createElement('strong')
      title.textContent = heading?.text || page.title
      link.append(title)
      if (phrase) {
        if (page.section) link.dataset.section = page.section
        const context = document.createElement('span')
        context.textContent = heading ? page.title : page.topic
        link.append(context)
      }
      item.append(link)
      return item
    })
    list.replaceChildren(...items)
    highlightSearch(words, items)
    list.scrollTop = 0
    input.removeAttribute('aria-activedescendant')
    input.setAttribute('aria-expanded', String(items.length > 0))
    select(0)
    const count = items.length
    if (!phrase && group.section) status.dataset.section = group.section
    else delete status.dataset.section
    if (!phrase) status.textContent = group.topic
    else if (!count) status.textContent = french ? 'Aucun résultat. Essaie un autre mot.' : 'No results. Try another word.'
    else status.textContent = count + (french ? ' résultat' : ' result') + (count > 1 ? 's' : '')
  }

  async function open() {
    dialog.showModal()
    input.focus()
    input.select()
    // A quick close and reopen can happen while the index is still in flight.
    if (loading) return
    if (!pages) {
      loading = true
      status.textContent = french ? 'Chargement du guide…' : 'Loading the guide…'
      try {
        const response = await fetch(new URL('search.json', base))
        if (!response.ok) throw new Error()
        const index = await response.json()
        if (!Array.isArray(index) || !index.length) throw new Error()
        pages = index
      } catch {
        status.textContent = french ? 'Recherche indisponible. Le guide reste accessible par thème.' : 'Search unavailable. Browse the guide by topic.'
        return
      } finally {
        loading = false
      }
    }
    if (dialog.open) render()
  }

  trigger.querySelector('kbd').textContent = /Mac/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'
  slot.prepend(trigger)
  trigger.hidden = false
  trigger.addEventListener('click', open)
  document.addEventListener('keydown', (event) => {
    if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'k') return
    if (document.querySelector('dialog[open]')) return
    event.preventDefault()
    open()
  })
  input.addEventListener('input', render)
  input.addEventListener('keydown', (event) => {
    if (event.isComposing) return
    if (event.key === 'Enter') list.querySelector('[aria-selected="true"]')?.click()
    else if (event.key === 'ArrowDown') select(selected + 1)
    else if (event.key === 'ArrowUp') select(selected - 1)
    else if (event.key === 'Escape') dialog.close()
    else return
    event.preventDefault()
  })
  // The target may be a heading on the current page.
  dialog.addEventListener('click', (event) => {
    if (event.target.closest('a') && isPlainClick(event)) dialog.close()
  })
})()
