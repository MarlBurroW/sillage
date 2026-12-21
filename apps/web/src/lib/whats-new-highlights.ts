import type { MessageKey } from './i18n'

/**
 * Features worth a slide in the window shown after an update. Most releases have none: their notes
 * are enough. To highlight one:
 *
 * - add an entry here, with its texts in both catalogs (a title and two sentences at most);
 * - add its captures to `apps/web/public/whats-new/<version>/<id>-<light|dark>-<en|fr>.webp`, real
 *   ones (`node scripts/whats-new-shots.mjs`), never a drawing of the interface;
 * - give it an action when one place lets the reader try the feature.
 *
 * Entries older than the last few releases can go, images with them: an account that skipped that
 * far still gets the notes.
 */
export interface Highlight {
  id: string
  /** Release that brings it, `X.Y.Z`. */
  version: string
  title: MessageKey
  body: MessageKey
  /** Describes the capture for screen readers. */
  alt: MessageKey
  action?: { label: MessageKey; to: string }
}

export const HIGHLIGHTS: readonly Highlight[] = [
  {
    id: 'pull-requests',
    version: '0.63.0',
    title: 'whatsNew.highlight.pullRequests.title',
    body: 'whatsNew.highlight.pullRequests.body',
    alt: 'whatsNew.highlight.pullRequests.alt',
    // Watches start on their own once the account has a GitHub token: that is the one step.
    action: { label: 'whatsNew.highlight.pullRequests.action', to: '/settings/git' },
  },
  {
    id: 'welcome-conversation',
    version: '0.62.0',
    title: 'whatsNew.highlight.welcomeConversation.title',
    body: 'whatsNew.highlight.welcomeConversation.body',
    alt: 'whatsNew.highlight.welcomeConversation.alt',
    action: { label: 'whatsNew.highlight.welcomeConversation.action', to: '/settings/a-propos' },
  },
  {
    id: 'automations',
    version: '0.62.0',
    title: 'whatsNew.highlight.automations.title',
    body: 'whatsNew.highlight.automations.body',
    alt: 'whatsNew.highlight.automations.alt',
    action: { label: 'whatsNew.highlight.automations.action', to: '/automations' },
  },
  {
    id: 'side-question',
    version: '0.62.0',
    title: 'whatsNew.highlight.sideQuestion.title',
    body: 'whatsNew.highlight.sideQuestion.body',
    alt: 'whatsNew.highlight.sideQuestion.alt',
  },
  {
    id: 'custom-rail',
    version: '0.62.0',
    title: 'whatsNew.highlight.customRail.title',
    body: 'whatsNew.highlight.customRail.body',
    alt: 'whatsNew.highlight.customRail.alt',
  },
]

/**
 * Captures to try in order: the reader's theme and language, then the other language, then the
 * other theme. A slide whose captures all fail shows its text alone.
 */
export function highlightImages(highlight: Highlight, theme: 'light' | 'dark', language: string): string[] {
  const other = theme === 'light' ? 'dark' : 'light'
  const languages = language === 'en' ? ['en', 'fr'] : [language, 'en']
  const names = [...languages.map((lang) => `${theme}-${lang}`), ...languages.map((lang) => `${other}-${lang}`)]
  return names.map((name) => `/whats-new/${highlight.version}/${highlight.id}-${name}.webp`)
}
