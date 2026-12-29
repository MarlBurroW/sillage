#!/usr/bin/env node
/**
 * Runs the UI checks listed in scripts/checks/manifest.mjs, several at a time, one log per check.
 * They are not unit tests: each starts a server and a browser. Run alone, a check is still
 * `pnpm test:<name>`; this runner is for sweeps, the CI smoke job and keeping the list whole.
 *
 *   node scripts/ui-checks.mjs                  every `ci` and `local` check, 4 at a time
 *   node scripts/ui-checks.mjs --tier ci        the CI smoke set (`--tier all` adds host checks)
 *   node scripts/ui-checks.mjs --only git-ui,worktrees-ui
 *   node scripts/ui-checks.mjs --scripts        the listed scripts without an alias, to triage them
 *   node scripts/ui-checks.mjs --build          production builds first: some checks serve dist
 *   node scripts/ui-checks.mjs --retry          rerun each failure once alone (load flakes)
 *   node scripts/ui-checks.mjs --verify         check the manifest against package.json, run nothing
 *   node scripts/ui-checks.mjs --list
 *
 * Options: --jobs N (4), --timeout overrides each check's limit in seconds (600 unless the
 * manifest says otherwise), --out DIR (a new temporary folder).
 * Exits 1 when a check fails.
 */
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CHECKS, manifestProblems, SCRIPTS, TIERS } from './checks/manifest.mjs'

const root = join(import.meta.dirname, '..')
const args = process.argv.slice(2)
const option = (name, fallback) => {
  const at = args.indexOf(name)
  return at === -1 ? fallback : args[at + 1]
}
const flag = (name) => args.includes(name)

if (flag('--verify')) {
  const problems = manifestProblems()
  for (const problem of problems) console.error(problem)
  if (problems.length > 0) process.exit(1)
  console.log(`UI check manifest matches package.json (${Object.keys(CHECKS).length} checks, ${Object.keys(SCRIPTS).length} scripts without alias).`)
  process.exit(0)
}

const tiers = option('--tier', 'ci,local') === 'all' ? TIERS : option('--tier', 'ci,local').split(',')
const only = option('--only', '')?.split(',').filter(Boolean).map((name) => (name.startsWith('test:') ? name : `test:${name}`))
/** A run: its label, and the command a shell would type. */
const runs = flag('--scripts')
  ? Object.entries(SCRIPTS).filter(([, entry]) => entry.run).map(([file, entry]) => ({ name: file, command: entry.run }))
  : Object.entries(CHECKS)
    .filter(([name, entry]) => (only?.length ? only.includes(name) : tiers.includes(entry.tier)))
    .map(([name]) => ({ name, command: `pnpm -s run ${name}` }))

if (flag('--list')) {
  for (const run of runs) console.log(`${run.name}\t${CHECKS[run.name]?.tier ?? 'script'}`)
  process.exit(0)
}
if (only?.length) {
  const unknown = only.filter((name) => !CHECKS[name])
  if (unknown.length) {
    console.error(`Not in the manifest: ${unknown.join(', ')}`)
    process.exit(2)
  }
}

const out = option('--out', '') || mkdtempSync(join(tmpdir(), 'sillage-ui-checks-'))
mkdirSync(out, { recursive: true })
const jobs = Math.max(1, Number(option('--jobs', '4')))
const timeout = option('--timeout', null)

// A server started from an agent's shell inherits the daemon's install directory and update
// channel, and would act on the production install (scratch-server-prod-guard.test.ts).
const env = { ...process.env, NODE_ENV: 'development' }
delete env.SILLAGE_INSTALL_DIR
delete env.SILLAGE_UPDATE_CHANNEL

if (flag('--build')) {
  console.log('Building packages, server and web…')
  for (const filter of ['./packages/*', '@sillage/server', '@sillage/web']) {
    const built = spawnSync('pnpm', ['--filter', filter, 'build'], { cwd: root, env: { ...env, NODE_ENV: 'production' }, stdio: ['ignore', 'inherit', 'inherit'] })
    if (built.status !== 0) process.exit(built.status ?? 1)
  }
}

/** One check in its own process group, so a timeout also stops the servers and browser it started. */
function runOne(run, log) {
  const started = Date.now()
  const timeoutMs = Number(timeout ?? CHECKS[run.name]?.timeoutSeconds ?? 600) * 1000
  return new Promise((resolve) => {
    const child = spawn('sh', ['-c', `${run.command} > ${JSON.stringify(log)} 2>&1`], { cwd: root, env, detached: true, stdio: 'ignore' })
    const timer = setTimeout(() => {
      try { process.kill(-child.pid, 'SIGKILL') } catch { /* already gone */ }
    }, timeoutMs)
    child.on('exit', (code, signal) => {
      clearTimeout(timer)
      // Whatever the check left behind (a server it did not stop) goes with it.
      try { process.kill(-child.pid, 'SIGKILL') } catch { /* already gone */ }
      resolve({ ...run, ok: code === 0, code: signal ? `timeout` : code, seconds: Math.round((Date.now() - started) / 1000) })
    })
  })
}

async function sweep(list, lanes, suffix = '') {
  const results = []
  let next = 0
  const lane = async () => {
    while (next < list.length) {
      const run = list[next++]
      const result = await runOne(run, join(out, `${run.name.replace(/[^\w.-]/g, '_')}${suffix}.log`))
      results.push(result)
      console.log(`${result.ok ? 'PASS' : 'FAIL'} ${run.name} ${result.seconds}s${result.ok ? '' : ` (${result.code})`}`)
    }
  }
  await Promise.all(Array.from({ length: Math.min(lanes, list.length) }, lane))
  return results
}

console.log(`${runs.length} check(s), ${jobs} at a time, logs in ${out}`)
const results = await sweep(runs, jobs)
let failed = results.filter((result) => !result.ok)
if (flag('--retry') && failed.length > 0) {
  console.log(`Retrying ${failed.length} failure(s) alone…`)
  const again = await sweep(failed, 1, '.retry')
  const flaky = again.filter((result) => result.ok).map((result) => result.name)
  if (flaky.length) console.log(`Passed alone (load-sensitive): ${flaky.join(', ')}`)
  failed = again.filter((result) => !result.ok)
}
const summary = results.map((result) => `${result.ok ? 'PASS' : 'FAIL'}\t${result.name}\t${result.seconds}s`).sort().join('\n')
writeFileSync(join(out, 'results.txt'), `${summary}\n`)
console.log(`\n${results.length - failed.length}/${results.length} passed. Logs: ${out}`)
if (failed.length > 0) {
  console.log(`Failed: ${failed.map((result) => result.name).join(', ')}`)
  process.exit(1)
}
