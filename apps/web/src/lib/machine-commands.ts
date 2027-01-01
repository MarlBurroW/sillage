import { NATIVE_SLASH_COMMANDS, type MachineAction } from '@sillage/protocol'
import { useQuery } from '@tanstack/react-query'
import { callMachine, machineActivityKey } from './machines'

export type CommandSource = {
  linkId: string
  scope: Extract<MachineAction, { action: 'commands' }>
  compact: boolean
  skillsAsCommands: boolean
}

// Scope every list to a destination. The filter text is never sent. In a
// draft a command probe may launch the CLI, so only ask on explicit intent.
export function useMachineCommands(source: CommandSource | undefined, open: boolean) {
  const read = useQuery({
    queryKey: [...machineActivityKey(source?.linkId ?? ''), 'commands', source?.scope],
    queryFn: ({ client, signal }) => callMachine(client, source!.linkId, source!.scope, signal),
    enabled: !!source && open, retry: false, refetchOnWindowFocus: false,
    staleTime: source?.scope.sessionId ? 0 : 5 * 60_000, gcTime: 0,
  })
  const commands = source && read.data ? read.data.commands.filter(command =>
    !NATIVE_SLASH_COMMANDS.has(command.name) || source.compact) : []
  return { commands, more: read.data?.more, failed: read.isError, loading: !!source && open && read.isPending }
}
