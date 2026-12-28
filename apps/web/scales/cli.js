import { isAbsolute, join, relative, sep } from 'node:path'
import { BASELINE, explain, guardedFiles, increases, lower, readBaseline, readFiles, restart, tally } from './count.js'
import { KINDS } from './scale.js'

/**
 * What is left off the scales and out of the frame, and the figure the ratchet holds each file to.
 * Paths are files, folders or patterns, from the root of the repository, `apps/web` or `src`.
 */
const HELP = `pnpm scales [paths]            what is left in those files, line by line (everywhere: file by file)
pnpm scales --check [paths]    fails when one of them went up, as the test does for all
pnpm scales --lower <paths>    brings their figures down to what is left, never up
  Name your own files: a neighbour's is not to be lowered while they are in it. --all takes every file.
pnpm scales --restart          starts the figures over. Only when a rule of apps/web/scales changes.`

const args = process.argv.slice(2).filter((one) => one !== '--')
const flags = new Set(args.filter((one) => one.startsWith('--')))
const asked = args.filter((one) => !one.startsWith('--'))
if ([...flags].some((one) => !['--check', '--lower', '--all', '--restart', '--json'].includes(one))) { console.log(HELP); process.exit(flags.has('--help') ? 0 : 2) }

const SRC = join(import.meta.dirname, '..', 'src')
/** `components/{tools,voice}/**` as a shell reads it, and a folder as all it holds. */
function pattern(path) {
  const place = (isAbsolute(path) ? relative(SRC, path).split(sep).join('/') : path).replace(/^(\.\/)?(apps\/web\/)?(src\/)?/, '').replace(/\/$/, '')
  const shape = place.replace(/[.+^$()|[\]\\]/g, '\\$&').replace(/\{([^}]*)\}/g, (_, any) => `(?:${any.replaceAll(',', '|')})`)
    .replace(/\*\*\/?|\*|\?/g, (star) => (star.startsWith('**') ? '.*' : star === '*' ? '[^/]*' : '[^/]'))
  return new RegExp(`^${shape}(/.*)?$`)
}
const every = guardedFiles()
const wanted = asked.map((path) => ({ path, shape: pattern(path) }))
const files = wanted.length ? every.filter((file) => wanted.some(({ shape }) => shape.test(file))) : every
const known = Object.keys(readBaseline())
for (const { path, shape } of wanted) if (![...every, ...known].some((file) => shape.test(file))) console.error(`Nothing there: ${path}`)

const say = (counts) => Object.entries(counts).map(([kind, count]) => `${count} ${kind}`).join(', ')

if (flags.has('--restart')) {
  const found = readFiles(every)
  if (found.size < every.length) { console.error('Some files do not parse: try again when nobody is in them.'); process.exit(1) }
  restart(found)
  console.log(`${relative(process.cwd(), BASELINE)}: ${say(tally([...found.values()].flat()))}`)
} else if (flags.has('--lower')) {
  if (!asked.length && !flags.has('--all')) { console.error(HELP); process.exit(2) }
  const found = readFiles(files)
  const gone = known.filter((file) => !every.includes(file) && (!wanted.length || wanted.some(({ shape }) => shape.test(file))))
  const changed = lower(found, gone)
  for (const { file, before, after } of changed) console.log(`${file}: ${say(before)} -> ${say(after) || 'nothing left'}`)
  if (!changed.length) console.log('Nothing went down.')
  const up = increases(found, readBaseline())
  if (up.length) { console.error(explain(up)); process.exitCode = 1 }
} else if (flags.has('--check')) {
  const up = increases(readFiles(files), readBaseline())
  console.log(up.length ? explain(up) : `Nothing went up in ${files.length} files.`)
  if (up.length) process.exitCode = 1
} else {
  const found = [...readFiles(files)].filter(([, hits]) => hits.length)
  if (flags.has('--json')) console.log(JSON.stringify(Object.fromEntries(found)))
  else {
    for (const [file, hits] of found) {
      console.log(`${file}: ${say(tally(hits))}`)
      if (wanted.length) for (const { line, column, message } of hits) console.log(`  src/${file}:${line}:${column}  ${message}`)
    }
    const all = found.flatMap(([, hits]) => hits)
    console.log(`\n${all.length} left in ${found.length} files`)
    for (const [kind, count] of Object.entries(tally(all))) console.log(`  ${String(count).padStart(5)}  ${kind}, ${KINDS[kind]}`)
  }
}
