// The page, its chapter picker and the transcript all seek the same local video.
// The short film keeps the ordinary player provided by main.js.
;(() => {
  const section = document.querySelector('#film[data-film-enhanced]')
  if (!section) return
  const dialog = document.querySelector('[data-film-dialog]')
  const tools = dialog.querySelector('.tour-tools')
  const film = dialog.querySelector('video[data-film="tour"]')
  const source = film.querySelector('source').src
  const cover = section.querySelector('.film-poster')
  const buttons = [...section.querySelectorAll('[data-chapter]')]
  const media = (button, extension) => new URL('chapter-' + button.dataset.chapter + '.' + extension, source).href

  // A deliberate hover fetches a single four-second cut. A tap goes straight
  // to the chosen timestamp, without downloading a second video first.
  let previewTimer, preview
  function stopPreview() {
    clearTimeout(previewTimer)
    if (!preview) return
    preview.pause()
    preview.remove()
    preview = null
  }
  function previewChapter(button) {
    stopPreview()
    if (dialog.open || reducedMotion.matches || navigator.connection?.saveData) return
    previewTimer = setTimeout(() => {
      const clip = document.createElement('video')
      clip.muted = true
      clip.playsInline = true
      clip.className = 'chapter-preview'
      clip.setAttribute('aria-hidden', 'true')
      clip.src = media(button, 'mp4')
      clip.addEventListener(
        'playing',
        () => {
          if (clip === preview) cover.append(clip)
        },
        { once: true },
      )
      preview = clip
      clip.play().catch(() => {
        /* Keep the poster when inline playback is blocked. */
      })
    }, 170)
  }
  for (const button of buttons) {
    button.addEventListener('pointerenter', (event) => {
      if (event.pointerType === 'mouse') previewChapter(button)
    })
    button.addEventListener('focus', () => {
      if (button.matches(':focus-visible')) previewChapter(button)
    })
    button.addEventListener('pointerleave', stopPreview)
    button.addEventListener('blur', stopPreview)
  }
  reducedMotion.addEventListener('change', stopPreview)
  document.addEventListener('visibilitychange', stopPreview)
  // Focus returns to the chapter opener when the dialog closes.
  dialog.addEventListener('close', stopPreview)

  const scenes = tools.querySelector('.tour-scenes')
  const text = tools.querySelector('#tour-text')
  const search = tools.querySelector('input')
  const follow = tools.querySelector('[data-follow]')
  const list = tools.querySelector('.tour-cues')
  const track = film.querySelector('track')
  const chapters = []
  const cues = []
  let currentChapter, currentCue
  let following = true

  const position = dialog.querySelector('.tour-position')
  const wave = position.querySelector('.tour-wave')
  const slider = wave.querySelector('input')
  const hint = wave.querySelector('span')
  const share = position.querySelector('button')
  const timestamp = share.querySelector('[data-time]')
  const status = position.querySelector('[role="status"]')
  const clock = (seconds) => Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0')
  bindShare(share, status, () => '#tour=' + Math.floor(filmTime(film)))

  function syncPosition() {
    const now = filmTime(film)
    const label = clock(now)
    if (timestamp.textContent !== label) timestamp.textContent = label
    if (!Number.isFinite(film.duration) || !film.duration) return
    if (wave.hidden) {
      slider.max = Math.floor(film.duration)
      wave.style.setProperty('--wave', 'url("' + new URL('tour-wave.svg', source) + '")')
      wave.hidden = false
    }
    slider.value = Math.floor(now)
    slider.setAttribute('aria-valuetext', label + ' / ' + clock(film.duration))
    wave.style.setProperty('--played', (100 * now) / film.duration + '%')
  }
  slider.addEventListener('input', () => {
    film.currentTime = slider.valueAsNumber
    syncPosition()
  })
  slider.addEventListener('pointermove', (event) => {
    if (event.pointerType !== 'mouse') return
    const ratio = Math.min(1, Math.max(0, event.offsetX / slider.clientWidth))
    hint.textContent = clock(ratio * film.duration)
    hint.style.left = ratio * 100 + '%'
    hint.hidden = false
  })
  slider.addEventListener('pointerleave', () => {
    hint.hidden = true
  })
  film.addEventListener('loadedmetadata', syncPosition)

  function seek(time) {
    if (dialog.hasAttribute('data-keyboard')) search.blur()
    seekFilm(film, time)
    // A queued seek won't fire a media event until the metadata arrives.
    if (!film.readyState) updateTime()
    film.play().catch(() => {
      /* The native play control remains available. */
    })
  }

  function buildChapters() {
    // Use the localized chapter labels and start times already on the page.
    for (const original of [scenes.querySelector('button'), ...buttons]) {
      const row = original.dataset.chapter ? original.cloneNode(true) : original
      const start = Number(original.dataset.start || 0)
      const thumbnail = new Image(160, 90)
      thumbnail.alt = ''
      if (original.dataset.chapter) {
        thumbnail.src = media(original, 'webp')
        row.removeAttribute('data-chapter')
        const item = document.createElement('li')
        item.append(row)
        scenes.append(item)
      } else thumbnail.src = film.poster
      row.prepend(thumbnail)
      row.addEventListener('click', () => seek(start))
      chapters.push({ row, start })
    }
  }

  function setFollow(enabled) {
    following = enabled
    follow.setAttribute('aria-pressed', String(enabled))
  }

  function showChapter() {
    const row = currentChapter?.row
    if (!row || !scenes.clientHeight) return
    if (row.offsetTop < scenes.scrollTop || row.offsetTop + row.offsetHeight > scenes.scrollTop + scenes.clientHeight) {
      scenes.scrollTop = row.offsetTop - (scenes.clientHeight - row.offsetHeight) / 2
    }
  }

  // A single tab stop gets the reader through even a long transcript.
  function setTabStop(row) {
    const previous = list.querySelector('[tabindex="0"]')
    if (previous) previous.tabIndex = -1
    if (row) row.tabIndex = 0
  }

  function showCurrent() {
    if (!following || text.hidden || !currentCue || search.value.trim() || list.querySelector(':focus-visible')) return
    const row = currentCue.row
    setTabStop(row)
    // Scroll just the list. scrollIntoView would also move the page behind the dialog.
    list.scrollTop = row.offsetTop - (list.clientHeight - row.offsetHeight) / 2
  }

  function updateTime() {
    if (!dialog.open || tools.hidden) return
    syncPosition()
    const now = filmTime(film)
    const chapter = chapters.findLast((item) => item.start <= now)
    if (chapter !== currentChapter) {
      currentChapter?.row.removeAttribute('aria-current')
      currentChapter = chapter
      chapter?.row.setAttribute('aria-current', 'true')
      showChapter()
    }
    const cue = cues.findLast((item) => item.start <= now)
    if (cue !== currentCue) {
      currentCue?.row.removeAttribute('aria-current')
      currentCue = cue
      cue?.row.setAttribute('aria-current', 'true')
      showCurrent()
    }
  }

  function filter() {
    const words = searchWords(search.value)
    const matches = []
    for (const { row, value } of cues) {
      row.hidden = !words.every((word) => value.includes(word))
      if (!row.hidden) matches.push(row)
    }
    text.querySelector('.tour-empty').hidden = !cues.length || matches.length > 0
    highlightSearch(words, matches)
    setTabStop(matches[0])
    follow.disabled = !!words.length
    list.scrollTop = 0
    showCurrent()
  }

  // Mobile keyboards can cover a centred dialog without changing 100dvh.
  // Keep the results still through the tap, until the keyboard actually
  // retreats. Leave pinch zoom and hardware keyboards alone.
  const viewport = window.visualViewport
  if (viewport) {
    function fitSearch() {
      if (viewport.scale !== 1 || innerHeight - viewport.height < 100 || text.hidden || tools.hidden) {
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
      viewport.removeEventListener('resize', fitSearch)
      viewport.removeEventListener('scroll', fitSearch)
      dialog.removeAttribute('data-keyboard')
    })
  }

  dialog.addEventListener('keydown', (event) => {
    if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey || tools.hidden || event.target === search)
      return
    event.preventDefault()
    if (text.hidden) tools.querySelector('#text-tab').click()
    search.focus()
    search.select()
  })
  search.addEventListener('input', filter)
  search.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && search.value) {
      event.preventDefault()
      search.value = ''
      filter()
    }
    if (event.key === 'Enter' && search.value.trim() && !event.isComposing)
      list.querySelector('button:not([hidden])')?.click()
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      list.querySelector('[tabindex="0"]')?.focus()
    }
  })
  list.addEventListener('focusin', (event) => setTabStop(event.target))
  list.addEventListener('keydown', (event) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const rows = [...list.querySelectorAll('button:not([hidden])')]
    const index = rows.indexOf(event.target)
    if (event.key === 'ArrowUp') (rows[index - 1] || search).focus()
    if (event.key === 'ArrowDown') rows[index + 1]?.focus()
    if (event.key === 'Home') rows[0]?.focus()
    if (event.key === 'End') rows.at(-1)?.focus()
  })
  for (const event of ['wheel', 'touchmove']) {
    list.addEventListener(event, () => setFollow(false), { passive: true })
  }
  follow.addEventListener('click', () => {
    setFollow(!following)
    showCurrent()
  })

  function loadCues() {
    if (cues.length) return
    const entries = track.track.cues
    text.querySelector('.tour-loading').hidden = true
    if (!entries?.length) {
      text.querySelector('.tour-missing').hidden = false
      search.disabled = follow.disabled = true
      return
    }
    text.querySelector('.tour-missing').hidden = true
    search.disabled = false
    const fragment = document.createDocumentFragment()
    for (const cue of entries) {
      const row = document.createElement('button')
      row.type = 'button'
      row.tabIndex = -1
      const start = cue.startTime
      const time = document.createElement('span')
      time.textContent = clock(start)
      const line = cue.text.replace(/\s+/g, ' ')
      row.append(time, line)
      row.addEventListener('click', () => seek(start))
      cues.push({ row, start, value: normalizeSearch(line) })
      fragment.append(row)
    }
    list.append(fragment)
    filter()
    updateTime()
  }

  function showText() {
    if (text.hidden) return showChapter()
    // Ask the browser to parse the original caption track without toggling
    // on-screen captions or fetching the entire film to read the words.
    if (!cues.length) {
      if (track.track.mode === 'disabled') track.track.mode = 'hidden'
      if (track.readyState >= 2) loadCues()
    }
    showCurrent()
  }

  track.addEventListener('load', loadCues)
  track.addEventListener('error', loadCues)
  tools.addEventListener('tabselect', showText)
  if (window.ResizeObserver) {
    new ResizeObserver(() => {
      if (dialog.open && !tools.hidden) showText()
    }).observe(tools)
  }
  film.addEventListener('timeupdate', updateTime)
  film.addEventListener('seeking', updateTime)
  function prepare(tour) {
    stopPreview()
    position.hidden = tools.hidden = !tour
    status.textContent = ''
    if (!tour) return
    if (!chapters.length) buildChapters()
    requestAnimationFrame(() => {
      updateTime()
      showText()
    })
  }
  dialog.addEventListener('filmopen', (event) => prepare(event.detail === 'tour'))
  // A direct #tour address may already have opened the player.
  if (dialog.open) prepare(!film.hidden)
})()
