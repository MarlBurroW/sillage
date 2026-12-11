/*
 * The moving logo of voice mode. "L'écho" is three parallel waves, one repeating the
 * other: here they do it for real. The first wave follows the voice, the next ones repeat it a
 * moment later, and while someone speaks the echo goes on past the logo in finer and finer waves:
 * outward when the agent speaks, inward when the person does.
 *
 * Drawn on a canvas in the logo's own 100-unit square. No React in here: it runs at the screen's
 * rate, and the levels come straight from the sound.
 */

/** The logo's first wave, from `Logo.tsx`: its left and right edges, bottom to top. */
const LEFT = [[4, 79], [28, 79], [20, 21], [46, 21]] as const
const RIGHT = [[17, 79], [43, 79], [35, 21], [59, 21]] as const
/** From one wave to the next. */
const STEP = 19
const CENTRE_X = 50.5
const CENTRE_Y = 50
const SAMPLES = 34

/** s a wave waits before repeating the previous one; less within the logo, whose waves must not touch. */
const ECHO = 0.075
const LOGO_ECHO = 0.03
/** s the voice takes to climb a wave. */
const CLIMB = 0.11
/** Most waves drawn on each side of the logo. */
const MOST_ECHOES = 14
const HISTORY_RATE = 60
const HISTORY = HISTORY_RATE * 3

export type MarkMood =
  /** Nobody speaks: it breathes. */
  | 'rest'
  /** The agent works: the waves pass one after the other. */
  | 'work'
  /** Microphone off, or stopped: still and grey. */
  | 'off'

export interface MarkInput {
  mood: MarkMood
  agent: number
  person: number
}

export interface MarkOptions {
  /** Only the logo, filling its box: next to a line of text. */
  small: boolean
  read(): MarkInput
  /** Each frame, how loud the conversation is: for the halo behind. */
  onLevel?(level: number): void
}

type Rgb = [number, number, number]

const EDGES = Array.from({ length: SAMPLES + 1 }, (_, index) => {
  const s = index / SAMPLES
  return { s, left: bezier(LEFT, s), right: bezier(RIGHT, s), hold: Math.sin(Math.PI * s) ** 0.6 }
})

function bezier(points: typeof LEFT | typeof RIGHT, t: number): [number, number] {
  const u = 1 - t
  const weights = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t]
  return [0, 1].map((axis) => points.reduce((sum, point, index) => sum + point[axis]! * weights[index]!, 0)) as [number, number]
}

/** Starts drawing into `canvas`, in its own text colour, or its outline colour when off; returns what stops it. */
export function runMark(canvas: HTMLCanvasElement, { small, read, onLevel }: MarkOptions): () => void {
  const pen = canvas.getContext('2d')!
  const still = matchMedia('(prefers-reduced-motion: reduce)')
  const agentPast = new Float32Array(HISTORY)
  const personPast = new Float32Array(HISTORY)
  let head = 0
  let recorded = 0
  let width = 0
  let height = 0
  let frame = 0
  let last = 0
  let clock = 0
  // What moves from one mood to another does it over a few frames.
  let work = 0
  let off = 0
  let shown = 0
  let colours: { source: string; on: Rgb; off: Rgb } | null = null
  let colourCheck = 0

  const resize = new ResizeObserver(([entry]) => {
    const box = entry!.contentRect
    const ratio = Math.min(window.devicePixelRatio || 1, 2)
    width = box.width
    height = box.height
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round(height * ratio)
    pen.setTransform(ratio, 0, 0, ratio, 0, 0)
  })
  resize.observe(canvas)

  /** The voice `delay` seconds ago. */
  const past = (levels: Float32Array, delay: number) => {
    const at = Math.min(delay * HISTORY_RATE, HISTORY - 2)
    const whole = Math.floor(at)
    const a = levels[(head - whole + HISTORY * 2) % HISTORY]!
    const b = levels[(head - whole - 1 + HISTORY * 2) % HISTORY]!
    return a + (b - a) * (at - whole)
  }

  const draw = (now: number) => {
    frame = requestAnimationFrame(draw)
    const dt = Math.min((now - last) / 1000, 0.1)
    last = now
    if (width === 0) return
    clock += dt

    const input = read()
    recorded += dt * HISTORY_RATE
    for (; recorded >= 1; recorded--) {
      head = (head + 1) % HISTORY
      // Syllables, not samples: the ear's own smoothing, quick to rise and slower to fall.
      for (const [levels, level] of [[agentPast, input.agent], [personPast, input.person]] as const) {
        const before = levels[(head - 1 + HISTORY) % HISTORY]!
        levels[head] = before + (level - before) * (level > before ? 0.45 : 0.16)
      }
    }
    const ease = 1 - Math.exp(-dt * 6)
    work += ((input.mood === 'work' ? 1 : 0) - work) * ease
    off += ((input.mood === 'off' ? 1 : 0) - off) * ease
    shown += (1 - shown) * (1 - Math.exp(-dt * 4))
    onLevel?.(Math.max(past(agentPast, 0), past(personPast, 0) * 0.6) * (1 - off))

    if (!colours || now > colourCheck) {
      colourCheck = now + 1_000
      colours = readColours(canvas, colours)
    }
    const colour = colours.on.map((value, index) => Math.round(value + (colours!.off[index]! - value) * off)) as Rgb

    pen.clearRect(0, 0, width, height)
    const size = small ? Math.min(width / 1.02, height / 0.72) : Math.min(width * 0.44, height * 0.5, 250)
    const unit = size / 100
    const echoes = small ? 0 : Math.min(MOST_ECHOES, Math.ceil((width / 2 / unit - 45) / STEP) + 1)
    pen.fillStyle = `rgb(${colour.join(' ')})`

    for (let wave = -echoes; wave < 3 + echoes; wave++) {
      const inLogo = wave >= 0 && wave < 3
      const beyond = wave < 0 ? -wave : wave - 2
      const agentDelay = inLogo ? wave * LOGO_ECHO : beyond * ECHO + (wave < 0 ? 0 : 2 * LOGO_ECHO)
      // Coming in, the farthest wave hears first; the logo answers within a fifth of a second.
      const personDelay = inLogo ? 0.06 + wave * 0.03 : Math.max(0, 0.06 - beyond * 0.01)

      const turn = Math.max(0, Math.sin(clock * 3.4 - wave * 1.15)) ** 3 * work
      let alpha = 1
      if (inLogo) alpha = (1 - work * 0.55 + turn * 0.55) * (1 - off * 0.45)
      else {
        const loud = Math.max(past(agentPast, agentDelay + CLIMB / 2), past(personPast, personDelay) * 0.8)
        const fade = (1 - beyond / (echoes + 1)) ** 1.6
        alpha = fade * (0.07 + loud ** 0.8 * 0.83) * (1 - off)
      }
      // The waves arrive one after the other when the conversation opens.
      alpha *= Math.min(1, Math.max(0, shown * (small ? 3 : 2) - (inLogo ? wave * 0.25 : beyond * 0.1)))
      if (alpha < 0.01) continue

      pen.globalAlpha = alpha
      pen.beginPath()
      trace(wave, inLogo, inLogo ? 1 : Math.max(0.12, 0.46 - beyond * 0.035), agentDelay, personDelay, turn, unit)
      pen.fill()
    }
    pen.globalAlpha = 1
  }

  /** One wave's outline, bent by the voice as it was when it passed each point. */
  const trace = (wave: number, inLogo: boolean, thickness: number, agentDelay: number, personDelay: number, turn: number, unit: number) => {
    const motion = still.matches ? 0 : 1
    // Close enough in the logo for its three waves never to touch.
    const shift = inLogo ? wave * 0.22 : 0.44 + wave * 0.5
    const points = EDGES.map(({ s, left, right, hold }) => {
      const agent = past(agentPast, agentDelay + s * CLIMB)
      const person = past(personPast, personDelay + s * 0.04) * 0.7
      const level = Math.max(agent, person)
      const breath = Math.sin(clock * 1.15 + wave * 0.55) * (1 - off)
      const bend = motion * hold * (inLogo ? 0.7 : 1) * (
        level * (7.5 * Math.sin(s * 6.6 - clock * 8 + shift) + 3 * Math.sin(s * 14 + clock * 13 - shift * 2))
        + 0.55 * breath * Math.sin(s * 3.1 + clock * 0.8)
      )
      // Echoes rest lower than the logo and rise as the voice goes by: a waveform, sideways.
      const tall = (inLogo ? 1 + level * 0.42 : 0.5 + level * 0.95) + turn * 0.12 + breath * 0.014 * motion
      const middle = (left[0] + right[0]) / 2
      const half = ((right[0] - left[0]) / 2) * thickness * (1 + level * 0.22)
      return {
        left: middle - half + bend,
        right: middle + half + bend,
        y: CENTRE_Y + (left[1] - CENTRE_Y) * tall,
      }
    })
    const x = (value: number) => width / 2 + (value + wave * STEP - CENTRE_X) * unit
    const y = (value: number) => height / 2 + (value - CENTRE_Y) * unit
    points.forEach((point, index) => pen[index === 0 ? 'moveTo' : 'lineTo'](x(point.left), y(point.y)))
    for (const point of points.toReversed()) pen.lineTo(x(point.right), y(point.y))
    pen.closePath()
  }

  last = performance.now()
  frame = requestAnimationFrame(draw)
  return () => {
    cancelAnimationFrame(frame)
    resize.disconnect()
  }
}

/** The theme's colours as numbers: the canvas mixes them, and it cannot read `oklch()` back. */
function readColours(canvas: HTMLCanvasElement, known: { source: string; on: Rgb; off: Rgb } | null) {
  const style = getComputedStyle(canvas)
  const source = `${style.color}|${style.outlineColor}`
  if (known?.source === source) return known
  const pixel = document.createElement('canvas')
  pixel.width = pixel.height = 1
  const pen = pixel.getContext('2d', { willReadFrequently: true })!
  const [on, off] = [style.color, style.outlineColor].map((colour) => {
    pen.fillStyle = colour
    pen.fillRect(0, 0, 1, 1)
    const [r, g, b] = pen.getImageData(0, 0, 1, 1).data
    return [r!, g!, b!] as Rgb
  })
  return { source, on: on!, off: off! }
}
