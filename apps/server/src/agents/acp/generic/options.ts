import { ACP_OPTION_NOTICE, type AcpAgentConfig, type AcpNoticeDetails, type AcpOption } from '@sillage/protocol'
import { AcpRpcError } from '../client.js'
import { fields, list, text } from '../content.js'
import { agentErrorText } from './redact.js'

/**
 * What a session lets choose, from `configOptions` or from the older `modes` and `models`, which
 * some agents (gemini) have alone and most send as well.
 */

type Fields = Record<string, unknown>
type Value = AcpOption['current']

const ROLES = new Map<unknown, AcpOption['role']>([['model', 'model'], ['thought_level', 'effort'], ['mode', 'mode']])

function choicesOf(entries: unknown, key: string, group: string | null = null): AcpOption['choices'] {
  return list(entries).flatMap((entry) => {
    if (Array.isArray(entry.options)) return choicesOf(entry.options, key, text(entry.name))
    const value = entry[key]
    return typeof value === 'string' ? [{ value, name: text(entry.name) ?? value, description: text(entry.description), group }] : []
  })
}

function configured(configOptions: unknown): AcpOption[] {
  const taken = new Set<AcpOption['role']>()
  return list(configOptions).flatMap((entry): AcpOption[] => {
    if (typeof entry.id !== 'string') return []
    const option = { id: entry.id, source: 'config' as const, name: text(entry.name) ?? entry.id, description: text(entry.description) }
    if (entry.type === 'boolean') return [{ ...option, role: 'other', type: 'boolean', current: entry.currentValue === true, choices: [] }]
    const choices = choicesOf(entry.options, 'value')
    if (entry.type !== 'select' || choices.length === 0) return []
    // A conversation holds one model, one effort and one mode: a second list of a kind is an option like another.
    const named = ROLES.get(entry.category)
    const role = named && !taken.has(named) ? named : 'other'
    taken.add(role)
    return [{ ...option, role, type: 'select', current: text(entry.currentValue) ?? '', choices }]
  })
}

function older(session: Fields): AcpOption[] {
  const models = fields(session.models)
  const modes = fields(session.modes)
  const lists: Pick<AcpOption, 'role' | 'source' | 'name' | 'current' | 'choices'>[] = [
    { role: 'model', source: 'legacy-model', name: 'Model', current: text(models.currentModelId) ?? '', choices: choicesOf(models.availableModels, 'modelId') },
    { role: 'mode', source: 'legacy-mode', name: 'Mode', current: text(modes.currentModeId) ?? '', choices: choicesOf(modes.availableModes, 'id') },
  ]
  return lists.filter(({ choices }) => choices.length > 0).map((option) => ({ ...option, id: option.source, description: null, type: 'select' }))
}

/** The older lists only fill the roles `configOptions` leaves empty. */
function merged(current: AcpOption[], fallback: AcpOption[]): AcpOption[] {
  const all = [...current, ...fallback.filter(({ role }) => !current.some((option) => option.role === role))]
  // pi-acp also gives its thinking levels as its modes.
  const levels = all.find(({ role }) => role === 'effort')?.choices.map(({ value }) => value)
  return all.filter(({ role, choices }) => !(role === 'mode' && levels?.length === choices.length && choices.every(({ value }) => levels.includes(value))))
}

/** The options in the answer that opens a session. */
export function readOptions(session: unknown): AcpOption[] {
  const answer = fields(session)
  return merged(configured(answer.configOptions), older(answer))
}

/** How the thread names a value: a switch says which one it is. */
function valueName(option: AcpOption, value: Value): string {
  if (typeof value === 'boolean') return `${option.name}: ${value ? 'on' : 'off'}`
  return option.choices.find((choice) => choice.value === value)?.name ?? value
}

/** How each source is set. The older calls answer `{}`, whatever they did. */
function setCall({ id, source }: AcpOption, value: Value): [method: string, params: Fields] {
  if (source === 'legacy-mode') return ['session/set_mode', { modeId: value }]
  if (source === 'legacy-model') return ['session/set_model', { modelId: value }]
  return ['session/set_config_option', { configId: id, value, ...(typeof value === 'boolean' ? { type: 'boolean' } : {}) }]
}

export interface AppliedOptions {
  /** The configuration with the values really in force. */
  config: AcpAgentConfig
  /** One per value the agent did not take, for `ACP_OPTION_NOTICE`. */
  kept: Omit<AcpNoticeDetails[typeof ACP_OPTION_NOTICE], 'agent'>[]
}

/** `stored` with what became of the values of `former`. One that `stored` changed since then stays. */
export function mergeChoices(stored: AcpAgentConfig, former: AcpAgentConfig, current: AcpAgentConfig): AcpAgentConfig {
  const merged: AcpAgentConfig = { ...stored, options: { ...stored.options } }
  for (const role of ['model', 'effort', 'mode'] as const) {
    if (stored[role] === former[role]) merged[role] = current[role]
  }
  for (const [id, value] of Object.entries(current.options)) {
    if (stored.options[id] === former.options[id]) merged.options[id] = value
  }
  return merged
}

/** The options of one open session, which its answers and notifications keep up to date. */
export class SessionOptions {
  /** As the agent last reported them. */
  current: AcpOption[]

  constructor(session: unknown) {
    this.current = readOptions(session)
  }

  /** Follows a `session/update`, whether the agent or `apply` changed something. */
  update(update: Fields): void {
    if (update.sessionUpdate === 'config_option_update') this.report(update.configOptions)
    if (update.sessionUpdate !== 'current_mode_update' || typeof update.currentModeId !== 'string') return
    const mode = this.current.find(({ role }) => role === 'mode')
    // Agents with `configOptions` send both, and may not name their modes alike in the two.
    if (mode?.source === 'legacy-mode' || mode?.choices.some(({ value }) => value === update.currentModeId)) this.put(mode, update.currentModeId)
  }

  /**
   * Applies what `config` chooses: the other options first, then model, effort and mode, since a
   * model can change the lists that follow. What one of them undid gets a second pass, and no more:
   * two options that undo each other would never settle. Only a listed value is sent. `call`
   * reaches the session; an error it throws that is not the agent's answer is passed on.
   */
  async apply(config: AcpAgentConfig, call: (method: string, params: Fields) => Promise<unknown>, redact: (text: string) => string): Promise<AppliedOptions> {
    const wanted = [
      ...Object.entries(config.options).map(([id, value]) => ({ role: 'other' as const, id, value })),
      ...(['model', 'effort', 'mode'] as const).map((role) => ({ role, id: null, value: config[role] })),
    ].filter(({ value }) => value !== '')
    const find = ({ role, id }: { role: AcpOption['role']; id: string | null }) =>
      this.current.find((option) => option.role === role && (id === null || option.id === id))

    const refusals = new Map<(typeof wanted)[number], string>()
    for (let pass = 0; pass < 2; pass++) {
      for (const want of wanted) {
        const option = find(want)
        const listed = option?.type === 'boolean' ? typeof want.value === 'boolean' : option?.choices.some(({ value }) => value === want.value)
        if (!option || !listed || option.current === want.value) continue
        try {
          await this.set(option, want.value, call)
        } catch (error) {
          if (!(error instanceof AcpRpcError)) throw error
          refusals.set(want, agentErrorText(error, redact))
        }
      }
    }

    const applied: AppliedOptions = { config: { ...config, options: { ...config.options } }, kept: [] }
    for (const want of wanted) {
      // An option this session does not have keeps nothing: the choice waits for a model that has it.
      const option = find(want)
      if (!option || option.current === want.value) continue
      if (want.role === 'other') applied.config.options[want.id] = option.current
      else applied.config[want.role] = String(option.current)
      applied.kept.push({ requested: valueName(option, want.value), kept: valueName(option, option.current), reason: refusals.get(want) ?? null })
    }
    return applied
  }

  private async set(option: AcpOption, value: Value, call: (method: string, params: Fields) => Promise<unknown>): Promise<void> {
    // In force from the call on, so that what the agent reports before it answers has the last word.
    this.put(option, value)
    try {
      this.report(fields(await call(...setCall(option, value))).configOptions)
    } catch (error) {
      if (this.current.find(({ id }) => id === option.id)?.current === value) this.put(option, option.current)
      throw error
    }
  }

  private put(option: AcpOption, value: Value): void {
    this.current = this.current.map((entry) => (entry.id === option.id ? { ...entry, current: value } : entry))
  }

  /** The agent's own state replaces what was read, when it gives one. */
  private report(configOptions: unknown): void {
    if (Array.isArray(configOptions)) this.current = merged(configured(configOptions), this.current.filter(({ source }) => source !== 'config'))
  }
}
