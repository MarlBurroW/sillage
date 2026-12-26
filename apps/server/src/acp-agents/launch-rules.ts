import { existsSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { isSensitiveName, isSensitiveValue, isSensitiveVariable, referencedSecrets, type AcpAgentDto, type AcpLaunch } from '@sillage/protocol'
import { resolveBinary } from '../agents/cli-binary.js'
import { launchOf } from '../agents/launch.js'
import { badRequest } from '../errors.js'

/** Nothing, a number or the path of a file: no secret, whatever the name says (`KEY_FILE`, `AUTH_PORT`). */
const isHarmless = (value: string) => /^-?[\d.]*$/.test(value) || (isAbsolute(value) && existsSync(value))

/** A credential may follow any sign: `Authorization: Bearer …`, `{"key":"sk-…"}`. */
const holdsCredential = (arg: string) => [...arg.matchAll(/(?<![a-z\d])\S/gi)].some(({ index }) => isSensitiveValue(arg.slice(index)))

/**
 * Whether an option names a credential. Its last word says so: qwen-code's `--auth-type` gives the
 * kind of one, and no environment variable could stand for it.
 */
function isSensitiveOption(option: string): boolean {
  const words = option.split(/[-._]/)
  return isSensitiveName(words.join('_')) && isSensitiveName(words.at(-1)!)
}

/** `--api-key x`, `--api-key=x`, `--env=API_KEY=x`, a known credential anywhere, or a reference, which would be resolved here. */
function holdsSecret(args: readonly string[]): boolean {
  return args.some((arg, index) => {
    if (referencedSecrets(arg).length > 0 || holdsCredential(arg)) return true
    const [, dashes, name, given] = /^(-*)([\w.-]+)(?:=(.*))?$/s.exec(arg) ?? []
    if (!name) return false
    if (!isSensitiveOption(name)) return given !== undefined && holdsSecret([given])
    const next = args[index + 1]
    const value = given ?? (dashes && !next?.startsWith('-') ? next : undefined)
    return value !== undefined && !isHarmless(value)
  })
}

/**
 * Refuses a definition that shows a secret or that Windows could not start. Every process of the
 * machine can read the arguments, and administrators read the whole definition back.
 */
export function assertLaunch(launch: AcpLaunch, source: AcpAgentDto['source']): void {
  // Its schema accepts none, for a registry agent, whose installation knows the program.
  if (source === 'command' && !launch.command) throw badRequest('validation_failed', 'launch.command: Required', { detail: 'launch.command: Required' })
  // The command may be a whole command line, pasted there: it is read as one text, then word by word.
  if ([[launch.command, ...launch.command.split(/\s+/)], launch.args, launch.signInArgs ?? []].some(holdsSecret)) {
    throw badRequest('agent_secret_in_args', 'An argument looks like a secret, and every program on the machine can read arguments. Put it in the environment variables.')
  }
  for (const [name, value] of Object.entries(launch.env)) {
    if (referencedSecrets(value).length > 0 || !isSensitiveVariable(name, value) || isHarmless(value)) continue
    throw badRequest('agent_secret_in_clear', '{name} looks like a secret. Save its value as a secret instead of writing it here.', { name })
  }
  const program = resolveBinary(launch.command, undefined, { ...process.env, ...launch.env })
  if (!program) return
  try {
    launchOf(program)
  } catch {
    throw badRequest('agent_command_unsupported', 'On Windows, Sillage starts the .cmd files npm writes, and no other script. Give the program itself.')
  }
}
