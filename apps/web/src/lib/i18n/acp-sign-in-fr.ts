import type { acpSignInEn } from './acp-sign-in-en'

export const acpSignInFr: Record<keyof typeof acpSignInEn, string> = {
  'error.agent_sign_in_running': 'Une connexion est déjà en cours pour cet agent. Termine-la ou annule-la d’abord.',
  'error.sign_in_callback_invalid': 'Cette adresse ne correspond pas à cette connexion. Colle l’adresse complète sur laquelle ton navigateur s’est arrêté.',
}
