import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import type { JobInfo } from '@sillage/opencode-bindings/v2'
import type { ContentBlock } from '@sillage/protocol'
import { MAX_INLINE_IMAGE_BYTES, readImage } from '../../inline-image.js'
import { isUnder } from '../../paths.js'
import type { RunnerContext } from '../../types.js'

type ImageJob = Extract<JobInfo, { kind: 'image' }>

/** No file names from free text. Confirm each exact output against the job's stem, including
 * its index and actual extension. Probed on 2.7.0: the second file ends in -1, even after a
 * partial save. A changed or missing report leaves the normal job summary intact. */
export function renderedImages(job: ImageJob, summary: string, ctx: Pick<RunnerContext, 'cwd' | 'outputsDir'>): ContentBlock[] {
  const start = /^(?:Image request finished\. )?Saved (?:image|(\d+)(?: of \d+)? images): /.exec(summary)
  if (!start || !job.path || !isAbsolute(job.path)) return []
  const stem = resolve(job.path)
  const roots = [ctx.cwd]
  if (ctx.outputsDir) roots.push(ctx.outputsDir)
  // OpenCode's default location is outside the project. Only this very session's directory
  // qualifies, without following a link in the temporary tree into another directory.
  if (/^ses_[\w-]+$/.test(job.sessionID) && dirname(stem) === join(tmpdir(), 'opencode', 'images', job.sessionID)) roots.push(tmpdir())
  const root = roots.find(dir => isUnder(dir, dirname(stem)))
  if (!root) return []
  const blocks: ContentBlock[] = []
  let remaining = MAX_INLINE_IMAGE_BYTES
  let files = summary.slice(start[0].length)
  const count = Math.min(Number(start[1] ?? 1), 16)
  for (let i = 0; i < count && remaining > 0; i++) {
    const path = i === 0 ? stem : stem + '-' + i
    if (!files.startsWith(path)) break
    const ext = /^\.(?:png|jpg|webp|gif)(?=, | \()/.exec(files.slice(path.length))?.[0]
    if (!ext) break
    const file = path + ext
    files = files.slice(file.length + 2)
    try {
      if (realpathSync(file) !== join(realpathSync(root), relative(root, file))) continue
    } catch { continue }
    const image = readImage(root, file, { remaining, rasterOnly: true })
    if (!image) continue
    remaining -= image.size
    blocks.push({ type: 'image', mimeType: image.mediaType, url: `data:${image.mediaType};base64,${image.data}` })
  }
  return blocks
}
