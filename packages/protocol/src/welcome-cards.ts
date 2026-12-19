/**
 * What a welcome conversation's card sets, in the order the agent's plan follows (`welcome.ts`).
 * `profile` is posted by Sillage itself when the conversation opens, before any agent runs. A leaf
 * module: the journal's event schemas, the account settings and the feature switches need these
 * lists, and `welcome.ts` needs them.
 */
export const WELCOME_CARDS = ['profile', 'appearance', 'work', 'features', 'projects', 'instructions', 'address', 'remote', 'recap'] as const

/** The three answers to the profile card: how the agent should talk, and who chooses settings. */
export const WELCOME_PROFILES = ['developer', 'technical', 'nonTechnical'] as const
export type WelcomeProfile = (typeof WELCOME_PROFILES)[number]
