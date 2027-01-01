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
    id: 'machines',
    version: '0.65.0',
    title: 'whatsNew.highlight.machines.title',
    body: 'whatsNew.highlight.machines.body',
    alt: 'whatsNew.highlight.machines.alt',
    action: { label: 'whatsNew.highlight.machines.action', to: '/settings/machines' },
  },
  {
    id: 'oauth',
    version: '0.65.0',
    title: 'whatsNew.highlight.oauth.title',
    body: 'whatsNew.highlight.oauth.body',
    alt: 'whatsNew.highlight.oauth.alt',
  },
  {
    id: 'goal',
    version: '0.65.0',
    title: 'whatsNew.highlight.goal.title',
    body: 'whatsNew.highlight.goal.body',
    alt: 'whatsNew.highlight.goal.alt',
  },
  {
    id: 'phone',
    version: '0.64.0',
    title: 'whatsNew.highlight.phone.title',
    body: 'whatsNew.highlight.phone.body',
    alt: 'whatsNew.highlight.phone.alt',
  },
  {
    id: 'desktop',
    version: '0.64.0',
    title: 'whatsNew.highlight.desktop.title',
    body: 'whatsNew.highlight.desktop.body',
    alt: 'whatsNew.highlight.desktop.alt',
  },
  {
    id: 'pulls',
    version: '0.64.0',
    title: 'whatsNew.highlight.pulls.title',
    body: 'whatsNew.highlight.pulls.body',
    alt: 'whatsNew.highlight.pulls.alt',
    action: { label: 'whatsNew.highlight.pulls.action', to: '/pulls' },
  },
  {
    id: 'guided',
    version: '0.64.0',
    title: 'whatsNew.highlight.guided.title',
    body: 'whatsNew.highlight.guided.body',
    alt: 'whatsNew.highlight.guided.alt',
  },
  {
    id: 'move',
    version: '0.64.0',
    title: 'whatsNew.highlight.move.title',
    body: 'whatsNew.highlight.move.body',
    alt: 'whatsNew.highlight.move.alt',
    action: { label: 'whatsNew.highlight.move.action', to: '/discussions' },
  },
  {
    id: 'acp',
    version: '0.64.0',
    title: 'whatsNew.highlight.acp.title',
    body: 'whatsNew.highlight.acp.body',
    alt: 'whatsNew.highlight.acp.alt',
  },
  {
    id: 'voice',
    version: '0.64.0',
    title: 'whatsNew.highlight.voice.title',
    body: 'whatsNew.highlight.voice.body',
    alt: 'whatsNew.highlight.voice.alt',
    action: { label: 'whatsNew.highlight.voice.action', to: '/settings/voix' },
  },
  {
    id: 'resume',
    version: '0.64.0',
    title: 'whatsNew.highlight.resume.title',
    body: 'whatsNew.highlight.resume.body',
    alt: 'whatsNew.highlight.resume.alt',
    action: { label: 'whatsNew.highlight.resume.action', to: '/wall' },
  },
  {
    id: 'memory',
    version: '0.64.0',
    title: 'whatsNew.highlight.memory.title',
    body: 'whatsNew.highlight.memory.body',
    alt: 'whatsNew.highlight.memory.alt',
  },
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
