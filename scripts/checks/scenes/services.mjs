/**
 * `systemctl` and `journalctl` for the units Sillage lists as services (`sillage-app-*`), from a
 * file: `services.mjs <units.json> systemctl|journalctl …`. Stopping or restarting one changes the
 * file, so that the page follows its own buttons.
 */
import { readFileSync, writeFileSync } from 'node:fs'

const [file, tool, ...args] = process.argv.slice(2)
const units = JSON.parse(readFileSync(file, 'utf8'))
const named = args.filter((arg) => arg.startsWith('sillage-app-') && arg.endsWith('.service'))
const running = (unit) => unit.state === 'active' || unit.state === 'activating'
/** The clock systemd counts in, as long ago as the unit says. */
const monotonic = (unit) => String(Math.max(1, Number(process.hrtime.bigint() / 1000n) - unit.minutes * 60_000_000))

if (tool === 'journalctl') {
  console.log(units.filter(({ name }) => args.includes(name)).flatMap(({ journal }) => journal).join('\n'))
} else if (args.includes('list-units')) {
  for (const unit of units) console.log(`${unit.name} loaded ${unit.state} ${unit.subState} ${unit.description}`)
} else if (args.includes('show')) {
  const shown = units.filter(({ name }) => named.includes(name))
  if (args.includes('--value')) console.log(shown.map(({ state }) => state).join('\n'))
  else console.log(shown.map((unit) => Object.entries({
    Id: unit.name, Description: unit.description, LoadState: 'loaded', ActiveState: unit.state, SubState: unit.subState, Result: unit.result ?? 'success',
    MainPID: '0', ControlGroup: running(unit) ? unit.group ?? '' : '', WorkingDirectory: unit.cwd, MemoryCurrent: unit.megabytes ? String(unit.megabytes * 1024 ** 2) : '[not set]',
    ActiveEnterTimestampMonotonic: monotonic(unit), UnitFileState: unit.enabled ? 'enabled' : unit.transient ? 'transient' : 'disabled', Transient: unit.transient ? 'yes' : 'no',
    InvocationID: unit.invocation ?? unit.name, Environment: unit.origin ? `SILLAGE_PROCESS_ORIGIN=${unit.origin}` : '',
    ExecStart: `{ path=${unit.command.split(' ')[0]} ; argv[]=${unit.command} ; ignore_errors=no }`,
  }).map(([key, value]) => `${key}=${value}`).join('\n')).join('\n\n'))
} else {
  const change = args.includes('stop') ? { state: 'inactive', subState: 'dead' }
    : args.includes('reset-failed') ? { state: 'inactive', subState: 'dead', result: 'success' }
      : args.includes('start') || args.includes('restart') ? { state: 'active', subState: 'running', result: 'success', minutes: 0, invocation: String(Date.now()) } : null
  // A stopped transient unit is forgotten, as systemd does.
  if (change) writeFileSync(file, JSON.stringify(units.map((unit) => named.includes(unit.name) ? { ...unit, ...change } : unit).filter((unit) => !unit.transient || unit.state !== 'inactive'), null, 1))
}
