/**
 * The measures of the frame that are read in one look at a page: where its lines fall, whether what
 * its bar, strip, rows and feet hold fits in them, its name, its main action, the height of its
 * controls. Runs in the page (`addInitScript`), once for every size, so it holds no import and
 * reaches the parts of `components/ui` by the classes only they write (styles/desk-frame.css).
 *
 * Each measure gives what does not hold, as `{ at, expected, found }`: the element, what the drawing
 * says and what the page has. An empty list is a measure kept.
 */
export function frameMeasures() {
  const HALF = 0.51
  const box = (node) => node.getBoundingClientRect()
  const shown = (node) => {
    if (!node.checkVisibility({ visibilityProperty: true, opacityProperty: false, contentVisibilityAuto: true })) return false
    const { width, height } = box(node)
    return width > 0 && height > 0
  }
  const all = (selector, from = document) => [...from.querySelectorAll(selector)].filter(shown)
  const px = (value) => `${Math.round(value * 10) / 10}`
  const words = (node) => (node.getAttribute('aria-label') ?? node.innerText ?? node.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)
  /** What someone who works on the page recognises: its class or its own attribute, then what it says. */
  const name = (node) => {
    const own = [...node.classList].find((one) => /^(desk|sg|nav)-/.test(one))
    const data = [...node.attributes].find((one) => one.name.startsWith('data-') && !/^data-(state|fit|glyph|ghost|slot|radix|orientation|discover|key)/.test(one.name))
    const what = own ? `.${own}` : data ? `[${data.name}]` : node.tagName.toLowerCase()
    const said = words(node)
    return said ? `${what} « ${said} »` : what
  }

  const main = () => document.querySelector('.app-main > main') ?? document.querySelector('main') ?? document.body
  const pageBox = () => all('[data-page]', main())[0] ?? main()
  /** The page's own bar: the one that holds its `h1`, or the bones of it. */
  const pageBar = () => { const bars = all('.desk-bar', main()); return bars.find((bar) => bar.querySelector('h1')) ?? bars[0] ?? null }
  const pageStrip = (bar) => all('.desk-strip:not([data-moved])', main()).find((strip) => Math.abs(box(strip).top - box(bar).bottom) < 60) ?? null
  /** The tabs of a page under 640 px have the line of the strip, inside the bar. */
  const tabsLine = (bar) => box(bar).width < 640 && all('.desk-bar-tabs', bar).length > 0

  /** Where the words of a control end: a button without a border lines them up, not its box. */
  const wordsEnd = (node) => {
    const range = document.createRange()
    range.selectNodeContents(node)
    return range.getBoundingClientRect().right
  }
  const CONTROL = 'button, a[href], input, select, [role=combobox]'

  function lines() {
    const out = []
    const say = (at, expected, found) => out.push({ at, expected, found })
    const bar = pageBar()
    if (!bar) return [{ at: 'main', expected: 'a PageBar at the top of the page', found: 'none' }]
    const page = box(pageBox())
    // The rail alone, or with a column at its first width; the list of the settings is one.
    const x = page.left > 184 ? 317 : 52
    if (Math.abs(page.left - x) > HALF) say('page', `starts at ${x}`, px(page.left))
    const own = tabsLine(bar) ? 97 : 53
    if (Math.abs(box(bar).bottom - own) > HALF) say(name(bar.querySelector('h1') ?? bar), `the bar ends at ${own}`, px(box(bar).bottom))
    const strip = pageStrip(bar)
    if (strip && Math.abs(box(strip).bottom - own - 44) > HALF) say(name(strip), `the strip ends at ${own + 44}`, px(box(strip).bottom))
    const titles = all('.desk-bar-titles', bar)[0]
    const unfold = all('[data-nav-unfold]', bar)[0]
    const back = all('[data-page-back]', bar)[0]
    if (titles) {
      const start = (unfold ? 92 : 60) + (back ? 32 : 0)
      if (Math.abs(box(titles).left - page.left - start) > HALF) say(name(titles), `title at page + ${start}`, px(box(titles).left - page.left))
    }
    if (unfold && Math.abs((box(unfold).left + box(unfold).right) / 2 - page.left - 26) > HALF) say(name(unfold), 'unfold key centred at page + 26', px((box(unfold).left + box(unfold).right) / 2 - page.left))
    if (back && Math.abs((box(back).left + box(back).right) / 2 - page.left - (unfold ? 58 : 26)) > HALF) say(name(back), `way back centred at page + ${unfold ? 58 : 26}`, px((box(back).left + box(back).right) / 2 - page.left))
    const last = all(CONTROL, bar.querySelector('.desk-bar-keys') ?? document.createElement('i')).toSorted((a, b) => box(a).right - box(b).right).at(-1)
    if (last) {
      const { left, right, width } = box(last)
      // A panel beside the page takes the end of its row: the bar ends where the panel begins.
      const end = all('[data-panel="workspace"]', main()).length ? box(bar).right : page.right
      const [expected, found, what] = width <= 45 ? [26, end - (left + right) / 2, 'last key centred at 26 from the right']
        : 'ghost' in last.dataset ? [16, end - wordsEnd(last), 'words of the last button end at 16 from the right']
        : [16, end - right, 'last button ends at 16 from the right']
      if (Math.abs(expected - found) > HALF) say(name(last), what, px(found))
    }
    return out
  }

  const HOLDS = [
    ['bar', '.desk-bar-in, .desk-bar-keys, .desk-side-head, .sg-window .sg-sheet-header'],
    ['strip', '.desk-strip'],
    ['row', '.desk-row, .desk-tr, .desk-side-row, .desk-side-link, .desk-more, .desk-notice'],
    ['foot', '.desk-foot, .sg-window .sg-sheet-footer'],
  ]
  /** What moves by itself or stands outside on purpose: laid over, clipped by a scroller of its own. */
  const flows = (node) => { const style = getComputedStyle(node); return style.position !== 'absolute' && style.position !== 'fixed' && style.display !== 'none' }
  const clips = (node) => getComputedStyle(node).overflowX !== 'visible'
  /** Those laid out in a holder, through the boxes that have none of their own. */
  const inside = (node) => [...node.children].flatMap((child) => (getComputedStyle(child).display === 'contents' ? inside(child) : flows(child) && shown(child) ? [child] : []))

  /** Null on a page made of none of the parts: it has nothing to measure yet. */
  function room() {
    if (!pageBar()) return null
    const out = []
    const say = (at, expected, found) => out.push({ at, expected, found })
    if (document.documentElement.scrollWidth > innerWidth) say('page', `no wider than ${innerWidth}`, `${document.documentElement.scrollWidth}`)
    for (const [kind, selector] of HOLDS) for (const holder of all(selector)) {
      // The keys of an iPad drawn over it and a bar put away under a window are not looked at.
      if (holder.closest('[inert], [aria-hidden=true]')) continue
      const edge = box(holder)
      const outside = (node) => {
        for (const child of node.children) {
          if (!shown(child) || !flows(child) && getComputedStyle(child).display !== 'contents') continue
          const { left, right } = box(child)
          if (getComputedStyle(child).display !== 'contents' && (right > edge.right + 0.6 || left < edge.left - 0.6)) return child
          if (!clips(child)) { const found = outside(child); if (found) return found }
        }
        return null
      }
      const wide = outside(holder)
      if (wide) say(`${name(holder)}, ${kind}`, 'everything within its box', `${name(wide)} goes ${px(Math.max(box(wide).right - edge.right, edge.left - box(wide).left))} px out`)
      const parts = inside(holder).filter((part) => !part.matches('.desk-bar-tabs, .desk-row-below')).toSorted((a, b) => box(a).left - box(b).left)
      const lineTop = parts.length ? Math.min(...parts.map((part) => box(part).bottom)) : 0
      const wrapped = kind === 'row' ? null : parts.find((part) => box(part).top >= lineTop - 1)
      if (wrapped) say(`${name(holder)}, ${kind}`, 'one line', `${name(wrapped)} is under the others`)
      for (const [index, part] of parts.entries()) {
        const next = parts[index + 1]
        if (!next || wrapped) break
        const over = box(part).right - box(next).left
        const sameLine = box(part).top < box(next).bottom - 2 && box(part).bottom > box(next).top + 2
        // The hint beside a name comes closer than its own box, on purpose.
        if (sameLine && over > 5.5 && !part.matches('[data-info]') && !next.matches('[data-info]')) say(`${name(holder)}, ${kind}`, 'nothing over anything', `${name(next)} is ${px(over)} px over ${name(part)}`)
      }
      if (kind === 'row') continue
      const texts = document.createTreeWalker(holder, NodeFilter.SHOW_TEXT)
      while (texts.nextNode()) {
        const text = texts.currentNode
        const holds = text.parentElement
        if (!text.data.trim() || !holds || !shown(holds) || holds.closest('.sr-only, [role=tooltip], textarea, select')) continue
        const range = document.createRange()
        range.selectNodeContents(text)
        if (new Set([...range.getClientRects()].filter(({ width }) => width > 1).map(({ top }) => Math.round(top / 6))).size > 1) say(`${name(holder)}, ${kind}`, 'words on one line', `« ${text.data.trim().slice(0, 40)} » wraps`)
      }
    }
    return out
  }

  function title() {
    const heads = all('h1').filter((one) => !one.closest('[inert], [role=dialog]'))
    if (heads.length !== 1) return [{ at: 'h1', expected: 'exactly one', found: heads.length ? heads.map(words).join(' + ') : 'none' }]
    const [head] = heads
    const field = head.querySelector('input, [contenteditable=true]')
    const cut = head.querySelector('.truncate')
    const said = (field ? field.value ?? field.textContent : (cut ?? head).textContent).replace(/\s+/g, ' ').trim()
    const tab = document.title.replace(/^(\(\d+\) )?(✓ )?/, '')
    return tab.startsWith(said) && said ? [] : [{ at: `h1 « ${said} »`, expected: 'the browser’s tab starts with it', found: `« ${document.title} »` }]
  }

  function primary() {
    const found = all('.sg-primary', main())
    return found.length > 1 ? [{ at: '.sg-primary', expected: 'one main action at most', found: `${found.length}: ${found.map(words).join(', ')}` }] : []
  }

  /*
   * What is no control of the two heights, and why: a tab, a place in a list and a line fill what holds
   * them, a switch, a check box, a card of the board and a choice drawn as a tile have a drawing of
   * their own, words that are a link belong to their sentence.
   */
  const OTHER = [
    '[role=tab]', '[role=switch]', '[role=checkbox]', '[role=radio]', '[role=option]', '[role=menuitem]', '[role=treeitem]', '[role=slider]', '[role=separator]',
    'input:is([type=checkbox], [type=radio], [type=range], [type=file], [type=color], [type=hidden])', '[data-info]', '.desk-open', '.desk-bar-piece', '.desk-more', '.desk-search-clear',
    '.desk-seg-item', '.desk-sort', '.skip-link', 'nav a', '[data-card-open]',
    // In the panel: a line of its lists, one of its tabs and the cross of it.
    '.tool-file-open', '.tool-tab-name', '.tool-tab-close',
    // A line of the files of a skill.
    '.skill-file > button',
    // A path in a message: a word of its sentence, as words that are a link are.
    '.sg-markdown .sg-file',
  ].join(', ')
  const edged = (style) => parseFloat(style.borderTopWidth) > 0 && parseFloat(style.borderLeftWidth) > 0 && style.borderTopStyle !== 'none' && style.borderTopColor !== 'rgba(0, 0, 0, 0)'
  /** A field without an edge of its own is inside the box that has one: that box is the control. */
  const drawn = (node) => {
    if (!node.matches('input, select, [role=combobox]')) return node
    for (let at = node, up = 0; at && up < 4 && box(at).height <= 50; at = at.parentElement, up += 1) if (edged(getComputedStyle(at))) return at
    return node
  }
  /** A surface, an edge or a glyph alone: something one presses, not words in a sentence. */
  const isControl = (node) => {
    if (node.matches('input, select, [role=combobox]')) return true
    const style = getComputedStyle(node)
    if (style.display === 'inline') return false
    const ground = style.backgroundImage !== 'none' || style.backgroundColor !== 'rgba(0, 0, 0, 0)'
    return edged(style) || ground || parseFloat(style.paddingLeft) >= 6 || !node.textContent.trim() && Boolean(node.querySelector('svg'))
  }
  /** What holds things one under the other, or runs from edge to edge of a list: a tile, a card, a line. Its height is theirs. */
  const isLine = (node) => {
    if (box(node).height > 60 || box(node).height > 37 && box(node).width > 320) return true
    const parts = [...node.querySelectorAll('*')].filter((part) => !part.closest('svg') || part.matches('svg')).filter(shown)
    return box(node).height > 37 && parts.some((part) => parts.some((other) => box(part).top >= box(other).bottom - 1))
  }

  function controls() {
    const coarse = matchMedia('(pointer: coarse)').matches
    const heights = coarse ? [36, 44] : [28, 36]
    const seen = new Map()
    for (const node of all('button, a[href], input, select, [role=combobox], [role=button]', main())) {
      if (node.matches(OTHER) || node.closest('[inert], [aria-hidden=true]') || !isControl(node) || isLine(node)) continue
      const height = box(drawn(node)).height
      let hit = height
      if (coarse) for (const pseudo of ['::before', '::after']) {
        const style = getComputedStyle(node, pseudo)
        if (style.content !== 'none' && style.position === 'absolute' && style.pointerEvents !== 'none') hit = Math.max(hit, parseFloat(style.height) || 0)
      }
      if (heights.some((one) => Math.abs(one - height) <= HALF) || coarse && height < 36 && hit >= 36 - HALF) continue
      const key = `${node.className?.baseVal ?? node.className} ${px(height)}`
      const known = seen.get(key)
      if (known) known.more += 1
      else seen.set(key, { at: name(node), expected: `${heights.join(' or ')} high`, found: px(height), more: 0 })
    }
    return [...seen.values()].map(({ more, ...miss }) => (more ? { ...miss, found: `${miss.found}, and ${more} more like it` } : miss))
  }

  /**
   * What still moves on a page where nothing happens. A session at work says so with the typing
   * indicator its owner chose and with the line of its tool, a wait with its spinner; what works
   * elsewhere, with the light of its card and the dot of its row, and figures read live with theirs.
   * Those alone may move, and not while the session waits for an answer: on the wall, the one of its
   * tile. Bones that still pulse are a page that never came. The samples of Appearance show the
   * indicator without any session at work: they rest like the rest of the page.
   */
  function motion() {
    const seen = new Map()
    for (const animation of document.getAnimations()) {
      if (animation.playState !== 'running') continue
      const node = animation.effect?.target
      const works = node?.closest(WORKING) || node?.closest('.sg-tool-heading') && !node.closest('.wall-tile, main')?.querySelector('[data-awaiting]')
      if (works && !node.closest(SAMPLES)) continue
      const at = node ? `${name(node)}${animation.effect.pseudoElement ?? ''}` : 'document'
      const what = animation.animationName || animation.transitionProperty || animation.id || 'an animation'
      const key = `${node?.className?.baseVal ?? node?.className} ${what}`
      if (!seen.has(key)) seen.set(key, { at, expected: 'nothing moves after 5 s', found: `${what} runs` })
    }
    return [...seen.values()]
  }

  /** Which part of the frame has the keyboard, and what. */
  function stop() {
    const node = document.activeElement
    if (!node || node === document.body) return null
    const bar = pageBar()
    // The list of the settings is a column of its own, and stands in the page.
    const zone = node.closest('.skip-link') ? 'skip' : node.closest('.nav-rail') ? 'rail'
      : node.closest('.nav-column, .desk-side-head, .desk-side-search, .desk-side-list') || node.matches('[role=separator]') && !node.closest('[data-page]') ? 'column'
      : bar?.contains(node) || bar && pageStrip(bar)?.contains(node) ? 'bar' : 'content'
    node.__stop ??= Math.random()
    const strip = bar && pageStrip(bar)
    // Typing in a search and moving through the filters, or to the switch, beside it cannot be one stop: the arrows are the caret's.
    const sieve = Boolean(bar?.querySelector('[role=tablist]') && strip?.querySelector('.desk-search input') && strip.querySelector('.desk-strip-button, .desk-seg, .desk-switch'))
    return { zone, at: name(node), key: node.__stop, archives: Boolean(document.querySelector('.sidebar-archives')), sieve }
  }

  const WORKING = '.sg-typing-indicator, [class*="animate-spin"], [data-signal="working"], .board-card-light, .board-card-live:not([data-waits]), .run-dot, .task-runs, .survey-say[data-live="on"]'
  const SAMPLES = '.desk-look, .desk-picks'

  window.__frame = { lines, room, title, primary, controls, motion, stop, name, shown }
}
