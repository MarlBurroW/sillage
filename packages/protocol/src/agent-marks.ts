import { z } from 'zod'
import { builtinRow, type AgentKind, type BuiltinAgent } from './events.js'
import { escapeMarkup } from './markup.js'

const fillRuleSchema = z.literal('evenodd')

/** Path commands, numbers and separators only: nothing that could leave the attribute. */
const pathDataSchema = z.string().regex(/^[MmZzLlHhVvCcSsQqTtAaEe0-9 \t\r\n.,+-]+$/)

const MAX_MARK_CHARS = 64 * 1024

/**
 * An agent's mark as plain data, so the app draws it in React and the shared pages and slides print
 * it as SVG without a second copy. An added agent's comes from a third party and is printed on
 * public pages, so it is checked when it is stored and again when it is read.
 */
export const agentMarkSchema = z.object({
  viewBox: z.string().regex(/^-?\d+(?:\.\d+)?(?: -?\d+(?:\.\d+)?){3}$/),
  /** Brand colour; null inherits the surrounding text, for vendors without a solid brand colour. */
  color: z.string().regex(/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i).nullable(),
  fillRule: fillRuleSchema.optional(),
  paths: z.array(z.object({
    d: pathDataSchema,
    opacity: z.number().min(0).max(1).optional(),
    /** Drawn as a line of this width instead of a filled shape. */
    strokeWidth: z.number().positive().finite().optional(),
    fillRule: fillRuleSchema.optional(),
  })).min(1).max(200),
}).refine((mark) => JSON.stringify(mark).length <= MAX_MARK_CHARS, { message: 'This mark is too large.' })
export type AgentMark = z.infer<typeof agentMarkSchema>

/**
 * The CLIs' marks. Sources and licences are noted where the marks are drawn (`AgentIcon.tsx`):
 * Claude from Simple Icons (CC0 1.0), OpenAI and Grok from @lobehub/icons-static-svg (MIT), opencode
 * redrawn, Antigravity from its ACP registry icon, GitHub Copilot from material-icon-theme (MIT).
 * Nominative use only: Sillage is affiliated with none of these vendors.
 */
export const AGENT_MARKS: Record<BuiltinAgent, AgentMark> = {
  claude: { viewBox: '0 0 24 24', color: '#D97757', paths: [{ d: "m4.7144 15.9555 4.7174-2.6471.079-.2307-.079-.1275h-.2307l-.7893-.0486-2.6956-.0729-2.3375-.0971-2.2646-.1214-.5707-.1215-.5343-.7042.0546-.3522.4797-.3218.686.0608 1.5179.1032 2.2767.1578 1.6514.0972 2.4468.255h.3886l.0546-.1579-.1336-.0971-.1032-.0972L6.973 9.8356l-2.55-1.6879-1.3356-.9714-.7225-.4918-.3643-.4614-.1578-1.0078.6557-.7225.8803.0607.2246.0607.8925.686 1.9064 1.4754 2.4893 1.8336.3643.3035.1457-.1032.0182-.0728-.164-.2733-1.3539-2.4467-1.445-2.4893-.6435-1.032-.17-.6194c-.0607-.255-.1032-.4674-.1032-.7285L6.287.1335 6.6997 0l.9957.1336.419.3642.6192 1.4147 1.0018 2.2282 1.5543 3.0296.4553.8985.2429.8318.091.255h.1579v-.1457l.1275-1.706.2368-2.0947.2307-2.6957.0789-.7589.3764-.9107.7468-.4918.5828.2793.4797.686-.0668.4433-.2853 1.8517-.5586 2.9021-.3643 1.9429h.2125l.2429-.2429.9835-1.3053 1.6514-2.0643.7286-.8196.85-.9046.5464-.4311h1.0321l.759 1.1293-.34 1.1657-1.0625 1.3478-.8804 1.1414-1.2628 1.7-.7893 1.36.0729.1093.1882-.0183 2.8535-.607 1.5421-.2794 1.8396-.3157.8318.3886.091.3946-.3278.8075-1.967.4857-2.3072.4614-3.4364.8136-.0425.0304.0486.0607 1.5482.1457.6618.0364h1.621l3.0175.2247.7892.522.4736.6376-.079.4857-1.2142.6193-1.6393-.3886-3.825-.9107-1.3113-.3279h-.1822v.1093l1.0929 1.0686 2.0035 1.8092 2.5075 2.3314.1275.5768-.3218.4554-.34-.0486-2.2039-1.6575-.85-.7468-1.9246-1.621h-.1275v.17l.4432.6496 2.3436 3.5214.1214 1.0807-.17.3521-.6071.2125-.6679-.1214-1.3721-1.9246L14.38 17.959l-1.1414-1.9428-.1397.079-.674 7.2552-.3156.3703-.7286.2793-.6071-.4614-.3218-.7468.3218-1.4753.3886-1.9246.3157-1.53.2853-1.9004.17-.6314-.0121-.0425-.1397.0182-1.4328 1.9672-2.1796 2.9446-1.7243 1.8456-.4128.164-.7164-.3704.0667-.6618.4008-.5889 2.386-3.0357 1.4389-1.882.929-1.0868-.0062-.1579h-.0546l-6.3385 4.1164-1.1293.1457-.4857-.4554.0608-.7467.2307-.2429 1.9064-1.3114Z" }] },
  codex: { viewBox: '0 0 24 24', color: null, fillRule: 'evenodd', paths: [{ d: "M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z" }] },
  opencode: { viewBox: '0 0 24 24', color: null, fillRule: 'evenodd', paths: [{ d: "M4 1h16v22H4V1zm4 4v14h8V5H8z" }, { d: "M8 10h8v9H8z", opacity: 0.3 }] },
  grok: { viewBox: '0 0 24 24', color: null, fillRule: 'evenodd', paths: [{ d: "M9.27 15.29l7.978-5.897c.391-.29.95-.177 1.137.272.98 2.369.542 5.215-1.41 7.169-1.951 1.954-4.667 2.382-7.149 1.406l-2.711 1.257c3.889 2.661 8.611 2.003 11.562-.953 2.341-2.344 3.066-5.539 2.388-8.42l.006.007c-.983-4.232.242-5.924 2.75-9.383.06-.082.12-.164.179-.248l-3.301 3.305v-.01L9.267 15.292M7.623 16.723c-2.792-2.67-2.31-6.801.071-9.184 1.761-1.763 4.647-2.483 7.166-1.425l2.705-1.25a7.808 7.808 0 00-1.829-1A8.975 8.975 0 005.984 5.83c-2.533 2.536-3.33 6.436-1.962 9.764 1.022 2.487-.653 4.246-2.34 6.022-.599.63-1.199 1.259-1.682 1.925l7.62-6.815" }] },
  antigravity: { viewBox: '0 0 16 16', color: null, paths: [{ d: "M14.1452 14.6818C14.9937 15.3182 16.2664 14.894 15.0997 13.7273C11.5998 10.3333 12.3421 1 7.99366 1C3.64518 1 4.3876 10.3333 0.887603 13.7273C-0.385123 15 0.993664 15.3182 1.84215 14.6818C5.13002 12.4545 4.9179 8.5303 7.99366 8.5303C11.0694 8.5303 10.8573 12.4545 14.1452 14.6818Z" }] },
  copilot: { viewBox: '0 0 16 16', color: null, paths: [{ d: "M7.998 14C4.006 14 1.11 11.457 1 10.728v-1.7c.074-.549.592-1.472 1.39-1.803l.031-.19a4 4 0 0 1 .11-.534c-.176-.444-.222-.946-.222-1.446 0-.759.112-1.544.606-2.168.507-.64 1.308-.98 2.384-1.1 1.055-.117 1.98.03 2.576.667q.066.07.121.144a2 2 0 0 1 .126-.144c.596-.638 1.52-.784 2.576-.667 1.076.12 1.877.46 2.383 1.1.495.624.607 1.41.607 2.168 0 .5-.047 1.002-.223 1.446.058.199.086.374.11.534l.033.19c.808.336 1.332 1.284 1.392 1.829v1.634C15 11.356 12.068 14 7.998 14m0-1.296c1.995 0 4.011-.969 4.377-1.25V7.738l-.02-.1c-.429.182-.94.253-1.511.253-1.003 0-1.802-.285-2.371-.865A2.82 2.812 0 0 1 8 6.38a2.835 2.828 0 0 1-.476.648c-.569.58-1.368.865-2.371.865-.57 0-1.082-.07-1.511-.254l-.02.101v3.714c.366.282 2.381 1.25 4.376 1.25M6.917 3.347c-.17-.18-.558-.36-1.472-.259-.892.099-1.294.353-1.499.611-.216.272-.323.689-.323 1.356 0 .693.113 1.022.27 1.197.142.158.454.33 1.262.33.746 0 1.171-.204 1.433-.47.275-.282.46-.722.54-1.356.102-.816-.033-1.218-.211-1.409m3.635-.259c-.913-.101-1.302.08-1.47.26-.179.19-.315.592-.212 1.408.08.634.265 1.074.54 1.356.262.266.687.47 1.434.47.807 0 1.12-.172 1.262-.33.156-.175.269-.504.269-1.197 0-.667-.108-1.084-.324-1.356-.204-.258-.606-.512-1.499-.61Z" }, { d: "M6.469 8.765a.656.655 0 0 1 .656.654v1.31a.656.655 0 0 1-1.313 0V9.42a.656.655 0 0 1 .657-.654Zm3.718.654v1.31a.656.655 0 0 1-1.312 0V9.42a.656.655 0 0 1 1.313 0z" }] },
}

/** A dot, as the app draws an agent without a mark. */
const NEUTRAL_MARK: AgentMark = { viewBox: '0 0 10 10', color: null, paths: [{ d: 'M5 2a3 3 0 1 0 0 6 3 3 0 0 0 0-6z', opacity: 0.4 }] }

/** The mark of any agent. */
export function agentMarkOf(agent: AgentKind): AgentMark {
  return builtinRow(AGENT_MARKS, agent) ?? NEUTRAL_MARK
}

/** What stands for an added agent whose mark nobody gave: its name tells it from another. */
export function agentInitials(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map((word) => [...word][0] ?? '').join('').toLocaleUpperCase()
}

/** Below this size, in lists and headers, two letters are a smudge: the first one stands alone. */
const TWO_LETTERS_FROM = 20

/** The initials as they are drawn at a size: the letters that stay readable, and their font size. */
export function fitInitials(initials: string, size: number): { letters: string; fontSize: number } {
  const letters = [...initials].slice(0, size < TWO_LETTERS_FROM ? 1 : 2)
  return { letters: letters.join(''), fontSize: letters.length > 1 ? 11 : 15 }
}

/** One SVG attribute, nothing when the mark leaves it out. */
function attribute(name: string, value: string | number | undefined): string {
  return value === undefined ? '' : ` ${name}="${escapeMarkup(String(value))}"`
}

/**
 * The mark as an SVG string for server-rendered pages; decorative, so hidden from assistive tech.
 * Every value is escaped: shared pages are public, and a mark must never add markup to them.
 */
export function agentMarkSvg(mark: AgentMark, size: number): string {
  const color = mark.color ?? 'currentColor'
  const paths = mark.paths.map((path) => {
    const line = path.strokeWidth === undefined
      ? ''
      : `${attribute('fill', 'none')}${attribute('stroke', color)}${attribute('stroke-width', path.strokeWidth)}`
    return `<path${attribute('d', path.d)}${attribute('opacity', path.opacity)}${attribute('fill-rule', path.fillRule)}${line}/>`
  }).join('')
  return `<svg${attribute('viewBox', mark.viewBox)}${attribute('width', size)}${attribute('height', size)}${attribute('fill', color)}${attribute('fill-rule', mark.fillRule)} aria-hidden="true">${paths}</svg>`
}

/** The initials of an agent without a mark, boxed as `AgentIcon` draws them, for the same pages. */
export function agentInitialsSvg(name: string, size: number): string {
  const { letters, fontSize } = fitInitials(agentInitials(name), size)
  return `<svg viewBox="0 0 24 24"${attribute('width', size)}${attribute('height', size)} aria-hidden="true">` +
    '<rect x="1" y="1" width="22" height="22" rx="5" fill="none" stroke="currentColor" stroke-width="1.5"/>' +
    `<text x="12" y="12" dy="0.36em" text-anchor="middle"${attribute('font-size', fontSize)} font-weight="600" fill="currentColor">${escapeMarkup(letters)}</text></svg>`
}
