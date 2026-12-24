import type { acpErrorsEn } from './acp-errors-en'

export const acpErrorsFr: Record<keyof typeof acpErrorsEn, string> = {
  'error.agent_not_found': 'Cet agent n’existe pas sur ce serveur.',
  'error.agent_removed': '{agent} a été retiré de ce serveur. Continue avec un autre agent, ou demande à un administrateur de le remettre.',
  'error.agent_disabled': '{agent} est désactivé sur ce serveur.',
  'error.agent_not_installed': '{agent} n’est pas installé sur ce serveur.',
  'error.agent_secret_missing': 'Il manque un réglage à {agent}. Demande à un administrateur.',
  'error.agent_builtin_only': '{agent} ne peut pas servir ici : Sillage ne peut pas garantir qu’il ne fait que lire.',
  'error.agent_sessions_unsupported': '{agent} ne sait pas lister et rouvrir les sessions commencées hors de Sillage.',
  'error.acp_sign_in_required': '{agent} n’est pas connecté. Demande à un administrateur.',
  'error.acp_protocol_unsupported': '{agent} parle une version du protocole que Sillage ne prend pas en charge.',
  'error.acp_start_failed': '{agent} n’a pas pu démarrer. Réessaie, ou demande à un administrateur.',
  'error.acp_turn_failed': '{agent} n’a pas pu répondre : {message}',
  'acp.notice.optionKept': '{agent} a gardé {kept} ; il n’est pas passé à {requested}',
  'acp.notice.optionKeptReason': '{agent} a gardé {kept} ; il n’est pas passé à {requested} : {reason}',
  'acp.notice.mcpNotStarted': '{agent} n’a pas accepté ces serveurs MCP, laissés hors de cette session : {servers}',
  'acp.notice.toolsNotSeen': '{agent} n’a pas démarré les outils de Sillage : il ne peut pas s’en servir ici',
  'acp.notice.sessionNotReopened': '{agent} n’a pas pu rouvrir sa session : une nouvelle est partie d’une copie de la conversation',
}
