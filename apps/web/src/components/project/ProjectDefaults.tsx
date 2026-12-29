import { defaultConfigFor, type AgentConfig, type AgentKind, type ProjectAgentDefaults } from '@sillage/protocol'
import { Bot, Plug, SlidersHorizontal } from 'lucide-react'
import { cloneElement, useState } from 'react'
import { agentLabel, agentMeta, useAgentList } from '../../lib/agent-identities'
import { useConversationAgent } from '../../lib/agents'
import { useTranslate } from '../../lib/i18n'
import { useUpdateProject } from '../../lib/projects'
import { useUserSettings } from '../../lib/user-settings'
import { usePhoneLayout } from '../../lib/viewport'
import { AgentIcon } from '../AgentIcon'
import { useAgentSettings } from '../chat/agent-settings'
import type { SettingGroup } from '../chat/ComposerSettings'
import { GroupField, SettingLine } from '../schedule/GroupField'
import { Banner, Card, CardBody, CardHeader, ChoiceList, FieldRow, InfoHint, ListCard, RowBelow, RowCause, Segmented, Select, type Choice } from '../ui'

type Source = 'account' | 'project'

/**
 * Project presets: baseline for conversations opened here.
 *
 * Shared, unlike account defaults, and specific to the project: repository-useful MCP servers
 * benefit everyone, and extra directories have no meaning elsewhere. Hence owner-only writes,
 * like other project settings.
 *
 * Each CLI is independent and may specify nothing: “account defaults” is an absence, not an
 * empty preset, letting everyone start with their own. Existing conversations retain their own
 * configurations.
 */
export function ProjectDefaults({ projectId, defaults }: { projectId: string; defaults: ProjectAgentDefaults }) {
  const phone = usePhoneLayout()
  const update = useUpdateProject()
  const { data: settings } = useUserSettings()

  const [agent, setAgent] = useState<AgentKind>('claude')
  /**
   * Pending choice until the project list is reread. Otherwise settings would revert during the
   * round trip, and disabling a preset would make it reappear under the pointer.
   */
  const [pending, setPending] = useState<{ [K in AgentKind]?: AgentConfig | null }>({})

  const stored = agent in pending ? (pending[agent] ?? null) : defaults[agent]
  // The selected value's CLI is authoritative: Claude configuration cannot configure
  // Codex, and the screen would display incorrect options.
  const preset = stored?.agent === agent ? stored : null
  const account = settings?.agentDefaults[agent] ?? defaultConfigFor(agent)

  const write = (config: AgentConfig | null) => {
    setPending((current) => ({ ...current, [agent]: config }))
    update.mutate({ id: projectId, defaultConfig: { agent, config } })
  }

  const { refusal, usable } = useConversationAgent(agent)
  const { groups, mcp, catalogError } = useAgentSettings({
    config: preset ?? account,
    onConfigChange: write,
    probeModels: usable,
    // The project's own servers appear too, always on: the defaults only choose among global ones.
    projectId,
  })

  const agents: Choice<AgentKind>[] = useAgentList().map((value) => ({
    value,
    label: agentLabel(value),
    hint: agentMeta(value).vendor,
    icon: <AgentIcon agent={value} size={16} />,
  }))

  const shared = {
    agent, setAgent, agents, refusal, groups, mcp,
    unavailable: Boolean(catalogError),
    failed: update.isError,
    source: preset ? 'project' : 'account',
    // Start presets from displayed account defaults: accepting the proposed baseline
    // must not require re-entering it.
    setSource: (source: Source) => write(source === 'project' ? (preset ?? account) : null),
  } satisfies DefaultsProps
  return phone ? <PhoneDefaults {...shared} /> : <DeskDefaults {...shared} />
}

interface DefaultsProps {
  agent: AgentKind
  setAgent: (agent: AgentKind) => void
  agents: Choice<AgentKind>[]
  source: Source
  setSource: (source: Source) => void
  groups: SettingGroup[]
  mcp: ReturnType<typeof useAgentSettings>['mcp']
  /** Why this CLI cannot start a conversation now. */
  refusal: string | null | undefined
  /** Its models could not be read: only the saved one is on offer. */
  unavailable: boolean
  failed: boolean
}

/** One line per setting. Those of the CLI only come once the project has its own: shown before, account defaults would become shared ones at the first click. */
function DeskDefaults({ agent, setAgent, agents, source, setSource, groups, mcp, refusal, unavailable, failed }: DefaultsProps) {
  const t = useTranslate()
  const own = source === 'project'
  return (
    <ListCard title={t('project.defaults.new')} hint={<><p>{t('project.defaults.description')}</p><p className="mt-2">{t('project.defaults.applies')}</p></>}>
      <FieldRow icon={<Bot size={16} />} label={t('draft.cli.legend')}>
        <Select value={agent} onChange={setAgent} options={agents} />
      </FieldRow>
      {refusal ? <RowBelow><RowCause>{refusal}</RowCause></RowBelow> : null}
      <FieldRow fit icon={<SlidersHorizontal size={16} />} label={t('project.defaults.start')} hint={<><p>{t('project.defaults.source.account.hint')}</p><p className="mt-2">{t('project.defaults.source.project.hint')}</p></>}>
        <Segmented<Source> label={t('project.defaults.start')} value={source} onChange={setSource}
          options={[{ value: 'account', label: t('project.defaults.start.account') }, { value: 'project', label: t('project.defaults.start.project') }]} />
      </FieldRow>
      {failed ? <RowBelow><RowCause live tone="critical">{t('project.defaults.save.error')}</RowCause></RowBelow> : null}
      {own && unavailable ? <RowBelow><RowCause>{t('composer.catalog.unavailable')}</RowCause></RowBelow> : null}
      {own ? groups.map((group) => <SettingLine key={group.key} group={group} />) : null}
      {own && mcp ? <FieldRow icon={<Plug size={16} />} label={t('project.defaults.mcp.label')} hint={t('project.defaults.mcp.hint')}>{cloneElement(mcp, { presentation: 'field' })}</FieldRow> : null}
    </ListCard>
  )
}

function PhoneDefaults({ agent, setAgent, agents, source, setSource, groups, mcp, refusal, unavailable, failed }: DefaultsProps) {
  const t = useTranslate()
  const sources: Choice<Source>[] = [
    {
      value: 'account',
      label: t('project.defaults.source.account'),
      hint: t('project.defaults.source.account.hint'),
    },
    {
      value: 'project',
      label: t('project.defaults.source.project'),
      hint: t('project.defaults.source.project.hint'),
    },
  ]
  return (
    <Card>
      <CardHeader
        title={t('project.defaults.title')}
        description={`${t('project.defaults.description')} ${t('project.defaults.applies')}`}
        icon={<SlidersHorizontal size={16} />}
      />
      <CardBody className="flex flex-col gap-4">
        <ChoiceList label={t('draft.cli.legend')} value={agent} options={agents} onChange={setAgent} />
        {refusal ? <Banner tone="caution">{refusal}</Banner> : null}

        <ChoiceList label={t('project.defaults.source')} value={source} options={sources} onChange={setSource} />

        {unavailable ? <Banner tone="caution">{t('composer.catalog.unavailable')}</Banner> : null}
        {failed ? <Banner>{t('project.defaults.save.error')}</Banner> : null}

        {/*
         * Nothing to expand while the project specifies nothing for this CLI: displayed account
         * defaults would become shared settings on click without anyone requesting it.
         */}
        {source === 'project' ? (
          <>
            {groups.map((group) => (
              <GroupField key={group.key} group={group} />
            ))}

            <div className="flex flex-col gap-1.5">
              <span className="flex items-center text-sm font-medium text-ink-soft">
                {t('project.defaults.mcp.label')}
                <InfoHint label={t('project.defaults.mcp.label')}>{t('project.defaults.mcp.hint')}</InfoHint>
              </span>
              {/*
               * The control already includes its icon and count; another marker would create
               * two handles for one setting.
               */}
              <div className="flex">{mcp}</div>
            </div>
          </>
        ) : null}
      </CardBody>
    </Card>
  )
}
