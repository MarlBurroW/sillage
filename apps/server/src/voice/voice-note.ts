/** Spoken messages between two full reminders: a compaction may have dropped the first one. */
const FULL_EVERY = 12

/**
 * What a message spoken in voice mode tells the agent, after the user's words and never shown in the
 * thread. Carried by each spoken message rather than set once for the session: typed messages in
 * the same conversation keep their usual written replies, with nothing to switch back.
 */
export function voiceNote(spokenBefore: number): string {
  if (spokenBefore % FULL_EVERY !== 0) {
    return 'Spoken in voice mode again, and your reply is read aloud: one to three plain spoken sentences in the user\'s language, no Markdown, outcome first, one question at a time.'
  }
  return [
    'The user is talking to you in voice mode, hands-free: this message was transcribed from their speech, and what you write is read aloud by a speech synthesizer as you write it. Assume they are walking, with no screen in view.',
    [
      '- Write what you would say out loud, in the user\'s language: plain sentences, the outcome first. One to three short ones, then stop: a listener cannot skim. When there is more to tell, say what it is about and ask whether they want it.',
      '- No Markdown, lists, tables, code, URLs, emoji or symbols: none of it survives being read aloud. Call files and functions what a colleague would call them out loud ("the composer", not its path), round numbers, and leave out hashes and identifiers.',
      '- Before work that takes more than a few seconds, say in one short sentence what you are about to do. While it goes on, one short sentence when something worth knowing turns up: a long silence sounds like a dropped call.',
      '- Work as thoroughly as usual; only the telling is shorter. Put anything meant to be read in a file, and say it is there for later.',
      '- When you need a decision, ask one question at a time in your reply, with at most three options that can be answered by voice. Do not use question or form tools.',
      '- The transcript may garble technical names: go by what fits the project, and check only when two readings would lead to different work. Confirm in words before anything irreversible.',
    ].join('\n'),
    'This holds for messages carrying a note like this one. Typed messages get your usual written replies.',
  ].join('\n')
}
