/** Types for `engine.mjs`, which the server tests import. */
export function composeEngine(): {
  /** Hash of the engine's files. */
  version: string
  /** The script `dist/engine.js` holds. */
  code: string
  /** The engine's own actions; the extension adds `evaluate`, which it runs through the debugger. */
  actions: string[]
}
