import {
  machineSlashCommand, usableSlashCommands, type MachineReply, type SlashCommandDto,
} from '@sillage/protocol'
import { MAX_PEER_REPLY_BYTES } from './transport.js'

// Keep suggestion metadata off the live stream. A CLI may publish hundreds of
// skills. Drop an unrepresentable name rather than insert a different command.
export function suggestions(published: SlashCommandDto[]) {
  const commands: MachineReply<'commands'>['commands'] = []
  let space = MAX_PEER_REPLY_BYTES / 2
  let more = false
  for (const command of usableSlashCommands(published)) {
    const row = machineSlashCommand.safeParse({
      name: command.name,
      description: command.description.slice(0, 2048),
      argumentHint: command.argumentHint.slice(0, 512),
      aliases: command.aliases.filter(alias => machineSlashCommand.shape.name.safeParse(alias).success).slice(0, 32),
    })
    if (!row.success) { more = true; continue }
    space -= Buffer.byteLength(JSON.stringify(row.data)) + 1
    if (commands.length === 1000 || space < 0) { more = true; break }
    commands.push(row.data)
  }
  return { commands, more }
}
