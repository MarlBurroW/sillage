import { useState } from 'react'
import type { AgentConfig, ConversationDto } from '@sillage/protocol'
import { useAgentInstalled } from '../../../lib/agents'
import type { BackgroundWork } from '../../../lib/background'
import { setPanelOpen, setPanelTab, showAgentList } from '../../../lib/panel'
import type { StatusItem } from '../../../lib/status-bar'
import { useStatusData, type StatusStream } from '../../../lib/status-data'
import type { SubAgent } from '../../../lib/subagents'
import { StateSentence } from './StateSentence'
import { StatusBar } from './StatusBar'
import { StatusBarSettings } from '../../windows'
import type { StatusPlace } from './pieces'

/** The line under an open conversation's composer: its state in one sentence, then the pieces the account chose, live, and where each one leads. */
export function ConversationStatusBar({ conversation, stream, config, runningSubAgents, background, items, plain, onOpenUsage, onOpenDetails }: {
  conversation: ConversationDto
  /** `useStatusStream`: the same object while a reply only streams rows. */
  stream: StatusStream
  config: AgentConfig | null
  runningSubAgents: SubAgent[]
  background: BackgroundWork[]
  items: StatusItem[]
  /** With a plain composer, what the session does is all there is to say: neither its cache nor its figures. */
  plain: boolean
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
      <span className="status-said"><StateSentence agent={conversation.agent} warm={plain ? null : stream.warm} /></span>
      {plain ? null : <StatusBar items={items} data={data} onConfigure={() => setSettingsOpen(true)} onOpen={open} />}
      <StatusBarSettings open={settingsOpen} onOpenChange={setSettingsOpen} agent={conversation.agent} />
    </>
  )
}
