import { desktopFileAction, isNativeOpenHost, isNativeOpenPath } from '@sillage/protocol'
import { memo, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { useRemoteFiles } from '../../lib/remote-file-space'
import { useLinkedThread } from '../../lib/thread-host'
import { useCardRefs } from '../../lib/card-refs'
import { useOpenPanelFile } from '../../lib/editor-focus'
import { lineTarget } from '../../lib/editor-reveal'
import { citedFile, FileLinkContext, useKnownFiles } from '../../lib/file-links'
import { useLiveHtml } from '../../lib/live-html'
import { parseMarkdown, type MarkdownSegment, type MessageResources } from '../../lib/markdown'
import { useCardRefPreview } from '../board/CardRefPreview'
import { CodeBlock } from './CodeBlock'
import { CodeExcerpt } from './CodeExcerpt'
import { useFileRefPreview } from './FileRefPreview'
import { ImageViewer } from '../windows'
import type { ViewerImage } from './ImageViewer'
import { RemoteReferences } from '../../lib/machine-follow'
import { RemoteSessionRef } from '../machines/RemoteSessionRef'
import { useReferenceSlots, useSessionReferencePortals } from './SessionReferencePortals'
import { useSessionReferences } from '../../lib/session-references'
import { MarkdownTable } from './MarkdownTable'
import { MockupCard } from './MockupCard'
import { AgentMessageContext } from '../../lib/mockups'
import { desktopFiles, nativeApps, showOnDisk } from '../../lib/native-open'
import { OpenWithMenu, type OpenWithRequest } from './OpenWithMenu'

/**
 * Markdown rendering split into React code blocks and tables with toolbars; other content remains
 * markdown-it HTML styled by sg-markdown rules.
 */
/**
 * base is the rendered file's directory when available, resolving relative links there instead of
 * at workspace root.
 */
type MarkdownProps = { text: string; base?: string; resources?: MessageResources }
export function Markdown(props: MarkdownProps) {
  return useLinkedThread() ? <LinkedMarkdown {...props} /> : <LocalMarkdown {...props} />
}

function LinkedMarkdown({ text, resources }: MarkdownProps) {
  const remote = useRemoteFiles()
  const root = useRef<HTMLDivElement>(null)
  const projectId = useContext(RemoteReferences)?.projectId
  const linkedFiles = !!remote
  const options = useMemo(() => ({ linked: true, projectId, linkedFiles, origin: window.location.origin,
    resources: linkedFiles ? resources : undefined }), [projectId, linkedFiles, resources])
  const found = useMemo(() => parseMarkdown(text, options), [text, options])
  const known = useKnownFiles(found.candidates, remote?.lookup ?? null)
  const segments = useMemo(() => linkedFiles && [...found.candidates].some(path => known.has(path))
    ? parseMarkdown(text, { ...options, knownFiles: known }).segments
    : found.segments, [found, known, linkedFiles, text, options])
  const open = useCallback((event: MouseEvent<HTMLDivElement>) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>('button[data-sg-path]')
    const path = target?.dataset.sgPath
    if (!remote || !path || !known.has(path)) return
    event.preventDefault()
    const spec = target.dataset.sgLine
    remote.open({ source: 'reference', path, reveal: spec ? lineTarget(spec) : null })
  }, [known, remote])
  const references = useReferenceSlots(root, segments, id => <RemoteSessionRef id={id} />)
  return <div ref={root} className="sg-reading flex flex-col gap-3">
    {segments.map((segment, index) => renderSegment(segment, index, open))}
    {references}
  </div>
}

function LocalMarkdown({ text, base, resources }: MarkdownProps) {
  const [viewer, setViewer] = useState<{ images: ViewerImage[]; index: number } | null>(null)
  const [openWith, setOpenWith] = useState<OpenWithRequest | null>(null)
  const conversationId = useContext(FileLinkContext)
  const openPanelFile = useOpenPanelFile()
  // Project cards, when the screen has context: turn their card:12 references into links.
  const { projectId, cards: cardsByNumber } = useCardRefs()
  const cards = useMemo(() => (cardsByNumber.size > 0 ? new Set(cardsByNumber.keys()) : undefined), [cardsByNumber])
  const cardRefs = useCardRefPreview(projectId, cardsByNumber)
  const fileRefs = useFileRefPreview(conversationId, (path, target) => {
    if (conversationId) openPanelFile(conversationId, path, target)
  })
  const { sessions, ids: sessionIds, anyProject, loading: loadingSessions } = useSessionReferences(projectId ?? (conversationId ? null : undefined))
  const root = useRef<HTMLDivElement>(null)
  const origin = window.location.origin
  const folderLinks = !!conversationId && !!desktopFiles()
  // Only an agent's message shows mockups: elsewhere an HTML file stays a link.
  const imageVersion = useContext(AgentMessageContext) ?? undefined
  const mockups = !!imageVersion && conversationId !== null

  // First pass collects cited paths without file links; its HTML displays while awaiting the server.
  const found = useMemo(
    () => parseMarkdown(text, { scope: conversationId ?? undefined, base, cards, sessionIds, projectId: projectId ?? null, anyProject, origin, resources, mockups, imageVersion, folderLinks }),
    [text, conversationId, base, cards, sessionIds, projectId, anyProject, origin, resources, mockups, imageVersion, folderLinks],
  )
  const known = useKnownFiles(found.candidates)

  // Second pass with known files, skipped when none match candidates, the common case.
  const linkable = useMemo(
    () => [...found.candidates].some((path) => known.has(path)),
    [found.candidates, known],
  )
  const segments = useMemo(
    () =>
      linkable
        ? parseMarkdown(text, { knownFiles: known, scope: conversationId ?? undefined, base, cards, sessionIds, projectId: projectId ?? null, origin, resources, mockups, imageVersion, folderLinks })
            .segments
        : found.segments,
    [linkable, text, known, conversationId, base, cards, found.segments, sessionIds, projectId, origin, resources, mockups, imageVersion, folderLinks],
  )

  const sessionRefs = useSessionReferencePortals({ root, segments, sessions, loading: loadingSessions })

  /**
   * Open cited paths through one delegated container listener: injected HTML has no React component
   * for individual onClick handlers.
   */
  const open = (event: MouseEvent<HTMLDivElement>) => {
    const element = event.target as HTMLElement
    const image = element instanceof HTMLImageElement ? element : element.closest('button, a')?.querySelector('img')
    if (image) {
      event.preventDefault()
      image.closest<HTMLElement>('button, a')?.focus()
      const all = [...event.currentTarget.closest('.sg-reading')!.querySelectorAll('img')]
      setViewer({ images: all.map((entry) => ({ src: entry.src, alt: entry.alt })), index: all.indexOf(image) })
      return
    }
    const target = (event.target as HTMLElement).closest<HTMLElement>('[data-sg-path]')
    const path = target?.dataset.sgPath
    if (!target || !path || !conversationId) return

    event.preventDefault()
    const line = target.dataset.sgLine
    if (desktopFiles()) {
      if (citedFile(conversationId, path).directory) {
        showOnDisk(path, conversationId)
        return
      }
      const action = !line && desktopFileAction(path)
      if (action === 'reveal') {
        showOnDisk(path, conversationId)
        return
      }
      if (action === 'open') {
        target.focus({ preventScroll: true })
        setOpenWith({ scope: conversationId, path, anchor: target, apps: { available: true, apps: [], canReveal: true }, external: true })
        return
      }
    }
    if (line || !isNativeOpenPath(path) || !isNativeOpenHost(window.location.host)) {
      openPanelFile(conversationId, path, line ? lineTarget(line) : null)
      return
    }
    // Office documents and PDFs: offer the machine's applications, when the browser runs on it.
    const scope = conversationId
    target.focus({ preventScroll: true })
    void nativeApps(scope, path).then((apps) => {
      // A slow system lookup must not steal focus after the reader has moved on.
      if (document.activeElement !== target) return
      if (apps.available) setOpenWith({ scope, path, anchor: target, apps })
      else openPanelFile(scope, path, null)
    })
  }
  // The same function throughout, for the parts below to skip what a live message did not change.
  const latest = useRef(open)
  useLayoutEffect(() => { latest.current = open })
  const onClick = useCallback((event: MouseEvent<HTMLDivElement>) => latest.current(event), [])

  return (
    // Listen on the whole container, not per segment: card references can occur inside separately
    // rendered table cells.
    <div ref={root} className="sg-reading flex flex-col gap-3" {...combineHandlers(cardRefs.handlers, fileRefs.handlers)}
      onErrorCapture={({ target }) => {
        // Match an unconfirmed file link: leave only the alt text if neither copy nor live file exists.
        if (imageVersion && target instanceof HTMLImageElement) {
          target.closest('button.sg-file-image[data-sg-path]')?.replaceWith(target.alt)
        }
      }}>
      {viewer && <ImageViewer images={viewer.images} initialIndex={viewer.index} onClose={() => setViewer(null)} />}
      {openWith && <OpenWithMenu request={openWith} onClose={() => setOpenWith(null)}
        onOpenInPanel={() => openPanelFile(openWith.scope, openWith.path, null)} />}
      {cardRefs.preview}
      {fileRefs.preview}
      {sessionRefs}
      {segments.map((segment, index) => {
        const key = `${segment.kind}-${index}`
        if (segment.kind === 'excerpt') {
          return (
            <CodeExcerpt
              key={key}
              scope={conversationId}
              path={segment.path}
              spec={segment.spec}
              onOpen={(path, target) => { if (conversationId) openPanelFile(conversationId, path, target) }}
            />
          )
        }
        if (segment.kind === 'mockups') {
          return (
            <MockupCard
              key={key}
              conversationId={conversationId!}
              items={segment.items}
              onOpen={(path) => { if (conversationId) openPanelFile(conversationId, path, null) }}
            />
          )
        }
        return renderSegment(segment, index, onClick)
      })}
    </div>
  )
}

function renderSegment(segment: MarkdownSegment, index: number, onClick: (event: MouseEvent<HTMLDivElement>) => void) {
  const key = `${segment.kind}-${index}`
  switch (segment.kind) {
    case 'code': return <CodeBlock key={key} language={segment.language} code={segment.code} />
    case 'table': return <MarkdownTable key={key} html={segment.html} rows={segment.rows} onClick={onClick} />
    case 'html': return <MarkdownHtml key={key} html={segment.html} onClick={onClick} />
    default: return null
  }
}

/** Both previews listen on the same container; each ignores events outside its own links. */
function combineHandlers<A extends Record<string, (event: never) => void>, B extends Record<string, (event: never) => void>>(a: A, b: B) {
  const merged: Record<string, (event: never) => void> = { ...a }
  for (const [name, handler] of Object.entries(b)) {
    const first = a[name]
    merged[name] = first ? (event: never) => { first(event); handler(event) } : handler
  }
  return merged as A & B
}

const MarkdownHtml = memo(function MarkdownHtml({ html, onClick }: { html: string; onClick: (event: MouseEvent<HTMLDivElement>) => void }) {
  const element = useRef<HTMLDivElement>(null)
  return <div ref={element} className="sg-markdown" onClick={onClick} dangerouslySetInnerHTML={useLiveHtml(element, html)} />
})
