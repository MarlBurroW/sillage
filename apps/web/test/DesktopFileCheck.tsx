import { Markdown } from '../src/components/chat/Markdown'
import { FilesPane } from '../src/components/panel/FilesPane'
import { usePanelOpen } from '../src/lib/panel'
import { FileLinkContext } from '../src/lib/file-links'

/** Thread and its file panel, without the rest of the session shell. */
export function DesktopFileCheck({ text }: { text: string }) {
  const open = usePanelOpen()
  return <FileLinkContext.Provider value="session">
    <main className="flex h-screen flex-col gap-4 bg-canvas p-4 text-ink">
      <Markdown text={text} />
      {open ? <div data-panel="workspace" data-files-scope="session" className="flex min-h-0 flex-1">
        <FilesPane scope="session" />
      </div> : null}
    </main>
  </FileLinkContext.Provider>
}
