// Composes the page engine the extension carries: Playwright's injected script with `runtime.js`
// on top, as one file the extension runs in its isolated world (`chrome.scripting.executeScript`).
// The Chrome Web Store forbids running code a server sends, so the engine ships with each version.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'engine')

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

/**
 * Playwright's script can compile strings: its own `evaluate`, custom selector engines and
 * `extend`. This engine never takes those paths, and the store forbids an extension that could run
 * code it did not ship, so they throw instead. A Playwright update that moves them fails the build.
 */
const STRING_COMPILERS = [
  ['let result = this.global.eval(expression);', 'let result = __sillageNoEval();'],
  ['return this.window.eval(expression);', 'return __sillageNoEval();'],
  ['const constrFunction = this.window.eval(`', 'const constrFunction = __sillageNoEval(`'],
]

function withoutStringCompilers(injected) {
  let source = injected
  for (const [from, to] of STRING_COMPILERS) {
    if (source.split(from).length !== 2) throw new Error(`Playwright's injected script changed: “${from}” is not there once. Check its string compilers again.`)
    source = source.replace(from, to)
  }
  return source
}

/**
 * The engine as one script that installs itself once per document. Its version, a hash of both
 * files, tells a document holding an older copy (the extension updated under an open page).
 */
export function composeEngine() {
  const injected = withoutStringCompilers(readFileSync(join(dir, 'playwright-injected.js'), 'utf8'))
  const runtime = readFileSync(join(dir, 'runtime.js'), 'utf8')
  const version = createHash('sha256').update(injected).update(runtime).digest('hex').slice(0, 16)
  const tag = JSON.stringify(version)
  const code = `(() => {
if (globalThis.__sillageEngine && globalThis.__sillageEngine.version === ${tag}) return;
const module = {};
const __sillageNoEval = () => { throw new Error('The Sillage extension runs no code it did not ship.'); };
${injected}
const __sillageInjected = new (module.exports.InjectedScript())(globalThis, ${JSON.stringify(INJECTED_OPTIONS)});
${runtime}
globalThis.__sillageEngine = createEngine(__sillageInjected, ${tag});
})();
`
  return { version, code, actions: engineActions(runtime) }
}

/** The action names, read from the engine itself: building it only defines functions and listeners. */
function engineActions(runtime) {
  const context = vm.createContext({ addEventListener() {} })
  vm.runInContext(`${runtime}\nglobalThis.names = createEngine({}, 'build').actions`, context)
  return [...context.names]
}
