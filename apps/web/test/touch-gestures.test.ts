import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'

/** An element that knows the marks the gestures look for (`[data-long-press]`, `.sg-terminal`, a tag name). */
class FakeElement extends EventTarget {
  constructor(readonly marks: string[], readonly parent: FakeElement | null = null, readonly textContent = '', readonly name: string | null = null, readonly drawn = true) { super() }
  matches(selector: string) { return this.marks.some((mark) => selector.split(', ').some((part) => part === mark || part.startsWith(`${mark}:`))) }
  closest(selector: string): FakeElement | null { return this.matches(selector) ? this : this.parent?.closest(selector) ?? null }
  contains(other: FakeElement): boolean { return other === this || (other.parent !== null && this.contains(other.parent)) }
  getAttribute(name: string) { return name === 'data-hold-name' ? this.name : null }
  checkVisibility() { return this.drawn }
  getBoundingClientRect() { return { left: 0, top: 100, width: 40, height: 40 } }
}

const page = Object.assign(new EventTarget(), {
  setTimeout: (run: () => void, ms: number) => globalThis.setTimeout(run, ms),
  clearTimeout: (id: ReturnType<typeof setTimeout>) => globalThis.clearTimeout(id),
})
Object.assign(globalThis, {
  window: page,
  document: Object.assign(new EventTarget(), {
    elementFromPoint: () => null,
    /** One text in each element, its own. */
    createTreeWalker: (host: FakeElement) => {
      const walker = { currentNode: null as unknown, nextNode: () => walker.currentNode === null && (walker.currentNode = { data: host.textContent, parentElement: host }) !== null }
      return walker
    },
  }),
  NodeFilter: { SHOW_TEXT: 4 },
  Element: FakeElement,
  MouseEvent: class extends Event {},
  requestAnimationFrame: () => 0,
  cancelAnimationFrame: () => {},
})

const { LONG_PRESS_MS, fromLongPress, getHeldName, installLongPress, closeWhenCarried, swallowNextClick } = await import('../src/lib/long-press')
const { TouchDragSensor } = await import('../src/lib/drag-sensors')
installLongPress()

const pointer = (type: string, target: FakeElement, x: number, y: number, more = {}) => {
  const event = Object.assign(new Event(type), { pointerId: 1, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, ...more })
  Object.defineProperty(event, 'target', { value: target })
  page.dispatchEvent(event)
}
/** What a link under the finger would receive: false when the click was taken. */
const click = () => page.dispatchEvent(new Event('click', { cancelable: true }))

/** A row with a menu, and what opened in it. */
function row(inside: string[] = []) {
  const host = new FakeElement(['[data-long-press]'])
  const target = inside.length ? new FakeElement(inside, host) : host
  const opened: boolean[] = []
  target.addEventListener('contextmenu', (event) => { opened.push(fromLongPress(event)); event.preventDefault() })
  return { target, opened }
}

beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'] }))
afterEach(() => {
  pointer('pointerup', new FakeElement([]), 0, 0)
  mock.timers.tick(1_000)
  mock.timers.reset()
})

test('a finger that rests opens the menu, and the click that ends the press does nothing', () => {
  const { target, opened } = row()
  pointer('pointerdown', target, 50, 50)
  mock.timers.tick(LONG_PRESS_MS - 10)
  assert.deepEqual(opened, [])
  mock.timers.tick(10)
  assert.deepEqual(opened, [true])
  pointer('pointerup', target, 50, 50)
  assert.equal(click(), false)
  assert.equal(click(), true)
})

test('a slow tap stays a tap', () => {
  const { target, opened } = row()
  pointer('pointerdown', target, 50, 50)
  mock.timers.tick(400)
  pointer('pointerup', target, 50, 50)
  mock.timers.tick(200)
  assert.deepEqual(opened, [])
  assert.equal(click(), true)
})

test('a trembling finger still holds, a scrolling one does not', () => {
  const still = row()
  pointer('pointerdown', still.target, 50, 50)
  pointer('pointermove', still.target, 54, 57)
  mock.timers.tick(LONG_PRESS_MS)
  assert.deepEqual(still.opened, [true])
  pointer('pointerup', still.target, 54, 57)

  const scrolled = row()
  pointer('pointerdown', scrolled.target, 50, 50)
  pointer('pointermove', scrolled.target, 50, 62)
  mock.timers.tick(LONG_PRESS_MS)
  assert.deepEqual(scrolled.opened, [])
})

test('text held inside a row is selected, a terminal keeps its own long press', () => {
  for (const inside of ['[data-selectable]', '.sg-terminal', 'input']) {
    const { target, opened } = row([inside])
    pointer('pointerdown', target, 50, 50)
    mock.timers.tick(LONG_PRESS_MS)
    assert.deepEqual(opened, [], inside)
    pointer('pointerup', target, 50, 50)
  }
})

test('the mouse has no long press', () => {
  const { target, opened } = row()
  pointer('pointerdown', target, 50, 50, { pointerType: 'mouse' })
  mock.timers.tick(LONG_PRESS_MS * 2)
  assert.deepEqual(opened, [])
})

test('an icon says its name while held; a control with words has nothing to add', () => {
  const icon = new FakeElement(['[data-hold-name]', 'button'], null, '3', 'Rechercher')
  pointer('pointerdown', icon, 10, 110)
  mock.timers.tick(LONG_PRESS_MS)
  assert.equal(getHeldName()?.label, 'Rechercher')
  pointer('pointerup', icon, 10, 110)
  assert.equal(getHeldName(), null)
  assert.equal(click(), false)

  const labelled = new FakeElement(['[data-hold-name]', 'button'], null, 'Envoyer', 'Envoyer')
  pointer('pointerdown', labelled, 10, 110)
  mock.timers.tick(LONG_PRESS_MS)
  assert.equal(getHeldName(), null)
  pointer('pointerup', labelled, 10, 110)
  assert.equal(click(), true)

  // A narrow bar leaves the words of its button out: only its icon is left to say what it does.
  const narrowed = new FakeElement(['[data-hold-name]', 'button'], null, 'Nouvelle carte', 'Nouvelle carte', false)
  pointer('pointerdown', narrowed, 10, 110)
  mock.timers.tick(LONG_PRESS_MS)
  assert.equal(getHeldName()?.label, 'Nouvelle carte')
  pointer('pointerup', narrowed, 10, 110)
})

test('an explanation shows whatever the text it hangs on', () => {
  const figure = new FakeElement(['[data-hold-name]'], null, '1,2 Go', '12 processus')
  pointer('pointerdown', figure, 10, 110)
  mock.timers.tick(LONG_PRESS_MS)
  assert.equal(getHeldName()?.label, '12 processus')
})

test('the click after a drag is taken even when it comes late, and never a later tap', () => {
  swallowNextClick()
  mock.timers.tick(300)
  assert.equal(click(), false)

  swallowNextClick()
  pointer('pointerdown', new FakeElement([]), 0, 0)
  pointer('pointerup', new FakeElement([]), 0, 0)
  assert.equal(click(), true)
})

/** A sensor under a finger at (100, 100), and what dnd-kit hears from it. */
function drag(target: FakeElement) {
  const heard: string[] = []
  const touch = { identifier: 1, clientX: 100, clientY: 100, target }
  pointer('pointerdown', target, 100, 100)
  new TouchDragSensor({
    active: 'card', event: { changedTouches: [touch] },
    onStart: () => heard.push('start'), onMove: () => heard.push('move'), onEnd: () => heard.push('end'),
    onAbort: () => heard.push('abort'), onCancel: () => heard.push('cancel'),
  } as unknown as ConstructorParameters<typeof TouchDragSensor>[0])
  const move = (x: number, y: number) => {
    pointer('pointermove', target, x, y)
    const event = Object.assign(new Event('touchmove', { cancelable: true }), { touches: [{ ...touch, clientX: x, clientY: y }] })
    target.dispatchEvent(event)
    return event.defaultPrevented
  }
  const lift = () => { pointer('pointerup', target, 0, 0); target.dispatchEvent(new Event('touchend')) }
  return { heard, move, lift }
}

test('a card is carried only once held, and only by a real move; its menu leaves then', () => {
  const { target } = row()
  let closed = 0
  const forget = closeWhenCarried(() => { closed += 1 })
  const { heard, move, lift } = drag(target)
  mock.timers.tick(LONG_PRESS_MS)
  assert.equal(move(105, 104), true)
  assert.deepEqual(heard, [])
  assert.equal(closed, 0)
  move(100, 115)
  assert.deepEqual(heard, ['start', 'move'])
  assert.equal(closed, 1)
  lift()
  assert.equal(heard.at(-1), 'end')
  forget()
})

test('scrolling a list picks nothing up, and is never held back', () => {
  const { heard, move } = drag(row().target)
  mock.timers.tick(200)
  assert.equal(move(100, 130), false)
  mock.timers.tick(LONG_PRESS_MS)
  assert.equal(move(100, 160), false)
  assert.deepEqual(heard, ['abort', 'cancel'])
})

test('lifting the finger in place is not a drag', () => {
  const { heard, lift } = drag(row().target)
  mock.timers.tick(LONG_PRESS_MS)
  lift()
  assert.deepEqual(heard, ['abort', 'end'])
})

test('a grip carries at once', () => {
  const { heard, move } = drag(new FakeElement(['[data-drag-grip]']))
  assert.equal(move(100, 106), true)
  assert.deepEqual(heard, ['start', 'move'])
})
