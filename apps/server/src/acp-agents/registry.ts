import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { acpLaunchSchema, agentMarkSchema, type AcpAgentKey, type AcpRegistryDto, type BuiltinAgent } from '@sillage/protocol'
import { z } from 'zod'
import { resolveBinary } from '../agents/cli-binary.js'
import { DomainError, notFound } from '../errors.js'
import { subsystemLogger } from '../logging/logger.js'
import { logoMark } from './marks.js'

/** The official registry, and the folder its logos are in. */
const REGISTRY = 'https://cdn.agentclientprotocol.com/registry/v1/latest/'
const MAX_REGISTRY_BYTES = 1024 * 1024
const MAX_ENTRIES = 1_000
const MAX_LOGO_BYTES = 256 * 1024
/** For the file and all its logos: an administrator is waiting for the page. */
const TIMEOUT_MS = 15_000
const LOGOS_AT_ONCE = 6
/** Opening the page twice in an hour asks the registry once. */
export const REGISTRY_MAX_AGE_MS = 60 * 60 * 1000

/** As it is requested: a page then shows the host and the path without a character that passes for another. */
const addressSchema = z.string().refine((value) => URL.canParse(value) && new URL(value).protocol === 'https:').transform((value) => new URL(value).href)
/**
 * A few words shown beside what Sillage says: one line, no character nobody sees, and an end. Some of those are
 * letters and symbols: the Hangul filler U+3164, the empty Braille cell U+2800.
 */
const wordsSchema = (max: number) => z.string().transform((text) => text.replaceAll(/[\p{C}\p{Z}\p{Default_Ignorable_Code_Point}\u2800]+/gu, ' ').trim().slice(0, max))
/** Held to the rules of a command somebody typed: Node starts nothing with a null character in one of them. */
const { command, args, env } = acpLaunchSchema.shape
const packageSchema = z.object({ package: z.string(), args, env })

/** An exact one: `latest` or `1.x` would install what the page did not say, and npm takes `1.0.0-a.tgz` for a file. */
const VERSION = /^(?!.*\.(?:tgz|tar|tar\.gz)$)\d+\.\d+\.\d+(?:-[\da-z-]+(?:\.[\da-z-]+)*)?(?:\+[\da-z-]+(?:\.[\da-z-]+)*)?$/i
// A name starts with a letter or a digit, or npm and uv would read an option.
const NPM_PACKAGE = /^(?:@[a-z\d][\w.-]*\/)?[a-z\d][\w.-]*@(.+)$/i
const PYTHON_PACKAGE = /^[a-z\d][\w.-]*(?:==|@)(.+)$/i

const entrySchema = z.object({
  id: z.string().regex(/^[a-z\d][a-z\d-]{0,63}$/),
  /** Becomes the agent's name, within the limit of a typed one. A character nobody sees could make it another's. */
  name: z.string().trim().min(1).max(60).regex(/^[^\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]*$/u),
  version: z.string().max(64).regex(VERSION),
  description: wordsSchema(500).default(''),
  authors: z.array(wordsSchema(100)).transform((authors) => authors.filter(Boolean).slice(0, 10)).default([]),
  license: wordsSchema(100).nullable().default(null),
  website: addressSchema.nullable().default(null),
  repository: addressSchema.nullable().default(null),
  icon: addressSchema.nullable().default(null),
  /** In the stored copy only: what `icon` drew for that version. */
  logo: z.object({ version: z.string(), mark: agentMarkSchema }).nullable().catch(null),
  distribution: z.object({
    /** By system, `linux-x86_64-musl`. */
    binary: z.record(z.object({
      archive: addressSchema,
      cmd: command.refine((cmd) => cmd !== ''),
      args,
      env,
      sha256: z.string().toLowerCase().regex(/^[\da-f]{64}$/).optional(),
    })).default({}),
    npx: packageSchema.optional(),
    uvx: packageSchema.optional(),
  }),
}).refine(({ version, distribution: { npx, uvx } }) =>
  (!npx || NPM_PACKAGE.exec(npx.package)?.[1] === version) && (!uvx || PYTHON_PACKAGE.exec(uvx.package)?.[1] === version))
export type RegistryEntry = z.infer<typeof entrySchema>

/** The registry's file; the stored copy adds its date, and logos to its entries. */
const registrySchema = z.object({ agents: z.array(z.unknown()).max(MAX_ENTRIES), fetchedAt: z.number().default(0) })

interface RegistryCopy { fetchedAt: number; entries: RegistryEntry[] }

/** Leaves out, alone, each entry that does not validate or takes the ID of another: a third party wrote them all. */
function parseRegistry(text: string): RegistryCopy {
  const { agents, fetchedAt } = registrySchema.parse(JSON.parse(text))
  const entries = new Map<string, RegistryEntry>()
  for (const agent of agents) {
    const { data } = entrySchema.safeParse(agent)
    if (data && !entries.has(data.id)) entries.set(data.id, data)
  }
  if (entries.size === 0) throw new Error('The registry has no entry this version can read.')
  return { fetchedAt, entries: [...entries.values()] }
}

/** The request says nothing of this server. It follows no redirection, which could leave HTTPS. */
async function download(address: string, maxBytes: number, signal: AbortSignal): Promise<string> {
  const response = await fetch(address, { headers: { 'user-agent': 'acp-client' }, redirect: 'error', signal })
  if (!response.ok || !response.body) throw new Error(`${address} answered HTTP ${response.status}.`)
  const chunks: Uint8Array[] = []
  let bytes = 0
  for await (const chunk of response.body) {
    bytes += chunk.byteLength
    if (bytes > maxBytes) throw new Error(`${address} is larger than ${maxBytes} bytes.`)
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

/** Neither an answer of the registry nor a stored copy. */
export const registryUnavailable = () =>
  new DomainError('agent_registry_unavailable', 'The agent registry cannot be reached. Check the server\'s connection, then try again.', { status: 502 })

/** The official ACP registry (docs/ACP-AGENTS.md), asked when somebody needs it and kept on disk for when it does not answer. */
export class AcpRegistry {
  private readonly file: string
  private copy: RegistryCopy | null = null
  private inflight: Promise<boolean> | null = null

  constructor(private readonly root: string) {
    this.file = join(root, 'registry.json')
  }

  /**
   * The registry, asked again once its copy is `maxAge` milliseconds old. `stale` says that it did
   * not answer and that this is the last copy; null, that there is none.
   */
  async read(maxAge: number): Promise<RegistryCopy & { stale: boolean } | null> {
    this.copy ??= this.stored()
    // A date to come is one of a clock set back since.
    const current = this.copy !== null && Math.abs(Date.now() - this.copy.fetchedAt) < maxAge
    const answered = current || await (this.inflight ??= this.update().finally(() => { this.inflight = null }))
    return this.copy && { ...this.copy, stale: !answered }
  }

  /** The entry an administrator chose. In another version than the one they were shown, it is not what they chose. */
  async entry(id: string, version?: string): Promise<RegistryEntry> {
    const copy = await this.read(REGISTRY_MAX_AGE_MS)
    if (!copy) throw registryUnavailable()
    const entry = copy.entries.find((entry) => entry.id === id && (version === undefined || entry.version === version))
    if (!entry) throw notFound('agent_registry_entry_unknown', 'This agent, or this version of it, is no longer in the registry.')
    return entry
  }

  /** The version the last copy lists, without asking anybody. */
  versionOf(id: string): string | null {
    this.copy ??= this.stored()
    return this.copy?.entries.find((entry) => entry.id === id)?.version ?? null
  }

  /** The copy of the previous process; none when a hand or another version wrote it otherwise. */
  private stored(): RegistryCopy | null {
    try {
      return parseRegistry(readFileSync(this.file, 'utf8'))
    } catch {
      return null
    }
  }

  /** Whether it answered. */
  private async update(): Promise<boolean> {
    try {
      const signal = AbortSignal.timeout(TIMEOUT_MS)
      const { entries } = parseRegistry(await download(`${REGISTRY}registry.json`, MAX_REGISTRY_BYTES, signal))
      const waiting = entries.values()
      await Promise.all(Array.from({ length: LOGOS_AT_ONCE }, async () => {
        for (const entry of waiting) entry.logo = await this.logoOf(entry, signal)
      }))
      this.copy = { fetchedAt: Date.now(), entries }
    } catch (err) {
      subsystemLogger('acp-agents').warn({ err }, 'agent registry not read')
      return false
    }
    await this.store(this.copy).catch((err: unknown) => subsystemLogger('acp-agents').warn({ err }, 'agent registry not stored'))
    return true
  }

  /** Drawn again with each version of the agent. No logo is worth asking another site for, which would learn this server's address. */
  private async logoOf({ id, version, icon }: RegistryEntry, signal: AbortSignal): Promise<RegistryEntry['logo']> {
    if (!icon?.startsWith(REGISTRY)) return null
    const former = this.copy?.entries.find((entry) => entry.id === id)?.logo ?? null
    if (former?.version === version) return former
    return download(icon, MAX_LOGO_BYTES, signal).then((svg) => {
      const mark = logoMark(svg)
      return mark && { version, mark }
    }, () => former)
  }

  private async store({ fetchedAt, entries }: RegistryCopy): Promise<void> {
    await mkdir(this.root, { recursive: true })
    const temporary = `${this.file}.tmp`
    await writeFile(temporary, JSON.stringify({ fetchedAt, agents: entries }))
    await rename(temporary, this.file)
  }
}

/** Entries that are one of the built-in CLIs under another name, which Sillage already runs. */
export const BUILTIN_ENTRIES: ReadonlyMap<string, BuiltinAgent> = new Map([
  ['claude-acp', 'claude'], ['codex-acp', 'codex'], ['opencode', 'opencode'], ['opencode-v2', 'opencode'],
  ['grok-build', 'grok'], ['antigravity-acp', 'antigravity'], ['github-copilot-cli', 'copilot'],
])

/** What decides how an entry installs on a machine. */
export interface InstallHost {
  system: string
  uv: boolean
  bzip2: boolean
}

/** This machine as the registry names it: `linux-x86_64-musl`, `darwin-aarch64`, `windows-x86_64`. */
function systemName({ platform, arch, report }: NodeJS.Process): string {
  const cpu = arch === 'x64' ? 'x86_64' : arch === 'arm64' ? 'aarch64' : arch
  if (platform !== 'linux') return `${platform === 'win32' ? 'windows' : platform}-${cpu}`
  // Node names the glibc it runs with: none on a musl system.
  const { header } = report.getReport() as { header: { glibcVersionRuntime?: string } }
  return `linux-${cpu}${header.glibcVersionRuntime ? '' : '-musl'}`
}

/** Found once, before any connection: a report may look up the name of each. */
const SYSTEM = systemName(process)

export const installHost = (): InstallHost => ({ system: SYSTEM, uv: resolveBinary('uv') !== null, bzip2: resolveBinary('bzip2') !== null })

type RegistryEntryDto = AcpRegistryDto['entries'][number]

/** Anywhere in an address: a file may be named in its query. */
const BZIP2 = /\.(?:bz2|tbz2?)\b/i

/** How an entry installs on a machine. */
export type InstallWay = { args: string[]; env: Record<string, string> } & (
  /** The program of its system; `verified` when the registry gives its digest. */
  | { kind: 'binary'; verified: boolean; archive: string; cmd: string; sha256?: string }
  | { kind: 'npx' | 'uvx'; verified: true; package: string })

/** The first possible way wins. npm and uv verify what they download; a program has only the digest the registry gives. */
export function installOn({ system, uv, bzip2 }: InstallHost, { binary, npx, uvx }: RegistryEntry['distribution']): { way: InstallWay | null; unavailable: RegistryEntryDto['unavailable'] } {
  const program = binary[system]
  const obstacle = !program ? 'platform'
    // Only the launchers npm writes can be started, and an archive holds none.
    : /\.(?:cmd|bat)$/i.test(program.cmd) ? 'command_unsupported'
      : !bzip2 && BZIP2.test(program.archive) ? 'bzip2_missing' : null
  const by = (way: InstallWay) => ({ way, unavailable: null })
  if (!obstacle && program?.sha256) return by({ kind: 'binary', verified: true, ...program })
  if (npx) return by({ kind: 'npx', verified: true, ...npx })
  if (!obstacle && program) return by({ kind: 'binary', verified: false, ...program })
  if (uvx && uv) return by({ kind: 'uvx', verified: true, ...uvx })
  return { way: null, unavailable: uvx ? 'uv_missing' : obstacle }
}

/** What an administrator agrees to: what would be installed here, how it would start and who publishes it. */
export const fingerprintOf = ({ version, authors }: RegistryEntry, way: InstallWay): string =>
  createHash('sha256').update(JSON.stringify([version, authors, way])).digest('hex')

/** What an agent keeps of the entry it was installed from; a logo that did not come leaves the former one. */
export const describedBy = ({ description, authors, website, logo }: RegistryEntry) =>
  ({ vendor: authors.join(', ') || null, description: description || null, website, mark: logo ? JSON.stringify(logo.mark) : undefined })

/** An entry as the page shows it, with what this machine would install. */
export function registryEntryDto(entry: RegistryEntry, host: InstallHost, installed: AcpAgentKey | null): RegistryEntryDto {
  const { id, name, version, description, authors, license, website, repository, logo, distribution } = entry
  const { way, unavailable } = installOn(host, distribution)
  return {
    id, name, version, description, authors, license, website, repository, mark: logo?.mark ?? null, builtin: BUILTIN_ENTRIES.get(id) ?? null, installed,
    distribution: way && { kind: way.kind, verified: way.verified }, unavailable,
  }
}
