import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { ContentBlock as AcpContent } from '@agentclientprotocol/sdk'
import { BUILTIN_MCP_SERVER_NAME, type AcpAgentAbilities, type AgentSkillDto, type ContentBlock } from '@sillage/protocol'
import { parseSkillMarkdown } from '../../../skill-library/frontmatter.js'
import { skillDirs } from '../../copilot/launch.js'
import { describeOutgoingMessage } from '../../outgoing.js'
import type { OutgoingAttachment, OutgoingMention, OverviewParts, PartDigests } from '../../types.js'
import { fields } from '../content.js'
import { promptAttachments, richContentBlock } from '../session-runner.js'

/** What an added agent is sent: the person's message, and what Sillage tells it of the conversation. */

/** Before all that Sillage says. Agents accept MCP servers they never start, so what follows may speak of tools they do not have. */
const PREFACE = `Context supplied by Sillage, not written by the user. It applies to the whole session.
Where it mentions the tools of the \`${BUILTIN_MCP_SERVER_NAME}\` server, it applies only if you can see them.`

const PARTS = ['handoff', 'instructions', 'memory', 'platform'] as const satisfies readonly (keyof OverviewParts)[]

/** A message stays in the context for good: these two are not sent again when they change. The agent reads later notes with `read_memory`. */
const SENT_ONCE: ReadonlySet<keyof OverviewParts> = new Set(['handoff', 'memory'])

/** Marks what Sillage says: an agent may show a message again, or take its title from it. */
const TAG = '<sillage-context'
const marked = (text: string, attributes = '') => `${TAG}${attributes}>\n${text}\n</sillage-context>`

/** What the person wrote of a text the agent gives back. All that Sillage adds comes last, and goose joins the blocks of a message. */
export const withoutContext = (text: string) => text.split(TAG, 1)[0]!.trim()

/** What the person wrote and attached, from the pieces the agent gives one of their messages back in. */
export function askedBlocks(pieces: Record<string, unknown>[]): ContentBlock[] {
  const blocks: ContentBlock[] = []
  let written = ''
  const write = () => {
    const text = withoutContext(written)
    written = ''
    if (text) blocks.push({ type: 'text', text })
  }
  for (const piece of pieces) {
    if (piece.type === 'text') { written += String(piece.text ?? ''); continue }
    write()
    // A file sent whole, a skill for one, goes by its address: its text is not the person's.
    const block = piece.type === 'resource' ? { type: 'text' as const, text: String(fields(piece.resource).uri) } : richContentBlock(piece)
    if (block) blocks.push(block)
  }
  write()
  return blocks
}

const digestOf = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16)

/** The same for the agents that take instructions apart from the messages. */
export const systemContext = (overview: string) => `${PREFACE}\n\n${overview}`

/** The parts `received` lacks, as a block of a message, and what the agent will have received with it; null when it has them all. */
export function dueContext(parts: OverviewParts, received: PartDigests): { block: AcpContent; received: PartDigests } | null {
  const due = PARTS.flatMap((part) => {
    const text = parts[part]
    if (text === null) return []
    const digest = digestOf(text)
    const known = SENT_ONCE.has(part) ? received[part] !== undefined : received[part] === digest
    return known ? [] : [{ part, text, digest }]
  })
  if (due.length === 0) return null
  const text = due.map((entry) => entry.text).join('\n\n')
  return {
    block: { type: 'text', text: marked(systemContext(text), ` digest="${digestOf(text)}"`) },
    received: { ...received, ...Object.fromEntries(due.map(({ part, digest }) => [part, digest])) },
  }
}

export type LibrarySkill = AgentSkillDto & { path: string }

/** The skills of Sillage's library, by the name a message picks them with. */
export function librarySkills(roots: string[]): Map<string, LibrarySkill> {
  return new Map(skillDirs(roots).flatMap((dir) => {
    const path = join(dir, 'SKILL.md')
    try {
      const { name, description } = parseSkillMarkdown(readFileSync(path, 'utf8')).data
      const skill = { name: typeof name === 'string' ? name : basename(dir), description: typeof description === 'string' ? description : '', path }
      return [[skill.name, skill] as const]
    } catch { return [] }
  }))
}

/** What a person wrote, with what they attached: what the agent did not announce goes as a link to the file. */
export function messageBlocks(
  message: { text: string; attachments: OutgoingAttachment[]; mentions: OutgoingMention[]; skills: LibrarySkill[] },
  references: string | null,
  abilities: Pick<AcpAgentAbilities, 'image' | 'embeddedContext'>,
): AcpContent[] {
  const attachments = abilities.image ? message.attachments : message.attachments.map((file) => ({ ...file, inlineImage: false }))
  const { promptText: files } = describeOutgoingMessage('', attachments)
  const told = [files, references].filter(Boolean).join('\n\n')
  const text = [message.text, told && marked(told)].filter(Boolean).join('\n\n')
  const { mentions, skills } = message
  return [
    ...(text ? [{ type: 'text' as const, text }] : []),
    ...promptAttachments(abilities.embeddedContext
      ? { skills: skills.map(({ path }) => path), mentions, attachments }
      : { mentions: [...skills.map(({ name, path }) => ({ relativePath: name, name, path })), ...mentions], attachments }),
  ]
}

/** Without its spaces, which an agent writes its own way. */
export const wordsOf = (text: string) => text.replaceAll(/\s+/g, '')

/**
 * Whether a title only repeats the start of a message `sent`, as kimi's does: its first 200
 * characters, context included, with a mark in place of a picture (`[image]`, which `sent` holds
 * too) or of what looks like a key (`token=[redacted]`).
 */
export function repeatsMessage(title: string, sent: Iterable<string>): boolean {
  const said = title.trim().replace(/(?:…|\.{3})$/, '')
  // Cut anywhere, inside a mark too.
  const tag = /<[\w-]*$/.exec(said)?.[0]
  if (said.includes(TAG) || (tag && TAG.startsWith(tag))) return true
  const pieces = wordsOf(said).replace(/=?(?:\[r?e?d?a?c?t?e?d?)?$/, '').split(/=?\[redacted\]/)
  return [...sent].some((words) => {
    let at = 0
    return pieces.every((piece, index) => {
      const found = words.indexOf(piece, at)
      at = found + piece.length
      return index === 0 ? found === 0 : found >= 0
    })
  })
}
