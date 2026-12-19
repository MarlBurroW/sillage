// Home page feature finder. The names and links work straight away.
// Fetch the localized catalog once, on demand, for the rest of each entry.
(() => {
  const section = document.querySelector('#capabilities')
  const dialog = document.querySelector('.finder')
  if (!section || typeof enhanceDialog !== 'function' || !enhanceDialog(dialog)) return

  const french = document.documentElement.lang === 'fr'
  const trigger = section.querySelector('.finder-open')
  const input = dialog.querySelector('input')
  const closeButton = dialog.querySelector('[data-dialog-close]')
  const scope = dialog.querySelector('[role="status"]')
  const reset = dialog.querySelector('.finder-scope button')
  const list = dialog.querySelector('[role="listbox"]')
  const detail = dialog.querySelector('.finder-detail')
  const back = dialog.querySelector('.finder-back')
  const pager = dialog.querySelector('.finder-pager')
  const [previous, next] = pager.querySelectorAll('button')
  const position = pager.querySelector('span')
  const browse = dialog.querySelector('.finder-browse')
  const art = detail.querySelector('.finder-art')
  const copy = detail.querySelector('.finder-copy')
  const edition = detail.querySelector('.finder-edition')
  const demo = detail.querySelector('.finder-demo')
  const title = detail.querySelector('h2')
  const description = detail.querySelector('.finder-description')
  const guide = detail.querySelector('.finder-guide')
  const spot = detail.querySelector('.finder-spot')
  const page = detail.querySelector('.finder-page')
  const narrow = matchMedia('(max-width: 46em)')
  const drawings = {
    conversations: 'branches', code: 'inspect', projects: 'branches', context: 'context',
    automation: 'timer', insights: 'survey', sharing: 'remote', editions: 'remote',
  }

  // Read the three currents across, one name from each, to recover catalog
  // order. If the connection drops, these titles still link to the full page.
  const tools = new Map()
  const rows = [...section.querySelectorAll('.current-run:first-child')]
  for (let i = 0; i < rows[0].children.length; i++) {
    for (const row of rows) {
      const name = row.children[i]
      if (!name) continue
      const id = name.dataset.tool
      const label = name.textContent.trim()
      tools.set(id, { id, label, index: featureIndex(id, label), start: name.dataset.tour })
    }
  }

  let state = 'idle'
  let group, matches = [], selected
  async function load(onReturn) {
    if (state === 'loading' || state === 'ready') return
    state = 'loading'
    try {
      const response = await fetch('features.html')
      if (!response.ok) throw new Error()
      // Keep scripts, styles and screenshots inert. Only text and the
      // catalog's own guide and gallery destinations enter the dialog.
      const template = document.createElement('template')
      template.innerHTML = await response.text()
      const entries = catalogEntries(template.content)
      if (!entries.length) throw new Error()
      for (const { element, content, index, category, edition } of entries) {
        const tool = tools.get(element.id)
        if (!tool) continue
        Object.assign(tool, {
          index, category, edition, summary: content[1].textContent, detail: content[2]?.textContent,
          guide: element.querySelector('.feature-guide')?.getAttribute('href'),
          spot: element.querySelector('.feature-spot')?.getAttribute('href').split('#')[1],
        })
        tool.art ||= section.querySelector('.tile-art.' + drawings[category])
      }
      state = 'ready'
    } catch {
      state = 'error'
    }
    if (dialog.open) {
      // On a cold return the selected result may depend on the keywords.
      // Let a new search or a click made during the fetch take precedence.
      if (onReturn && document.activeElement === closeButton) return onReturn()
      // Re-rank a query typed during the fetch, unless the visitor has
      // already moved to another result or started reading the preview.
      const reading = selected !== matches[0] || document.activeElement !== input
      render(reading || !input.value ? selected : null)
    }
  }

  function preview(tool) {
    // All the marks refer to the page's sprite. Reuse a still frame
    // between adjacent features to keep keyboard navigation quiet.
    if (tool.art && art.firstElementChild?.className !== tool.art.className) {
      const drawing = tool.art.cloneNode(true)
      drawing.removeAttribute('data-running')
      drawing.setAttribute('data-art-ready', '')
      art.replaceChildren(drawing)
    }
    art.hidden = !tool.art
    title.textContent = tool.label
    const both = french ? 'Desktop et Server' : 'Desktop and Server'
    edition.textContent = {
      both, desktop: 'Desktop', server: 'Server',
    }[tool.edition] || ''
    demo.hidden = !tool.start
    if (!demo.hidden) {
      demo.href = '#tour=' + tool.start
      demo.querySelector('span').textContent = filmClock(Number(tool.start))
    }
    const words = questionWords(input.value)
    if (tool.summary) {
      // If the match is buried in a long explanation, show just that
      // sentence so the links to the guide and gallery stay in reach.
      const visible = normalizeSearch([tool.label, tool.short, tool.summary].join(' '))
      const missing = words.filter((word) => !visible.includes(word))
      const excerpt = missing.length && tool.detail?.match(/.+?(?:[.!?](?=\s|$)|$)/g)?.find((sentence) =>
        missing.some((word) => normalizeSearch(sentence).includes(word)))
      description.textContent = excerpt ? excerpt.trim() : tool.summary
    } else if (state === 'loading') description.textContent = french ? 'Chargement…' : 'Loading…'
    else description.textContent = french ? 'Aperçu indisponible. Retrouve la fiche dans le catalogue.' : 'Preview unavailable. Open the full entry in the catalog.'
    page.href = 'features.html#' + tool.id
    guide.hidden = !tool.guide?.startsWith('guide/')
    if (!guide.hidden) guide.href = tool.guide
    spot.hidden = !tool.spot || !document.getElementById(tool.spot)
    guide.classList.toggle('button-primary', spot.hidden)
    guide.classList.toggle('button-secondary', !spot.hidden)
    if (!spot.hidden) spot.href = '#' + tool.spot
    detail.scrollTop = 0
    highlightSearch(words, [list, title, description])
  }

  function select(index, reveal = false) {
    if (!matches.length) return
    const at = (index + matches.length) % matches.length
    list.querySelector('[aria-selected="true"]')?.setAttribute('aria-selected', 'false')
    const option = list.children[at]
    selected = matches[at]
    option.setAttribute('aria-selected', 'true')
    position.textContent = (at + 1) + ' / ' + matches.length
    if (reveal && narrow.matches) dialog.setAttribute('data-reading', '')
    preview(selected)
    syncList()
    if (reveal) detail.focus({ preventScroll: true })
  }

  function render(preferred, reveal = false) {
    const keepFocus = list.contains(document.activeElement)
    const words = questionWords(input.value)
    const related = !words.length && group
    if (related) matches = group.tools
    else if (words.length) {
      matches = [...tools.values()].map((tool) => ({ tool, score: featureRank(tool.index, words) }))
        .filter(({ score }) => score >= 0).sort((a, b) => b.score - a.score).map(({ tool }) => tool)
    } else matches = [...tools.values()]

    const count = matches.length
    scope.textContent = related ? group.name : featureCountLabel(count)
    if (!count) {
      if (state === 'loading') scope.textContent = french ? 'Chargement…' : 'Loading…'
      else scope.textContent = french ? 'Aucun résultat. Essaie un autre mot.' : 'No results. Try another word.'
    }
    reset.hidden = !related && !words.length
    browse.href = 'features.html' + (count && words.length ? '?q=' + encodeURIComponent(input.value.trim()) + '#catalog' : '')
    list.replaceChildren(...matches.map((tool) => {
      const option = document.createElement('a')
      option.id = 'tool-' + tool.id
      option.href = 'features.html#' + tool.id
      option.tabIndex = -1
      option.setAttribute('role', 'option')
      option.setAttribute('aria-selected', 'false')
      if (tool.category) option.dataset.category = tool.category
      // Keep short names such as “Benchmarks” visible when the title
      // spells out what the feature does without naming it.
      const alias = tool.short && words.some((word) => !tool.index.title.includes(word) && normalizeSearch(tool.short).includes(word))
      option.textContent = related || alias ? tool.short : tool.label
      return option
    }))
    pager.hidden = count < 2
    detail.hidden = !count
    dialog.toggleAttribute('data-empty', !count)
    if (!count) {
      selected = null
      showList()
      highlightSearch([], [])
      return
    }
    select(Math.max(0, matches.indexOf(preferred)), reveal)
    if (keepFocus) list.querySelector('[aria-selected="true"]').focus({ preventScroll: true })
  }

  list.addEventListener('click', (event) => {
    const option = event.target.closest('[role="option"]')
    if (!option || !isPlainClick(event)) return
    event.preventDefault()
    select(matches.indexOf(tools.get(option.hash.slice(1))), true)
  })

  function syncList() {
    const visible = matches.length > 0 && !dialog.hasAttribute('data-reading')
    input.setAttribute('aria-expanded', String(visible))
    if (visible) {
      const current = list.querySelector('[aria-selected="true"]')
      input.setAttribute('aria-activedescendant', current.id)
      current.scrollIntoView({ block: 'nearest', behavior: 'instant' })
    } else input.removeAttribute('aria-activedescendant')
  }

  function showList() {
    dialog.removeAttribute('data-reading')
    syncList()
  }

  // Continue a tile clicked mid-flight at the same instant in the preview.
  // Both copies have the same inline SVG and the same animation order.
  function continueDrawing(source, drawing) {
    const timeline = source.getAnimations({ subtree: true })
    if (!timeline.some((motion) => motion.playState === 'running')) return
    drawing.setAttribute('data-running', '')
    drawing.getAnimations({ subtree: true }).forEach((motion, i) => {
      if (timeline[i]?.currentTime != null) motion.currentTime = timeline[i].currentTime
    })
  }

  // Match the drawing itself, including the space around its SVG. The
  // dialog is already at its final size, so the list never has to reflow.
  function openFrom(source) {
    if (reducedMotion.matches || !dialog.animate) return
    const drawing = art.firstElementChild
    if (source && drawing && !narrow.matches && drawing.offsetHeight) {
      const original = source.querySelector('svg')
      const preview = drawing.querySelector('svg')
      const from = original.getBoundingClientRect()
      const to = preview.getBoundingClientRect()
      const frame = dialog.getBoundingClientRect()
      if (from.top >= 0 && from.bottom <= innerHeight) {
        continueDrawing(source, drawing)
        const scale = original.getScreenCTM().a / preview.getScreenCTM().a
        const x = to.left + to.width / 2
        const y = to.top + to.height / 2
        const dx = from.left + from.width / 2 - x
        const dy = from.top + from.height / 2 - y
        const w = Math.min(to.width, from.width / scale) / 2
        const h = Math.min(to.height, from.height / scale) / 2
        const inset = [y - h - frame.top, frame.right - x - w, frame.bottom - y - h, x - w - frame.left]
        const transformOrigin = (x - frame.left) + 'px ' + (y - frame.top) + 'px'
        dialog.animate([
          { transformOrigin, transform: `translate(${dx}px, ${dy}px) scale(${scale})`,
            clipPath: 'inset(' + inset.join('px ') + 'px round 14px)' },
          { transformOrigin, transform: 'none', clipPath: 'inset(-50px round 34px)' },
        ], { duration: 365, easing: 'cubic-bezier(.24,.61,.22,1)' })
        for (const part of dialog.querySelectorAll('.guide-query, .finder-index, .finder-copy')) {
          part.animate({ opacity: [0, 1] }, { delay: 32, duration: 165, fill: 'backwards' })
        }
        return
      }
    }
    dialog.animate({ opacity: [0, 1], transform: ['translateY(.5rem)', 'none'] }, { duration: 160, easing: 'ease-out' })
  }

  function open(collection, target, saved) {
    group = collection
    input.value = saved?.query || ''
    dialog.removeAttribute('data-reading')
    // Tapping a drawing should not open the phone keyboard.
    const search = !saved && ((!group && !target) || !matchMedia('(pointer: coarse)').matches)
    input.autofocus = search
    closeButton.autofocus = !search
    dialog.returnValue = ''
    dialog.showModal()
    if (saved) {
      const restore = () => {
        const link = destinations[saved.link]
        render(target, link !== browse)
        if (link && !link.hidden && (selected || link === browse)) link.focus()
      }
      if (state === 'ready') restore()
      else {
        render(target)
        load(restore)
      }
      return
    }
    load()
    render(target, target && narrow.matches)
    openFrom(collection && !target ? selected.art : null)
  }

  for (const details of section.querySelectorAll('.tile-tools')) {
    const tile = details.closest('.tile')
    const heading = tile.querySelector('h3')
    const art = tile.querySelector('.tile-art')
    const collection = { name: heading.textContent, tools: [] }
    for (const link of details.querySelectorAll('a')) {
      const tool = tools.get(link.hash.slice(1))
      if (!tool) continue
      Object.assign(tool, { art, group: collection, short: link.firstChild.textContent.trim() })
      collection.tools.push(tool)
    }
    if (!collection.tools.length) continue
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'tile-open'
    button.setAttribute('aria-haspopup', 'dialog')
    const examples = collection.tools.slice(0, 2).map((tool) => tool.short).join(' · ')
    const more = collection.tools.length - 2
    button.textContent = examples + (more > 0 ? ' +' + more : '')
    button.setAttribute('aria-label', [collection.name, button.textContent, featureCountLabel(collection.tools.length)].join(', '))
    button.addEventListener('click', () => open(collection))
    collection.button = button
    details.hidden = true
    details.before(button)
  }

  trigger.setAttribute('aria-haspopup', 'dialog')
  trigger.setAttribute('aria-keyshortcuts', 'Control+K Meta+K')
  trigger.querySelector('kbd').textContent = /Mac/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'
  trigger.querySelector('kbd').hidden = false
  trigger.addEventListener('click', (event) => {
    if (!isPlainClick(event)) return
    event.preventDefault()
    open()
  })
  const currents = section.querySelector('.currents')
  currents.setAttribute('data-interactive', '')
  currents.addEventListener('click', (event) => {
    const tool = tools.get(event.target.dataset.tool)
    if (!tool) return
    trigger.focus({ preventScroll: true })
    open(tool.group, tool)
  })
  document.addEventListener('keydown', (event) => {
    if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'k') return
    if (event.defaultPrevented || event.isComposing || document.querySelector('dialog[open]:not(.finder)')) return
    event.preventDefault()
    if (dialog.open) {
      input.focus()
      input.select()
    } else open()
  })
  input.addEventListener('input', () => {
    dialog.removeAttribute('data-reading')
    render()
  })
  input.addEventListener('focus', showList)
  fitSearchDialog(dialog, input)
  function step(delta) {
    if (matches.length < 2) return false
    const focused = document.activeElement
    select(matches.indexOf(selected) + delta)
    if (list.contains(focused)) list.querySelector('[aria-selected="true"]').focus({ preventScroll: true })
    if ((focused === spot || focused === demo) && focused.hidden) detail.focus({ preventScroll: true })
    if (dialog.hasAttribute('data-reading') && !reducedMotion.matches && copy.animate) {
      copy.animate({ transform: [`translateX(${delta * 1.1}rem)`, 'none'], opacity: [.5, 1] }, { duration: 180, easing: 'ease-out' })
    }
    return true
  }
  previous.addEventListener('click', () => step(-1))
  next.addEventListener('click', () => step(1))
  onSwipe(detail, (delta) => narrow.matches && step(delta))
  dialog.addEventListener('keydown', (event) => {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return
    if (event.key === '/' && event.target !== input) input.focus()
    else if (detail.contains(event.target) && event.key === 'ArrowLeft') step(-1)
    else if (detail.contains(event.target) && event.key === 'ArrowRight') step(1)
    else if (event.target !== input && !list.contains(event.target)) return
    else if (event.key === 'ArrowDown') step(1)
    else if (event.key === 'ArrowUp') step(-1)
    else if (event.key === 'Enter') select(matches.indexOf(selected), true)
    else return
    event.preventDefault()
  })
  reset.addEventListener('click', () => {
    group = null
    input.value = ''
    render()
    input.focus({ preventScroll: true })
  })
  back.addEventListener('click', () => {
    showList()
    list.querySelector('[aria-selected="true"]').focus({ preventScroll: true })
  })
  narrow.addEventListener('change', () => {
    if (!dialog.open) return
    dialog.toggleAttribute('data-reading', narrow.matches && detail.contains(document.activeElement))
    syncList()
  })
  // Save just the entry we are leaving. Back from the gallery is a
  // same-document traversal, while the guide may rebuild the whole page.
  // Neither needs a new history entry or a query in the home page URL.
  const destinations = { spot, guide, page, browse }
  for (const [name, link] of Object.entries(destinations)) {
    link.addEventListener('click', (event) => {
      if (!isPlainClick(event)) return
      const finder = { query: input.value, group: group?.tools[0].id, id: selected?.id, link: name }
      replaceAddress(location.href, { ...history.state, finder })
      // In Firefox the close event can precede the fragment navigation.
      if (link === spot) dialog.close('gallery')
    })
  }
  function returnToSearch(event) {
    const saved = history.state?.finder
    if (!saved) {
      if (event.type === 'hashchange' && dialog.open) dialog.close()
      return
    }
    if (document.querySelector('dialog[open]')) return
    const collection = tools.get(saved.group)?.group
    const origin = collection?.button || trigger
    origin.focus({ preventScroll: true })
    open(collection, tools.get(saved.id), saved)
  }
  // Fragment navigation resets focus after popstate in Chromium.
  addEventListener('hashchange', returnToSearch)
  addEventListener('pageshow', returnToSearch)
  dialog.addEventListener('close', () => {
    if (dialog.open) return
    const { finder, ...rest } = history.state || {}
    if (finder && dialog.returnValue !== 'gallery') replaceAddress(location.href, rest)
    highlightSearch([], [])
    art.firstElementChild?.removeAttribute('data-running')
    for (const motion of dialog.getAnimations({ subtree: true })) motion.cancel()
  })
})()
