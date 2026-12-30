import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'

/**
 * Runs in the page: holds the picture a wall tile leaves through (window-motion.ts) at moments of its
 * way, and reads what it shows. A change of the window's attributes is told before the next image, so
 * none is missed however slow the machine is.
 */
function installWallTurn() {
  if (window.wallTurn) return
  /** Closer than this to an edge that cuts it, a letter may be counted in by one side and not by the other. */
  const EDGE = 3
  /** Nearer than this, two letters are at the same place: words go as a whole, not letter by letter. */
  const NEAR = 1.5
  const motions = (scene) => document.getAnimations().filter((motion) =>
    !(motion instanceof CSSAnimation) && !(motion instanceof CSSTransition) && scene.contains(motion.effect.target))

  /**
   * Letters, icons and images under these elements, by what they are, with where they are and what their
   * surroundings let be seen of them. What `through` hides counts as shown: it stands for what is drawn elsewhere.
   */
  const marksIn = (roots, { except = '.none', through = '.none' } = {}) => {
    const sights = new Map()
    const sightOf = (node) => {
      if (sights.has(node)) return sights.get(node)
      const top = !node || node === document.documentElement
      const sight = top ? { left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity, opacity: 1, ellipsis: Infinity } : { ...sightOf(node.parentElement) }
      if (!top) {
        const style = getComputedStyle(node)
        if (!node.matches(through)) sight.opacity *= Number(style.opacity)
        const veiled = style.visibility !== 'visible' && node.closest(through)
        sight.hidden = style.visibility !== 'visible' && !(veiled && getComputedStyle(veiled).visibility !== 'visible')
        if (style.overflowX !== 'visible') {
          const box = node.getBoundingClientRect()
          Object.assign(sight, { left: Math.max(sight.left, box.left), top: Math.max(sight.top, box.top), right: Math.min(sight.right, box.right), bottom: Math.min(sight.bottom, box.bottom) })
          // Letters under an ellipsis are still laid out there.
          const cut = style.webkitLineClamp !== 'none' ? node.scrollHeight > node.clientHeight + 1 : style.textOverflow === 'ellipsis' && node.scrollWidth > node.clientWidth
          if (cut) sight.ellipsis = box.right - 1.5 * parseFloat(style.fontSize)
        }
      }
      sights.set(node, sight)
      return sight
    }
    const marks = []
    const add = (name, box, parent) => {
      if (!box.width || !box.height) return
      const sight = sightOf(parent)
      const [x, y] = [(box.left + box.right) / 2, (box.top + box.bottom) / 2]
      // How far in it is from the closest edge that cuts it.
      const inside = Math.min(x - sight.left, sight.right - x, y - sight.top, sight.bottom - y)
      marks.push({ name, x, y, inside, opacity: sight.hidden ? 0 : sight.opacity, covered: box.right > sight.ellipsis, parent })
    }
    const range = document.createRange()
    for (const root of roots) {
      const nodes = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, (node) =>
        node instanceof Element && node !== root && node.matches(`${except}, .sg-typing-indicator`) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)
      for (let node = root; node; node = nodes.nextNode()) {
        if (node instanceof Text) {
          for (const { index } of node.data.matchAll(/\S/g)) {
            range.setStart(node, index)
            range.setEnd(node, index + 1)
            add(node.data[index], range.getBoundingClientRect(), node.parentElement)
          }
        } else if (node instanceof SVGSVGElement) add(`icône ${node.innerHTML}`, node.getBoundingClientRect(), node)
        else if (node instanceof HTMLImageElement) add(`image ${node.currentSrc}`, node.getBoundingClientRect(), node)
      }
    }
    return marks
  }

  /** Those of `marks` that `others` do not have at the same place, read as the words they make. */
  const without = (marks, others) => {
    const places = new Map()
    const cell = (at) => Math.round(at / 4)
    for (const other of others) {
      const key = `${other.name} ${cell(other.x)} ${cell(other.y)}`
      places.set(key, [...places.get(key) ?? [], other])
    }
    const has = ({ name, x, y }) => [-1, 0, 1].some((right) => [-1, 0, 1].some((below) =>
      places.get(`${name} ${cell(x) + right} ${cell(y) + below}`)?.some((other) => Math.abs(other.x - x) < NEAR && Math.abs(other.y - y) < NEAR)))
    const alone = []
    let last = null
    for (const mark of marks) {
      if (has(mark)) { last = null; continue }
      if (last && mark.name.length === 1 && Math.abs(mark.y - last.y) < 4) alone[alone.length - 1].said += mark.name
      else alone.push({ said: mark.name.slice(0, 60), at: `${Math.round(mark.x)},${Math.round(mark.y)}` })
      last = mark
    }
    return alone.map(({ said, at }) => `${said} (${at})`)
  }

  const seen = ({ inside, opacity, covered }) => inside > EDGE && opacity > 0.5 && !covered
  /** The browser draws an ellipsis by itself: the page has none to compare with. */
  const told = (mark) => seen(mark) && mark.name !== '…'
  const perhaps = ({ inside, opacity }) => inside > -EDGE && opacity > 0.01

  const pictureOf = (scene) => scene.querySelector('.wall-session-picture')
  /** What the picture shows. Its rows go under the grounds of the header and of its bar, drawn after them, where the conversation cuts its own. */
  const inPicture = (scene) => {
    const header = [...scene.querySelectorAll('.wall-face-bar, .wall-cut:has(> .wall-face-head)')]
    const boxes = header.map((part) => part.getBoundingClientRect())
    const under = ({ x, y, parent }) => boxes.some((box) => x > box.left && x < box.right && y > box.top && y < box.bottom)
      && Boolean(header[0].compareDocumentPosition(parent) & Node.DOCUMENT_POSITION_PRECEDING)
    return marksIn([pictureOf(scene)], { through: '.wall-session-picture' }).map((mark) => under(mark) ? { ...mark, covered: true } : mark)
  }
  /** The picture against its tile. The buttons of one that is pointed at come and go on their own. */
  const atTile = (scene) => {
    const tile = document.querySelector('.wall-grid .wall-tile-opened')
    const [picture, real] = [inPicture(scene), marksIn([tile], { through: '.wall-tile' })]
    const still = marksIn([tile], { through: '.wall-tile', except: '.wall-tile-actions' })
    return { letters: picture.filter(seen).length, missing: without(still.filter(seen), picture.filter(perhaps)), astray: without(picture.filter(told), real) }
  }
  /**
   * Against the conversation. That one alone may have the time and the actions of a message, and signals
   * above its composer; ready early enough, it has lent the picture its buttons and its composer's tools.
   * What acts on the live page of a mockup is with that page, which no picture has: both come in as the
   * picture dissolves, whenever that page is there, and on the way back they go along over the picture.
   */
  const atConversation = (scene) => {
    const frame = scene.querySelector('.wall-session-frame')
    const rows = [...frame.querySelectorAll('.sg-conversation-content > *, [data-signals] > *, .desk-bar-mark, .desk-bar-context > :first-child, .desk-bar-title > h2')]
    const picture = inPicture(scene)
    const real = marksIn([frame.querySelector('.wall-session-content')], { through: '[data-shared]' })
    const shared = marksIn(rows.filter((row) => !row.closest('[data-signals]')), { through: '[data-shared]', except: '.sg-message-footer, .sr-only' })
    const drawn = scene.matches('[data-leaving]') ? marksIn(rows).filter(seen) : []
    const itself = [...shared, ...drawn].filter(({ parent }) => parent.closest('[data-mockup-tools]'))
    const shown = picture.filter(seen)
    return {
      letters: shown.length,
      missing: without(shared.filter(seen), [...picture.filter(perhaps), ...itself]),
      astray: without(picture.filter(told), real),
      // On the way back both are there at once: what the two share must be drawn by one of them.
      twice: drawn.filter((mark) => !without([mark], shown).length).map(({ name }) => name).join('').slice(0, 80),
    }
  }

  /** Resolves with what `look` finds, once it finds something. */
  const watch = (look) => new Promise((resolve, reject) => {
    const observer = new MutationObserver(() => {
      try {
        const found = look()
        if (found === undefined) return
        observer.disconnect()
        resolve(found)
      } catch (error) { observer.disconnect(); reject(error) }
    })
    observer.observe(document.querySelector('.wall-page'), { subtree: true, childList: true, attributes: true, attributeFilter: ['data-behind', 'data-landed', 'data-leaving', 'data-shedding'] })
  })
  /** Holds what is on its way. What has arrived stays there. */
  const hold = (scene, at) => {
    for (const motion of motions(scene)) if (motion.playState === 'running') { motion.pause(); motion.currentTime = at }
  }
  const finish = (scene) => { for (const motion of motions(scene)) motion.finish() }
  const scene = () => [...document.querySelectorAll('.wall-foreground')].at(-1)

  /** Where the wall has each thing that a window coming back could push. */
  const wallPlaces = () => new Map([...document.querySelectorAll('.wall-desk, .wall-bar, .wall-grid-area, .wall-grid, .wall-tile, .wall-tile :is(.wall-tile-title, .wall-tile-ask, .wall-tile-thread, .wall-tile-foot)')]
    .map((node) => { const { left, top, width, height } = node.getBoundingClientRect(); return [node, [left, top, width, height]] }))

  window.wallTurn = {
    /** Both ends of the way that comes next, the picture held at each. */
    ends: async () => {
      const first = await watch(() => {
        const now = scene()
        if (!now || !pictureOf(now).firstChild) return undefined
        const leaving = now.matches('[data-leaving]')
        if (leaving && !now.querySelector('[data-shedding]')) return undefined
        hold(now, 0)
        const found = leaving ? { conversation: atConversation(now) } : { tile: atTile(now) }
        // Once this observer is done with: what comes next has one of its own.
        setTimeout(() => finish(now))
        return found
      })
      const second = await watch(() => {
        const now = scene()
        const arrived = now?.matches('[data-leaving]') ? document.querySelector('.wall-tile[data-landed]') : now?.querySelector('[data-behind]')
        if (!arrived) return undefined
        hold(now, 0)
        const found = now.matches('[data-leaving]') ? { tile: atTile(now) } : { conversation: atConversation(now) }
        setTimeout(() => finish(now))
        return found
      })
      return { ...first, ...second }
    },
    /** The picture held this long after it left. */
    midway: (at) => watch(() => {
      const now = scene()
      if (!now || !pictureOf(now).firstChild) return undefined
      hold(now, at)
      window.wallPieces = new Map([...now.querySelectorAll('.wall-ink')].map((piece) => [piece, piece.getBoundingClientRect()]))
      return window.wallPieces.size
    }),
    /** The content arrives when the window has almost landed. Let the window finish just as
     * the picture's rows start moving to the places the conversation gave them. */
    lateRows: async () => {
      const first = await watch(() => {
        const now = scene()
        if (!now || !pictureOf(now).firstChild) return undefined
        const held = motions(pictureOf(now))
        for (const move of held) {
          move.pause()
          move.currentTime = move.effect.getComputedTiming().endTime - 1
        }
        return new Set(held)
      })
      const picture = pictureOf(scene())
      const until = performance.now() + 5000
      while (!motions(picture).some((motion) => !first.has(motion))) {
        if (performance.now() > until) throw new Error('No rows moved to meet the conversation')
        await new Promise(requestAnimationFrame)
      }
      const result = window.wallTurn.arrival()
      for (const move of first) if (move.playState === 'paused') move.finish()
      return result
    },
    /** Every piece as the picture arrives, left as it is: none is sent to its end by this check. */
    arrival: () => watch(() => {
      const now = scene()
      if (!now?.querySelector('[data-behind]')) return undefined
      const { missing, ...found } = atConversation(now)
      // Ready early enough to have lent the tools of its composer: they are all there too, down to the last icon.
      const lent = now.querySelector('.wall-own') ? marksIn([now.querySelector('.wall-session-content .sg-composer-frame')], { except: '.sr-only' }).filter(seen) : []
      return { ...found, missing: [...missing, ...without(lent, inPicture(now).filter(perhaps))] }
    }),
    /** The picture held as it arrives over its tile. */
    landing: () => watch(() => {
      if (!document.querySelector('.wall-tile[data-landed]')) return undefined
      hold(scene(), 0)
      return true
    }),
    landed: () => finish(scene()),
    /** What moves on the wall, image after image, until a window is in front of it, or none is left. */
    moves: async (opening) => {
      const moved = new Set()
      let ahead = false
      if (opening) void watch(() => scene()?.querySelector('[data-behind]') ? true : undefined).then(() => { ahead = true })
      let last = wallPlaces()
      do {
        await new Promise(requestAnimationFrame)
        const places = wallPlaces()
        for (const [node, place] of places) {
          const was = last.get(node)
          if (was && place.some((value, index) => Math.abs(value - was[index]) > 0.01)) moved.add(`${node.className.split(' ')[0]} ${was.map(Math.round)} → ${place.map(Math.round)}`)
        }
        last = places
      } while (opening ? !ahead : scene())
      return [...moved]
    },
    /**
     * Loops that turn where nobody sees them, for which Chromium works out all of the page's layers
     * again in each image it draws, and those left still in sight.
     */
    strayLoops: () => {
      const inSight = (node) => {
        let { left, top, right, bottom } = node.getBoundingClientRect()
        const cut = (box) => { [left, top, right, bottom] = [Math.max(left, box.left), Math.max(top, box.top), Math.min(right, box.right), Math.min(bottom, box.bottom)] }
        cut({ left: 0, top: 0, right: innerWidth, bottom: innerHeight })
        for (let up = node; up; up = up.parentElement) {
          const { clipPath, overflowX } = getComputedStyle(up)
          if (up.inert || clipPath === 'inset(50%)') return -EDGE
          if (up !== node && overflowX !== 'visible') cut(up.getBoundingClientRect())
        }
        return Math.min(right - left, bottom - top)
      }
      return document.getAnimations().filter(({ effect }) => effect.target && effect.getTiming().iterations === Infinity).flatMap(({ animationName, effect, playState }) => {
        const room = inSight(effect.target)
        // On the edge, either will do.
        const wrong = playState === 'running' ? room <= -1 : room > 1
        return wrong ? [`${animationName} ${playState} on .${effect.target.classList[0]}`] : []
      })
    },
    /** How far each piece jumps as the picture turns back. */
    turned: () => watch(() => {
      const now = scene()
      if (!now?.matches('[data-leaving]')) return undefined
      hold(now, 0)
      const jumps = [...window.wallPieces].map(([piece, was]) => {
        const is = piece.getBoundingClientRect()
        return Math.max(Math.abs(is.left - was.left), Math.abs(is.top - was.top), Math.abs(is.right - was.right), Math.abs(is.bottom - was.bottom))
      })
      setTimeout(() => finish(now))
      return Math.max(...jumps)
    }),
  }
}

/**
 * A wall tile turns into its conversation through a picture of itself, and back. Makes the `gesture`
 * that starts either one, and checks at both ends of the way that each letter, icon and image is at the
 * same place in the picture and in the tile, then in the conversation, and is only drawn once: taking
 * over from each other, they go unnoticed.
 */
export async function unnoticedTurn(page, gesture) {
  await page.evaluate(installWallTurn)
  const measured = page.evaluate(() => window.wallTurn.ends())
  await gesture()
  for (const [end, { letters, missing, astray, twice = '' }] of Object.entries(await measured)) {
    assert.ok(letters > 40, `the picture shows the ${end}: ${letters} letters and icons`)
    assert.deepEqual(missing, [], `the picture has all that the ${end} shows, at its place`)
    assert.deepEqual(astray, [], `the picture shows nothing that the ${end} does not have there`)
    assert.equal(twice, '', `nothing is drawn by both the picture and the ${end}`)
  }
}

export async function lateRowsTurn(page, title) {
  await page.evaluate(installWallTurn)
  const measured = page.evaluate(() => window.wallTurn.lateRows())
  await title.click()
  const { letters, missing, astray } = await measured
  assert.ok(letters > 40, `the picture shows the conversation: ${letters} letters and icons`)
  assert.deepEqual({ missing, astray }, { missing: [], astray: [] }, 'the picture waits for its last rows to settle')
}

/**
 * Opens a tile while the screen is held back, as it is on a busy machine: the conversation may then be
 * ready before its picture has left, and what it adds must arrive with the rest.
 */
export async function lateScreenTurn(page, title) {
  await page.evaluate(installWallTurn)
  const devtools = await page.context().browser().newBrowserCDPSession()
  const { processInfo } = await devtools.send('SystemInfo.getProcessInfo')
  const display = processInfo.find(({ type }) => type === 'GPU').id
  const measured = page.evaluate(() => window.wallTurn.arrival())
  // By the page itself: a click of the mouse would wait for an image.
  await title.evaluate((node) => { setTimeout(() => node.click(), 60) })
  await delay(45)
  process.kill(display, 'SIGSTOP')
  await delay(400)
  process.kill(display, 'SIGCONT')
  const { letters, missing, astray } = await measured
  await devtools.detach()
  assert.ok(letters > 40, `the picture shows the conversation: ${letters} letters and icons`)
  assert.deepEqual({ missing, astray }, { missing: [], astray: [] }, 'late on the screen, every piece is at its place once there')
}

/**
 * Checks that the graphics card alone moves the window `gesture` sends, until `arrived`: what is left to
 * the page lags behind the rest as soon as that one is busy, as it is while it draws the conversation.
 */
export async function graphicsCardTurn(page, gesture, arrived) {
  const browser = page.context().browser()
  await browser.startTracing(page, { categories: ['blink.animations'] })
  await gesture()
  await arrived()
  const { traceEvents } = JSON.parse(await browser.stopTracing())
  const animations = new Map()
  for (const { name, id2, args } of traceEvents) {
    if (name === 'Animation') animations.set(id2.local, { ...animations.get(id2.local), ...args.data })
  }
  // In development React starts each effect twice: the first picture is out of the page at once.
  const gone = 1 << 5
  // Nothing to see of it, such as a piece on its way outside the window: Chromium leaves it out altogether.
  const unseen = 1 << 17
  const moves = [...animations.values()].filter(({ nodeName, compositeFailed }) => /class='[^']*\bwall-(layer|session)/.test(nodeName) && !(compositeFailed & gone))
  assert.ok(moves.length > 10, `the window moves through animations: ${moves.length}`)
  assert.deepEqual(moves.filter(({ compositeFailed }) => compositeFailed & ~unseen).map(({ nodeName, compositeFailed }) => `${nodeName}: ${compositeFailed}`), [], 'the graphics card moves all of it')
}

/**
 * Closes a window with `gesture`, and compares what arrives with the `tile` that takes over, pixel by
 * pixel: nothing moves any more by then, and a text that settles by half a pixel is seen to. The tile
 * must be at rest. Its edges are left out: the window's shadow goes with it.
 */
export async function exactLanding(page, gesture, tile) {
  await page.evaluate(installWallTurn)
  const held = page.evaluate(() => window.wallTurn.landing())
  await gesture()
  await held
  // The buttons return with focus. Their visibility transition would override the screenshot mask.
  const shot = () => tile.screenshot({ style: '.wall-tile-actions { transition: none !important; visibility: hidden !important }' })
  const shots = [await shot()]
  await page.evaluate(() => window.wallTurn.landed())
  await page.locator('.wall-session-frame').waitFor({ state: 'detached' })
  shots.push(await shot())
  const other = await page.context().newPage()
  const apart = await other.evaluate(async (images) => {
    const EDGE = 16
    const [one, two] = await Promise.all(images.map(async (image) => {
      const picture = await createImageBitmap(await (await fetch(`data:image/png;base64,${image}`)).blob())
      const context = new OffscreenCanvas(picture.width, picture.height).getContext('2d')
      context.drawImage(picture, 0, 0)
      return context.getImageData(EDGE, EDGE, picture.width - 2 * EDGE, picture.height - 2 * EDGE)
    }))
    // By their green, the brightest of the three. What is far from the colour of the corner is written.
    const STRONG = 40
    let [changed, written] = [0, 0]
    for (let at = 1; at < one.data.length; at += 4) {
      if (Math.abs(one.data[at] - two.data[at]) > STRONG) changed += 1
      if (Math.abs(two.data[at] - two.data[1]) > STRONG) written += 1
    }
    return { changed, written }
  }, shots.map((shot) => shot.toString('base64')))
  await other.close()
  assert.ok(apart.written > 1000, `the tile has something to compare: ${apart.written} pixels`)
  assert.ok(apart.changed < apart.written / 100, `nothing settles once the window is back: ${apart.changed} pixels change, of ${apart.written}`)
}

/** Checks that nothing on the wall is pushed, not even by a pixel, while the window that `gesture` opens or closes is on its way. */
export async function unmovedWall(page, gesture, { opening = false } = {}) {
  await page.evaluate(installWallTurn)
  const measured = page.evaluate((opens) => window.wallTurn.moves(opens), opening)
  await gesture()
  assert.deepEqual(await measured, [], `the wall stays still as a window ${opening ? 'leaves it' : 'comes back to it'}`)
}

/** Checks that the page has nothing to do where nothing is written: the graphics card turns what loops in sight, and the rest is still. */
export async function quietWall(page) {
  await page.evaluate(installWallTurn)
  // What has just been drawn says where it is at the next image.
  await page.waitForFunction(() => window.wallTurn.strayLoops().length === 0, null, { timeout: 5000 }).catch(() => {})
  assert.deepEqual(await page.evaluate(() => window.wallTurn.strayLoops()), [], 'loops turn where they are seen, and only there')
  const devtools = await page.context().newCDPSession(page)
  await devtools.send('Performance.enable')
  const styled = async () => (await devtools.send('Performance.getMetrics')).metrics.find(({ name }) => name === 'RecalcStyleCount').value
  const before = await styled()
  await delay(1000)
  const images = await styled() - before
  await devtools.detach()
  assert.ok(images < 20, `the page leaves what turns to the graphics card: ${images} images worked out in a second`)
}

/** Opens a tile with `gesture`, and closes it with `back` on its way: checks that all of it goes back from where it was. */
export async function unbrokenReturn(page, gesture, back) {
  await page.evaluate(installWallTurn)
  const held = page.evaluate(() => window.wallTurn.midway(120))
  await gesture()
  assert.ok(await held > 10, 'the picture is on its way')
  const turned = page.evaluate(() => window.wallTurn.turned())
  await back()
  const jump = await turned
  assert.ok(jump < 1, `the picture turns back from where it is, pixels jumped: ${jump}`)
}
