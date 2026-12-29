import { Suspense } from 'react'
import { ChatThread } from '../../components/chat/ChatThread'
import { CardRefContext } from '../../lib/card-refs'
import { SidePanel } from '../../components/panel/lazy'
import { useTranslate } from '../../lib/i18n'
import { lazyWithReload } from '../../lib/lazy-reload'
import { usePanelPresence } from '../../lib/panel'
import { THREAD_COLUMN } from '../conversation/ConversationThreadContent'
import { NO_THREAD, type Draft } from './use-draft'

const VoiceMode = lazyWithReload(() => import('../../components/voice/VoiceMode'))

/** The first message, where the conversation will have it. Longer than the screen, it shows its end, as the conversation opens on it. */
export function FirstMessage({ draft: { leaving, projectId }, className }: { draft: Draft; className: string }) {
  if (!leaving) return null
  return (
    <div className={className} ref={(node) => { if (node) node.scrollTop = node.scrollHeight }}>
      <CardRefContext.Provider value={projectId}>
        <div className={THREAD_COLUMN}><ChatThread rows={[{ kind: 'item', key: leaving.id, item: leaving }]} conversationId="" /></div>
      </CardRefContext.Provider>
    </div>
  )
}

export function DraftVoice({ draft }: { draft: Draft }) {
  const t = useTranslate()
  if (!draft.voice) return null
  return (
    <Suspense fallback={null}>
      <VoiceMode
        target={draft.voice}
        conversationId={null}
        projectId={draft.projectId}
        title={draft.card?.title ?? t(draft.projectId ? 'draft.title' : 'discussions.new')}
        state={NO_THREAD}
        loaded
        running={draft.creating}
        activity={null}
        send={draft.speak}
        onInterrupt={() => {}}
      />
    </Suspense>
  )
}

/** The panel uses the project workspace: open terminals, files or diffs before any session exists. */
export function DraftPanel({ draft: { projectId }, docked, canDock }: { draft: Draft; docked?: boolean; canDock?: boolean }) {
  const panel = usePanelPresence()
  if (!projectId || !panel.mounted) return null
  return <SidePanel projectId={projectId} open={panel.open} docked={docked} canDock={canDock} />
}
