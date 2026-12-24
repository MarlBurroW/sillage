import type { acpRegistryEn } from './acp-registry-en'

export const acpRegistryFr: Record<keyof typeof acpRegistryEn, string> = {
  'error.agent_registry_unavailable': 'Le registre des agents est injoignable. Vérifie la connexion du serveur, puis réessaie.',
  'error.agent_registry_entry_unknown': 'Cet agent, ou cette version, n’est plus dans le registre.',
  'error.agent_consent_required': 'Le registre ne donne aucune empreinte pour ce téléchargement : Sillage ne peut pas le vérifier. Confirme que tu l’acceptes avant d’installer.',
  'error.agent_digest_mismatch': 'Le téléchargement ne correspond pas à l’empreinte donnée par le registre. Rien n’a été installé.',
  'error.agent_digest_changed': 'Cette version se télécharge maintenant sous la forme d’un autre fichier que la dernière fois (empreinte {current}, auparavant {previous}). Rien n’a été installé.',
  'error.agent_archive_refused': 'Sillage a refusé cette archive : elle est trop volumineuse, ou elle écrit hors de son dossier. Rien n’a été installé.',
  'error.agent_disk_full': 'Pas assez de place libre sur le disque pour installer cet agent.',
  'error.agent_no_previous_version': 'Il n’y a pas de version précédente à remettre.',
}
