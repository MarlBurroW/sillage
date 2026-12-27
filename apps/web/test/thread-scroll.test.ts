import { strict as assert } from 'node:assert'
import { afterEach, beforeEach, describe, it, mock } from 'node:test'
import { trackScrollPhase, type ScrollPhase } from '../src/lib/scroll-phase'
import { childAt } from '../src/lib/use-thread-scroll'

const page = Object.assign(new EventTarget(), { hidden: false })
Object.defineProperty(globalThis, 'document', { configurable: true, value: page })

const event = (type: string, values: Record<string, unknown> = {}) => Object.assign(new Event(type), values)
const fingers = (...ids: number[]) => ids.map((identifier) => ({ identifier }))

describe('scroll phases', () => {
  let node: EventTarget
  let phases: ScrollPhase[]
  let own: boolean
  let tracker: ReturnType<typeof trackScrollPhase>

  beforeEach(() => {
    mock.timers.enable({ apis: ['setTimeout'] })
    page.hidden = false
    node = new EventTarget()
    phases = []
    own = false
    tracker = trackScrollPhase(node as HTMLElement, { onChange: (phase) => phases.push(phase), own: () => own })
  })
  afterEach(() => {
    tracker.stop()
    mock.timers.reset()
  })

  const down = (...ids: number[]) => node.dispatchEvent(event('touchstart', { changedTouches: fingers(ids.at(-1)!), touches: fingers(...ids) }))
  const up = (id: number) => node.dispatchEvent(event('touchend', { changedTouches: fingers(id) }))
  const scroll = () => node.dispatchEvent(event('scroll'))

  it('goes from the finger to the glide it leaves, then to rest', () => {
    down(1)
    scroll()
    up(1)
    scroll()
    node.dispatchEvent(event('scrollend'))
    assert.deepEqual(phases, ['touch', 'momentum', 'rest'])
  })

  it('takes silence for rest where scrollend is missing', () => {
    down(1)
    up(1)
    for (let i = 0; i < 5; i++) { mock.timers.tick(100); scroll() }
    assert.equal(tracker.current, 'momentum')
    mock.timers.tick(120)
    assert.equal(tracker.current, 'rest')
  })

  it('stays under a finger that does not move, and until the last one lifts', () => {
    down(1)
    mock.timers.tick(5000)
    down(1, 2)
    up(1)
    assert.equal(tracker.current, 'touch')
    up(2)
    assert.equal(tracker.current, 'momentum')
  })

  it('forgets a finger whose end was never told', () => {
    down(1)
    down(2)
    up(2)
    assert.equal(tracker.current, 'momentum')
  })

  it('does not take the scroll of a script for a gesture', () => {
    own = true
    scroll()
    assert.equal(tracker.current, 'rest')
    own = false
    scroll()
    assert.equal(tracker.current, 'momentum')
  })

  it('sees a wheel before it scrolls, and only the one that scrolls this way', () => {
    node.dispatchEvent(event('wheel', { deltaX: 30, deltaY: 0 }))
    assert.equal(tracker.current, 'rest')
    node.dispatchEvent(event('wheel', { deltaX: 0, deltaY: 0.5 }))
    assert.equal(tracker.current, 'momentum')
  })

  it('is at rest in a hidden page, and silent once settled or stopped', () => {
    down(1)
    page.hidden = true
    page.dispatchEvent(new Event('visibilitychange'))
    assert.deepEqual(phases, ['touch', 'rest'])
    down(1)
    tracker.settle()
    assert.equal(tracker.current, 'rest')
    tracker.stop()
    down(1)
    scroll()
    assert.deepEqual(phases, ['touch', 'rest', 'touch'])
  })
})

describe('the row on a line', () => {
  /** Rows stacked from `top`, as the thread lays them out; counts how often one is measured. */
  const stack = (heights: number[], top = 0) => {
    const seen = { measures: 0 }
    const children = heights.map((height) => {
      const start = top
      top += height
      return { height, getBoundingClientRect: () => { seen.measures++; return height ? { top: start, bottom: start + height, height } : { top: 0, bottom: 0, height } } }
    })
    return { children: { children } as unknown as Element, rows: children as unknown[], seen }
  }

  it('is the first that ends below it', () => {
    const { children, rows } = stack([100, 100, 100], -150)
    assert.equal(childAt(children, 1), rows[1])
    assert.equal(childAt(children, -149), rows[0])
    assert.equal(childAt(children, 150), null)
  })

  it('steps over rows without a box, wherever they are', () => {
    const { children, rows } = stack([0, 100, 0, 0, 0, 100, 0], -100)
    assert.equal(childAt(children, 1), rows[5])
    assert.equal(childAt(children, -50), rows[1])
    assert.equal(childAt(stack([0, 0, 0]).children, 0), null)
    assert.equal(childAt(stack([]).children, 0), null)
  })

  it('measures a handful of rows in a long thread', () => {
    const { children, rows, seen } = stack(Array.from({ length: 2000 }, () => 80), -80_000)
    assert.equal(childAt(children, 1), rows[1000])
    assert.ok(seen.measures < 15, `${seen.measures} measures`)
  })
})
