import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import type { Config } from '../src/config.js'
import { TerminalScreen } from '../src/terminals/screen.js'
import { TerminalManager, type TerminalBell, type TerminalSubscriber } from '../src/terminals/terminal-manager.js'

// POSIX commands; Windows runs terminals through the desktop launch check.
const posix = { skip: process.platform === 'win32' }

async function setup(t: { after: (fn: () => Promise<void>) => void }, options: ConstructorParameters<typeof TerminalManager>[1] = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'sillage-terminals-'))
  const config = { paths: { data: join(dir, 'data') }, limits: { ptyIdleTimeoutMin: 5 } } as unknown as Config
  const terminals = new TerminalManager(config, options)
  t.after(async () => {
    await terminals.shutdown()
    await rm(dir, { recursive: true, force: true })
  })
  return { dir, config, terminals }
}

/** What a viewer ends up showing: its snapshot, then the stream after it, through an emulator like the browser's. */
function viewer(cols = 80, rows = 24) {
  const screen = new TerminalScreen(cols, rows)
  const events: string[] = []
  const subscriber: TerminalSubscriber = {
    onOutput: (data) => screen.write(data),
    onExit: () => events.push('exit'),
    onResize: (c, r) => {
      events.push(`size ${c}x${r}`)
      screen.resize(c, r)
    },
  }
  return {
    screen,
    events,
    subscriber,
    async text() {
      await screen.drain()
      return screen.text().text
    },
  }
}

async function until(check: () => boolean, ms = 10_000): Promise<void> {
  const deadline = Date.now() + ms
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out')
    await delay(20)
  }
}

test('a viewer attaching mid-run shows exactly what one attached from the start shows', posix, async (t) => {
  const { dir, terminals } = await setup(t)
  const command = 'for i in $(seq 1 400); do printf "line %s \\033[32mok\\033[0m\\n" $i; [ $i = 200 ] && sleep 0.3; done'
  const opened = terminals.open('project', dir, { command, title: 'lines', actionId: null })

  const early = viewer()
  const first = terminals.attach('project', opened.id, early.subscriber)
  early.screen.write(first.replay)

  // Attach the second viewer while output is still flowing (the command pauses halfway).
  await delay(150)
  const late = viewer()
  const second = terminals.attach('project', opened.id, late.subscriber)
  late.screen.write(second.replay)

  await until(() => early.events.includes('exit') && late.events.includes('exit'))
  const expected = (await terminals.output('project', opened.id)).text
  assert.match(expected, /line 400 ok/)
  assert.equal(await early.text(), expected)
  assert.equal(await late.text(), expected)
  first.detach()
  second.detach()
})

test('every viewer hears the final size, so a claim that lost a race learns it', posix, async (t) => {
  const { dir, terminals } = await setup(t)
  const opened = terminals.open('project', dir, { command: 'sleep 5', title: 'sleep', actionId: null })
  const phone = viewer()
  const laptop = viewer()
  terminals.attach('project', opened.id, phone.subscriber)
  terminals.attach('project', opened.id, laptop.subscriber)
  // Both claim at once; the laptop's request arrives last and wins.
  terminals.resize('project', opened.id, 40, 20)
  terminals.resize('project', opened.id, 120, 30)
  terminals.resize('project', opened.id, 120, 30)
  assert.deepEqual(phone.events, ['size 40x20', 'size 120x30'])
  assert.deepEqual(laptop.events, ['size 40x20', 'size 120x30'])
})

test('a bell notifies only when nobody is watching, at most once per interval', posix, async (t) => {
  const bells: TerminalBell[] = []
  const { dir, terminals } = await setup(t, { bell: (bell) => bells.push(bell) })
  let watching = true
  const opened = terminals.open('project', dir, { command: 'printf "\\a"; sleep 0.3; printf "\\a"; sleep 0.3; printf "\\a"; sleep 0.3', title: 'bell', actionId: null }, 'user-1')
  const view = viewer()
  terminals.attach('project', opened.id, { ...view.subscriber, isWatching: () => watching })
  await delay(150)
  assert.equal(bells.length, 0, 'watched: no notification')
  watching = false
  await until(() => view.events.includes('exit'))
  assert.equal(bells.length, 1, 'unwatched: one notification for two bells')
  assert.equal(bells[0]?.openedBy, 'user-1')
  assert.equal(bells[0]?.terminal.id, opened.id)
})

test('an ended shell relaunches in its tab, below its last screen', posix, async (t) => {
  const previousShell = process.env.SHELL
  process.env.SHELL = '/bin/sh'
  t.after(() => {
    process.env.SHELL = previousShell
  })
  const { dir, terminals } = await setup(t)
  const opened = terminals.open('project', dir)
  const view = viewer()
  let snapshots = 0
  terminals.attach('project', opened.id, {
    ...view.subscriber,
    onSnapshot: (snapshot) => {
      snapshots++
      view.screen.write('\x1bc' + snapshot)
    },
  })
  terminals.write('project', opened.id, 'echo first-life; exit\r')
  await until(() => view.events.includes('exit'))
  assert.equal(terminals.find('project', opened.id)?.alive, false)

  const relaunched = await terminals.relaunch('project', opened.id)
  assert.equal(relaunched.id, opened.id)
  assert.equal(relaunched.alive, true)
  assert.equal(snapshots, 1)
  terminals.write('project', opened.id, 'echo second-life\r')
  await until(() => /second-life\n/.test(view.screen.text().text))
  const text = await view.text()
  assert.match(text, /first-life[\s\S]*── ↻ ──[\s\S]*second-life/)
  await assert.rejects(terminals.relaunch('project', opened.id), { code: 'terminal_running' })
})

test('an action terminal is not relaunched as a shell', posix, async (t) => {
  const { dir, terminals } = await setup(t)
  const opened = terminals.open('project', dir, { command: 'true', title: 'task', actionId: 'action-1' })
  await until(() => terminals.find('project', opened.id)?.alive === false)
  await assert.rejects(terminals.relaunch('project', opened.id), { code: 'terminal_is_action' })
})

test('a restart restores the last screen, readable as text', posix, async (t) => {
  const { dir, config, terminals } = await setup(t)
  const opened = terminals.open('project', dir, { command: 'printf "kept on disk\\n"; exec sleep 30', title: 'kept', actionId: null })
  await delay(500)
  await terminals.shutdown()
  assert.ok(existsSync(join(config.paths.data, 'terminals', `${opened.id}.screen`)))

  const restarted = new TerminalManager(config)
  t.after(() => restarted.shutdown())
  const restored = restarted.find('project', opened.id)
  assert.equal(restored?.alive, false)
  assert.equal(restored?.interrupted, true)
  assert.match((await restarted.output('project', opened.id)).text, /kept on disk/)
})

test('a live shell reports where it is after a cd', { skip: process.platform !== 'linux' }, async (t) => {
  const previousShell = process.env.SHELL
  process.env.SHELL = '/bin/sh'
  t.after(() => {
    process.env.SHELL = previousShell
  })
  const { dir, terminals } = await setup(t)
  const opened = terminals.open('project', dir)
  // Right after spawning, before the child has moved, the opening directory stands in.
  assert.equal(opened.currentCwd, dir)
  await delay(1100)
  await until(() => terminals.find('project', opened.id)?.currentCwd === dir)
  terminals.write('project', opened.id, 'cd /tmp\r')
  await until(() => terminals.find('project', opened.id)?.currentCwd === '/tmp')
})

/** A program that asks for the device attributes and the background, then prints every byte it got back within half a second. */
const QUERY_PROGRAM = `bash -c 'stty -icanon -echo min 0 time 5; printf "\\033[c\\033]11;?\\007"; got=$(dd bs=1 count=200 2>/dev/null | od -An -c | tr -s " \\n" " "); stty sane; echo "got:$got"'`

test('the server answers a program’s queries exactly once, whatever the number of viewers', posix, async (t) => {
  const { dir, terminals } = await setup(t)
  const opened = terminals.open('project', dir, { command: `sleep 0.3; ${QUERY_PROGRAM}`, title: 'queries', actionId: null })
  terminals.setColors('project', opened.id, { foreground: '#111111', background: '#f0eef4', cursor: '#222222', ansi: Array(16).fill('#333333') })
  const views = [viewer(), viewer()]
  for (const view of views) terminals.attach('project', opened.id, view.subscriber)
  await until(() => views[0]!.events.includes('exit'))
  const text = (await terminals.output('project', opened.id)).text
  // `od -c` spells the bytes out: one device-attributes answer, one background answer.
  const got = text.match(/^got:(.*)$/m)?.[1] ?? ''
  assert.equal(got.match(/\? 1 ; 2 c/g)?.length, 1, text)
  assert.equal(got.match(/1 1 ; r g b : f 0 f 0 \/ e e e e \/ f 4 f 4/g)?.length, 1, text)
})

test('the server stays quiet while a viewer from before answers queries itself', posix, async (t) => {
  const { dir, terminals } = await setup(t)
  const opened = terminals.open('project', dir, { command: `sleep 0.3; ${QUERY_PROGRAM}`, title: 'queries', actionId: null })
  const old = viewer()
  terminals.attach('project', opened.id, { ...old.subscriber, answersQueries: () => true })
  await until(() => old.events.includes('exit'))
  const text = (await terminals.output('project', opened.id)).text
  assert.match(text, /^got:\s*$/m, text)
})

test('a program that asks without reading does not fill the server with answers', posix, async (t) => {
  const { dir, terminals } = await setup(t)
  const program = fileURLToPath(new URL('./fixtures/asks-without-reading.mjs', import.meta.url))
  const opened = terminals.open('project', dir, { command: `'${process.execPath}' '${program}' 60000`, title: 'queries', actionId: null })
  await until(() => terminals.find('project', opened.id)?.alive === false, 30_000)
  const text = (await terminals.output('project', opened.id)).text
  const answers = Number(text.match(/answers: (\d+)\./)?.[1])
  assert.ok(answers > 1_000 && answers < 40_000, text)
})

test('what a program left unread goes nowhere once it has ended', posix, async (t) => {
  const { dir, terminals } = await setup(t)
  // node-pty says there that it wrote to a file that is no longer its own.
  const said = t.mock.method(console, 'error', () => {})
  const opened = terminals.open('project', dir, { command: 'sleep 0.5', title: 'deaf', actionId: null })
  const type = () => terminals.write('project', opened.id, 'typed\n'.repeat(50_000))
  type()
  const typing = setInterval(type, 20)
  t.after(() => clearInterval(typing))
  await until(() => terminals.find('project', opened.id)?.alive === false)
  await delay(200)
  assert.deepEqual(said.mock.calls.map(({ arguments: [words] }) => words), [])
})

test('the tab order is the one dragged, kept across a restart, and does not change which run is the latest', posix, async (t) => {
  const { dir, config, terminals } = await setup(t)
  const first = terminals.open('project', dir, { command: 'sleep 30', title: 'a', actionId: 'action' })
  await delay(5)
  const second = terminals.open('project', dir, { command: 'sleep 30', title: 'b', actionId: null })
  await delay(5)
  const third = terminals.open('project', dir, { command: 'sleep 30', title: 'c', actionId: 'action' })
  assert.deepEqual(terminals.list('project').map((terminal) => terminal.title), ['a', 'b', 'c'])
  assert.deepEqual(terminals.reorder('project', [third.id, first.id]).map((terminal) => terminal.title), ['c', 'a', 'b'])
  assert.equal(terminals.latestForAction('project', 'action')?.id, third.id)
  const fourth = terminals.open('project', dir, { command: 'sleep 30', title: 'd', actionId: null })
  assert.deepEqual(terminals.list('project').map((terminal) => terminal.title), ['c', 'a', 'b', 'd'])

  await terminals.shutdown()
  const restarted = new TerminalManager(config)
  t.after(() => restarted.shutdown())
  assert.deepEqual(restarted.list('project').map((terminal) => terminal.id), [third.id, first.id, second.id, fourth.id])
})

test('a command’s whole output survives a server that reads it slowly', posix, async (t) => {
  const { dir, terminals } = await setup(t)
  const opened = terminals.open('project', dir, { command: "seq 1 30000 | sed 's/^/n/'", title: 'slow reader', actionId: null })
  // A viewer that holds the event loop on each batch, as a loaded machine does: output piles up in
  // the pty while the command exits, and Linux drops what it still holds unless the pty stays open.
  terminals.attach('project', opened.id, {
    onOutput: () => {
      const until = Date.now() + 3
      while (Date.now() < until) { /* busy */ }
    },
    onExit: () => {},
  })
  await until(() => terminals.find('project', opened.id)?.alive === false, 30_000)
  const text = (await terminals.output('project', opened.id)).text
  assert.match(text, /\nn30000\n+\[exit 0\]$/, text.slice(-200))
})

test('a command’s last output survives an exit node-pty reports before it', posix, async (t) => {
  const { dir, terminals } = await setup(t)
  const opened = terminals.open('project', dir, { command: "seq 1 30000 | sed 's/^/n/'", title: 'flood', actionId: null })
  await until(() => terminals.find('project', opened.id)?.alive === false)
  const text = (await terminals.output('project', opened.id)).text
  assert.match(text, /\nn30000\n+\[exit 0\]$/, text.slice(-200))
})
