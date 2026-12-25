import nodePath from 'node:path'
import { isSensitiveValue, isSensitiveVariable, referencedSecrets } from '@sillage/protocol'
import type { AcpResolvedLaunch } from '../../../acp-agents/service.js'
import { resolveBinary } from '../../cli-binary.js'
import { REDACTED } from './redact.js'

/**
 * Why an added agent could not be launched, for administrators: the message names a path or a
 * secret. A member reads the sentence of the code (`AgentStartError`).
 */
export class AcpLaunchError extends Error {
  constructor(readonly code: 'agent_not_installed' | 'agent_secret_missing' | 'acp_start_failed', message: string) {
    super(message)
    this.name = 'AcpLaunchError'
  }
}

export interface AcpEnvironment {
  env: NodeJS.ProcessEnv
  /** The credentials in it, for `redactor`. */
  hidden: Map<string, string>
}

/**
 * Names of the server's variables an added agent does not get: what looks like a secret and was not
 * chosen. A key set for one CLI must not let another program spend on it.
 */
export function withheldEnv(passEnv: readonly string[], server: NodeJS.ProcessEnv = process.env): string[] {
  return Object.entries(server)
    .filter(([name, value]) => value !== undefined && isSensitiveVariable(name, value) && !passEnv.includes(name))
    .map(([name]) => name).sort()
}

/**
 * What an added agent keeps of the server's environment. Its installer gets this and nothing else:
 * an install script is third-party code too.
 */
export function inheritedEnv(passEnv: readonly string[], server: NodeJS.ProcessEnv = process.env): AcpEnvironment {
  const withheld = new Set(withheldEnv(passEnv, server))
  // `NODE_ENV` as in `agentProcessEnv`: the server's mode is not the project's.
  const env = Object.fromEntries(Object.entries(server).filter(([name]) => name !== 'NODE_ENV' && !withheld.has(name)))
  return { env, hidden: credentialsOf(env) }
}

/** By value too: a proxy's address is passed, or typed, with its password. */
function credentialsOf(env: NodeJS.ProcessEnv): Map<string, string> {
  return new Map(Object.entries(env).flatMap(([name, value = '']) => isSensitiveVariable(name, value) || isSensitiveValue(value) ? [[value, REDACTED] as const] : []))
}

/**
 * The environment of a check, a sign-in or, with `session`, a conversation: the server's, then what
 * the registry sets, then the administrator, then Sillage. `session` receives what is passed so
 * far, after whose `GIT_CONFIG_*` entries its own are numbered. The `GH_TOKEN` it may hold only
 * follows the agent's switch: several agents take that variable as their own sign-in.
 */
export function launchEnv(
  launch: Pick<AcpResolvedLaunch, 'registryEnv' | 'env' | 'passEnv' | 'githubToken' | 'secrets'>,
  { server, session }: { server?: NodeJS.ProcessEnv; session?: (env: NodeJS.ProcessEnv) => Record<string, string> } = {},
): AcpEnvironment {
  const { env } = inheritedEnv(launch.passEnv, server)
  Object.assign(env, launch.registryEnv)
  const named = new Map<string, string>()
  for (const [name, value] of Object.entries(launch.env)) {
    const [secret] = referencedSecrets(value)
    if (secret === undefined) {
      env[name] = value
      continue
    }
    if (!Object.hasOwn(launch.secrets, secret)) throw new AcpLaunchError('agent_secret_missing', `${name} refers to the secret ${secret}, which is not stored.`)
    env[name] = launch.secrets[secret]!
    named.set(launch.secrets[secret]!, `{{secret.${secret}}}`)
  }
  const { GH_TOKEN, ...variables } = session?.(env) ?? {}
  Object.assign(env, variables)
  if (GH_TOKEN !== undefined && launch.githubToken) env.GH_TOKEN = GH_TOKEN
  // Node refuses it too, in a message that repeats the value under an escape no redaction knows.
  const cut = Object.keys(env).find((name) => env[name]?.includes('\0'))
  if (cut) throw new AcpLaunchError('acp_start_failed', `The value of ${cut} contains a null character, which no program can be given.`)
  return { env, hidden: new Map([...credentialsOf(env), ...named]) }
}

/** Absolute path of an agent's command, on the PATH it is launched with. */
export function resolveCommand(command: string, env: NodeJS.ProcessEnv): string {
  const path = resolveBinary(command, undefined, env)
  if (path) return path
  // `Path` on Windows.
  const searched = Object.entries(env).find(([name]) => name.toUpperCase() === 'PATH')?.[1]
  throw new AcpLaunchError('agent_not_installed', nodePath.isAbsolute(command)
    ? `${command} does not exist, or cannot be executed.`
    : `${command} was not found on the PATH: ${searched ?? ''}`)
}
