import { existsSync } from 'node:fs'
import nodePath from 'node:path'
import type { AcpAgentKey, AcpInstalledVersion } from '@sillage/protocol'
import { CliBinary, resolveBinary, type CliDescription, type CliStatus } from '../../cli-binary.js'

/**
 * The program of an added agent. It is never run to learn its version: many agents start a session
 * on a flag they do not know, so the version is the one the agent announced. Looked up again at each
 * call, which only reads the disk: a program installed meanwhile is found at once.
 */
export class GenericAcpBinary extends CliBinary {
  constructor(
    kind: AcpAgentKey,
    label: string,
    /** Name to look up, or absolute path; empty while a registry agent is not installed. */
    command: string,
    /** Where Sillage installs these agents. */
    root: string,
    private readonly announced: {
      /** What its definition sets, whose `PATH` may be another one. */
      env: Record<string, string>
      version: string | null
      run: AcpInstalledVersion['run']
    },
  ) {
    super(kind, label, command, true, root)
  }

  /** Absolute path on the `PATH` its sessions get. */
  resolve(): string | null {
    // An empty name would be found: joined to a folder of the PATH, it is that folder.
    if (!this.configured) return null
    // Node reads this one: it needs no permission to run nor, on Windows, an extension that says it can.
    if (this.announced.run === 'node') return existsSync(this.configured) ? this.configured : null
    return resolveBinary(this.configured, undefined, { ...process.env, ...this.announced.env })
  }

  override launchPath(): string {
    return this.resolve() ?? this.configured
  }

  override async status(): Promise<CliStatus> {
    const path = this.resolve()
    if (path) return { found: true, path, version: this.announced.version }
    return { found: false, reason: nodePath.isAbsolute(this.configured) ? 'not_executable' : 'not_on_path' }
  }

  /** Read by every member: the command line is the administrator's, so neither its name nor its path. */
  override async describe(): Promise<CliDescription> {
    return { ...await super.describe(), binary: '', path: null }
  }
}
