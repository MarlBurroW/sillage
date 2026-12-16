// One source for the six-way view and any pair, including pairs in reverse order.
// Keep the original cells so both views read like a normal table to screen readers.
const agentTabs = document.querySelector('.agent-tabs')
const matrix = document.querySelector('.agent-matrix')
const compareTools = document.querySelector('.compare-tools')
if (agentTabs && matrix && compareTools && typeof syncLanguageLinks === 'function') {
  const links = [...matrix.querySelectorAll('thead a')]
  const ids = links.map((link) => link.hash.slice('#agent-'.length))
  const rows = [...matrix.tBodies[0].rows].map((row) => ({ row, cells: [...row.cells] }))
  const choices = [...matrix.querySelectorAll('select')]
  const modes = compareTools.querySelectorAll('[data-mode]')
  const differences = compareTools.querySelector('[data-different]')
  const total = compareTools.querySelector('[data-total]')
  const status = compareTools.querySelector('[role="status"]')
  const activeId = () => agentTabs.querySelector('[aria-selected="true"]').getAttribute('aria-controls').slice('agent-'.length)
  let paired = false
  let comparedFrom

  function query() {
    if (!paired) return ''
    return '?pair=' + choices.map((field) => field.value).join(',') + (differences.checked ? '&diff=1' : '')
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
    const anchor = document.getElementById(location.hash.slice(1))
    syncLanguageLinks(query() + (anchor?.matches('.agent-panel, .agent-maker, #compare, #handoff') ? location.hash : ''))
  }

  function compare(chosen = false) {
    if (paired) comparedFrom = activeId()
    status.textContent = ''
    for (const mode of modes) mode.setAttribute('aria-pressed', String(mode.dataset.mode === (paired ? 'pair' : 'all')))
    differences.closest('label').hidden = !paired
    matrix.toggleAttribute('data-pair', paired)
    for (const link of links) link.closest('th').hidden = paired
    choices.forEach((field, index) => {
      const header = field.closest('th')
      header.hidden = !paired
      header.querySelector('use').setAttribute('href', '#mark-' + field.value)
      for (const option of field.options) option.disabled = option.value === choices[1 - index].value
    })
    const [left, right] = choices.map((field) => ids.indexOf(field.value) + 1)
    let count = 0
    for (const { row, cells } of rows) {
      const different = paired && cells[left].hasAttribute('data-supported') !== cells[right].hasAttribute('data-supported')
      if (different) count++
      row.replaceChildren(...(paired ? [cells[0], cells[left], cells[right]] : cells))
      row.toggleAttribute('data-different', different)
      row.hidden = paired && differences.checked && !different
    }
    total.textContent = String(count)
    if (chosen) replaceAddress(location.pathname + query() + '#compare')
    showAgent()
  }

  function fromAddress() {
    const params = new URLSearchParams(location.search)
    const pair = (params.get('pair') || '').split(',')
    paired = pair.length === 2 && pair[0] !== pair[1] && pair.every((id) => ids.includes(id))
    if (paired) choices.forEach((field, index) => { field.value = pair[index] })
    differences.checked = paired && params.get('diff') === '1'
    compare()
  }

  for (const field of choices) {
    links.forEach((link, index) => field.add(new Option(link.textContent.trim(), ids[index])))
    field.addEventListener('change', () => compare(true))
  }
  for (const mode of modes) {
    mode.addEventListener('click', () => {
      if (mode.getAttribute('aria-pressed') === 'true') return
      paired = mode.dataset.mode === 'pair'
      // Keep the last pair on a round trip through the overview, but start
      // with the active profile when the reader has moved to another agent.
      if (paired && activeId() !== comparedFrom) {
        choices[0].value = activeId()
        choices[1].value = ids.find((id) => id !== choices[0].value)
        differences.checked = false
      }
      compare(true)
    })
  }
  differences.addEventListener('change', () => compare(true))
  bindShare(compareTools.querySelector('button.copy-link'), status, () => query() + '#compare')
  agentTabs.addEventListener('tabselect', (event) => {
    replaceAddress('#' + event.detail)
    showAgent()
  })
  addEventListener('popstate', fromAddress)
  addEventListener('hashchange', showAgent)
  fromAddress()
  compareTools.hidden = false
}

// Keep the full set of links and explanations available before enhancement.
(() => {
  const filter = document.querySelector('[data-platform-filter]')
  if (!filter || typeof syncLanguageLinks !== 'function') return
  const options = [...filter.querySelectorAll('[data-platform]')]
  const rows = document.querySelectorAll('[data-platform-group], [data-platform-note]')
  const share = document.querySelector('.install-share')
  const editions = filter.closest('[data-tabs]')
  let query = ''
  // Keep the packages, prerequisites and first-launch notes in sync.
  function applyPlatform() {
    const requested = new URL(location.href).searchParams.get('platform')
    const selected = options.some((option) => option.dataset.platform === requested) ? requested : 'all'
    options.forEach((option) => option.setAttribute('aria-pressed', String(option.dataset.platform === selected)))
    rows.forEach((row) => {
      row.hidden = selected !== 'all' && (row.dataset.platformGroup || row.dataset.platformNote) !== selected
    })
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
