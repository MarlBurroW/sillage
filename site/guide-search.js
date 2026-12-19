// Normalize the local index once, including the headings that can be deep-linked.
function guideSearchIndex(pages, french) {
  const clean = (text) => normalizeSearch(text).replace(/[^a-z0-9]+/g, ' ').trim()
  const filler = new Set((french
    ? 'comment est ce que je peux puis ou un une le la les des de du a l d sur avec dans mon ma mes me se depuis pour et en au sont il peut on sillage'
    : 'how can could do i you where is are a an the my in to of on from with for and sillage'
  ).split(' '))
  const generic = new Set((french
    ? 'utiliser ouvrir acceder activer desactiver ajouter configurer changer voir trouver'
    : 'use open access enable disable add configure set up change view find'
  ).split(' '))
  const content = (text) => text.split(' ').filter((word) => !filler.has(word))
  const entries = pages.map((page) => {
    const terms = clean(page.terms)
    return {
      page, title: clean(page.title), terms, keywords: content(terms).join(' '),
      detail: clean([page.topic, page.summary, page.slug].join(' ')),
      headings: page.headings.map((heading) => ({ heading, text: clean(heading.text) })),
    }
  })

  function rank(words, phrase) {
    // At most one result per page. A literal heading always opens that section.
    const short = words.join(' ')
    const results = []
    for (const { page, title, terms, keywords, detail, headings } of entries) {
      let best = 0
      let section = ''
      let heading
      for (const candidate of headings) {
        const count = words.filter((word) => candidate.text.includes(word)).length
        if (count > best || (count === best && candidate.text.includes(phrase) && !section.includes(phrase)) ||
            candidate.text === phrase) {
          best = count
          section = candidate.text
          heading = candidate.heading
          if (section === phrase) break
        }
      }
      // The short label leads the terms. Prefer “Projects” over an incidental
      // mention of “project” in another title.
      const named = terms.startsWith(phrase) || terms.startsWith(short)
      let score = (title.includes(phrase) ? 10 : 0) + (named ? 14 : 0)
      if (words.length > 1 && (terms.includes(phrase) || keywords.includes(short))) score += 7
      for (const word of words) {
        if (title.includes(word)) score += 6
        else if (section.includes(word) || terms.includes(word)) score += 4
        else if (detail.includes(word)) score++
        else { score = 0; break }
      }
      if (!score) continue
      const specific = section === phrase ||
        (best === words.length && !title.includes(phrase) && !named && !terms.includes(phrase))
      // “Open project” in one heading beats “project” in the page title
      // and “open” in a heading about a different task.
      if (specific && words.length > 1) score += 6
      const exact = title === phrase ? 2 : section === phrase ? 1 : 0
      results.push({ page, heading: specific ? heading : null, score, exact })
    }
    return results.sort((a, b) => b.exact - a.exact || b.score - a.score)
  }

  return (value) => {
    const phrase = clean(value)
    if (!phrase) return { words: [], matches: [] }
    let words = [...new Set(content(phrase))]
    if (!words.length) words = phrase.split(' ')
    let matches = rank(words, phrase)
    // Only fall back to “voice mode” if “enable voice mode” finds nothing.
    // Keep unknown nouns so a missing subject still produces an empty list.
    if (!matches.length && words.length > 1) {
      const shorter = words.filter((word) => !generic.has(word))
      if (shorter.length && shorter.length < words.length) {
        words = shorter
        matches = rank(words, words.join(' '))
      }
    }
    return { words, matches }
  }
}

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
  const directory = dialog.querySelector('.guide-directory')
  const sections = directory.querySelector('.guide-sections')
  const title = directory.querySelector('h2')
  const articles = directory.querySelector('.guide-articles')
  const closeButton = dialog.querySelector('[data-dialog-close]')
  const compact = matchMedia('(max-width: 48em)')
  const base = new URL('guide/', browse.href)
  const french = document.documentElement.lang === 'fr'
  const topic = document.querySelector('.guide-hero')?.dataset.section
  let search
  let pages
  let loading = false
  let selected = 0
  let browsing = false

  // Keep the index useful with just a pointer. On small screens the same
  // columns become successive views, so no sideways scrolling is required.
  function showDirectory(visible) {
    directory.hidden = !visible
    list.hidden = status.hidden = visible
    browse.firstElementChild.hidden = visible
    browse.lastElementChild.hidden = !visible
    if (!visible) return
    input.setAttribute('aria-expanded', 'false')
    input.removeAttribute('aria-activedescendant')
    directory.removeAttribute('data-reading')
    if (!sections.childElementCount) {
      const topics = new Map(pages.map((page) => [page.section, page.topic]))
      for (const [id, label] of topics) {
        const button = document.createElement('button')
        button.type = 'button'
        button.dataset.section = id
        button.textContent = label
        const count = document.createElement('span')
        count.textContent = pages.filter((page) => page.section === id).length
        button.append(count)
        button.addEventListener('click', () => {
          choose(button)
          directory.setAttribute('data-reading', '')
          if (compact.matches) title.focus({ preventScroll: true })
        })
        sections.append(button)
      }
      choose(sections.querySelector('[data-section="' + topic + '"]') || sections.firstElementChild)
    }
    activeSection().focus()
  }

  function activeSection() {
    return sections.querySelector('[aria-pressed="true"]')
  }

  function choose(button) {
    for (const entry of sections.children) {
      entry.setAttribute('aria-pressed', String(entry === button))
      entry.tabIndex = entry === button || compact.matches ? 0 : -1
    }
    const group = pages.filter((page) => page.section === button.dataset.section)
    title.textContent = group[0].topic
    title.dataset.section = button.dataset.section
    articles.replaceChildren(...group.map((page) => {
      const link = document.createElement('a')
      link.href = new URL(page.slug + '.html', base)
      if (location.pathname === link.pathname) link.setAttribute('aria-current', 'page')
      const name = document.createElement('strong')
      name.textContent = page.title
      const summary = document.createElement('span')
      summary.textContent = page.summary
      link.append(name, summary)
      return link
    }))
    articles.scrollTop = 0
  }

  function backToTopics() {
    directory.removeAttribute('data-reading')
    activeSection().focus()
  }
  directory.querySelector('.guide-return').addEventListener('click', backToTopics)
  directory.addEventListener('keydown', (event) => {
    const row = event.target.closest('.guide-sections button, .guide-articles a')
    if (event.key === 'ArrowLeft' && !sections.contains(event.target)) {
      backToTopics()
    } else if (event.key === 'ArrowRight' && sections.contains(row)) {
      row.click()
      articles.firstElementChild.focus()
    } else if (row && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      const entries = row.parentElement.children
      const i = Array.prototype.indexOf.call(entries, row)
      const next = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: -1 }
      const target = entries[(next[event.key] + entries.length) % entries.length]
      if (!compact.matches && sections.contains(row)) choose(target)
      target.focus()
    } else return
    event.preventDefault()
  })
  compact.addEventListener('change', () => {
    if (!sections.childElementCount) return
    for (const entry of sections.children) entry.tabIndex = compact.matches || entry === activeSection() ? 0 : -1
    // Do not hide a reader's focus if they turn the phone sideways.
    if (!directory.hidden) directory.toggleAttribute('data-reading', !sections.contains(document.activeElement))
  })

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
    if (browsing) return showDirectory(true)
    if (!directory.hidden) showDirectory(false)
    const { words, matches } = search(input.value)
    // In an article, the empty finder offers the other pages of its topic.
    // On the main docs page it starts with the first steps.
    const group = pages.find((page) => page.section === topic) || pages[0]
    const suggestions = words.length ? matches : pages.filter((page) =>
      page.section === group.section && !location.pathname.endsWith('/' + page.slug + '.html')
    ).map((page) => ({ page }))
    const items = suggestions.map(({ page, heading }, index) => {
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
      if (words.length) {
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
    if (!words.length && group.section) status.dataset.section = group.section
    else delete status.dataset.section
    if (!words.length) status.textContent = group.topic
    else if (!count) status.textContent = french ? 'Aucun résultat. Essaie un autre mot.' : 'No results. Try another word.'
    else status.textContent = count + (french ? ' résultat' : ' result') + (count > 1 ? 's' : '')
  }

  async function open(byTopic = false) {
    // When the reader asks for topics, leave the phone keyboard down.
    browsing = byTopic
    input.autofocus = !browsing
    closeButton.autofocus = browsing
    if (browsing) input.value = ''
    showDirectory(false)
    if (!dialog.open) dialog.showModal()
    if (!browsing) {
      input.focus()
      input.select()
    }
    // A quick close and reopen can happen while the index is still in flight.
    if (loading) return
    if (!pages) {
      loading = true
      status.textContent = french ? 'Chargement du guide…' : 'Loading the guide…'
      try {
        const response = await fetch(new URL('search.json', base))
        if (!response.ok) throw new Error()
        const index = await response.json()
        if (!Array.isArray(index) || !index.length || index.some((page) =>
          !page?.section || !page.title || !page.topic || !Array.isArray(page.headings) || !/^[a-z0-9-]+$/.test(page.slug)
        )) throw new Error()
        search = guideSearchIndex(index, french)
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
  trigger.addEventListener('click', () => open())
  const shortcut = document.querySelector('.page-intro a[href="#guides"]')
  shortcut?.setAttribute('aria-haspopup', 'dialog')
  shortcut?.addEventListener('click', (event) => {
    if (!isPlainClick(event)) return
    event.preventDefault()
    open(true)
  })
  browse.addEventListener('click', (event) => {
    // Stay a normal link if the index failed to load, or the reader
    // explicitly asked for every page in one list.
    if (!isPlainClick(event) || !pages || browsing) return
    event.preventDefault()
    open(true)
  })
  fitSearchDialog(dialog, input)
  document.addEventListener('keydown', (event) => {
    if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'k') return
    if (document.querySelector('dialog[open]')) return
    event.preventDefault()
    open()
  })
  input.addEventListener('input', () => {
    browsing = false
    render()
  })
  input.addEventListener('keydown', (event) => {
    if (event.isComposing) return
    if (browsing && ['ArrowUp', 'ArrowDown', 'Enter'].includes(event.key)) {
      if (!directory.hidden) {
        if (compact.matches && directory.hasAttribute('data-reading')) articles.firstElementChild.focus()
        else activeSection().focus()
      }
    } else if (event.key === 'Enter') list.querySelector('[aria-selected="true"]')?.click()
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
