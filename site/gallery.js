// The same feature can be in very different places on a phone. Each set of
// percentages describes a crop (left, top, width, height) and a nearby pin.
;(() => {
  const gallery = document.querySelector('#gallery[data-enhanced]')
  if (!gallery || !window.ResizeObserver) return
  const explore = gallery.querySelector('.explore')
  const detail = gallery.querySelector('.landmark-detail')
  const route = gallery.querySelector('.landmark-route')
  const lens = detail.querySelector('.landmark-lens')
  const crop = lens.firstElementChild
  const status = detail.querySelector('.share-status')
  const controls = detail.querySelector('.landmark-controls')
  const [previous, next] = controls.querySelectorAll('button')
  let active, origin, requested

  function region(pin, shot) {
    // The 1x dark mobile conversation was captured at a different scroll
    // position. A file-specific crop can override a layout's usual one.
    const item = pin.parentElement
    const source = shot.querySelector('img').currentSrc.split('/').pop().split('.')[0]
    const coords = item.getAttribute('data-' + source) || item.dataset[shot.dataset.layout]
    return coords.split(' ').map(Number)
  }

  // Match the source pixel grid whenever the crop fits. Using currentSrc
  // keeps this on the very same file and theme, even on a Retina display.
  function magnify(image, [left, top, w, h]) {
    const width = Number(image.getAttribute('width'))
    const height = Number(image.getAttribute('height'))
    const scale = Math.min(1, (lens.clientWidth - 16) / (width * w / 100), (lens.clientHeight - 12) / (height * h / 100))
    const px = (value) => Math.round(value * scale / 100) + 'px'
    Object.assign(crop.style, {
      width: px(width * w), height: px(height * h),
      backgroundImage: 'url("' + image.currentSrc + '")',
      backgroundSize: px(width * 100) + ' ' + px(height * 100),
      backgroundPosition: px(-left * width) + ' ' + px(-top * height),
    })
  }

  // Join facing edges, using a vertical route when the note sits
  // directly above or below the highlight.
  function connect(x, y, w, h, cardX, cardY, cw, ch) {
    const horizontal = x + w < cardX || x > cardX + cw
    const sx = horizontal ? (x < cardX ? x + w + 4 : x - 4) : x + w / 2
    const sy = horizontal ? y + h / 2 : (y < cardY ? y + h + 4 : y - 4)
    const tx = horizontal ? (x < cardX ? cardX : cardX + cw) : cardX + cw / 2
    const ty = horizontal ? cardY + ch * .4 : (y < cardY ? cardY : cardY + ch)
    const mx = (sx + tx) / 2
    const my = (sy + ty) / 2
    const curve = horizontal ? `${mx} ${sy} ${mx} ${ty}` : `${sx} ${my} ${tx} ${my}`
    route.querySelector('path').setAttribute('d', `M${sx} ${sy}C${curve} ${tx} ${ty}`)
    route.querySelector('circle').setAttribute('cx', sx)
    route.querySelector('circle').setAttribute('cy', sy)
  }

  // Work in the image's own coordinate system, independent of the frame,
  // the phone bezel and the scroll-driven entrance of the two devices.
  function layout(stage, reveal) {
    const shots = [...stage.querySelectorAll('.shot')].filter((shot) => shot.offsetWidth)
    const primary = shots[0]
    if (!primary) return
    const image = primary.querySelector('img')
    const list = stage.querySelector('.landmarks')
    const ready = image.complete && image.naturalWidth > 0
    list.toggleAttribute('inert', !ready)
    explore.disabled = !ready
    explore.hidden = image.complete && !ready
    // Changing the theme replaces the two sources independently. The
    // phone can finish first while the computer is still loading.
    if (!ready) {
      if (image.complete && stage.contains(active || requested)) close()
      return
    }
    const width = image.offsetWidth
    const height = image.offsetHeight
    const x = primary.offsetLeft + primary.clientLeft + image.offsetLeft
    const y = primary.offsetTop + primary.clientTop + image.offsetTop
    Object.assign(list.style, { left: x + 'px', top: y + 'px', width: width + 'px', height: height + 'px' })
    for (const pin of list.querySelectorAll('button')) {
      const [, , , , left, top] = region(pin, primary)
      pin.style.left = left + '%'
      pin.style.top = top + '%'
      pin.toggleAttribute('data-flip', left > 50)
    }
    if (stage.contains(requested)) {
      // A slow capture must not pull the reader back after they moved on.
      const bounds = stage.getBoundingClientRect()
      if (bounds.top >= innerHeight || bounds.bottom <= topbar.offsetHeight) {
        close()
        return
      }
      const pin = requested
      requested = null
      show(pin, pin, true)
      return
    }
    if (!stage.contains(active)) return

    for (const shot of shots) {
      const box = shot.querySelector('.landmark-window')
      const [left, top, w, h] = region(active, shot)
      const img = shot.querySelector('img')
      box.hidden = !img.naturalWidth
      Object.assign(box.style, {
        left: img.offsetLeft + left * img.offsetWidth / 100 + 'px',
        top: img.offsetTop + top * img.offsetHeight / 100 + 'px',
        width: w * img.offsetWidth / 100 + 'px',
        height: h * img.offsetHeight / 100 + 'px',
      })
    }

    placeNote(stage, primary, { image, x, y, width, height }, reveal)
  }

  function placeNote(stage, primary, { image, x, y, width, height }, reveal) {
    const [left, top, w, h] = region(active, primary)
    const phone = primary.dataset.layout === 'phone'
    const alignLeft = active.closest('.landmarks').hasAttribute('data-align-left')
    const margin = phone ? 12 : width * .022
    const cardWidth = Math.min(364, phone ? width - 2 * margin : width * .38)
    detail.style.width = cardWidth + 'px'
    let cardX = phone ? (width - cardWidth) / 2 : alignLeft ? margin : width - cardWidth - margin
    const cardHeight = detail.offsetHeight
    const focusY = top * height / 100
    const focusHeight = h * height / 100
    // Keep the text opposite the highlighted area on a phone. In a short
    // viewport bring the two closer, so neither has to be read from memory.
    const preferred = phone ? (top + h < 50 ? height - cardHeight - margin : margin)
      : (height - cardHeight) / 2
    const available = innerHeight - topbar.offsetHeight - 28
    const span = Math.max(available, cardHeight, focusHeight)
    let cardY = Math.max(margin, focusY + focusHeight - span, Math.min(preferred, focusY + span - cardHeight))
    // At large text sizes the note can outgrow its half of the phone.
    // Let it extend below the capture instead of hiding the marked lines.
    if (cardY < focusY + focusHeight + 16 && cardY + cardHeight > focusY - 16) {
      if (phone) cardY = focusY + focusHeight + 24
      else if (left > 55) cardX = margin
    }
    const extra = Math.max(0, y + cardY + cardHeight + margin - stage.offsetHeight)
    stage.style.marginBottom = extra ? 'calc(1.65rem + ' + extra + 'px)' : ''
    detail.style.left = x + cardX + 'px'
    detail.style.top = y + cardY + 'px'

    if (lens.offsetWidth) magnify(image, [left, top, w, h])
    connect(x + left * width / 100, y + focusY, w * width / 100, focusHeight,
      x + cardX, y + cardY, cardWidth, cardHeight)
    if (!reveal) return

    // Only an explicit selection can move the page. A late picture, theme
    // switch or resize must not interrupt a reader who has scrolled away.
    const bounds = stage.getBoundingClientRect()
    const tabs = gallery.querySelector('.tabs').getBoundingClientRect()
    const head = topbar.offsetHeight + 14
    let end = bounds.bottom + extra
    let start = end - tabs.top <= innerHeight - topbar.offsetHeight ? tabs.top : bounds.top
    if (bounds.height + extra > available) {
      start = bounds.top + y + Math.min(cardY, focusY)
      end = bounds.top + y + Math.max(cardY + cardHeight, focusY + focusHeight)
    }
    if (start < head || end > innerHeight - 14) {
      scrollBy({ top: (start + end - available) / 2 - head, behavior: reveal })
    }
  }

  function updateLink(id) {
    replaceAddress('#' + id)
    syncLanguageLinks('#' + id)
  }

  function close(restore = false) {
    // A different hash might already be opening another panel or the viewer.
    const pin = active || requested
    if (pin && location.hash === '#' + pin.parentElement.id) {
      updateLink(gallery.querySelector('[role="tabpanel"]:not([hidden])').id)
    }
    requested = null
    if (!active) return
    const stage = active.closest('.screens')
    stage.removeAttribute('data-exploring')
    stage.style.marginBottom = ''
    active.setAttribute('aria-expanded', 'false')
    explore.setAttribute('aria-expanded', 'false')
    detail.hidden = true
    active = null
    if (restore) origin.focus({ preventScroll: true })
  }

  function show(pin, trigger, shared = false) {
    const stage = pin.closest('.screens')
    const pins = [...stage.querySelectorAll('.landmarks button')]
    if (trigger) {
      origin = trigger
      stage.append(route, detail)
      stage.setAttribute('data-exploring', '')
      explore.setAttribute('aria-expanded', 'true')
    }
    active?.setAttribute('aria-expanded', 'false')
    const guideFocused = detail.querySelector('a:focus')
    active = pin
    status.textContent = ''
    updateLink(pin.parentElement.id)
    active.setAttribute('aria-expanded', 'true')
    detail.querySelector('h3').textContent = pin.getAttribute('aria-label')
    const text = pin.nextElementSibling.cloneNode(true)
    text.hidden = false
    detail.querySelector('.landmark-text').replaceChildren(text)
    controls.querySelector('span').textContent = (pins.indexOf(pin) + 1) + ' / ' + pins.length
    detail.hidden = false
    layout(stage, shared || reducedMotion.matches ? 'instant' : 'smooth')
    if (route.animate && !reducedMotion.matches) {
      // Draw the connector as the frame reaches its new position.
      route.animate([
        { opacity: 0, strokeDashoffset: 1 },
        { opacity: 1, strokeDashoffset: 0 },
      ], { duration: 380, delay: trigger ? 0 : 250, easing: 'ease-out', fill: 'backwards' })
      if (!trigger) detail.querySelector('[aria-live]').animate({ opacity: [0, 1] }, { duration: 200 })
    }
    if (trigger) detail.focus({ preventScroll: true })
    else if (guideFocused) text.querySelector('a').focus({ preventScroll: true })
  }

  function step(delta) {
    const list = active.closest('.landmarks')
    const pins = [...list.querySelectorAll('button')]
    show(pins[(pins.indexOf(active) + delta + pins.length) % pins.length])
  }

  const observer = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      if (target.offsetWidth) layout(target.closest('.screens'))
    }
  })
  // Web fonts and enlarged text can reflow the note without resizing the image.
  observer.observe(detail)
  for (const stage of gallery.querySelectorAll('.screens')) {
    for (const shot of stage.querySelectorAll('.shot')) {
      const box = document.createElement('span')
      box.className = 'landmark-window'
      shot.append(box)
      const image = shot.querySelector('img')
      image.addEventListener('load', () => layout(stage))
      image.addEventListener('error', () => layout(stage))
    }
    for (const pin of stage.querySelectorAll('.landmarks button')) {
      pin.addEventListener('click', () => show(pin, pin))
    }
    onSwipe(stage, (delta) => {
      if (!stage.contains(active)) return false
      step(delta)
      return true
    })
    observer.observe(stage)
  }
  explore.disabled = true
  explore.hidden = false
  explore.addEventListener('click', () => {
    if (active) close()
    else show(gallery.querySelector('[role="tabpanel"]:not([hidden]) .landmarks button'), explore)
  })
  bindShare(detail.querySelector('[data-spot-share]'), status, () => '#' + active.parentElement.id)
  detail.querySelector('.landmark-close').addEventListener('click', () => close(true))
  previous.addEventListener('click', () => step(-1))
  next.addEventListener('click', () => step(1))
  detail.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return
    if (event.key === 'Escape') close(true)
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      step(event.key === 'ArrowRight' ? 1 : -1)
    }
  })
  function dismiss(event) {
    if ((!active && !requested) || (event.type === 'focusin' && !gallery.contains(event.target))) return
    if (event.target.closest('[data-lang-switch], [data-lang-menu], [data-theme-toggle]')) return
    if (!detail.contains(event.target) && !explore.contains(event.target)) close()
  }
  document.addEventListener('focusin', dismiss)
  document.addEventListener('click', dismiss, true)
  gallery.addEventListener('tabselect', () => close())
  // main.js has already made the matching tab visible. Scrolling it
  // into view also starts the lazy image load for a shared link.
  function followLink() {
    close()
    const item = document.getElementById(location.hash.slice(1))
    if (!item?.matches('.landmarks li')) return
    requested = item.querySelector('button')
    syncLanguageLinks(location.hash)
    const stage = item.closest('.screens')
    stage.scrollIntoView({ block: 'center', behavior: 'instant' })
    layout(stage)
  }
  addEventListener('hashchange', followLink)
  followLink()
})()
