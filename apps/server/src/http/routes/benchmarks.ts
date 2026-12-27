import { createReadStream } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { BENCHMARK_PREVIEW_PREFIX, BENCHMARK_SHARE_PREFIX, BENCHMARK_SLIDES_FILE, UNREADABLE_HEADER, benchmarkInputIsImage, benchmarkShareOptionsSchema, publishBenchmarkShareBodySchema, createBenchmarkBodySchema, updateBenchmarkSettingsBodySchema, updateBenchmarkLineupBodySchema, updateBenchmarkComparisonsBodySchema, rateBenchmarkRunBodySchema, followUpBenchmarkRunsBodySchema, type BenchmarkDto, type BenchmarkShareOptions } from '@sillage/protocol'
import { PREVIEW_POLICY, previewType } from '../../benchmarks/deliverables.js'
import type { BenchmarkRunner } from '../../benchmarks/runner.js'
import { BenchmarkShares } from '../../benchmarks/share.js'
import { renderShareUnavailable } from '../../benchmarks/share-page.js'
import { SHARE_PAGE_CSP } from '../../benchmarks/share-policy.js'
import { streamArchive } from '../../workspace-archive.js'
import { attachmentHeader } from '../attachment-header.js'
import { resolveRealInside } from '../../workspace.js'
import type { AppContext } from '../context.js'
import { badRequest, notFound } from '../errors.js'
import { parseQuery, queryFlag } from '../query.js'
import { parseRange } from '../range.js'
import { requireUser } from '../require-user.js'
import { detach } from '../../detach.js'

/** Personal benchmarks: each account sees and controls only its own, like its discussions. */
export function registerBenchmarkRoutes(app: FastifyInstance, ctx: AppContext, runner: BenchmarkRunner): void {
  const shares = new BenchmarkShares(ctx, runner)

  app.get('/api/benchmarks', async (request, reply): Promise<BenchmarkDto[]> => {
    const user = requireUser(request)
    return runner.list(user.id, (count) => reply.header(UNREADABLE_HEADER, count))
  })

  app.post('/api/benchmarks', async (request, reply) => {
    const user = requireUser(request)
    const body = createBenchmarkBodySchema.parse(request.body)
    const row = await runner.create(user.id, body)
    return reply.status(201).send(runner.dto(row))
  })

  app.get('/api/benchmarks/:id', async (request): Promise<BenchmarkDto> => {
    const user = requireUser(request)
    const row = runner.load((request.params as { id: string }).id, user.id)
    return runner.dto(row)
  })

  app.put('/api/benchmarks/:id/settings', async (request): Promise<BenchmarkDto> => {
    const user = requireUser(request)
    const row = runner.load((request.params as { id: string }).id, user.id)
    runner.updateSettings(row.id, updateBenchmarkSettingsBodySchema.parse(request.body))
    return runner.dto(runner.load(row.id, user.id))
  })

  /** Continuing a benchmark: the whole ordered lineup, with new variants, names and removals. */
  app.put('/api/benchmarks/:id/lineup', async (request): Promise<BenchmarkDto> => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    await runner.updateLineup(id, user.id, updateBenchmarkLineupBodySchema.parse(request.body))
    return runner.dto(runner.load(id, user.id))
  })

  app.put('/api/benchmarks/:id/comparisons', async (request): Promise<BenchmarkDto> => {
    const user = requireUser(request)
    const row = runner.load((request.params as { id: string }).id, user.id)
    runner.updateComparisons(row.id, updateBenchmarkComparisonsBodySchema.parse(request.body).comparisons)
    return runner.dto(runner.load(row.id, user.id))
  })

  app.post('/api/benchmarks/:id/cancel', async (request): Promise<BenchmarkDto> => {
    const user = requireUser(request)
    const row = runner.load((request.params as { id: string }).id, user.id)
    await runner.cancel(row.id)
    return runner.dto(runner.load(row.id, user.id))
  })

  app.post('/api/benchmarks/:id/rerun', async (request, reply) => {
    const user = requireUser(request)
    const row = await runner.rerun((request.params as { id: string }).id, user.id)
    return reply.status(201).send(runner.dto(row))
  })

  app.put('/api/benchmarks/:id/runs/:runId/rating', async (request): Promise<BenchmarkDto> => {
    const user = requireUser(request)
    const { id, runId } = request.params as { id: string; runId: string }
    const row = runner.load(id, user.id)
    const body = rateBenchmarkRunBodySchema.parse(request.body)
    runner.rate(row.id, runId, body.rating, body.note)
    return runner.dto(row)
  })

  /** Continues finished runs with the same correction; they reopen and are measured again at settlement. */
  app.post('/api/benchmarks/:id/follow-ups', async (request): Promise<BenchmarkDto> => {
    const user = requireUser(request)
    const row = runner.load((request.params as { id: string }).id, user.id)
    const body = followUpBenchmarkRunsBodySchema.parse(request.body)
    await runner.followUp(row.id, body.runIds, body.text)
    return runner.dto(runner.load(row.id, user.id))
  })

  app.delete('/api/benchmarks/:id', async (request, reply) => {
    const user = requireUser(request)
    const row = runner.load((request.params as { id: string }).id, user.id)
    // Folders go once their rows are gone: a refresh finishing in between then either swapped
    // before this removal, or finds its link deleted and removes what it wrote.
    const links = shares.linksOf(row.id)
    await runner.delete(row.id)
    await shares.removeFolders(links)
    return reply.status(204).send()
  })

  // --- Sharing -------------------------------------------------------------------

  app.get('/api/benchmarks/:id/share', async (request, reply) => {
    const user = requireUser(request)
    reply.header('cache-control', 'no-store')
    return shares.state((request.params as { id: string }).id, user.id)
  })

  app.post('/api/benchmarks/:id/share', async (request, reply) => {
    const user = requireUser(request)
    const { expiresAt, ...options } = publishBenchmarkShareBodySchema.parse(request.body)
    return reply.status(201).send(await shares.publish((request.params as { id: string }).id, user.id, options, expiresAt))
  })

  app.delete('/api/benchmarks/:id/share/:shareId', async (request, reply) => {
    const user = requireUser(request)
    const { id, shareId } = request.params as { id: string; shareId: string }
    await shares.revoke(id, shareId, user.id)
    return reply.status(204).send()
  })

  /** Regenerates a published link under the same address, with the options it was published with. */
  app.post('/api/benchmarks/:id/share/:shareId/refresh', async (request) => {
    const user = requireUser(request)
    const { id, shareId } = request.params as { id: string; shareId: string }
    return shares.refresh(id, shareId, user.id)
  })

  /** A GET so the browser downloads it as a file; the options travel as one JSON parameter. */
  app.get('/api/benchmarks/:id/archive', async (request, reply) => {
    const user = requireUser(request)
    const archive = await shares.archive((request.params as { id: string }).id, user.id, shareOptionsParam(request))
    const stream = streamArchive(archive.items)
    stream.once('close', () => detach(archive.dispose(), 'benchmark archive cleanup'))
    return reply
      .header('content-type', 'application/zip')
      .header('content-disposition', attachmentHeader(archive.filename))
      .header('x-content-type-options', 'nosniff')
      .header('cache-control', 'no-store')
      .send(stream)
  })

  /**
   * The owner's rendering of the shared page or of the slideshow over the run folders: to check a
   * publication before sending it, and to present from the app. Navigations to `/api/` never get
   * the app shell from the service worker. Same policy as a publication: the documents only run
   * their pinned scripts and frame the productions through the sandboxed preview route.
   */
  app.get('/api/benchmarks/:id/live/:document', async (request, reply) => {
    const user = requireUser(request)
    const { id, document } = request.params as { id: string; document: string }
    if (document !== 'page' && document !== 'slides') throw notFound('not_found', 'Not found.')
    const html = await shares.live(id, user.id, shareOptionsParam(request), document)
    return reply
      .header('content-security-policy', SHARE_PAGE_CSP)
      .header('cache-control', 'no-store')
      .header('referrer-policy', 'no-referrer')
      .header('x-content-type-options', 'nosniff')
      .header('x-robots-tag', 'noindex, nofollow, noarchive')
      .type('text/html; charset=utf-8')
      .send(html)
  })

  /**
   * A file given with the prompt, for its owner: the thumbnails of the benchmark page and of the
   * live renderings. Images display and anything else downloads, under the productions' sandbox:
   * an SVG opened alone would otherwise run its scripts on Sillage's own origin.
   */
  app.get('/api/benchmarks/:id/inputs/:index', async (request, reply) => {
    const user = requireUser(request)
    const { id, index } = request.params as { id: string; index: string }
    const input = /^\d{1,3}$/.test(index) ? runner.inputFiles(id, user.id)[Number(index)] : undefined
    const info = input ? await stat(input.absolute).catch(() => null) : null
    if (!input || !info?.isFile()) throw notFound('file_not_found', 'File not found.')
    const image = benchmarkInputIsImage(input)
    return reply
      .type(image ? input.mimeType : 'application/octet-stream')
      .header('content-security-policy', PREVIEW_POLICY)
      .header('x-content-type-options', 'nosniff')
      .header('content-disposition', `${image ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(input.filename)}`)
      // A benchmark keeps the files it was created with: a rerun is a new benchmark.
      .header('cache-control', 'private, max-age=31536000, immutable')
      .header('content-length', info.size)
      .send(createReadStream(input.absolute))
  })

  // Without the trailing slash the page's relative links would resolve one level too high.
  app.get(`${BENCHMARK_SHARE_PREFIX}:token`, { logLevel: 'silent' }, (request, reply) => {
    const { token } = request.params as { token: string }
    return reply.redirect(`${BENCHMARK_SHARE_PREFIX}${encodeURIComponent(token)}/`, 308)
  })

  /**
   * A published benchmark: the page and its slideshow at the root, the copied productions under
   * `runs/`. The two documents only run their own pinned scripts; the productions get the same
   * sandbox as the owner's previews.
   */
  app.get(`${BENCHMARK_SHARE_PREFIX}:token/*`, { logLevel: 'silent' }, async (request, reply) => {
    const { token, '*': rest } = request.params as { token: string; '*': string }
    reply
      .header('cache-control', 'private, no-store')
      .header('referrer-policy', 'no-referrer')
      .header('x-content-type-options', 'nosniff')
      .header('x-robots-tag', 'noindex, nofollow, noarchive')
    const root = shares.publicRoot(token)
    if (!root || !(await stat(join(root, 'index.html')).catch(() => null))?.isFile()) {
      const locale = /^fr(?:[-,;]|$)/i.test(request.headers['accept-language'] ?? '') ? 'fr' : 'en'
      return reply.code(404).header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'").type('text/html; charset=utf-8').send(renderShareUnavailable(locale))
    }
    const document = !rest || rest === 'index.html' ? 'index.html' : rest === BENCHMARK_SLIDES_FILE ? BENCHMARK_SLIDES_FILE : null
    if (document && (await stat(join(root, document)).catch(() => null))?.isFile()) {
      return reply.header('content-security-policy', SHARE_PAGE_CSP).type('text/html; charset=utf-8').send(createReadStream(join(root, document)))
    }
    return sendSandboxed(request, reply, root, rest)
  })

  /**
   * What a run produced, served for side-by-side previews: a page with its own scripts and
   * styles, images, media. Public behind the run's token because the sandbox policy gives the
   * page an opaque origin whose subresource requests carry no session cookie. The policy also
   * means a page cannot use the viewer's session, even opened alone in a tab.
   */
  app.get(`${BENCHMARK_PREVIEW_PREFIX}:token/*`, async (request, reply) => {
    const { token, '*': rest } = request.params as { token: string; '*': string }
    const root = runner.previewRoot(token)
    if (!root) throw notFound('preview_not_found', 'Preview not found.')
    return sendSandboxed(request, reply, root, rest)
  })
}

/** `?download=1` saves the file instead of showing it. */
const downloadQuerySchema = z.object({ download: queryFlag })

/**
 * Sends one file of an agent's production under the sandbox policy. Shared by the owner's
 * previews and the public snapshots: both serve untrusted pages from Sillage's own host.
 */
async function sendSandboxed(request: FastifyRequest, reply: FastifyReply, root: string, rest: string): Promise<FastifyReply> {
  const relative = decodeURIComponent(rest || '')
  let absolute = await resolveRealInside(root, relative || '.')
  let info = await stat(absolute).catch(() => null)
  // A folder serves its index, as a static host would: links to `./` keep working.
  if (info?.isDirectory()) {
    absolute = await resolveRealInside(root, join(relative, 'index.html'))
    info = await stat(absolute).catch(() => null)
  }
  if (!info?.isFile()) throw notFound('file_not_found', 'File not found.')
  // Open the checked real path, not the one a symlink could swap afterwards.
  const real = await realpath(absolute)
  const { download } = parseQuery(downloadQuerySchema, request)

  reply
    .header('content-type', previewType(real))
    .header('content-security-policy', PREVIEW_POLICY)
    // The sandbox gives the page an opaque origin, so its module scripts, fonts and own fetches are
    // cross-origin requests from `null`: without this, a page split into `main.js` and friends
    // stayed blank (card:344). The file is already public behind its token, and no cookie is read.
    .header('access-control-allow-origin', '*')
    .header('x-content-type-options', 'nosniff')
    .header('referrer-policy', 'no-referrer')
    .header('cache-control', 'no-store')
    .header('accept-ranges', 'bytes')
    .header('content-disposition', `${download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(basename(real))}`)

  const range = parseRange(request.headers.range, info.size)
  if (range === 'unsatisfiable') return reply.code(416).header('content-range', `bytes */${info.size}`).send()
  if (range) {
    return reply
      .code(206)
      .header('content-range', `bytes ${range.start}-${range.end}/${info.size}`)
      .header('content-length', range.end - range.start + 1)
      .send(createReadStream(real, { start: range.start, end: range.end }))
  }
  return reply.header('content-length', info.size).send(createReadStream(real))
}

/**
 * Share options carried by a GET (archive, live renderings) as one JSON parameter: a plain link
 * the browser can follow or download. Old payloads still parse, every new field has a default.
 */
function shareOptionsParam(request: FastifyRequest): BenchmarkShareOptions {
  const { options } = parseQuery(z.object({ options: z.string().max(8000) }), request)
  let parsed: unknown
  try {
    parsed = JSON.parse(options)
  } catch {
    throw badRequest('invalid_options', 'Invalid options.')
  }
  return benchmarkShareOptionsSchema.parse(parsed)
}
