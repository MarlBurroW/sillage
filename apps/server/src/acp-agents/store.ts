import { and, eq, gt, isNull, or, sql } from 'drizzle-orm'
import { acpAgents, apiTokens, conversations, scheduledTasks, type AcpAgentRow, type Db } from '@sillage/db'
import {
  acpAgentKey,
  acpLaunchSchema,
  acpOptionSchema,
  agentMarkSchema,
  slashCommandSchema,
  type AcpAgentKey,
  type AcpFailure,
  type AcpHandshake,
  type AcpInstall,
  type AcpLaunch,
  type AcpRemovedAgentDto,
  type AgentMark,
} from '@sillage/protocol'
import { z } from 'zod'
import type { FailedInstall } from '../agents/cli-install.js'
import type { AcpSignInForm } from './service.js'

/** An added agent as its row says. */
export interface AcpAgent extends Omit<AcpAgentRow, 'launch' | 'install' | 'handshake' | 'failure' | 'mark'> {
  /** Null once removed, and when this version cannot read it: nothing starts then. */
  launch: AcpLaunch | null
  /** Once removed, the entry it came from and no installation. */
  install: AcpInstall | null
  /** Why the last installation did not go through, until the next one. */
  installFailure: FailedInstall | null
  handshake: AcpHandshake | null
  /** Apart from the handshake, which administrators read: these stay on the server. */
  signInForms: AcpSignInForm[]
  /**
   * The last session it was asked for, it refused for want of a sign-in. Its outcome also becomes
   * `sign_in` when it refuses a message, which some agents do after opening any session.
   */
  openingRefused: boolean
  failure: AcpFailure | null
  mark: AgentMark | null
  /** A newer version, or a hand, wrote a column otherwise than this one reads it: `failure` says which. */
  unreadable: boolean
}

type Stored<Value> = z.ZodType<Value, z.ZodTypeDef, unknown>

const installedVersionSchema = z.object({
  version: z.string(),
  distribution: z.enum(['binary', 'npx', 'uvx']),
  directory: z.string(),
  command: z.string(),
  run: z.enum(['node', 'direct']),
  nodeArgs: z.array(z.string()),
  args: z.array(z.string()),
  env: z.record(z.string()),
  sha256: z.string().nullable(),
  verified: z.boolean(),
  consent: z.object({ userId: z.string(), at: z.number() }).nullable(),
  scripts: z.object({ packages: z.array(z.string()), ran: z.boolean() }),
  leftOut: z.array(z.string()),
})

const installSchema: Stored<AcpInstall & { failure: FailedInstall | null }> = z.object({
  registryId: z.string(),
  current: installedVersionSchema.nullable(),
  previous: installedVersionSchema.nullable(),
  failure: z.object({
    status: z.literal('failed'),
    version: z.string(),
    error: z.string(),
    code: z.string().optional(),
    params: z.record(z.union([z.string(), z.number()])).optional(),
  }).nullable().default(null),
})

const handshakeSchema: Stored<AcpHandshake & Pick<AcpAgent, 'signInForms' | 'openingRefused'>> = z.object({
  revision: z.number(),
  at: z.number(),
  outcome: z.enum(['ready', 'sign_in', 'protocol', 'failed']),
  agent: z.object({ name: z.string(), title: z.string().nullable(), version: z.string() }).nullable(),
  capabilities: z.object({
    load: z.boolean(),
    resume: z.boolean(),
    list: z.boolean(),
    deleteSession: z.boolean(),
    systemPrompt: z.boolean(),
    image: z.boolean(),
    embeddedContext: z.boolean(),
    additionalDirectories: z.boolean(),
    mcpHttp: z.boolean(),
    mcpSse: z.boolean(),
    steering: z.boolean(),
  }).nullable(),
  authMethods: z.array(z.object({
    id: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    kind: z.enum(['agent', 'terminal', 'env']),
    variables: z.array(z.object({ name: z.string(), label: z.string().nullable(), secret: z.boolean(), optional: z.boolean() })),
    link: z.string().nullable(),
  })),
  options: z.array(acpOptionSchema),
  commands: z.array(slashCommandSchema),
  signInForms: z.array(z.object({
    methodId: z.string(),
    command: z.string().nullable(),
    args: z.array(z.string()),
    env: z.record(z.string()),
  })),
  openingRefused: z.boolean(),
})

const failureSchema: Stored<AcpFailure> = z.object({
  at: z.number(),
  code: z.string(),
  stage: z.enum(['command', 'start', 'initialize', 'session']),
  message: z.string(),
  stderr: z.string(),
})

/** Reads each JSON column apart: one that does not parse costs its own agent a failed state, and the others nothing. */
function readAgent(row: AcpAgentRow): AcpAgent {
  const unreadable: string[] = []
  const column = <Value>(name: 'launch' | 'install' | 'handshake' | 'failure' | 'mark', schema: Stored<Value>): Value | null => {
    const stored = row[name]
    if (stored === null) return null
    try {
      return schema.parse(JSON.parse(stored))
    } catch {
      unreadable.push(name)
      return null
    }
  }
  let handshake: AcpHandshake | null = null
  let signInForms: AcpSignInForm[] = []
  let openingRefused = false
  const answered = column('handshake', handshakeSchema)
  if (answered) ({ signInForms, openingRefused, ...handshake } = answered)
  // Emptied by the removal, not unreadable.
  const launch = row.removedAt === null ? column('launch', acpLaunchSchema) : null
  let install: AcpInstall | null = null
  let installFailure: FailedInstall | null = null
  const installed = column('install', installSchema)
  if (installed) ({ failure: installFailure, ...install } = installed)
  const mark = column('mark', agentMarkSchema)
  const failure = column('failure', failureSchema)
  return {
    ...row, launch, install, installFailure, handshake, signInForms, openingRefused, mark, unreadable: unreadable.length > 0,
    failure: failure ?? (unreadable.length === 0 ? null : {
      at: row.updatedAt, code: 'acp_start_failed', stage: 'command', message: `This version of Sillage cannot read what is stored for this agent (${unreadable.join(', ')}).`, stderr: '',
    }),
  }
}

/** The rows of `acp_agents`, kept in memory: every screen and every start reads them. */
export class AcpAgentStore {
  private readonly agents: Map<AcpAgentKey, AcpAgent>

  constructor(private readonly db: Db) {
    this.agents = new Map(db.select().from(acpAgents).all().map((row) => [row.key, readAgent(row)]))
  }

  get(key: AcpAgentKey): AcpAgent | undefined {
    return this.agents.get(key)
  }

  /** By name, removed ones included. */
  all(): AcpAgent[] {
    return [...this.agents.values()].sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key))
  }

  insert(values: typeof acpAgents.$inferInsert): AcpAgent {
    return this.keep(this.db.insert(acpAgents).values(values).returning().get())
  }

  update(key: AcpAgentKey, values: Partial<typeof acpAgents.$inferInsert>): AcpAgent {
    return this.keep(this.db.update(acpAgents).set(values).where(eq(acpAgents.key, key)).returning().get()!)
  }

  private keep(row: AcpAgentRow): AcpAgent {
    const agent = readAgent(row)
    this.agents.set(agent.key, agent)
    return agent
  }

  /**
   * `acp-<slug>`, or `-2`, `-3`… Never a key already given, nor one that a database restored without
   * its agent still names: what it holds would come alive on another program unannounced.
   */
  freeKey(slug: string): AcpAgentKey {
    for (let n = 1; ; n++) {
      const key = acpAgentKey(slug, n)
      if (this.agents.has(key)) continue
      const { conversations, tokens, schedules } = this.uses(key)
      if (conversations + tokens + schedules === 0) return key
    }
  }

  /** What names this agent and works, or would work again, with it. */
  uses(key: AcpAgentKey): Pick<AcpRemovedAgentDto, 'conversations' | 'tokens' | 'schedules'> {
    const count = { count: sql<number>`count(*)` }
    return {
      conversations: this.db.select(count).from(conversations).where(eq(conversations.agent, key)).get()!.count,
      tokens: this.db.select(count).from(apiTokens).where(and(
        isNull(apiTokens.revokedAt),
        or(isNull(apiTokens.expiresAt), gt(apiTokens.expiresAt, Date.now())),
        // Its rules are JSON, where a key only appears whole and between quotes.
        or(eq(apiTokens.agent, key), sql`instr(${apiTokens.executionPolicy}, ${JSON.stringify(key)}) > 0`),
      )).get()!.count,
      schedules: this.db.select(count).from(scheduledTasks).where(and(eq(scheduledTasks.agent, key), eq(scheduledTasks.enabled, true))).get()!.count,
    }
  }
}
