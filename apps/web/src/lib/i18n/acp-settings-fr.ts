import type { acpSettingsEn } from './acp-settings-en'

export const acpSettingsFr: Record<keyof typeof acpSettingsEn, string> = {
  'error.agent_busy': '{agent} est utilisé (tours en cours : {turns}). Attends qu’il ait fini, puis réessaie.',
  'error.agent_restorable': '{agent} a été retiré de ce serveur. Restaure-le au lieu de l’ajouter à nouveau, pour que ses conversations se rouvrent aussi.',
  'error.agent_secret_exists': 'Un secret porte déjà ce nom : {names}. Remplace-le, ou choisis un autre nom.',
  'error.agent_command_unsupported': 'Sous Windows, Sillage démarre les fichiers .cmd écrits par npm, et aucun autre script. Indique le programme lui-même.',
  'error.agent_secret_in_clear': '{name} ressemble à un secret. Enregistre sa valeur comme secret au lieu de l’écrire ici.',
  'error.agent_secret_in_args': 'Un argument ressemble à un secret, et tous les programmes de la machine peuvent lire les arguments. Mets-le dans les variables d’environnement.',
  'acp.option.agentChoice': 'Choix de l’agent',
  'acp.option.agentChoiceNow': 'Choix de l’agent : {value}',
  'acp.option.on': 'Activé',
  'acp.option.off': 'Désactivé',
}
