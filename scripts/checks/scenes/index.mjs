import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { startStack } from '../harness.mjs'
import { prepareEdges } from './edges.mjs'
import { seedScenes } from './seed.mjs'

/**
 * A Sillage in the middle of its work: `startStack` with stand-ins for what surrounds it (edges.mjs)
 * and data in every state (seed.mjs).
 *
 *   const { stack, world } = await startScenes({ web: 'build' })
 *
 * By hand, for an instance started elsewhere (its config.toml and environment printed by the first):
 *
 *   node scripts/checks/scenes/index.mjs edges <folder> [port]
 *   node scripts/checks/scenes/index.mjs seed <base> <data folder> <edges folder> [accounts]
 */
export async function startScenes({ config = '', env = {}, accounts, live, folder, log, ...options } = {}) {
  // The stand-ins outlive the stack's own folder by a moment: one of theirs, removed by whoever asked.
  await mkdir(folder, { recursive: true })
  const edges = await prepareEdges(join(folder, 'edges'))
  // The demo's repositories beside the edges, where the fake SSH and the trees can stay after a failure.
  const stack = await startStack({ ...options, config: `${edges.config}${config}`, env: { ...edges.env, SILLAGE_DEMO_ROOT: join(folder, 'projects'), ...env } }).catch(async (error) => {
    await edges.stop()
    throw error
  })
  const stop = stack.stop
  stack.stop = async () => {
    await stop()
    await edges.stop()
  }
  try {
    const world = await seedScenes({ base: stack.base, dataDir: join(stack.data, 'data'), edges, accounts, live, log })
    return { stack, world, edges }
  } catch (error) {
    await stack.stop()
    throw error
  }
}

if (process.argv[1] === import.meta.filename) {
  const [command, ...args] = process.argv.slice(2)
  if (command === 'edges') {
    const edges = await prepareEdges(args[0], { github: Number(args[1] ?? 0) })
    // Alone in its unit, it lends its port to one of the services: a service that listens is a state too.
    await writeFile(join(args[0], 'group'), (await readFile('/proc/self/cgroup', 'utf8')).replace(/^0::/, ''))
    console.log(JSON.stringify({ config: edges.config, env: edges.env }))
  } else if (command === 'seed') {
    const [base, dataDir, folder, accounts = '3'] = args
    await seedScenes({ base, dataDir, edges: { folder, origins: join(folder, 'origins') }, accounts: Number(accounts), log: (line) => console.log(line) })
  } else {
    console.error('index.mjs edges <folder> [port] | seed <base> <data folder> <edges folder> [accounts]')
    process.exitCode = 1
  }
}
