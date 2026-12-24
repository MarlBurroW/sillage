import type { AcpSettingsErrorCode } from '@sillage/protocol'

/** Settings › Agents, for the agents an administrator adds, and what each offers in the composer. */
export const acpSettingsEn = {
  'error.agent_busy': '{agent} is in use (running turns: {turns}). Wait for it to finish, then try again.',
  'error.agent_restorable': '{agent} was removed from this server. Restore it instead of adding it again, so that its conversations open too.',
  'error.agent_secret_exists': 'A secret already has this name: {names}. Replace it, or choose another name.',
  'error.agent_command_unsupported': 'On Windows, Sillage starts the .cmd files npm writes, and no other script. Give the program itself.',
  'error.agent_secret_in_clear': '{name} looks like a secret. Save its value as a secret instead of writing it here.',
  'error.agent_secret_in_args': 'An argument looks like a secret, and every program on the machine can read arguments. Put it in the environment variables.',
  'acp.option.agentChoice': 'Agent’s choice',
  'acp.option.agentChoiceNow': 'Agent’s choice: {value}',
  'acp.option.on': 'On',
  'acp.option.off': 'Off',
} satisfies Record<`error.${AcpSettingsErrorCode}` | `acp.option.${string}`, string>
