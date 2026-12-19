import { useState } from 'react'
import type { AgentConfig, ConversationDto } from '@sillage/protocol'
import { useAgentInstalled } from '../../../lib/agents'
import type { BackgroundWork } from '../../../lib/background'
import { setPanelOpen, setPanelTab, showAgentList } from '../../../lib/panel'
import type { StatusItem } from '../../../lib/status-bar'
import { useStatusData, type StatusStream } from '../../../lib/status-data'
import type { SubAgent } from '../../../lib/subagents'
import { StatusBar } from './StatusBar'
import { StatusBarSettings } from './StatusBarSettings'
import type { StatusPlace } from './pieces'

/** The status line of an open conversation: live values, and where each piece leads. */
export function ConversationStatusBar({ conversation, stream, config, runningSubAgents, background, items, onOpenUsage, onOpenDetails }: {
  conversation: ConversationDto
  /** `useStatusStream`: the same object while a reply only streams rows. */
  stream: StatusStream
  config: AgentConfig | null
  runningSubAgents: SubAgent[]
  background: BackgroundWork[]
  items: StatusItem[]
  onOpenUsage: () => void
  onOpenDetails: () => void
}) {
  const [settingsOpen, setSettingsOpen] = useState(false)
  // Read here rather than in `useStatusData`, whose pure helpers unit tests import without a DOM.
  const agentInstalled = useAgentInstalled(conversation.agent, items.some((item) => item.key === 'quota' && item.on))
  const data = useStatusData({ conversation, stream, config, runningSubAgents, background, items, agentInstalled })
  const open = (place: StatusPlace) => {
    if (place === 'usage') onOpenUsage()
    else if (place === 'details') onOpenDetails()
    // The list, not a sub-agent thread left selected from an earlier visit.
    else if (place === 'agents') showAgentList()
    else {
      setPanelTab(place)
      setPanelOpen(true)
    }
  }
  return (
    <>
      <StatusBar items={items} data={data} onConfigure={() => setSettingsOpen(true)} onOpen={open} />
      <StatusBarSettings open={settingsOpen} onOpenChange={setSettingsOpen} agent={conversation.agent} />
    </>
  )
}
