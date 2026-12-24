import type { BuiltinAgent } from '@sillage/protocol'

/**
 * Where each CLI keeps the machine's sign-in, relative to HOME, when its own variable
 * (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `XDG_DATA_HOME`, `GROK_HOME`, `COPILOT_HOME`, `GEMINI_HOME`)
 * is unset. Most keep their sessions there too, so a container that leaves one of these in its own
 * layer loses the sign-in, and the sessions it could resume, at every image update or pod move.
 * The image creates each directory and the compose and Helm examples mount it:
 * `deploy-mounts.test.ts` holds them to this table, so a new CLI fails it until it is mounted.
 * Antigravity's Go CLI (1.5.29 and later) ignores `GEMINI_HOME` but still writes under
 * `~/.gemini`, so the directory survives that migration (card 268).
 */
export const CLI_HOME_DIRS = {
  claude: '.claude',
  codex: '.codex',
  opencode: '.local/share/opencode',
  grok: '.grok',
  copilot: '.copilot',
  antigravity: '.gemini',
} as const satisfies Record<BuiltinAgent, string>
