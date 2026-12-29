/**
 * The phone layout: a narrow screen, or a phone held sideways, which is wide enough for the desktop
 * layout but far too low for it. Its width is bounded too: above its keyboard, a tablet held
 * sideways is just as low. The `phone:` and `roomy:` variants of index.css are the same line in CSS,
 * where `max-md:` and `md:` only see the width.
 *
 * In a file of its own: `dates.ts` reads it, and the server's tests load that one without a page.
 */
export const PHONE_LAYOUT = '(max-width: 47.99rem), ((max-width: 63.99rem) and (max-height: 30rem) and (pointer: coarse))'
