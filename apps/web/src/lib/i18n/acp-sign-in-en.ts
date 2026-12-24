import type { AcpSignInErrorCode } from '@sillage/protocol'

/** Signing an added agent in from Sillage. */
export const acpSignInEn = {
  'error.agent_sign_in_running': 'A sign-in is already running for this agent. Finish it or cancel it first.',
  'error.sign_in_callback_invalid': 'This address does not belong to this sign-in. Paste the whole address your browser ended on.',
} satisfies Record<`error.${AcpSignInErrorCode}`, string>
