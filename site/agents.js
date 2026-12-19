// The names, order and IDs come from the same profile links a reader
// can use without scripts. The first agent hands over to the second.
(() => {
  if (typeof syncLanguageLinks !== 'function') return
  const fleet = document.querySelector('.roster')
  const matrix = document.querySelector('.agent-matrix')
  if (!fleet && !matrix) return
  const links = [...(fleet || matrix).querySelectorAll(fleet ? '.agent-row' : 'thead a')]
  const ids = links.map((link) => link.hash.slice('#agent-'.length))
  const names = links.map((link) => (link.querySelector('.agent-name span') || link).textContent.trim())
  const prefix = fleet ? '#m-' : '#mark-'
  const firstPair = (start) => [start, ids.find((id) => id !== start)]

  function fromQuery(search = location.search) {
    const pair = (new URLSearchParams(search).get('pair') || '').split(',')
    if (pair.length === 2 && pair[0] !== pair[1] && pair.every((id) => ids.includes(id))) return pair
    return null
  }

  function picker(container, onChange) {
    const fields = [...container.querySelectorAll('select')]
    function selected() {
      return fields.map((field) => field.value)
    }
    for (const field of fields) {
      names.forEach((name, i) => {
        const option = new Option(name, ids[i])
        if (CSS.supports('appearance', 'base-select')) {
          const mark = field.closest('label').querySelector('svg').cloneNode(true)
          mark.querySelector('use').setAttribute('href', prefix + ids[i])
          option.prepend(mark)
        }
        field.add(option)
      })
      field.addEventListener('change', () => onChange(selected()))
    }
    container.querySelector('.icon-button')?.addEventListener('click', () => onChange(selected().reverse()))
    container.hidden = false
    return (pair) => {
      fields.forEach((field, i) => {
        for (const option of field.options) option.disabled = option.value === pair[1 - i]
        field.value = pair[i]
        const label = field.closest('label')
        label.querySelector('use').setAttribute('href', prefix + field.value)
        label.querySelector('span').textContent = names[ids.indexOf(field.value)]
      })
    }
  }

  // Match by identity, not column. A pair can arrive in either order.
  // Leave navigation and the initial layout alone if a page is still loading.
  function carry(transition, otherUrl) {
    if (!transition || reducedMotion.matches || !otherUrl) return
    const other = new URL(otherUrl)
    const detail = fleet ? other : new URL(location.href)
    const home = fleet ? location : other
    if (!/\/(index\.html)?$/.test(home.pathname) || !detail.pathname.endsWith('/agents.html')) return
    const boats = detail.hash === '#handoff'
    if (!boats && detail.hash !== '#compare') return
    const pair = fromQuery(detail.search)
    if (!pair) return
    const items = fleet
      ? pair.map((id) => fleet.querySelector('[data-rig="' + id + '"]' + (boats ? '' : ' svg')))
      : [...document.querySelectorAll(boats ? '.relay-scene .berth' : '.agent-matrix [data-choice] label > svg')]
    if (items.length !== 2 || items.some((item) => !item?.getClientRects().length)) return
    // A cross-document snapshot can precede the usual lazy-loading observer.
    if (fleet || boats) document.querySelector('.agent-table, .relay-scene').setAttribute('data-art-ready', '')
    root.dataset.carry = 'pair'
    items.forEach((item, i) => {
      item.style.viewTransitionName = (boats ? 'fleet-' : 'agent-') + pair[i]
      item.style.viewTransitionClass = boats ? 'fleet-boat' : 'agent-mark'
    })
    transition.finished.finally(() => {
      root.removeAttribute('data-carry')
      for (const item of items) {
        item.style.viewTransitionName = ''
        item.style.viewTransitionClass = ''
      }
    })
  }
  addEventListener('pageswap', (event) => carry(event.viewTransition, event.activation?.entry?.url))
  addEventListener('pagereveal', (event) => carry(event.viewTransition, window.navigation?.activation?.from?.url))

  if (fleet) {
    const [compare, handoff] = fleet.querySelectorAll('.fleet-links a')
    const select = picker(fleet.querySelector('.fleet-choices'), (pair) => render(pair, true))
    function render(pair, chosen) {
      select(pair)
      links.forEach((link, i) => link.querySelector('.berth').toggleAttribute('data-chosen', pair.includes(ids[i])))
      const query = '?pair=' + pair.join(',')
      compare.href = 'agents.html' + query + '#compare'
      handoff.href = 'agents.html' + query + '#handoff'
      if (chosen) replaceAddress(query + '#agents')
      if (chosen || location.hash === '#agents') syncLanguageLinks(query + '#agents')
    }
    const restore = () => render(fromQuery() || firstPair(ids[0]), false)
    addEventListener('pageshow', restore)
    addEventListener('hashchange', restore)
    restore()
    return
  }

  // Keep the original cells so both views read like a normal table to screen readers.
  const agentTabs = document.querySelector('.agent-tabs')
  const compareTools = document.querySelector('.compare-tools')
  const handoff = document.querySelector('#handoff')
  const scene = handoff.querySelector('.relay-scene')
  const boats = scene.querySelectorAll('.berth')
  const toRelay = document.querySelector('.compare-tail a')
  const toPair = handoff.querySelector('[href="#compare"]')
  const selectPair = picker(matrix, (pair) => {
    compared = pair
    compare('#compare')
  })
  const selectHandoff = picker(handoff.querySelector('.fleet-choices'), (pair) => {
    const swapped = pair[0] === boats[1].dataset.rig
    paired = true
    compared = pair
    compare('#handoff')
    if (!reducedMotion.matches && swapped) {
      // The hulls travel two of their own widths. One crosses farther
      // out on the lake, so both sails remain visible as they pass.
      boats.forEach((boat, i) => boat.animate?.([
        { transform: i ? 'translateX(-200%)' : 'translateX(200%)' },
        { transform: i ? 'translate(-100%, 7%) rotate(5deg)' : 'translate(100%, -17%) scale(.68) rotate(-6deg)' },
        { transform: 'none' },
      ], { duration: 630, easing: 'cubic-bezier(.39,0,.2,1)' }))
    }
  })
  const rows = [...matrix.tBodies[0].rows].map((row) => ({ row, cells: [...row.cells] }))
  const modes = compareTools.querySelectorAll('[data-mode]')
  const differences = compareTools.querySelector('[data-different]')
  const total = compareTools.querySelector('[data-total]')
  const status = compareTools.querySelector('[role="status"]')
  const activeId = () => agentTabs.querySelector('[aria-selected="true"]').getAttribute('aria-controls').slice('agent-'.length)
  let paired = false
  let compared = firstPair(activeId())
  let comparedFrom

  function query() {
    if (!paired) return ''
    return '?pair=' + compared.join(',') + (differences.checked ? '&diff=1' : '')
  }

  function showAgent() {
    const active = ids.indexOf(activeId())
    links.forEach((link, index) => {
      if (index === active) link.setAttribute('aria-current', 'true')
      else link.removeAttribute('aria-current')
      link.closest('th').toggleAttribute('data-current', index === active)
    })
    const emblem = document.querySelector('[data-emblem]')
    const mark = '#mark-' + ids[active]
    if (emblem && emblem.getAttribute('href') !== mark) {
      emblem.setAttribute('href', mark)
      if (!reducedMotion.matches) emblem.animate?.({ opacity: [0, 1] }, 270)
    }
    for (const { cells } of rows) {
      cells.forEach((cell, index) => cell.toggleAttribute('data-current', !paired && index === active + 1))
    }
    const crew = paired ? compared : firstPair(activeId())
    selectHandoff(crew)
    toPair.hidden = toRelay.hidden = !paired
    handoff.querySelector('[data-sender]').textContent = names[ids.indexOf(crew[0])]
    for (const slot of document.querySelectorAll('[data-recipient]')) slot.textContent = names[ids.indexOf(crew[1])]
    boats.forEach((boat, i) => {
      boat.dataset.rig = crew[i]
      boat.querySelector('use').setAttribute('href', prefix + crew[i])
    })
    const anchor = document.getElementById(location.hash.slice(1))
    syncLanguageLinks(query() + (anchor?.matches('.agent-panel, .agent-maker, #compare, #handoff') ? location.hash : ''))
  }

  function compare(hash) {
    // When the table above changes height, keep the same part of the
    // handoff in view. This also covers late scripts on a deep link.
    const keep = (hash || location.hash) === '#handoff' && scrollY > 0
    const top = keep && handoff.getBoundingClientRect().top
    if (paired) comparedFrom = activeId()
    status.textContent = ''
    for (const mode of modes) mode.setAttribute('aria-pressed', String(mode.dataset.mode === (paired ? 'pair' : 'all')))
    differences.closest('label').hidden = !paired
    matrix.toggleAttribute('data-pair', paired)
    for (const link of links) link.closest('th').hidden = paired
    for (const cell of matrix.querySelectorAll('[data-choice]')) cell.hidden = !paired
    selectPair(compared)
    const [left, right] = compared.map((id) => ids.indexOf(id) + 1)
    let count = 0
    for (const { row, cells } of rows) {
      const different = paired && cells[left].hasAttribute('data-supported') !== cells[right].hasAttribute('data-supported')
      if (different) count++
      row.replaceChildren(...(paired ? [cells[0], cells[left], cells[right]] : cells))
      row.toggleAttribute('data-different', different)
      row.hidden = paired && differences.checked && !different
    }
    total.textContent = String(count)
    if (hash) replaceAddress(location.pathname + query() + hash)
    showAgent()
    if (keep) {
      const delta = handoff.getBoundingClientRect().top - top
      if (delta) scrollBy({ top: delta, behavior: 'instant' })
    }
  }

  function fromAddress() {
    const params = new URLSearchParams(location.search)
    const pair = fromQuery()
    const startHandoff = !pair && location.hash === '#handoff'
    paired = Boolean(pair) || startHandoff
    if (paired) compared = pair || firstPair(activeId())
    differences.checked = !!pair && params.get('diff') === '1'
    compare(startHandoff ? '#handoff' : null)
  }

  for (const mode of modes) {
    mode.addEventListener('click', () => {
      if (mode.getAttribute('aria-pressed') === 'true') return
      paired = mode.dataset.mode === 'pair'
      // Keep the last pair on a round trip through the overview, but start
      // with the active profile when the reader has moved to another agent.
      if (paired && activeId() !== comparedFrom) {
        compared = firstPair(activeId())
        differences.checked = false
      }
      compare('#compare')
    })
  }
  differences.addEventListener('change', () => compare('#compare'))
  bindShare(compareTools.querySelector('button.copy-link'), status, () => query() + '#compare')
  agentTabs.addEventListener('tabselect', (event) => {
    // The profile is the starting agent. Keep the chosen destination
    // unless the reader has just selected it as the starting point.
    if (paired && activeId() !== compared[0]) {
      compared = [activeId(), compared[1] === activeId() ? compared[0] : compared[1]]
      compare('#' + event.detail)
    } else {
      replaceAddress('#' + event.detail)
      showAgent()
    }
  })
  addEventListener('popstate', fromAddress)
  addEventListener('hashchange', showAgent)
  // A shared comparison should open with its first agent's profile.
  const initial = fromQuery()
  if (initial && ['#handoff', '#compare'].includes(location.hash)) revealHash('#agent-' + initial[0])
  compareTools.hidden = false
  fromAddress()
})()
