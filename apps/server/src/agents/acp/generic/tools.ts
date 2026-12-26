import { isDeepStrictEqual } from 'node:util'
import { toolPresentation } from '@sillage/protocol'
import { additionDiff, unifiedDiff } from '../../../diff-lines.js'
import { KIND_NAMES } from '../../antigravity/tools.js'
import { toWorkspacePath } from '../../paths.js'
import { contentText, diffsOf, fields, list, text, type AcpDiff } from '../content.js'
import type { AcpToolCall, AcpToolTrack } from '../tool-tracker.js'

type Fields = Record<string, unknown>

/**
 * A frame without what says that nothing changed: its `null`s, and a title without a word. ACP has
 * no field for the name of a tool: qwen and goose give it in the `_meta` of some frames, and it
 * goes in `name` here, which the next ones keep.
 */
export function changesOf({ _meta, ...frame }: Fields): Fields {
  const meta = fields(_meta)
  const name = text(frame.name) ?? text(meta.toolName) ?? text(fields(fields(meta.goose).toolCall).toolName)
  return Object.fromEntries(Object.entries({ ...frame, name }).filter(([key, value]) => value !== null && (key !== 'title' || String(value).trim() !== '')))
}

/** Some agents write the servers' names their own way. */
const alike = (name: string) => name.replaceAll('-', '_')

/**
 * The MCP call a frame is. Agents name the tool of one of `servers` `mcp__server__tool`,
 * `server__tool` or `server/tool`, in `name` or as the title. Of a server the agent has by itself,
 * only the first of these forms is one for sure.
 */
export function mcpCall(call: Fields, servers: readonly string[]): { server: string; tool: string } | null {
  for (const said of [call.name, call.title]) {
    const named = text(said) ?? ''
    const native = named.replace(/^mcp__/, '')
    for (const server of servers) {
      const tool = /^(?:__|\/)([\w-]+)$/.exec(native.slice(server.length))?.[1]
      if (tool && alike(native.slice(0, server.length)) === alike(server)) return { server, tool }
    }
    const [, server, tool] = /^mcp__([\w-]+?)__([\w-]+)$/.exec(named) ?? []
    if (server && tool) return { server, tool }
  }
  return null
}

/** Stands for the name of a call its agent has not named yet. */
const UNNAMED = 'tool'
/** A longer title is no name: `toolPresentation` cuts it here. */
const MAX_NAME_CHARS = 512
/** The names that kinds stand for: a call of any other kind takes none of them. */
const TAKEN_NAMES: ReadonlySet<string> = new Set(Object.values(KIND_NAMES))

function nameOf(call: Fields, servers: readonly string[]): { name: string; origin?: 'native' } {
  const mcp = mcpCall(call, servers)
  if (mcp) return { name: `${mcp.server}/${mcp.tool}` }
  const kind = String(call.kind ?? 'other')
  // The agent's word: `constructor` is on every object.
  if (Object.hasOwn(KIND_NAMES, kind)) return { name: KIND_NAMES[kind]! }
  const name = [text(call.name), text(call.title)?.trim()].find((said) => said && said.length <= MAX_NAME_CHARS) ?? UNNAMED
  // A title used as the name may hold a slash, which would read as an MCP tool.
  return { name: kind !== 'other' && TAKEN_NAMES.has(name) ? `${name} (${kind})` : name, origin: 'native' }
}

/** The words of a text and of its identifiers: `read_file` and `ReadFile` have the same two. */
const wordsIn = (said: string) => (said.match(/\p{Lu}?\p{Ll}+|\p{Lu}+|\p{L}+|\p{N}+/gu) ?? []).map((word) => word.toLowerCase())
/** What arguments hold: their names, and their values down to strings and numbers. */
const partsOf = (given: unknown): string[] => typeof given === 'object' && given !== null ? Object.entries(given).flatMap(([name, value]) => [name, ...partsOf(value)]) : [String(given)]
/** What qwen joins the others with: `ls [in src] [timeout: 60000ms]`, `list_projects (sillage MCP Server)`. */
const JOINING = 'in ms mcp server'

/**
 * Whether a title only repeats the names of its call and its arguments, which every reader has. qwen
 * titles a permission with the JSON of its arguments, or with a command then its description, and
 * goose with `shell · ls`.
 */
function repeats(title: string, names: string[], given: unknown): boolean {
  // Read on every frame of a call that may write a megabyte: a title never holds more of a value than its own length.
  const held = [JSON.stringify(given), ...partsOf(given)].map((said) => said.slice(0, title.length))
  const known = new Set([JOINING, ...names, ...held].flatMap(wordsIn))
  return wordsIn(title).every((word) => known.has(word))
}

/** What the name of a kind says besides its own words: qwen's `run_shell_command` is a `Bash`, its `read_file` a `Read`. */
const SAID_BY_KIND: ReadonlyMap<string, string> = new Map([['Bash', 'run shell command'], ['Read', 'file'], ['Edit', 'file'], ['Grep', 'search file']])

/**
 * The tool's own name, when the one its call is `shown` under says something else. A kind is only a
 * hint of the agent, which may give `read` to a tool that deletes.
 */
function hiddenName(call: Fields, shown: string): string | null {
  const own = text(call.name)
  return own !== null && !repeats(own, [shown, SAID_BY_KIND.get(shown) ?? ''], '') ? own : null
}

/**
 * A call as the thread shows it, from all that its frames said. It keeps the name it was first
 * `shown` under: kimi titles a call `AskUserQuestion`, then "Asking user questions", which says
 * what it does. An MCP tool takes its own as soon as it is known: qwen first tells the tool that
 * calls it.
 */
export function describeTool(call: Fields, servers: readonly string[], shown?: AcpToolCall): AcpToolCall {
  const title = text(call.title)?.trim() ?? ''
  const { name, origin } = shown && shown.name !== UNNAMED && !mcpCall(call, servers) ? { name: shown.name, origin: shown.presentation?.origin } : nameOf(call, servers)
  const hidden = hiddenName(call, name)
  // Compared with what is read here: a hidden name that a title gives stays in it, or takes its place.
  const told = repeats(title, [name, hidden ? '' : text(call.name) ?? ''], call.rawInput ?? '') ? hidden : title
  return {
    name,
    input: fields(call.rawInput),
    presentation: { ...(origin ? { origin } : {}), ...toolPresentation(told, [], call.locations) },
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
 * order of the others around, can make a command read as another one. What only picks the drawing of
 * the character before it, as in many emoji, stays.
 */
export function legible(words: string): string {
  return words.replace(/(?!\n|\t|\r(?:\n|$)|[\ufe00-\ufe0f])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/gu, (hidden) => `\\u{${hidden.codePointAt(0)!.toString(16)}}`)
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
 * more than a title, which the card tells too.
 */
export function permissionSubject(request: Fields, track: AcpToolTrack | undefined, servers: readonly string[], cwd: string): {
  toolName: string; title: string | null; input: { command: string } | string | null; description: string | null
} {
  const before = track?.update ?? {}
  // The thread keeps the name a call had first. What is approved goes by the name of the tool itself, the one its request gives before all.
  const call: Fields = { ...before, ...(mcpCall(request, servers) ? { name: undefined } : {}), ...request }
  const kindGiven = request.kind !== undefined && request.kind !== 'other'
  const { name } = describeTool(call, servers, kindGiven ? undefined : track?.call)
  const toolName = hiddenName(call, name) ?? name
  // Whole here: `toolPresentation` cuts it without a word.
  const title = text(call.title)?.trim() ?? ''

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
  // The card shows a command by itself: kimi repeats it in the text of its request, qwen describes it in an argument.
  const words = [...textsOf(request.content), ...places, text(command) && text(others.description)].filter((entry): entry is string => Boolean(entry) && entry !== command)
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
  const prose = whole(words.join('\n\n'))
  // A plan is read whole before it is approved, and never hides the arguments.
  const long = subject !== null && !change && !alone && line.length > MAX_LINE_CHARS
  return {
    toolName: whole(toolName, MAX_LINE_CHARS)!,
    title: repeats(title, [toolName, text(call.name) ?? ''], call.rawInput ?? '') ? null : whole(title, MAX_LINE_CHARS),
    input: subject === null ? prose : long ? `${prose}\n\n${whole(subject)}` : alone ? { command: whole(subject)! } : whole(subject),
    description: subject === null || long ? null : whole(line, MAX_LINE_CHARS),
  }
}

/** What the call gave back: text where there is some, else the agent's own data. */
export function outputOf(call: Fields): unknown {
  return contentText(call.content) || (call.rawOutput ?? '')
}
