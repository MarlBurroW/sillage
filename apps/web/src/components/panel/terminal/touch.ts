import type { Terminal } from '@xterm/xterm'
import { haptic } from '../../../lib/haptics'
import { bindMomentumPan, rubberBand, springBack, type PanPoint } from '../../../lib/momentum-pan'

/**
 * A finger on the terminal. xterm draws on a canvas and only listens to the mouse and the wheel:
 * nothing answered a touch, and what a command printed above the screen was out of reach on a phone.
 *
 * - The history follows the finger to the pixel, glides on and bounces at its ends. xterm only
 *   scrolls by whole rows: what is left of a row moves the drawn screen itself.
 * - Programs that fill the screen (less, vim, tmux) have no history here: they get wheel steps, as
 *   from a mouse, which xterm turns into arrow keys or mouse reports.
 * - A held finger selects the word under it, then extends the selection.
 *
 * Taps are left to the browser, whose click xterm already knows: it focuses, and opens links.
 */

/** Rows a program moves for one wheel step when it reads the mouse itself: three in vim and most others. */
const ROWS_PER_REPORT = 3
/** Wheel steps sent in one frame at most: a flung finger must not flood the program. */
const STEPS_PER_FRAME = 8
/** Speed a glide keeps when it runs into an end, in pixels per millisecond. */
const BOUNCE_SPEED = 1.2
/** Distance from the top and bottom edges where extending a selection scrolls. */
const EDGE_PX = 28

export type SelectionEnd = 'start' | 'end'

/** What to draw over the terminal, in pixels from its host's corner. */
export interface TouchOverlay {
  /**
   * What the held finger chose: where the text starts and ends, and the two ends a finger can move.
   * Without `ends`, an empty place. `live` while the selection follows the finger.
   */
  held: { x: number; top: number; bottom: number; row: number; ends: Record<SelectionEnd, { x: number; y: number }> | null; live: boolean } | null
  /** The history is scrolled up, away from what the program prints now. */
  away: boolean
}

export interface TerminalTouch {
  /** Moves one end of the selection under the finger. */
  extend: (end: SelectionEnd, at: PanPoint) => void
  extended: () => void
  selectAll: () => void
  dismiss: () => void
  toEnd: () => void
  dispose: () => void
}

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches

export function attachTerminalTouch(terminal: Terminal, host: HTMLElement, onOverlay: (overlay: TouchOverlay) => void): TerminalTouch {
  const screen = terminal.element!.querySelector<HTMLElement>('.xterm-screen')!
  const box = () => screen.getBoundingClientRect()
  const cellHeight = () => box().height / terminal.rows
  const buffer = () => terminal.buffer.active

  /** The program scrolls by itself: through arrow keys, or because it asked for the mouse wheel. */
  const program = (): 'keys' | 'mouse' | null => {
    const { mouseTrackingMode } = terminal.modes
    if (mouseTrackingMode !== 'none' && mouseTrackingMode !== 'x10') return 'mouse'
    return buffer().type === 'alternate' ? 'keys' : null
  }

  // History. `top` is where the screen starts in it, in pixels; past an end it goes on, and the
  // surplus is what the rubber band shows.
  let top = 0
  let row = 0
  /** The row the canvas shows: xterm draws in the next frame, and moving the screen before it would jump. */
  let drawn = 0
  let shift = 0
  /** The finger, or its glide, moves the history. */
  let moving = false
  /** Nothing has moved since the view last settled: `top` is no longer kept up to date. */
  let resting = true
  let motion: number | null = null
  let glideSpeed = 0
  let lastGlide = 0

  const place = () => {
    const height = cellHeight()
    if (!height) return
    const end = buffer().baseY * height
    const inside = Math.max(0, Math.min(end, top))
    row = Math.round(inside / height)
    if (row !== buffer().viewportY) terminal.scrollToLine(row)
    shift = row * height - inside - rubberBand(top - inside, host.clientHeight)
    if (drawn === row) move()
  }
  const move = () => {
    screen.style.transform = Math.abs(shift) < 0.1 ? '' : `translateY(${shift.toFixed(2)}px)`
  }
  /** Output that arrived meanwhile, or the search, moved the view: carry on from there. */
  const resume = () => {
    const now = buffer().viewportY
    if (now !== row) top += (now - row) * cellHeight()
    row = now
  }
  const halt = () => {
    if (motion !== null) cancelAnimationFrame(motion)
    motion = null
  }
  const animate = (frame: (elapsed: number) => boolean) => {
    halt()
    resting = false
    let started: number | null = null
    const step = (now: number) => {
      started ??= now - 16
      motion = null
      if (frame(now - started)) motion = requestAnimationFrame(step)
      else settled()
    }
    motion = requestAnimationFrame(step)
  }
  const settled = () => {
    resting = true
    shift = 0
    move()
    publish()
  }

  /** Everything has stopped: back from past an end, or onto the nearest row. */
  const rest = () => {
    const height = cellHeight()
    const end = buffer().baseY * height
    const inside = Math.max(0, Math.min(end, top))
    if (still() || !height) {
      top = inside
      place()
      settled()
      return
    }
    // The end moves while the program prints: resting there means following it.
    const nearest = Math.round(inside / height)
    const target = nearest === buffer().baseY ? () => buffer().baseY * height : () => nearest * height
    const from = top - target()
    if (top !== inside || glideSpeed) {
      const speed = Math.max(-BOUNCE_SPEED, Math.min(BOUNCE_SPEED, glideSpeed))
      animate((elapsed) => {
        const away = springBack(from, speed, elapsed)
        top = target() + away
        place()
        return elapsed < 200 || Math.abs(away) > 0.5
      })
      return
    }
    animate((elapsed) => {
      const done = Math.min(1, elapsed / 120)
      top = target() + from * (1 - done) ** 3
      place()
      return done < 1
    })
  }

  const begin = () => {
    moving = true
    glideSpeed = 0
    if (resting) {
      row = buffer().viewportY
      top = row * cellHeight()
      resting = false
    }
    publish()
  }

  let owed = 0
  const wheel = (dy: number, at: PanPoint) => {
    const rows = program() === 'mouse' ? ROWS_PER_REPORT : 1
    owed -= dy / (cellHeight() * rows)
    const steps = Math.trunc(owed)
    owed -= steps
    for (let step = 0; step < Math.min(Math.abs(steps), STEPS_PER_FRAME); step++) {
      terminal.element!.dispatchEvent(new WheelEvent('wheel', {
        bubbles: true, cancelable: true, clientX: at.x, clientY: at.y, deltaY: Math.sign(steps), deltaMode: WheelEvent.DOM_DELTA_LINE,
      }))
    }
  }

  const { pan, dispose: unbind } = bindMomentumPan(host, {
    vertical: true,
    onPan: (_dx, dy, at, phase) => {
      halt()
      if (program()) {
        dismiss()
        wheel(dy, at)
        return true
      }
      if (!moving) begin()
      resume()
      top -= dy
      const now = performance.now()
      const inside = Math.max(0, Math.min(buffer().baseY * cellHeight(), top))
      const ended = phase === 'glide' && inside !== top
      if (ended) {
        // What is left of the glide's speed goes into the bounce.
        glideSpeed = -dy / Math.max(8, Math.min(32, now - lastGlide))
        top = inside
      }
      lastGlide = now
      place()
      return !ended
    },
    onRest: () => {
      owed = 0
      if (moving) rest()
      moving = false
      glideSpeed = 0
    },
    onTap: () => {
      if (!open) return false
      // As on any selection of the system, a tap beside it only puts it away.
      dismiss()
      return true
    },
    onLongPress: (at) => {
      haptic('select')
      selectWord(at)
    },
    onHold: (at) => {
      if (!span) return
      holding = at
      reach()
      scrollAtEdge()
      publish()
    },
    onHoldEnd: () => {
      holding = null
      stopEdge()
      publish()
    },
  })
  // Selection, as positions counted along the rows of the whole buffer.
  let open = false
  let span: { from: number; to: number } | null = null
  /** The word first held: extending never drops part of it. */
  let word: { from: number; to: number } | null = null
  let pressed: PanPoint = { x: 0, y: 0 }
  let holding: PanPoint | null = null

  const position = (at: PanPoint) => {
    const { left, top: above, width, height } = box()
    const { cols, rows } = terminal
    const x = Math.max(0, Math.min(cols - 1, Math.floor(((at.x - left) / width) * cols)))
    const y = Math.max(0, Math.min(rows - 1, Math.floor(((at.y - above) / height) * rows)))
    return (buffer().viewportY + y) * cols + x
  }
  const inWord = (index: number) => {
    const { cols } = terminal
    const cell = buffer().getLine(Math.floor(index / cols))?.getCell(index % cols)
    const text = cell?.getChars() ?? ''
    // The second half of a wide character is empty, and belongs to it.
    return cell !== undefined && (cell.getWidth() === 0 || (text !== '' && text.trim() !== '' && !terminal.options.wordSeparator!.includes(text)))
  }
  const wordAt = (index: number) => {
    const { cols } = terminal
    if (!inWord(index)) return null
    const continues = (line: number) => buffer().getLine(line)?.isWrapped === true
    let from = index
    while (from > 0 && (from % cols !== 0 || continues(from / cols)) && inWord(from - 1)) from--
    let to = index + 1
    while ((to % cols !== 0 || continues(to / cols)) && inWord(to)) to++
    return { from, to }
  }
  const select = () => {
    if (!span) return
    terminal.select(span.from % terminal.cols, Math.floor(span.from / terminal.cols), span.to - span.from)
  }
  const selectWord = (at: PanPoint) => {
    pressed = at
    word = wordAt(position(at))
    span = word
    open = true
    if (span) select()
    else terminal.clearSelection()
    publish()
  }
  /** Extends to where the finger is, from the word it first held. */
  const reach = () => {
    if (!holding || !word) return
    const at = position(holding)
    span = { from: Math.min(word.from, at), to: Math.max(word.to, at + 1) }
    select()
  }

  let edge: ReturnType<typeof setInterval> | null = null
  const stopEdge = () => {
    if (edge !== null) clearInterval(edge)
    edge = null
  }
  const scrollAtEdge = () => {
    const outside = () => {
      if (!holding) return 0
      const frame = host.getBoundingClientRect()
      return holding.y < frame.top + EDGE_PX ? -1 : holding.y > frame.bottom - EDGE_PX ? 1 : 0
    }
    if (!outside()) return stopEdge()
    edge ??= setInterval(() => {
      const way = outside()
      if (!way || program()) return stopEdge()
      terminal.scrollLines(way)
      reach()
    }, 60)
  }

  const dismiss = () => {
    if (!open) return
    open = false
    span = word = null
    terminal.clearSelection()
    publish()
  }

  let shown = ''
  const publish = () => {
    const overlay: TouchOverlay = { held: null, away: program() === null && buffer().viewportY < buffer().baseY }
    // Hidden while the history moves, like the system's own.
    if (open && !moving) {
      if (span && !holding) {
        // xterm keeps it on its text when old rows leave the history.
        const kept = terminal.getSelectionPosition()
        if (kept) span = { from: kept.start.y * terminal.cols + kept.start.x, to: kept.end.y * terminal.cols + kept.end.x }
      }
      const frame = host.getBoundingClientRect()
      const drawnBox = box()
      const width = drawnBox.width / terminal.cols
      const height = drawnBox.height / terminal.rows
      const left = drawnBox.left - frame.left
      const above = drawnBox.top - frame.top
      if (span) {
        const at = (index: number) => ({
          x: left + (index % terminal.cols) * width,
          y: above + (Math.floor(index / terminal.cols) - buffer().viewportY) * height,
        })
        const start = at(span.from)
        // The end sits after its last character, not at the start of the next row.
        const last = at(span.to - 1)
        const end = { x: last.x + width, y: last.y + height }
        overlay.held = { x: start.y === last.y ? (start.x + end.x) / 2 : frame.width / 2, top: start.y, bottom: end.y, row: height, ends: { start, end }, live: holding !== null }
      } else {
        const x = pressed.x - frame.left
        const y = pressed.y - frame.top
        overlay.held = { x, top: y - height, bottom: y + height, row: height, ends: null, live: false }
      }
    }
    const key = JSON.stringify(overlay)
    if (key === shown) return
    shown = key
    onOverlay(overlay)
  }

  const subscriptions = [
    terminal.onRender(() => {
      drawn = buffer().viewportY
      if (moving || motion !== null) {
        // Drawn from where the view stands now, whatever moved it.
        if (drawn === row) move()
        return
      }
      publish()
    }),
    // Typing, or output that overwrites it, takes a selection away.
    terminal.onSelectionChange(() => {
      if (open && span && !terminal.hasSelection()) {
        open = false
        span = word = null
        publish()
      }
    }),
    terminal.onResize(() => {
      if (span) dismiss()
      halt()
      settled()
    }),
    terminal.buffer.onBufferChange(() => {
      dismiss()
      halt()
      settled()
    }),
  ]

  return {
    extend: (end, at) => {
      if (!span) return
      // The other end stays: the selection now extends from the single character there.
      if (!holding) word = end === 'start' ? { from: span.to - 1, to: span.to } : { from: span.from, to: span.from + 1 }
      holding = at
      reach()
      scrollAtEdge()
      publish()
    },
    extended: () => {
      holding = null
      stopEdge()
      publish()
    },
    selectAll: () => {
      const { cols } = terminal
      let last = buffer().length - 1
      while (last > 0 && !buffer().getLine(last)?.translateToString(true)) last--
      span = word = { from: 0, to: (last + 1) * cols }
      open = true
      select()
      publish()
    },
    dismiss,
    toEnd: () => {
      pan.stop()
      halt()
      begin()
      const height = cellHeight()
      const to = () => buffer().baseY * height
      // From far away, only the end of the way is worth seeing.
      top = Math.max(top, to() - host.clientHeight * 1.5)
      const from = top
      const finish = () => {
        moving = false
        terminal.scrollToBottom()
      }
      if (still()) {
        finish()
        settled()
        return
      }
      animate((elapsed) => {
        const done = Math.min(1, elapsed / 280)
        top = from + (to() - from) * (1 - (1 - done) ** 3)
        place()
        if (done === 1) finish()
        return done < 1
      })
    },
    dispose: () => {
      unbind()
      halt()
      stopEdge()
      for (const subscription of subscriptions) subscription.dispose()
    },
  }
}
