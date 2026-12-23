/** What a dictation listens with: a recording Sillage transcribes, or the browser's own recognition. */
export interface Ear {
  /**
   * Must be called inside the tap that asked for it. Resolves once it hears; `onLost` tells that
   * it stopped by itself, with the words so far still to be had from `finish`.
   */
  open(onLost: () => void): Promise<void>
  /** Closes the microphone; the last words may still be on their way. */
  release(): void
  /** All the words, once the last ones are in. Rejects when some could not be written: those shown stay. */
  finish(): Promise<string>
  /** Nothing more is wanted. */
  close(): void
  /** The loudest moment since the last call, 0 to 1. */
  takeLevel(): number
}

/** A failure whose message is meant for the person, already in the interface language. */
export class EarError extends Error {}
