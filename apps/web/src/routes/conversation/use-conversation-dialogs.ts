import { useState } from 'react'
import type { TurnCheckpoint } from '../../lib/chat-fold'
import { useStructuralSharing } from '../../lib/structural-sharing'

export function useReadingDialogs() {
  const [findOpen, setFindOpen] = useState(false)
  const [turnsOpen, setTurnsOpen] = useState(false)
  const [sideQuestionOpen, setSideQuestionOpen] = useState(false)
  return { findOpen, setFindOpen, turnsOpen, setTurnsOpen, sideQuestionOpen, setSideQuestionOpen }
}

/** Open state of the screen's dialogs, opened from the toolbar, the palette, the thread or the panel. */
export function useConversationDialogs() {
  const [usageOpen, setUsageOpen] = useState(false)
  /** Turn whose workspace changes are proposed for undo, or whose restoration is proposed for cancelling. */
  const [restoreTarget, setRestoreTarget] = useState<{ checkpoint: TurnCheckpoint; undo: boolean } | null>(null)
  const [metaOpen, setMetaOpen] = useState(false)
  const [createProjectOpen, setCreateProjectOpen] = useState(false)
  /** “Continue in another CLI” dialog: switching tools requires confirmation. */
  const [handoffOpen, setHandoffOpen] = useState(false)
  const [moveProjectOpen, setMoveProjectOpen] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const reading = useReadingDialogs()
  const [instructionsOpen, setInstructionsOpen] = useState(false)
  const [cardLinkOpen, setCardLinkOpen] = useState(false)
  const [goalOpen, setGoalOpen] = useState(false)
  /** The phone's sheet of tools and state, and the title's own. */
  const [sessionOpen, setSessionOpen] = useState(false)
  const [renameOpen, setRenameOpen] = useState(false)

  // The memoized header takes them all: the same object until one of them changes.
  return useStructuralSharing({
    usageOpen,
    setUsageOpen,
    restoreTarget,
    setRestoreTarget,
    metaOpen,
    setMetaOpen,
    createProjectOpen,
    setCreateProjectOpen,
    handoffOpen,
    setHandoffOpen,
    moveProjectOpen,
    setMoveProjectOpen,
    exportOpen,
    setExportOpen,
    ...reading,
    instructionsOpen,
    setInstructionsOpen,
    cardLinkOpen,
    setCardLinkOpen,
    goalOpen,
    setGoalOpen,
    sessionOpen,
    setSessionOpen,
    renameOpen,
    setRenameOpen,
  })
}

export type ConversationDialogState = ReturnType<typeof useConversationDialogs>
