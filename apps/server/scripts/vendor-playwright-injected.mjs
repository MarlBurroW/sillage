// Copies Playwright's injected script (its in-page engine: aria snapshots with references,
// selectors, element states) out of a playwright-core install into the extension's page engine.
// Run when bumping PLAYWRIGHT_MCP_VERSION, against the playwright-core it installs:
//   node apps/server/scripts/vendor-playwright-injected.mjs <path to playwright-core>
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const core = process.argv[2]
if (!core) throw new Error('usage: vendor-playwright-injected.mjs <path to playwright-core>')
const { version } = JSON.parse(readFileSync(join(core, 'package.json'), 'utf8'))
const bundle = readFileSync(join(core, 'lib/coreBundle.js'), 'utf8')
// The source is embedded as a single-quoted string literal assigned in the generated module.
const marker = bundle.indexOf('packages/playwright-core/src/generated/injectedScriptSource.ts')
const start = bundle.indexOf("= '", marker) + 2
const end = bundle.indexOf("';\n", start) + 1
if (marker < 0 || start < 2 || end < 1) throw new Error('Injected script source not found in this playwright-core layout.')
const source = vm.runInNewContext(bundle.slice(start, end))
if (!source.includes('module.exports = __toCommonJS(injectedScript_exports)')) throw new Error('Unexpected injected script shape.')
const header = `// Playwright's injected script, extracted from playwright-core ${version} by
// apps/server/scripts/vendor-playwright-injected.mjs. Generated: do not edit, regenerate.
// Copyright (c) Microsoft Corporation. Licensed under the Apache License, Version 2.0
// (http://www.apache.org/licenses/LICENSE-2.0).
`
const out = fileURLToPath(new URL('../../browser-extension/engine/playwright-injected.js', import.meta.url))
writeFileSync(out, header + source)
console.log(`${out}: playwright-core ${version}, ${Buffer.byteLength(source)} bytes`)
