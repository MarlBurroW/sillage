import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** What the extension runs in a tab: the engine source and the version naming it. */
export interface PageEngine {
  version: string
  code: string
}

/** The options Playwright itself passes when it builds the script (`FrameExecutionContext.injectedScript`). */
const INJECTED_OPTIONS = {
  isUnderTest: false,
  sdkLanguage: 'javascript',
  frameSeq: 0,
  testIdAttributeName: 'data-testid',
  stableRafCount: 1,
  browserName: 'chromium',
  shouldPrependErrorPrefix: false,
  isUtilityWorld: true,
  customEngines: [],
}

/** Development reads `src/user-browser/engine/`; the production build copies it to `dist/user-browser-engine/`. */
function engineDir(): string {
  const candidates = [join(import.meta.dirname, 'engine'), join(import.meta.dirname, 'user-browser-engine')]
  const found = candidates.find((dir) => existsSync(join(dir, 'runtime.js')))
  if (!found) throw new Error(`User browser engine not found (looked in ${candidates.join(', ')})`)
  return found
}

let cached: PageEngine | null = null

/**
 * The engine as one script: Playwright's injected script, then `runtime.js` on top. It installs
 * itself once per document; the version, a hash of both files, lets the extension know when a
 * document holds a stale copy. Sent to each extension on connection, never stored by it.
 */
export function pageEngine(): PageEngine {
  if (cached) return cached
  const dir = engineDir()
  const injected = readFileSync(join(dir, 'playwright-injected.js'), 'utf8')
  const runtime = readFileSync(join(dir, 'runtime.js'), 'utf8')
  const version = createHash('sha256').update(injected).update(runtime).digest('hex').slice(0, 16)
  const tag = JSON.stringify(version)
  const code = `(() => {
if (globalThis.__sillageEngine && globalThis.__sillageEngine.version === ${tag}) return true;
const module = {};
${injected}
const __sillageInjected = new (module.exports.InjectedScript())(globalThis, ${JSON.stringify(INJECTED_OPTIONS)});
${runtime}
globalThis.__sillageEngine = createEngine(__sillageInjected, ${tag});
return true;
})()`
  cached = { version, code }
  return cached
}
