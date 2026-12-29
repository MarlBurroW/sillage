import { Compass, FilePen, Globe, SquareTerminal } from 'lucide-react'
import type { ReactElement } from 'react'
import { CLI_DEFAULT, type OpencodeConfig, type OpencodePermission, type OpencodePermissions } from '@sillage/protocol'
import type { MessageKey } from '../../../lib/i18n'
import { setting, type SettingChoice } from '../ComposerSettings'
import {
  CLI_DEFAULT_CHOICE,
  effortGroups,
  effortSegments,
  modelGroup,
  modelSegment,
  pendingNotice,
  segment,
  skillLibraryGroups,
  type EffortStyle,
  type SettingsContext,
  type SettingsModel,
  type Translate,
} from './shared'

/**
 * Model variants after a default entry: without a variant, opencode retains model settings, a
 * state no named variant represents. A model change keeps the variant only if the new model has
 * it, falling back on that model's own settings, which always exist.
 */
const VARIANT: EffortStyle = { label: 'composer.setting.variant', unset: 'entry' }

/**
 * opencode tool-family rules in native vocabulary: ask, allow, deny. `CLI_DEFAULT` is real state
 * where Sillage supplies no rule and local opencode.json decides; give it an entry like Codex
 * approval policy.
 */
type PermissionChoice = Exclude<OpencodePermission, ''> | typeof CLI_DEFAULT_CHOICE

function permissionOptions(t: Translate): SettingChoice<PermissionChoice>[] {
  return [
    { value: 'ask', label: t('composer.opencodePermission.ask'), hint: t('composer.opencodePermission.ask.hint') },
    { value: 'allow', label: t('composer.opencodePermission.allow'), hint: t('composer.opencodePermission.allow.hint'), tone: 'caution' },
    { value: 'deny', label: t('composer.opencodePermission.deny'), hint: t('composer.opencodePermission.deny.hint') },
    { value: CLI_DEFAULT_CHOICE, label: t('composer.opencodePermission.cliDefault'), hint: t('composer.opencodePermission.cliDefault.hint') },
  ]
}

const permissionChoice = (value: OpencodePermission): PermissionChoice => (value === CLI_DEFAULT ? CLI_DEFAULT_CHOICE : value)

/** Configurable families in panel order with titles and icons. */
const PERMISSION_FAMILIES: { family: keyof OpencodePermissions; label: MessageKey; icon: ReactElement }[] = [
  { family: 'edit', label: 'composer.setting.opencodeEdit', icon: <FilePen size={15} className="roomy:size-4" /> },
  { family: 'bash', label: 'composer.setting.opencodeBash', icon: <SquareTerminal size={15} className="roomy:size-4" /> },
  { family: 'webfetch', label: 'composer.setting.opencodeWebfetch', icon: <Globe size={15} className="roomy:size-4" /> },
]

/**
 * opencode primary agents (build, plan, user-defined), analogous to collaboration modes but with
 * an open list. Keep saved agents selectable even if unlisted.
 */
function primaryAgentOptions(ctx: SettingsContext<OpencodeConfig>): SettingChoice<string>[] {
  const { config, t } = ctx
  const known: SettingChoice<string>[] = (ctx.catalog?.modes ?? []).map((entry) => ({
    value: entry.mode,
    label: entry.label,
    hint: entry.hint ?? undefined,
  }))
  if (!known.some((option) => option.value === config.primaryAgent)) {
    known.unshift({ value: config.primaryAgent, label: config.primaryAgent, hint: t('composer.select.saved') })
  }
  return known
}

export function opencodeSettings(ctx: SettingsContext<OpencodeConfig>): SettingsModel {
  const { config, t, change } = ctx
  const permissionList = permissionOptions(t)
  const primaryAgents = primaryAgentOptions(ctx)

  const groups = [
    modelGroup(ctx, { effort: VARIANT }),
    setting({
      key: 'mode',
      label: t('composer.setting.primaryAgent'),
      icon: <Compass size={15} className="roomy:size-4" />,
      options: primaryAgents,
      value: config.primaryAgent,
      onChange: (primaryAgent) => change({ ...config, primaryAgent }),
    }),
    ...effortGroups(ctx, VARIANT),
    // opencode reads rules at launch: like Claude permission mode, changes await restart and the
    // row explains the currently effective rule.
    ...PERMISSION_FAMILIES.map(({ family, label, icon }) =>
      setting({
        key: `permission-${family}`,
        label: t(label),
        icon,
        options: permissionList,
        value: permissionChoice(config.permissions[family]),
        onChange: (choice) =>
          change({ ...config, permissions: { ...config.permissions, [family]: choice === CLI_DEFAULT_CHOICE ? CLI_DEFAULT : choice } }),
        notice: pendingNotice(ctx, (opencode) => permissionChoice(opencode.permissions[family]), permissionList),
      }),
    ),
    ...skillLibraryGroups(ctx),
  ]

  // Name the family in summaries: Allow alone does not say what. Unrestricted families stay
  // visible like any removed safeguard; two ask rules summarize in one word.
  const { edit, bash } = config.permissions
  const summary = [
    modelSegment(ctx),
    ...effortSegments(ctx, VARIANT),
    ...(config.primaryAgent === 'build' ? [] : [segment(t, 'mode', primaryAgents, config.primaryAgent)]),
    ...(edit === 'ask' && bash === 'ask' ? [{ key: 'permission', label: t('composer.opencodePermission.summary.ask') }] : []),
    ...(edit === 'allow' ? [{ key: 'permission-edit', label: t('composer.opencodePermission.summary.editAllow'), tone: 'caution' as const }] : []),
    ...(bash === 'allow' ? [{ key: 'permission-bash', label: t('composer.opencodePermission.summary.bashAllow'), tone: 'caution' as const }] : []),
  ]

  return { groups, summary }
}
