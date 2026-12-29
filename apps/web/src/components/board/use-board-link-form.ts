import { useEffect, useState } from 'react'
import {
  DEFAULT_BOARD_LINK_SETTINGS,
  MAX_BOARD_SESSIONS_PER_HOUR,
  githubRepoSchema,
  type BoardLinkSettings,
  type BoardLinkStateDto,
  type ProjectDto,
} from '@sillage/protocol'
import { useAgentList } from '../../lib/agent-identities'
import { useConversationAgent } from '../../lib/agents'
import { useResetHiddenIssues, useSaveBoardLink, useSyncBoard, useUnlinkBoard } from '../../lib/board-link'
import { startingConfig } from '../../lib/card-launch'
import { useUserSettings } from '../../lib/user-settings'
import { useAgentSettings } from '../chat/agent-settings'
import type { SettingGroup } from '../chat/ComposerSettings'
import { decisionSettingsValid } from '../decisions/DecisionSettingsField'

export interface BoardLinkDialogProps {
  projectId: string
  project: ProjectDto
  state: BoardLinkStateDto
  canEdit: boolean
  open: boolean
  onClose: () => void
}

export type SetSetting = <K extends keyof BoardLinkSettings>(key: K, value: BoardLinkSettings[K]) => void

export interface MaintenanceSettingsProps {
  settings: BoardLinkSettings
  set: SetSetting
  project: ProjectDto
  readOnly: boolean
}

/** What the server holds, or what a first link would start with: the repository guessed from origin. */
function savedSettings({ link, suggestedRepo }: BoardLinkStateDto): BoardLinkSettings {
  return link
    ? {
        repo: link.repo,
        labelFilter: link.labelFilter,
        closedDays: link.closedDays,
        newCards: link.newCards,
        progressLabel: link.progressLabel,
        reviewLabel: link.reviewLabel,
        onIssue: link.onIssue,
        issueInstructions: link.issueInstructions,
        onComment: link.onComment,
        commentInstructions: link.commentInstructions,
        commentDelivery: link.commentDelivery,
        replyStyle: link.replyStyle,
        identity: link.identity,
        signature: link.signature,
        sessionAgent: link.sessionAgent,
        sessionConfig: link.sessionConfig,
        workspace: link.workspace,
        maxSessionsPerHour: link.maxSessionsPerHour,
        decisionsEnabled: link.decisionsEnabled,
        decisionMaxHours: link.decisionMaxHours,
      }
    : { repo: suggestedRepo ?? '', ...DEFAULT_BOARD_LINK_SETTINGS }
}

/**
 * Linking a board to GitHub and changing that link are one form: linking is its first save. Shared
 * by the sheet of a phone and the window of larger screens, which only draw it.
 */
export function useBoardLinkForm({ projectId, state, canEdit, open, onClose }: Omit<BoardLinkDialogProps, 'project'>) {
  const { link } = state
  const [settings, setSettings] = useState<BoardLinkSettings>(() => savedSettings(state))
  // Reopening starts from server state rather than abandoned input.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (open) setSettings(savedSettings(state)) }, [open, link?.repo])
  const save = useSaveBoardLink(projectId)
  const unlink = useUnlinkBoard(projectId)
  const sync = useSyncBoard(projectId)
  const resetHidden = useResetHiddenIssues(projectId)
  const set: SetSetting = (key, value) => setSettings((current) => ({ ...current, [key]: value }))

  const repoValid = githubRepoSchema.safeParse(settings.repo).success
  const capValid =
    Number.isInteger(settings.maxSessionsPerHour) &&
    settings.maxSessionsPerHour >= 1 &&
    settings.maxSessionsPerHour <= MAX_BOARD_SESSIONS_PER_HOUR &&
    decisionSettingsValid(settings)
  const readOnly = !canEdit || (!link && !state.hasCredential)
  const dirty = JSON.stringify(settings) !== JSON.stringify(savedSettings(state))
  const submit = () => {
    if (readOnly || !repoValid || !capValid || save.isPending) return
    save.mutate(settings, { onSuccess: () => { if (!link) onClose() } })
  }
  return {
    settings, set, repoValid, readOnly, dirty, submit, save, unlink, sync, resetHidden,
    /** Whether its action has something to do: a link that exists needs a change first. */
    canSubmit: !readOnly && repoValid && capValid && !save.isPending && (!link || dirty),
  }
}

/**
 * Maintenance-relevant session settings: model, effort, and permissions, the mode of an added agent
 * standing for them. Collapse other CLI-specific details.
 */
const PRIMARY_SETTINGS = new Set(['model', 'effort', 'permission', 'approval', 'sandbox'])
export const isPrimarySetting = (group: SettingGroup) => group.fixed || PRIMARY_SETTINGS.has(group.key)

/** The agent of maintenance sessions: whether it can answer, and choosing another. */
export function useMaintenanceAgent({ settings, set }: Pick<MaintenanceSettingsProps, 'settings' | 'set'>) {
  const agent = settings.sessionAgent
  const { refusal, usable } = useConversationAgent(agent)
  // A newer version may have chosen an agent this one does not know: named too, it has no settings here.
  const known = useAgentList().includes(agent)
  return {
    agent,
    refusal,
    configurable: known && usable,
    choose: (value: typeof agent) => {
      set('sessionAgent', value)
      // Never convert settings from other CLIs: use the selected CLI's own defaults.
      set('sessionConfig', null)
    },
  }
}

/** The chosen CLI's own settings. For one that can answer alone: another has none to start from. */
export function useMaintenanceSession({ settings, set, project, readOnly }: MaintenanceSettingsProps) {
  const { data: userSettings } = useUserSettings()
  const agent = settings.sessionAgent
  // What a new conversation would start with. Until edited the board follows those settings (null
  // in the database).
  const defaults = startingConfig(project, userSettings, agent)
  const config = settings.sessionConfig?.agent === agent ? settings.sessionConfig : defaults
  return useAgentSettings({ config, onConfigChange: (next) => set('sessionConfig', next), disabled: readOnly })
}
