import { isDeepStrictEqual } from 'node:util'
import { toolPresentation } from '@sillage/protocol'
import { additionDiff, unifiedDiff } from '../../../diff-lines.js'
import { KIND_NAMES } from '../../antigravity/tools.js'
import { toWorkspacePath } from '../../paths.js'
import { contentText, diffsOf, fields, list, text, type AcpDiff } from '../content.js'
import type { AcpToolCall, AcpToolTrack } from '../tool-tracker.js'

type Fields = Record<string, unknown>

/** A frame without what says that nothing changed: its `null`s, and a title without a word. */
export function changesOf(frame: Fields): Fields {
  return Object.fromEntries(Object.entries(frame).filter(([key, value]) => value !== null && (key !== 'title' || String(value).trim() !== '')))
}

/** Some agents write the servers' names their own way. */
const alike = (name: string) => name.replaceAll('-', '_')

/**
 * The MCP call a frame is, for one of `servers`. ACP has no field for it: agents name the tool
 * `mcp__server__tool`, `server__tool` or `server/tool`, in `name` or as the title.
 */
export function mcpCall(call: Fields, servers: readonly string[]): { server: string; tool: string } | null {
  for (const named of [call.name, call.title]) {
    const native = text(named)?.replace(/^mcp__/, '')
    if (!native) continue
    for (const server of servers) {
      const tool = /^(?:__|\/)([\w-]+)$/.exec(native.slice(server.length))?.[1]
      if (tool && alike(native.slice(0, server.length)) === alike(server)) return { server, tool }
    }
  }
  return null
}

/** Stands for the name of a call its agent has not named yet. */
const UNNAMED = 'tool'
/** As long as `toolPresentation` keeps a title. */
const MAX_NAME_CHARS = 512
/** The names that kinds stand for: a call of any other kind takes none of them. */
const TAKEN_NAMES: ReadonlySet<string> = new Set(Object.values(KIND_NAMES))

function nameOf(call: Fields, servers: readonly string[]): { name: string; origin?: 'native' } {
  const mcp = mcpCall(call, servers)
  if (mcp) return { name: `${mcp.server}/${mcp.tool}` }
  const kind = String(call.kind ?? 'other')
  // The agent's word: `constructor` is on every object.
  if (Object.hasOwn(KIND_NAMES, kind)) return { name: KIND_NAMES[kind]! }
  const name = text(call.title) ?? text(call.name) ?? UNNAMED
  // A title used as the name may hold a slash, which would read as an MCP tool.
  return { name: kind !== 'other' && TAKEN_NAMES.has(name) ? `${name} (${kind})` : name, origin: 'native' }
}

/**
 * A call as the thread shows it, from all that its frames said. It keeps the name it was first
 * `shown` under: kimi titles a call `AskUserQuestion`, then "Asking user questions", which says
 * what it does.
 */
export function describeTool(call: Fields, servers: readonly string[], shown?: AcpToolCall): AcpToolCall {
  const title = text(call.title)?.trim().slice(0, MAX_NAME_CHARS)
  const { name, origin } = shown && shown.name !== UNNAMED ? { name: shown.name, origin: shown.presentation?.origin } : nameOf({ ...call, title }, servers)
  return {
    name,
    input: fields(call.rawInput),
    presentation: {
      ...(origin ? { origin } : {}),
      // The name of an MCP tool, as the agent writes it, says no more than ours, nor does a title that became the name.
      ...toolPresentation(mcpCall({ title }, servers) ? null : title, [name, name.replace(/ \(\w+\)$/, '')], call.locations),
    },
  }
}

/** The most a card shows of a call: it is journaled, and read before an answer. */
const MAX_SUBJECT_CHARS = 20_000
const MAX_LINE_CHARS = 500
/** Unchanged lines kept around a change: many agents give the whole file. */
const CONTEXT_LINES = 3

/** What is left out may be what matters: the cut says itself. */
function cut(words: string, max: number): string {
  return words.length <= max ? words : `${words.slice(0, max)}\n[… cut here, ${words.length - max} more characters]`
}

/**
 * Words as they are, for whoever approves them: a character nobody sees, or one that turns the
 * order of the others around, can make a command read as another one.
 */
export function legible(words: string): string {
  return words.replace(/(?!\n|\t|\r(?:\n|$))[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (hidden) => `\\u{${hidden.codePointAt(0)!.toString(16)}}`)
}

function changeText({ path, oldText, newText }: AcpDiff, cwd: string): string {
  const file = toWorkspacePath(cwd, path)
  if (!oldText) return additionDiff(file, newText)
  const before = oldText.split('\n'), after = newText.split('\n')
  const shortest = Math.min(before.length, after.length)
  let start = 0, end = 0
  while (start < shortest && before[start] === after[start]) start++
  while (end < shortest - start && before.at(-1 - end) === after.at(-1 - end)) end++
  const around = (lines: string[]) => lines.slice(Math.max(0, start - CONTEXT_LINES), lines.length - Math.max(0, end - CONTEXT_LINES)).join('\n')
  // An excerpt does not know its place in the file.
  return unifiedDiff(file, around(before), around(after)).replace(/^@@ .*\n/m, '')
}

/** What the blocks of a call say, besides its changes. One that a card cannot show is named. */
function textsOf(content: unknown): string[] {
  return list(content).flatMap((block) => {
    if (diffsOf([block]).length > 0) return []
    const said = block.type === 'content' ? fields(block.content) : block
    const resource = fields(said.resource)
    const words = said.type === 'text' ? [said.text]
      : said.type === 'resource_link' ? [said.name, said.uri]
      : [resource.uri, text(resource.text) ?? `[${String(said.type)}]`]
    return text(words.flatMap((part) => text(part) ?? []).join('\n').trim()) ?? []
  })
}

const placesOf = (locations: unknown) => [...new Set(list(locations).flatMap(({ path }) => text(path) ?? []))]

/** Arguments given as the text of the call, which kimi does until it runs. */
function writtenArguments(content: unknown): unknown {
  const written = contentText(content).trim()
  if (!written.startsWith('{')) return undefined
  try { return JSON.parse(written) } catch { return `${written}\n[… the agent had not given the rest of these arguments]` }
}

/** Many agents send `{}` for arguments they have not told yet. */
const saysNothing = (value: unknown) => value === undefined || value === '' || (typeof value === 'object' && Object.keys(value!).length === 0)

/** The arguments a change does not show: all but its file and its two texts. */
function besides(given: unknown, diffs: AcpDiff[], cwd: string): unknown {
  const shown = (key: string, value: unknown) => typeof value === 'string' && diffs.some(({ path, oldText, newText }) =>
    (/path|file/i.test(key) && toWorkspacePath(cwd, value) === toWorkspacePath(cwd, path)) || (/text|str|content/i.test(key) && (value === oldText || value === newText)))
  return Object.keys(fields(given)).length === 0 ? given : Object.fromEntries(Object.entries(fields(given)).filter(([key, value]) => !shown(key, value)))
}

/**
 * What a permission is about, in the agent's own words: ACP lets them be a diff, arguments, texts
 * or places, in the `request` or in the earlier frames of that same call. What the request says
 * comes first, and what the card leaves out it says. `input` is null when the agent gave nothing
 * more than a title, which the card tells too. `all` is the same in one text, words first, for a
 * card that offers the agent's own choices.
 */
export function permissionSubject(request: Fields, track: AcpToolTrack | undefined, servers: readonly string[], cwd: string): {
  toolName: string; title: string | null; input: { command: string } | string | null; description: string | null; all: string | null
} {
  const before = track?.update ?? {}
  // The thread keeps the name a call had first. What is approved goes by the one its request gives, if any.
  const named = mcpCall(request, servers) !== null || (request.kind !== undefined && request.kind !== 'other')
  const call = named ? describeTool({ ...before, name: undefined, ...request }, servers) : describeTool({ ...before, ...request }, servers, track?.call)
  // Whole here: `toolPresentation` cuts it without a word.
  const title = text(request.title ?? before.title)?.trim() ?? ''

  const earlier = track?.diffs ?? []
  // A change told before stays what is asked, unless the request comes with arguments of its own.
  const same = isDeepStrictEqual(request.rawInput, before.rawInput) || saysNothing(besides(request.rawInput, earlier, cwd))
  const diffs = diffsOf(request.content).length > 0 || !same ? diffsOf(request.content) : earlier
  const change = diffs.map((diff) => changeText(diff, cwd)).join('\n')
  const written = writtenArguments(before.content)
  const given = [request.rawInput, before.rawInput, written].find((value) => !saysNothing(value))
  const rest = change ? besides(given, diffs, cwd) : given
  const args = saysNothing(rest) ? null : typeof rest === 'string' ? rest : JSON.stringify(rest, null, change ? 0 : 2)

  const places = [placesOf(request.locations), placesOf(before.locations), diffs.map(({ path }) => toWorkspacePath(cwd, path))].find((found) => found.length > 0) ?? []
  const { command, ...others } = fields(given)
  // The card shows a command by itself: kimi repeats it in the text of its request.
  const words = [...textsOf(request.content), ...places].filter((entry) => entry !== command)
  if (!change && args === null) {
    if (words.length === 0 && written === undefined) words.push(...textsOf(before.content))
    // Without arguments, the title may be the whole command.
    if (title.length > MAX_LINE_CHARS) words.unshift(title)
  }

  const line = [...(change && args !== null ? [args] : []), ...words].join(' · ')
  const told = line.length > MAX_LINE_CHARS ? [] : words.flatMap((entry) => entry.split('\n'))
  // By itself when nothing else was given, or when the line says it: a folder.
  const alone = !change && text(command) !== null && Object.values(others).every((value) => typeof value === 'string' && told.includes(value))
  const subject = change || (alone ? String(command) : args)
  const whole = (words: string, max = MAX_SUBJECT_CHARS) => (words ? legible(cut(words, max)) : null)
  return {
    toolName: legible(call.name),
    title: call.presentation?.title !== undefined || title.length > MAX_LINE_CHARS ? whole(title, MAX_LINE_CHARS) : null,
    input: subject === null ? whole(words.join('\n\n')) : alone ? { command: whole(subject)! } : whole(subject),
    description: subject === null ? null : whole(line, MAX_LINE_CHARS),
    all: whole([...words, ...(subject === null ? [] : [subject]), ...(change && args !== null ? [args] : [])].join('\n\n')),
  }
}

/** What the call gave back: text where there is some, else the agent's own data. */
export function outputOf(call: Fields): unknown {
  return contentText(call.content) || (call.rawOutput ?? '')
}
