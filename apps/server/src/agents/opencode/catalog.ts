import type { Command } from '@sillage/opencode-bindings'
import type { SlashCommandDto } from '@sillage/protocol'

/**
 * OpenCode 1 lists in Sillage's shapes, the counterpart of `v2/catalog.ts`.
 *
 * Kept out of the 1.x runner because the catalog probe (`model-catalog.ts`) reads the same lists
 * from a disposable server and should not depend on the runner to do it. Goes with that runner
 * when 1.x support ends (docs/OPENCODE.md).
 */

/** 1.x commands; `hints` lists the arguments they expect ($1, $ARGUMENTS…). */
export function toSlashCommands(commands: Command[]): SlashCommandDto[] {
  return commands.map((command) => ({
    name: command.name,
    description: command.description ?? '',
    argumentHint: command.hints.join(' '),
    aliases: [],
  }))
}
