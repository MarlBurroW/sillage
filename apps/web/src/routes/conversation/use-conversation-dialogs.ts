import { useState } from 'react'
import type { TurnCheckpoint } from '../../lib/chat-fold'
import { useStructuralSharing } from '../../lib/structural-sharing'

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
  const [findOpen, setFindOpen] = useState(false)
  const [turnsOpen, setTurnsOpen] = useState(false)
  const [instructionsOpen, setInstructionsOpen] = useState(false)
  const [cardLinkOpen, setCardLinkOpen] = useState(false)
  const [goalOpen, setGoalOpen] = useState(false)
  /** The side-question panel above the composer: not a dialog, the thread stays readable beside it. */
  const [sideQuestionOpen, setSideQuestionOpen] = useState(false)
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
    findOpen,
    setFindOpen,
    turnsOpen,
    setTurnsOpen,
    instructionsOpen,
    setInstructionsOpen,
    cardLinkOpen,
    setCardLinkOpen,
    goalOpen,
    setGoalOpen,
    sideQuestionOpen,
    setSideQuestionOpen,
    sessionOpen,
    setSessionOpen,
    renameOpen,
    setRenameOpen,
  })
}

export type ConversationDialogState = ReturnType<typeof useConversationDialogs>
