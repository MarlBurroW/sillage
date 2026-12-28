import { app } from 'electron'

/**
 * The main process's few messages stay outside the web application's catalog
 * (`apps/web/src/lib/i18n`): they appear precisely when the server serving that
 * interface and catalog is not responding.
 */
const MESSAGES = {
  en: {
    fileUnavailable: 'Could not open this location. Check that it still exists and is accessible.',
    diagnostics: 'Export Sillage diagnostics…',
    diagnosticsFailed: 'The diagnostic report could not be saved.',
    startFailed: 'Sillage could not start',
    startFailedReinstall: 'If this follows an update, reinstall Sillage from the downloaded package: it replaces this copy and keeps your data.',
    serverExited: 'The server stopped while starting ({detail}).',
    serverSilent: 'The server did not answer within {detail}.',
    starting: 'Starting…',
    stopped: 'The Sillage server stopped unexpectedly.',
    stoppedDetail: 'Exit code {code}. The log is in {log}.',
    stillRunning: 'programs started by Sillage are still running ({processes}). Close them, then try again.',
    seeLog: 'The log is in {log}.',
    download: 'Download Sillage',
    retry: 'Try again',
    restart: 'Restart',
    quit: 'Quit',
  },
  fr: {
    fileUnavailable: 'Impossible d’ouvrir cet emplacement. Vérifie qu’il existe encore et qu’il est accessible.',
    diagnostics: "Exporter le diagnostic Sillage…",
    diagnosticsFailed: "Le rapport de diagnostic n’a pas pu être enregistré.",
    startFailed: "Sillage n'a pas pu démarrer",
    startFailedReinstall: "Si cela suit une mise à jour, réinstalle Sillage depuis le paquet téléchargé : il remplace cette copie et conserve tes données.",
    serverExited: "Le serveur s'est arrêté pendant son démarrage ({detail}).",
    serverSilent: "Le serveur n'a pas répondu en {detail}.",
    starting: 'Démarrage…',
    stopped: "Le serveur de Sillage s'est arrêté de façon inattendue.",
    stoppedDetail: 'Code de sortie {code}. Le journal est dans {log}.',
    stillRunning: 'des programmes lancés par Sillage tournent encore ({processes}). Ferme-les, puis réessaie.',
    seeLog: 'Le journal est dans {log}.',
    download: 'Télécharger Sillage',
    retry: 'Réessayer',
    restart: 'Relancer',
    quit: 'Quitter',
  },
} as const

export function text(key: keyof (typeof MESSAGES)['en'], values: Record<string, string> = {}): string {
  const messages = app.getLocale().toLowerCase().startsWith('fr') ? MESSAGES.fr : MESSAGES.en
  return messages[key].replace(/\{(\w+)\}/g, (_, name: string) => values[name] ?? '')
}
