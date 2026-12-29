import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { BenchmarkDeliverable } from '@sillage/protocol'
import { VIEWPORT_WIDTHS } from '../../lib/benchmark-outputs'
import type { OutputsLayout } from '../../lib/benchmarks'
import { formatBytes } from '../../lib/format'
import { cx } from '../ui'

/** Enough source to judge a file side by side; the whole file opens in a tab. */
const TEXT_PREVIEW_BYTES = 64 * 1024

/** What stands where there is nothing to show. */
export function Nothing({ children }: { children: ReactNode }) {
  return <p className="flex h-full items-center justify-center px-4 text-center text-xs text-ink-faint">{children}</p>
}

/** A file as it is best looked at, in the box it is given. */
export function FileView({ file, url, viewport, still }: { file: BenchmarkDeliverable; url: string; viewport: OutputsLayout['viewport']; still?: boolean }) {
  const name = file.path.split('/').pop() ?? file.path
  switch (file.kind) {
    case 'page':
      return <PageFrame title={file.path} url={url} viewport={viewport} still={still} />
    case 'image':
      return <img src={url} alt={name} loading="lazy" className="size-full object-contain" />
    case 'video':
      return <video controls preload="metadata" src={url} className="size-full bg-black" />
    case 'audio':
      return <div className="flex h-full items-center px-4"><audio controls preload="metadata" src={url} className="w-full" /></div>
    case 'pdf':
      return <iframe title={file.path} src={url} className="size-full" />
    case 'text':
      return <TextPreview url={url} />
    default:
      return <Nothing>{name} · {formatBytes(file.sizeBytes)}</Nothing>
  }
}

/**
 * A page at the width it was asked to be judged at. Wider than the card, the frame is scaled down
 * rather than cropped: three desktop pages side by side stay three desktop pages, only smaller.
 */
export function PageFrame({ title, url, viewport, still = false }: {
  title: string
  url: string
  viewport: OutputsLayout['viewport']
  /** A picture of it: out of the keyboard's way, loaded when it comes into view. */
  still?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState({ width: 0, height: 0 })
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const observer = new ResizeObserver(() => setBox({ width: element.clientWidth, height: element.clientHeight }))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const target = viewport === 'fit' ? null : VIEWPORT_WIDTHS[viewport]
  const scale = target && box.width ? Math.min(1, box.width / target) : 1

  return (
    <div ref={ref} className="size-full overflow-hidden" data-output-scale={scale.toFixed(3)}>
      {/* Sandboxed twice: by this attribute and by the policy the route sends with the page. */}
      <iframe
        title={title}
        src={url}
        tabIndex={still ? -1 : undefined}
        loading={still ? 'lazy' : undefined}
        sandbox="allow-scripts allow-forms allow-popups allow-modals"
        referrerPolicy="no-referrer"
        className="block border-0 bg-white"
        style={target ? {
          width: target,
          height: box.height / scale,
          transform: `scale(${scale})`,
          transformOrigin: 'top left',
          marginLeft: Math.max(0, (box.width - target * scale) / 2),
        } : { width: '100%', height: '100%' }}
      />
    </div>
  )
}

function TextPreview({ url }: { url: string }) {
  const { data, isError } = useQuery({
    queryKey: ['benchmark-preview', url],
    queryFn: async () => {
      const response = await fetch(url, { headers: { range: `bytes=0-${TEXT_PREVIEW_BYTES - 1}` } })
      if (!response.ok) throw new Error(String(response.status))
      return response.text()
    },
    staleTime: Infinity,
  })
  if (isError) return <Nothing>—</Nothing>
  return (
    <pre className={cx('size-full overflow-auto p-3 font-mono text-xs whitespace-pre-wrap text-ink-soft', data === undefined && 'animate-pulse')}>
      {data ?? ' '}
    </pre>
  )
}
