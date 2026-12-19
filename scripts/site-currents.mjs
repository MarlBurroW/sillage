#!/usr/bin/env node
/*
 * Fills the home page's "currents": the names of every feature of the catalog, drifting in three
 * rows above the capabilities. They are read from features.html, in each language, and written
 * between the <!-- currents --> markers of that language's index.html, so the home page cannot
 * name a feature the catalog no longer has. Each row holds its names twice: the loop is seamless.
 *
 *   node scripts/site-currents.mjs     # every language that has a features.html
 *
 * scripts/site-i18n.mjs calls it after building a language; run it by hand after changing the
 * English catalog. The UI check compares the currents with the catalog in both languages.
 */
import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const site = new URL('../site/', import.meta.url)
const ROWS = 3

// The two narrations are separate edits. Start at the first sentence
// about the feature in each caption track, in seconds [English, French].
const tourStarts = {
  'native-agents': [5, 5],
  'queue-and-steer': [57, 55],
  'agent-browser': [72, 69],
  previews: [82, 79],
  'demo-links': [96, 93],
  git: [102, 99],
  checkpoints: [110, 107],
  activity: [125, 122],
  worktrees: [138, 134],
  'worktree-delivery': [143, 139],
  coordination: [153, 148],
  'persistent-sessions': [176, 170],
  'project-actions': [182, 176],
  'mcp-proposals': [199, 192],
  mcp: [210, 204],
  instructions: [219, 213],
  skills: [234, 226],
  'skill-proposals': [234, 226],
  handoff: [242, 234],
  board: [249, 241],
  'issue-maintenance': [256, 248],
  schedules: [263, 253],
  'check-scripts': [276, 267],
  composer: [315, 306],
  'status-line': [327, 320],
  consumption: [335, 326],
  'usage-resume': [341, 332],
  'agent-tools': [363, 354],
  benchmarks: [372, 363],
  'command-palette': [383, 374],
  reading: [393, 383],
  desktop: [399, 389],
  'remote-access': [412, 400],
  server: [416, 404],
  onboarding: [440, 425],
}

/** Keep the permanent feature id with the title so even a translated name points to the right row. */
function titlesOf(features) {
  return [...features.matchAll(/<details [^>]*id="([\w-]+)"[^>]* data-feature\b[^>]*>\s*<summary><span class="feature-summary"><span class="feature-title">([\s\S]*?)<\/span><span class="feature-description">/g)]
    .map(([, id, name]) => ({ id, title: name.replace(/<span class="edition-label">[\s\S]*?<\/span>/g, '').trim() }))
}

/** Fills the currents of one language: '' for English, 'fr/' for French. Returns false when that language has no pages. */
export async function fillCurrents(folder = '') {
  let features
  let home
  try {
    features = await readFile(new URL(`${folder}features.html`, site), 'utf8')
    home = await readFile(new URL(`${folder}index.html`, site), 'utf8')
  } catch {
    return false
  }
  const titles = titlesOf(features)
  if (!titles.length) throw new Error(`${folder}features.html: no feature title found`)
  const start = '<!-- currents -->'
  const end = '<!-- /currents -->'
  const from = home.indexOf(start)
  const to = home.indexOf(end)
  if (from === -1 || to < from) throw new Error(`${folder}index.html: missing ${start} … ${end}${folder ? ' (build the translated pages first: node scripts/site-i18n.mjs)' : ''}`)
  const rows = Array.from({ length: ROWS }, (_, row) => titles.filter((_, index) => index % ROWS === row))
  const language = folder === 'fr/' ? 1 : 0
  const name = ({ id, title }) => {
    const time = tourStarts[id]?.[language]
    return `<span data-tool="${id}"${time == null ? '' : ` data-tour="${time}"`}>${title}</span>`
  }
  const html = rows.map((row) => {
    const run = `<div class="current-run">${row.map(name).join('')}</div>`
    return `        <div class="current" tabindex="-1">${run}${run}</div>`
  }).join('\n')
  const next = `${home.slice(0, from + start.length)}\n${html}\n        ${home.slice(to)}`
  if (next !== home) await writeFile(new URL(`${folder}index.html`, site), next)
  return true
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const folder of ['', 'fr/']) {
    if (await fillCurrents(folder)) console.log(`Currents filled in ${folder}index.html`)
  }
}
