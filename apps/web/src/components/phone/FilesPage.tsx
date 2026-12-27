import { useCallback, useLayoutEffect, useState, type ReactNode } from 'react'
import { useTranslate } from '../../lib/i18n'
import { useOverlayHistory } from '../../lib/overlay-history'
import { setPanelTree } from '../../lib/panel'
import { useWaitingElsewhere, type PhoneBack } from '../../lib/phone-nav'
import { FilesPane, useFilesView } from '../panel/FilesPane'
import { PhonePanelProvider } from './PanelPage'

const showTree = () => setPanelTree(true, false)

/**
 * Files on a page of their own, as in the tool panel: the tree, then the file opened from it, which
 * the chevron and Back leave for the tree before they leave the page.
 */
export function FilesPage({ scope, title, detail, mark, back }: {
  scope: string
  title?: ReactNode
  detail?: ReactNode
  mark?: ReactNode
  /** From the tree. */
  back: PhoneBack | null
}) {
  const t = useTranslate()
  const waiting = useWaitingElsewhere()
  const view = useFilesView(scope)
  // One comes for a file to choose, whatever the panel was left on: that choice is not a step to go
  // back from.
  const [arrived, setArrived] = useState(false)
  useLayoutEffect(() => {
    showTree()
    setArrived(true)
  }, [])
  const file = arrived && view === 'editor'
  const leaveFile = useCallback(showTree, [])
  useOverlayHistory(file, leaveFile, { ofPage: true })

  const above = file || !back ? { label: t('common.back'), go: leaveFile } : back
  return (
    <PhonePanelProvider value={{ back: above, waiting, earlier: null }}>
      <div className="flex h-full min-h-0 flex-col overflow-hidden pb-safe">
        <FilesPane key={scope} scope={scope} title={title} folder={detail} mark={mark} />
      </div>
    </PhonePanelProvider>
  )
}
