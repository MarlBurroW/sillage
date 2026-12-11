import { VAD_FRAME, VAD_RATE } from './silero'

const FRAME_MS = (VAD_FRAME / VAD_RATE) * 1000
const frames = (ms: number) => Math.round(ms / FRAME_MS)

/** Kept from before the detection, which needs a moment: without it, first syllables are lost. */
const LEAD = frames(400)
const START = 0.55
const START_FRAMES = frames(96)
/** Over the agent's own voice, a cough or an echo must not cut it: surer, and for longer. */
const START_OVER_SPEECH = 0.8
const START_OVER_SPEECH_FRAMES = frames(224)
/** Lower than the start: the end of a sentence trails off. */
const STOP = 0.35
/** Silence that closes a piece, unless the turn ends sooner: it is transcribed while the person thinks. */
const PIECE_GAP = frames(700)
const TRAIL = frames(200)
/** Less voice than this is a click or a knock. */
const MIN_VOICED = frames(220)
/** Providers take long files, but a lost one would cost everything said in it. */
const MAX_PIECE = frames(40_000)

export interface EndpointerEvents {
  /** Someone started speaking; `first` when this opens a turn rather than goes on with one. */
  onSpeech(first: boolean): void
  /** Everything heard during a turn, silences included, each frame once and as it comes. */
  onSound(frame: Float32Array): void
  /** It was noise after all: nothing will follow. */
  onNoise(): void
  /** A stretch of speech, at 16 kHz, ready to transcribe. The turn may go on. */
  onPiece(samples: Float32Array): void
  /** Silence lasted long enough: the person is waiting for an answer. */
  onTurnEnd(): void
}

/**
 * Decides when someone speaks and when they are done, from the detector's probabilities. Counted in
 * frames rather than clock time, so a busy phone that delivers sound late changes nothing.
 */
export class Endpointer {
  /** Silence that ends a turn, in milliseconds. May change while someone speaks. */
  pause = 1_500
  /** The agent is speaking: harder to interrupt than to answer. */
  guarded = false

  private lead: Float32Array[] = []
  private piece: Float32Array[] = []
  private rising = 0
  private voiced = 0
  private silence = 0
  private speaking = false
  /** A piece went out and no turn end did yet. */
  private open = false
  /** Sound belongs to a turn, be it one that turns out to be noise. */
  private sounding = false

  constructor(private readonly events: EndpointerEvents) {}

  push(frame: Float32Array, probability: number): void {
    if (this.sounding) this.events.onSound(frame)
    if (!this.speaking) {
      this.lead.push(frame)
      if (this.lead.length > LEAD) this.lead.shift()
      const threshold = this.guarded ? START_OVER_SPEECH : START
      this.rising = probability >= threshold ? this.rising + 1 : 0
      if (this.rising >= (this.guarded ? START_OVER_SPEECH_FRAMES : START_FRAMES)) {
        this.speaking = true
        this.piece = this.lead
        this.lead = []
        this.voiced = this.rising
        this.rising = 0
        this.silence = 0
        const first = !this.sounding
        this.sounding = true
        this.events.onSpeech(first)
        if (first) for (const heard of this.piece) this.events.onSound(heard)
        return
      }
      this.silence++
      this.endTurnWhenQuiet()
      return
    }

    this.piece.push(frame)
    if (probability >= STOP) {
      this.voiced++
      this.silence = 0
    } else {
      this.silence++
    }
    if (this.silence >= Math.min(PIECE_GAP, frames(this.pause))) {
      this.closePiece()
      this.endTurnWhenQuiet()
    }
    // Mid-sentence: cut where the voice dips, or anywhere once it never does.
    else if (this.piece.length >= MAX_PIECE && (probability < START || this.piece.length >= MAX_PIECE * 1.1)) {
      this.emit(this.piece)
      this.piece = []
      this.voiced = MIN_VOICED
    }
  }

  /** The person asked for an answer now, rather than at the end of the pause. */
  finish(): void {
    if (this.speaking) this.closePiece()
    if (this.open) this.endTurn()
  }

  /** Forgets everything heard: microphone muted, conversation closed. */
  reset(): void {
    this.lead = []
    this.piece = []
    this.rising = 0
    this.voiced = 0
    this.silence = 0
    this.speaking = false
    this.open = false
    this.sounding = false
  }

  private closePiece(): void {
    const { piece, silence, voiced } = this
    this.speaking = false
    this.piece = []
    if (voiced < MIN_VOICED) {
      // After real words, a knock is only one more sound of the turn they opened.
      this.sounding = this.open
      this.events.onNoise()
      return
    }
    // The silence already heard counts toward the end of the turn; its end starts the next lead.
    this.lead = piece.slice(-Math.min(LEAD, silence))
    this.emit(piece.slice(0, piece.length - Math.max(0, silence - TRAIL)))
  }

  private emit(piece: Float32Array[]): void {
    const samples = new Float32Array(piece.length * VAD_FRAME)
    for (const [index, frame] of piece.entries()) samples.set(frame, index * VAD_FRAME)
    this.open = true
    this.events.onPiece(samples)
  }

  private endTurnWhenQuiet(): void {
    if (this.open && this.silence >= frames(this.pause)) this.endTurn()
  }

  private endTurn(): void {
    this.open = false
    this.sounding = false
    this.events.onTurnEnd()
  }
}
