import type { BuiltinAgent } from '@sillage/protocol'

/**
 * The order a welcome conversation offers the installed CLIs in, the first being its default: the
 * one the person last worked with, then those whose usage reading named a plan, then the rest in
 * the instance's order. A plan proves a sign-in; its absence proves nothing (an API key has none),
 * so those CLIs stay offered.
 */
export function welcomeAgentOrder(installed: readonly BuiltinAgent[], last: BuiltinAgent | null, signedIn: readonly BuiltinAgent[] = []): BuiltinAgent[] {
  const rank = (agent: BuiltinAgent) => (agent === last ? 0 : signedIn.includes(agent) ? 1 : 2)
  return [...installed].sort((a, b) => rank(a) - rank(b))
}
