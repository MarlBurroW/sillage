// The SVG is a complete still. On the home page its named groups also serve as
// the moving parts, so the first frame, still, and sharing cards have one source.
(() => {
  const root = document.documentElement
  const canvas = document.querySelector('[data-wake]')
  const context = canvas?.getContext('2d')
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const home = root.classList.contains('draw-lake')
  const fallback = () => root.classList.remove('draw-lake')
  if (!context || !window.IntersectionObserver || !window.ResizeObserver) return fallback()
  const lake = canvas.parentElement
  const hero = lake.closest('.hero')
  const daylight = hero.querySelector('[data-daylight]')
  const agents = [...hero.querySelectorAll('.hero-agents a')]
  const legend = hero.querySelector('.hero-agents p')
  const svgNS = 'http://www.w3.org/2000/svg'
  const clamp = (v, min = 0, max = 1) => Math.min(max, Math.max(min, v))
  const settle = (old, next, fraction) => Math.abs(old - next) < .001 ? next : old + (next - old) * fraction
  const translate = (x, y) => 'translate(' + x.toFixed(2) + ' ' + y.toFixed(2) + ')'
  const ripples = []
  let drawing, scene, route, activeAgent
  let width, height, ink
  let visible = false
  let frame = 0
  let start = 0
  let lastFrame = 0
  let lastRipple = -Infinity
  let gust = -Infinity
  let x = 0, y = 0, targetX = 0, targetY = 0
  let intro = false
  let launch = false

  function animate(element, frames, duration, delay = 0, easing = 'cubic-bezier(.22,.7,.25,1)') {
    return element.animate(frames, { duration, delay, easing, fill: 'backwards' })
  }

  function reveal(path, duration, delay) {
    animate(path, { strokeDasharray: ['1 1', '1 1'], strokeDashoffset: [1, 0] },
      duration, delay, 'cubic-bezier(.34,.31,.23,1)')
  }

  function plotStars(svg) {
    const stars = svg.querySelector('[data-constellation]')
    if (!stars) return
    reveal(stars.querySelector('path'), 1040, 180)
    stars.querySelectorAll('[data-star]').forEach((star, i) => {
      star.style.transformBox = 'fill-box'
      star.style.transformOrigin = 'center'
      animate(star, { opacity: [0, 1, 1], transform: ['scale(.1)', 'scale(1.7)', 'scale(1)'] }, 650, 200 + i * 118)
    })
  }

  // Draw the ridges with their own contours, working from the far shore forwards.
  function sunrise(svg) {
    const fade = { opacity: [0, 1] }
    animate(scene.sun, { transform: ['translateY(112px)', 'translateY(0)'], opacity: [.12, 1] }, 1470)
    animate(scene.wind, { transform: ['translateX(-84px)', 'translateX(0)'], ...fade }, 1640, 120)
    svg.querySelectorAll('[data-ridge]').forEach((ridge, index) => {
      const delay = 35 + index * 128
      animate(ridge.querySelector('[data-wash]'), { opacity: [.18, 1] }, 920, delay)
      ridge.querySelectorAll('path[pathLength]').forEach((line, i) => {
        reveal(line, 1230, delay + i * 16)
      })
    })
    animate(scene.water, fade, 850)
    animate(scene.forest, { transform: ['translateY(30px)', 'translateY(0)'], ...fade }, 780, 430)
    animate(scene.summit, fade, 460, 710)
    animate(scene.trails, fade, 290, 100)
    svg.querySelectorAll('[data-branches] path').forEach((path, i) => {
      reveal(path, 860, 110 + i * 90)
    })
    svg.querySelectorAll('[data-node]').forEach((node, i) => {
      node.style.transformBox = 'fill-box'
      node.style.transformOrigin = 'center'
      animate(node, { transform: ['scale(0)', 'scale(1.48)', 'scale(1)'] }, 540, 340 + i * 92)
    })
    animate(scene.boat, fade, 410)
    animate(scene.reflection, fade, 600, 150)
  }

  // The heel pivots at the waterline. The mainsail, jib and pennant respond
  // separately to the wind so their attachment points stay on the mast.
  function sail(time, elapsed) {
    if (launch && elapsed >= 660) {
      launch = false
      const fresh = !activeAgent && elapsed < 1200
      connect(fresh)
      if (fresh) send()
    }
    const dt = clamp(time - lastFrame, 0, 64)
    const ease = 1 - Math.exp(-dt / 145)
    x = settle(x, targetX, ease)
    y = settle(y, targetY, ease)
    const t = elapsed / 1000
    const arrival = intro ? (1 - clamp(t / 1.65)) ** 3 : 0
    const push = clamp((time - gust) / 2350)
    const breeze = Math.min(1, push * 10) * (1 - push) ** 2
    const swell = (intro ? (1 - clamp(t / 3.65)) ** 2 : 0) + breeze
    const wave = Math.sin(t * 5.3)
    const advance = -112 * arrival + 12 * x + 17 * breeze * Math.sin(push * 6.2)
    const lift = -3.8 * y + 6.5 * wave * swell
    const roll = 2.25 * x + 4.8 * Math.cos(t * 5.3) * swell
    scene.boat.setAttribute('transform', translate(advance, lift) + ' rotate(' + roll.toFixed(2) + ' 515 492)')
    scene.reflection.setAttribute('transform', translate(advance + wave * swell * 7, lift * .55))
    // Keep the far ends of the tracks pinned as the stern moves.
    const slope = (lift - roll * 1.72) / 300
    scene.trails.setAttribute('transform', 'translate(100 0) matrix(1 ' + slope + ' 0 1 0 0) translate(-100 0)')
    scene.sun.setAttribute('transform', translate(-10 * x, -6.5 * y))
    scene.ranges.setAttribute('transform', translate(-4 * x, 0))
    scene.summit.setAttribute('transform', translate(-4 * x, 0))
    scene.wind.setAttribute('transform', translate(-22 * x, -4 * y))
    scene.forest.setAttribute('transform', translate(4 * x, 0))
    const wind = .046 * Math.sin(t * 8) * swell + .038 * x
    scene.mainsail.setAttribute('transform', 'translate(531 0) scale(' + (1 - .38 * arrival + wind) + ' 1) translate(-531 0)')
    scene.jib.setAttribute('transform', 'translate(545 0) scale(' + (1 - .22 * arrival - wind * .55) + ' 1) translate(-545 0)')
    const tail = Math.sin(t * 12) * swell * 10
    const fold = Math.sin(t * 12 + .85) * swell * 6
    scene.pennant.setAttribute('d', 'M539 176Q552 ' + (170 + fold) + ' 564 175T597 ' + (172 + tail) +
      ' Q585 ' + (184 + tail) + ' 567 184T539 191Z')
    return x !== targetX || y !== targetY || swell > .0001
  }

  // The canvas covers the last 34% of the illustration. Keep the rigging clear.
  function onWater(u, v) {
    return u >= 0 && u <= width && v >= 0 && v <= height &&
      (v > height * .32 || u < width * .34 || u > width * .7)
  }

  function draw(time) {
    frame = 0
    const elapsed = reduced.matches ? 0 : Math.max(0, time - start)
    const moving = scene && !reduced.matches && sail(time, elapsed)
    lastFrame = time
    context.clearRect(0, 0, width, height)
    context.strokeStyle = context.fillStyle = ink
    for (let i = 0; i < 24; i++) {
      const u = width * (.12 + (i * .1273 % .8))
      const v = height * (.08 + (i * .271 % .68))
      const phase = Math.max(0, 1 - Math.abs(elapsed - (i * 731 % 2700)) / 500)
      if (!onWater(u, v)) continue
      context.globalAlpha = .2 + .32 * phase
      context.fillRect(u - 2 - phase * 8, v, 4 + phase * 16, 1.3)
    }
    for (let i = ripples.length - 1; i >= 0; i--) {
      const { u, v, born } = ripples[i]
      if (born > time) continue
      const age = (time - born) / 1150
      if (age >= 1) {
        ripples.splice(i, 1)
        continue
      }
      context.globalAlpha = .83 * (1 - age) ** 2
      context.beginPath()
      context.ellipse(u, v, 5 + 65 * age, 1 + 12 * age, 0, 0, Math.PI * 2)
      context.stroke()
      if (age > .15) {
        context.globalAlpha *= .6
        context.beginPath()
        context.ellipse(u, v, 3 + 38 * age, .5 + 7 * age, 0, 0, Math.PI * 2)
        context.stroke()
      }
    }
    if (elapsed < 3200 || moving || ripples.length) schedule()
  }

  function schedule() {
    if (!frame && visible && !document.hidden && !reduced.matches) frame = requestAnimationFrame(draw)
  }

  function resize() {
    ripples.length = 0
    const ratio = Math.min(devicePixelRatio, 2)
    width = canvas.clientWidth
    height = canvas.clientHeight
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round(height * ratio)
    context.scale(ratio, ratio)
    canvas.setAttribute('data-wake-ready', '')
    cancelAnimationFrame(frame)
    draw(performance.now())
  }

  // Three threads of wind pass behind the cloth, echoing the mark on the sail.
  function wind() {
    scene.svg.querySelector('[data-gust]')?.remove()
    const stream = element(scene.svg, 'g', { 'data-gust': '', fill: 'none' })
    const mast = scene.boat.parentElement
    mast.before(stream)
    for (const [i, offset] of [0, 15, 30].entries()) {
      const streak = element(stream, 'path', {
        d: 'M-20 312H140C262 312 283 229 401 229S557 146 684 146H1010',
        transform: translate(-24 * i, offset),
        stroke: i === 1 ? '#ff873b' : 'currentColor', 'stroke-width': i === 1 ? 3.8 : 2.7,
        pathLength: 1, 'stroke-dasharray': '.23 1.5', opacity: 0,
      })
      const sweep = animate(streak, { strokeDashoffset: [.23, -1], opacity: [0, .95, .65, 0] },
        1080, i * 95, 'cubic-bezier(.25,.32,.45,.95)')
      if (i === 2) sweep.onfinish = () => stream.remove()
    }
  }

  function gustAt(time) {
    gust = time
    // Each ripple reaches the bow a little later.
    for (const [i, offset] of [0, 23, 49].entries()) {
      ripples.push({ u: width * (.68 + offset / 810), v: height * .25, born: time + i * 95 })
    }
    schedule()
  }

  function point(event) {
    // Browsers cancel the pointer when a finger scrolls the page. A tap ends
    // with pointerup, so a swipe never launches a gust.
    if (reduced.matches || !event.isPrimary || (event.pointerType === 'touch' && event.type === 'pointermove')) return
    const bounds = lake.getBoundingClientRect()
    const u = (event.clientX - bounds.left) / bounds.width
    const v = (event.clientY - bounds.top) / bounds.height
    const inside = u >= 0 && u <= 1 && v >= 0 && v <= 1
    if (scene) {
      targetX = inside ? (u - .5) * 2 : 0
      targetY = inside ? (v - .5) * 2 : 0
      if (event.type === 'pointerup' && event.button === 0 && inside && !event.target.closest('a,button')) {
        gustAt(performance.now())
        if (v < .81) {
          wind()
          send()
        }
      }
      if (inside || x || y) schedule()
    }
    const now = performance.now()
    const waterX = u * width
    const waterY = (v - .66) / .34 * height
    if (now - lastRipple < 66 || !onWater(waterX, waterY)) return
    lastRipple = now
    ripples.push({ u: waterX, v: waterY, born: now })
    schedule()
  }

  function leave() {
    targetX = targetY = 0
    if (x || y) schedule()
  }

  function element(parent, name, attributes) {
    const node = document.createElementNS(svgNS, name)
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value)
    parent.append(node)
    return node
  }

  // Match each pair of agents to a branch. Positions are measured in the SVG's
  // coordinate system so the traces meet the drawing across both languages.
  function connect(entrance = false) {
    if (!scene) return
    const bounds = lake.getBoundingClientRect()
    // A hidden preview reports zero size. Keep the last valid route until
    // ResizeObserver supplies the lake's new dimensions.
    if (!bounds.width || !bounds.height) return
    const frame = hero.getBoundingClientRect()
    const scale = bounds.width / 1000
    // Keep the focusable target outside the aria-hidden artwork.
    daylight.style.left = (bounds.left - frame.left + 364 * scale) + 'px'
    daylight.style.top = (bounds.top - frame.top + 206 * scale) + 'px'
    daylight.style.width = Math.max(44, 156 * scale) + 'px'
    daylight.hidden = !root.classList.contains('js')
    const row = agents.at(-1).parentElement.getBoundingClientRect()
    const room = bounds.left - row.right
    const linked = room >= 60 && frame.bottom - row.bottom >= 45
    scene.ends.style.display = linked ? 'none' : ''
    route?.remove()
    route = element(hero, 'svg', {
      class: 'hero-trace', 'aria-hidden': 'true', fill: 'none', 'stroke-linecap': 'round',
      viewBox: [(frame.left - bounds.left) / scale, (frame.top - bounds.top) / scale,
        frame.width / scale, frame.height / scale].join(' '),
    })
    // The lake has soft edges. Carry the lines past the mask and fade them
    // into the first junctions so there is no seam where the two SVGs meet.
    const tracks = element(route, 'g', { stroke: 'url(#wake-join)', 'stroke-width': 1.65, opacity: .36 })
    for (const [id, color] of [['wake-join', 'currentColor'], ['active-join', '#ff7625']]) {
      const join = element(route, 'linearGradient', { id, gradientUnits: 'userSpaceOnUse', x1: 95, x2: 153 })
      element(join, 'stop', { 'stop-color': color })
      element(join, 'stop', { offset: 1, 'stop-color': color, 'stop-opacity': 0 })
    }
    scene.connections = agents.map((agent, index) => {
      const lane = 2 - Math.floor(index / 2)
      const branch = scene.branches[lane]
      const path = branch.getAttribute('d')
      if (!linked) return { path, lane }
      const rect = agent.parentElement.getBoundingClientRect()
      const left = (rect.left + rect.width / 2 - bounds.left) / scale
      const top = (rect.bottom - bounds.top + 1) / scale
      const turn = (12 - room) / scale
      const level = top + (12 + lane * 10) / scale
      const radius = Math.min(20 / scale, turn - left)
      const anchor = branch.getPointAtLength(0)
      const bend = (anchor.x - turn) * .43
      const lead = 'M' + left + ' ' + top + ' Q' + left + ' ' + level + ' ' + (left + radius) + ' ' + level +
        ' H' + turn + ' C' + (turn + bend) + ' ' + level + ' ' + (anchor.x - bend) + ' ' + anchor.y + ' '
      // Each branch starts with an absolute moveto, which the lead continues.
      const d = lead + path.slice(1)
      const track = element(tracks, 'path', { d, pathLength: 1 })
      if (entrance) reveal(track, 830, lane * 72)
      return { path: d, lane, track }
    })
    traceAgent(false)
  }

  // Paint the branch inside the illustration, below its junctions. Only
  // the extension back to the link sits above the mask at the lake's edge.
  function traceAgent(play) {
    if (!scene.connections) return
    route.querySelector('[data-active-route]')?.remove()
    const active = scene.connections[agents.indexOf(activeAgent)]
    scene.branches.forEach((branch, lane) => branch.toggleAttribute('data-selected', lane === active?.lane))
    if (!active?.track) return
    const path = element(route, 'path', {
      d: active.path, pathLength: 1, 'data-active-route': '',
      stroke: 'url(#active-join)', 'stroke-width': 2.4,
    })
    if (play) reveal(path, 680, 0)
  }

  function send(agent) {
    if (!scene.connections) connect()
    if (!scene.connections) return
    route.querySelector('[data-pulse]')?.remove()
    const pulse = element(route, 'g', { 'data-pulse': '' })
    for (const [i, { path, lane, track }] of scene.connections.entries()) {
      if (agent ? agents[i] !== agent : !track && i % 2) continue
      const color = agent || i % 2 === 0 ? '#ff7625' : 'currentColor'
      const delay = agent ? 0 : (i % 2) * 92 + lane * 105
      for (const [weight, length] of [[2.7, .07], [8, .001]]) {
        const part = element(pulse, 'path', {
          d: path, stroke: color, 'stroke-width': weight, pathLength: 1,
          'stroke-dasharray': length + ' 2', 'stroke-dashoffset': length, opacity: 0,
        })
        animate(part, { strokeDashoffset: [length, length - 1], opacity: [0, 1, 1, 1, 0] },
          agent ? 830 : 1200, delay, 'cubic-bezier(.36,.1,.56,1)').onfinish = () => {
          part.remove()
          if (!pulse.childElementCount) pulse.remove()
        }
      }
    }
  }

  function flag(agent) {
    if (activeAgent === agent) return
    activeAgent = agent
    if (agent) legend.dataset.agent = agent.textContent.trim()
    else delete legend.dataset.agent
    if (scene) showMark(agent, !reduced.matches)
  }

  function showMark(agent, play) {
    traceAgent(play)
    const badge = scene.insignia
    let mark = scene.mark
    if (agent) {
      mark = agent.querySelector('svg').cloneNode(true)
      mark.setAttribute('x', '9')
      mark.setAttribute('y', '9')
      mark.setAttribute('width', '82')
      mark.setAttribute('height', '82')
      if (play) {
        send(agent)
        gustAt(performance.now() + 510)
      }
    }
    badge.replaceChildren(mark)
    if (!play) return
    badge.style.transformOrigin = 'center'
    badge.style.transformBox = 'fill-box'
    animate(badge, { opacity: [0, 1], transform: ['scale(.65)', 'scale(1)'] }, 270)
  }

  for (const agent of agents) {
    // The label in the row is immediate and stays in sync with the sail.
    agent.removeAttribute('title')
    agent.addEventListener('pointerenter', (event) => {
      if (event.pointerType !== 'touch') flag(agent)
    })
    agent.addEventListener('pointerleave', () => {
      if (agent === activeAgent) flag(agents.find((el) => el.matches(':focus-visible')))
    })
    agent.addEventListener('focus', () => flag(agent))
    agent.addEventListener('blur', () => {
      if (agent === activeAgent) flag()
    })
  }

  const theme = () => root.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')

  // Recolour in place before the view transition takes its snapshot. The
  // boat keeps its heading and a gust in progress doesn't start over.
  function setTheme() {
    ink = getComputedStyle(canvas).color
    if (scene && scene.svg.dataset.theme !== theme()) {
      scene.svg.dataset.theme = theme()
      if (theme() === 'dark' && visible && !reduced.matches) plotStars(scene.svg)
    }
    cancelAnimationFrame(frame)
    draw(performance.now())
  }

  function mount(first = false) {
    if (!drawing) return resize()
    const svg = document.importNode(drawing, true)
    const parts = { svg }
    for (const key of ['ends', 'sun', 'wind', 'ranges', 'summit', 'forest', 'water', 'trails', 'boat',
      'mainsail', 'jib', 'insignia', 'reflection', 'pennant']) {
      parts[key] = svg.querySelector('[data-' + key + ']')
    }
    scene?.svg.remove()
    route?.remove()
    x = y = targetX = targetY = 0
    gust = -Infinity
    intro = !reduced.matches && first && lake.getBoundingClientRect().bottom > 0
    svg.dataset.theme = theme()
    lake.prepend(svg)
    scene = parts
    scene.mark = scene.insignia.firstElementChild
    scene.branches = [...svg.querySelectorAll('[data-branches] path')]
    if (activeAgent) showMark(activeAgent, false)
    start = performance.now()
    launch = intro
    if (intro) {
      sunrise(svg)
      if (theme() === 'dark') plotStars(svg)
    } else connect()
    resize()
  }

  async function loadLake() {
    ink = getComputedStyle(canvas).color
    start = performance.now()
    if (!home || !Element.prototype.animate) return fallback()
    try {
      // A fetch preload is downloaded twice by WebKit. Resolve relative to the
      // script so the same drawing works at the site root and under /fr/.
      const file = new URL('art/lake.svg', document.currentScript.src)
      const response = await fetch(file, { signal: AbortSignal.timeout(2200) })
      if (!response.ok) throw new Error('Lake unavailable')
      drawing = new DOMParser().parseFromString(await response.text(), 'image/svg+xml').documentElement
      if (drawing.namespaceURI !== svgNS || !drawing.querySelector('[data-insignia]')) throw new Error('Invalid lake')
      mount(performance.now() - start < 1200)
    } catch {
      scene?.svg.remove()
      route?.remove()
      drawing = scene = null
      daylight.hidden = true
      fallback()
      resize()
    }
  }

  hero.addEventListener('pointermove', point, { passive: true })
  hero.addEventListener('pointerup', point, { passive: true })
  hero.addEventListener('pointerleave', leave)
  hero.addEventListener('pointercancel', leave)
  const observer = new ResizeObserver(() => {
    resize()
    if (!launch) connect()
  })
  observer.observe(canvas)
  observer.observe(hero)
  // A late font swap moves the icons without changing the width of their row.
  if (home) observer.observe(hero.querySelector('.hero-agents p'))
  new IntersectionObserver((entries) => {
    // A collapsed preview can reopen before the browser delivers either change.
    visible = entries[entries.length - 1].isIntersecting
    schedule()
  }).observe(lake)
  document.addEventListener('visibilitychange', schedule)
  new MutationObserver(setTheme).observe(root, { attributes: true, attributeFilter: ['data-theme'] })
  reduced.addEventListener('change', () => mount())
  loadLake()
})()
