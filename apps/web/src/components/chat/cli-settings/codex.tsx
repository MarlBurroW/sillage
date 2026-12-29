import { Box, Compass, Globe, ShieldCheck, ShieldUser, Zap } from 'lucide-react'
import {
  CLI_DEFAULT,
  codexModeSchema,
  type AgentServiceTierDto,
  type CodexApprovalName,
  type CodexApprovalsReviewer,
  type CodexConfig,
  type CodexMode,
} from '@sillage/protocol'
import { catalogModel } from '../../../lib/agents'
import { setting, type SettingChoice } from '../ComposerSettings'
import {
  CLI_DEFAULT_CHOICE,
  accountGroups,
  accountSegments,
  effortGroups,
  effortSegments,
  modelGroup,
  modelSegment,
  segment,
  skillLibraryGroups,
  type SettingsContext,
  type SettingsModel,
  type Translate,
} from './shared'

type ApprovalChoice = CodexApprovalName | typeof CLI_DEFAULT_CHOICE | 'granular'

/**
 * Native Codex vocabulary deliberately differs from Claude: their concepts differ and a shared
 * abstraction would misrepresent actual behavior.
 */
function approvalOptions(t: Translate): SettingChoice<ApprovalChoice>[] {
  return [
    { value: CLI_DEFAULT_CHOICE, label: t('composer.approval.cliDefault'), hint: t('composer.approval.cliDefault.hint') },
    { value: 'untrusted', label: t('composer.approval.untrusted'), hint: t('composer.approval.untrusted.hint') },
    { value: 'on-request', label: t('composer.approval.onRequest'), hint: t('composer.approval.onRequest.hint') },
    { value: 'never', label: t('composer.approval.never'), hint: t('composer.approval.never.hint'), tone: 'caution' },
  ]
}

type ReviewerChoice = Exclude<CodexApprovalsReviewer, ''> | typeof CLI_DEFAULT_CHOICE

/**
 * Who answers Codex's approval requests. Automatic review is Codex's counterpart of Claude's auto
 * mode, and like it carries no caution tone: a reviewer still decides. It joins the summary the
 * settings button reads out, since it changes who is asked.
 */
function reviewerOptions(t: Translate): SettingChoice<ReviewerChoice>[] {
  return [
    { value: CLI_DEFAULT_CHOICE, label: t('composer.reviewer.cliDefault'), hint: t('composer.reviewer.cliDefault.hint') },
    { value: 'user', label: t('composer.reviewer.user'), hint: t('composer.reviewer.user.hint') },
    { value: 'auto_review', label: t('composer.reviewer.autoReview'), hint: t('composer.reviewer.autoReview.hint') },
  ]
}

function sandboxOptions(t: Translate): SettingChoice<CodexConfig['sandbox']>[] {
  return [
    { value: 'read-only', label: t('composer.sandbox.readOnly'), hint: t('composer.sandbox.readOnly.hint') },
    { value: 'workspace-write', label: t('composer.sandbox.workspaceWrite'), hint: t('composer.sandbox.workspaceWrite.hint') },
    { value: 'danger-full-access', label: t('composer.sandbox.fullAccess'), hint: t('composer.sandbox.fullAccess.hint'), tone: 'caution' },
  ]
}

type NetworkChoice = typeof CLI_DEFAULT_CHOICE | 'on' | 'off'

/**
 * Network access inside the Codex sandbox. Not web search: it decides whether commands such as
 * `npm install`, `git fetch` or `curl` reach the network. The CLI default follows config.toml,
 * which Sillage's per-turn sandbox policy would otherwise override.
 */
function networkOptions(t: Translate): SettingChoice<NetworkChoice>[] {
  return [
    { value: CLI_DEFAULT_CHOICE, label: t('composer.network.default'), hint: t('composer.network.default.hint') },
    { value: 'on', label: t('composer.network.on'), hint: t('composer.network.on.hint') },
    { value: 'off', label: t('composer.network.off'), hint: t('composer.network.off.hint') },
  ]
}

/**
 * Codex speed tiers of one model. The tiers themselves are named and described by the CLI, the
 * description saying what they cost in quota; Sillage only names standard speed and the CLI
 * default (config.toml's `service_tier`).
 */
function speedOptions(t: Translate, tiers: AgentServiceTierDto[]): SettingChoice<string>[] {
  return [
    { value: CLI_DEFAULT_CHOICE, label: t('composer.codexSpeed.default'), hint: t('composer.codexSpeed.default.hint') },
    { value: 'default', label: t('composer.speed.standard'), hint: t('composer.codexSpeed.standard.hint') },
    ...tiers.map((tier) => ({ value: tier.id, label: tier.name, hint: tier.description })),
  ]
}

/** A speed tier the model does not offer falls back to the CLI default rather than failing the turn. */
function clampServiceTier(tier: string, tiers: AgentServiceTierDto[]): string {
  return tier === CLI_DEFAULT || tier === 'default' || tiers.some((offered) => offered.id === tier) ? tier : CLI_DEFAULT
}

/**
 * Codex-advertised collaboration modes determine accessible tools: Plan mode allows
 * multiple-choice questions otherwise rejected by CLI routing. Source the list from the CLI,
 * omitting it for older versions.
 */
function modeOptions(ctx: SettingsContext<CodexConfig>): SettingChoice<CodexMode>[] {
  // The protocol list is free-form because opencode stores agents there; send only modes
  // recognized by Codex in its configuration.
  return (ctx.catalog?.modes ?? []).flatMap((entry) => {
    const mode = codexModeSchema.safeParse(entry.mode)
    return mode.success ? [{ value: mode.data, label: entry.label }] : []
  })
}

export function codexSettings(ctx: SettingsContext<CodexConfig>): SettingsModel {
  const { config, t, catalog, change } = ctx

  // Approval may be a granular object Sillage cannot edit: display an uneditable option rather than
  // an empty select.
  const approval = config.askForApproval
  const granular = typeof approval !== 'string'
  // Radix rejects empty option values: the CLI-decides sentinel needs a display value mapped both ways below.
  const approvalValue: ApprovalChoice = granular ? 'granular' : approval === CLI_DEFAULT ? CLI_DEFAULT_CHOICE : approval
  const approvalList: SettingChoice<ApprovalChoice>[] = granular
    ? [{ value: 'granular', label: t('composer.approval.granular'), hint: t('composer.approval.granular.hint'), disabled: true }, ...approvalOptions(t)]
    : approvalOptions(t)

  const reviewerList = reviewerOptions(t)
  const reviewerValue: ReviewerChoice = config.approvalsReviewer || CLI_DEFAULT_CHOICE
  const sandboxList = sandboxOptions(t)
  const networkList = networkOptions(t)
  const modes = modeOptions(ctx)
  // Hidden for models without tiers, like effort for models without levels.
  const tiers = catalogModel(catalog?.models, ctx.resolvedModel)?.serviceTiers ?? []
  const speedList = speedOptions(t, tiers)
  const speed = config.serviceTier || CLI_DEFAULT_CHOICE

  const groups = [
    modelGroup(ctx, {
      follow: (next, model) => ({ ...next, serviceTier: clampServiceTier(config.serviceTier, catalogModel(catalog?.models, model)?.serviceTiers ?? []) }),
    }),
    ...(modes.length > 0
      ? [
          setting({
            key: 'mode',
            label: t('composer.setting.mode'),
            icon: <Compass size={15} className="roomy:size-4" />,
            options: modes,
            value: config.collaborationMode,
            onChange: (collaborationMode) => change({ ...config, collaborationMode }),
          }),
        ]
      : []),
    ...effortGroups(ctx),
    // Account home is the app-server environment: changes await session restart.
    ...accountGroups(ctx),
    setting({
      key: 'approval',
      label: t('composer.setting.approval'),
      icon: <ShieldCheck size={15} className="roomy:size-4" />,
      options: approvalList,
      value: approvalValue,
      onChange: (choice) => {
        // granular is only a display marker, never selectable or sent to the server.
        if (choice === 'granular') return
        change({ ...config, askForApproval: choice === CLI_DEFAULT_CHOICE ? CLI_DEFAULT : choice })
      },
    }),
    // Without approvals there is nothing to review. Sent on every turn: applied live.
    ...(approvalValue !== 'never'
      ? [
          setting({
            key: 'reviewer',
            label: t('composer.setting.reviewer'),
            icon: <ShieldUser size={15} className="roomy:size-4" />,
            options: reviewerList,
            value: reviewerValue,
            onChange: (choice) => change({ ...config, approvalsReviewer: choice === CLI_DEFAULT_CHOICE ? CLI_DEFAULT : choice }),
          }),
        ]
      : []),
    setting({
      key: 'sandbox',
      label: t('composer.setting.sandbox'),
      icon: <Box size={15} className="roomy:size-4" />,
      options: sandboxList,
      value: config.sandbox,
      onChange: (sandbox) => change({ ...config, sandbox }),
    }),
    ...(tiers.length > 0
      ? [
          setting({
            key: 'speed',
            label: t('composer.setting.speed'),
            icon: <Zap size={15} className="roomy:size-4" />,
            options: speedList,
            value: speed,
            // Sent on every turn: applied live.
            onChange: (choice) => change({ ...config, serviceTier: choice === CLI_DEFAULT_CHOICE ? CLI_DEFAULT : choice }),
          }),
        ]
      : []),
    // Full access has no sandbox, hence no network switch. Sent on every turn: applied live.
    ...(config.sandbox !== 'danger-full-access'
      ? [
          setting({
            key: 'network',
            label: t('composer.setting.network'),
            icon: <Globe size={15} className="roomy:size-4" />,
            options: networkList,
            value: config.networkAccess || CLI_DEFAULT_CHOICE,
            onChange: (choice) => change({ ...config, networkAccess: choice === CLI_DEFAULT_CHOICE ? CLI_DEFAULT : choice }),
          }),
        ]
      : []),
    // Applied live by Codex, so no pending annotation.
    ...skillLibraryGroups(ctx, { live: true }),
  ]

  // Removed approval and sandbox safeguards remain visible simultaneously.
  const approvalOff = approvalValue === 'never'
  const summary = [
    modelSegment(ctx),
    ...effortSegments(ctx),
    ...accountSegments(ctx),
    // A faster tier spends more quota: keep it in sight, like Claude's fast mode.
    ...(tiers.some((tier) => tier.id === config.serviceTier) ? [segment(t, 'speed', speedList, speed)] : []),
    ...(approvalOff ? [segment(t, 'approval', approvalList, approvalValue)] : []),
    ...(!approvalOff && reviewerValue === 'auto_review' ? [segment(t, 'reviewer', reviewerList, reviewerValue)] : []),
    ...(approvalOff && config.sandbox !== 'danger-full-access' ? [] : [segment(t, 'sandbox', sandboxList, config.sandbox)]),
  ]

  return { groups, summary }
}
