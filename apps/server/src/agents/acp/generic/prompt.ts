import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { ContentBlock as AcpContent } from '@agentclientprotocol/sdk'
import { BUILTIN_MCP_SERVER_NAME, type AcpAgentAbilities, type AgentSkillDto } from '@sillage/protocol'
import { parseSkillMarkdown } from '../../../skill-library/frontmatter.js'
import { skillDirs } from '../../copilot/launch.js'
import { describeOutgoingMessage } from '../../outgoing.js'
import type { OutgoingAttachment, OutgoingMention, OverviewParts, PartDigests } from '../../types.js'
import { promptAttachments } from '../session-runner.js'

/** What an added agent is sent: the person's message, and what Sillage tells it of the conversation. */

/** Before all that Sillage says. Agents accept MCP servers they never start, so what follows may speak of tools they do not have. */
const PREFACE = `Context supplied by Sillage, not written by the user. It applies to the whole session.
Where it mentions the tools of the \`${BUILTIN_MCP_SERVER_NAME}\` server, it applies only if you can see them.`

const PARTS = ['handoff', 'instructions', 'memory', 'platform'] as const satisfies readonly (keyof OverviewParts)[]

/** A message stays in the context for good: these two are not sent again when they change. The agent reads later notes with `read_memory`. */
const SENT_ONCE: ReadonlySet<keyof OverviewParts> = new Set(['handoff', 'memory'])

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
    block: { type: 'text', text: `<sillage-context digest="${digestOf(text)}">\n${systemContext(text)}\n</sillage-context>` },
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
  const { promptText } = describeOutgoingMessage(message.text, attachments, references)
  const { mentions, skills } = message
  return [
    ...(promptText ? [{ type: 'text' as const, text: promptText }] : []),
    ...promptAttachments(abilities.embeddedContext
      ? { skills: skills.map(({ path }) => path), mentions, attachments }
      : { mentions: [...skills.map(({ name, path }) => ({ relativePath: name, name, path })), ...mentions], attachments }),
  ]
}
