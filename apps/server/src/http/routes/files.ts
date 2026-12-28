import { isUtf8 } from 'node:buffer'
import { createHash } from 'node:crypto'
import { constants, createReadStream } from 'node:fs'
import { open, readFile, realpath, stat, writeFile } from 'node:fs/promises'
import { basename, extname, isAbsolute, relative, resolve, sep } from 'node:path'
import type { FastifyInstance } from 'fastify'
import {
  MAX_EDITABLE_BYTES,
  MAX_MOCKUP_BYTES,
  VIEWABLE_DOCUMENT_TYPES,
  VIEWABLE_IMAGE_TYPES,
  VIEWABLE_MEDIA_TYPES,
  VIEWABLE_MODEL_TYPES,
  filePathQuerySchema,
  fileWriteBodySchema,
  filesExistBodySchema,
  isMockupPath,
  isNativeOpenPath,
  mockupQuerySchema,
  nativeOpenBodySchema,
  type CheckedPathsDto,
  type FileContentDto,
  type NativeAppsDto,
} from '@sillage/protocol'
import { conversationOutputsFile, conversationOutputsRoot, isConversationOutputsPath, outputsConversation } from '../../conversations/outputs.js'
import { readableConversation } from '../../conversations/access.js'
import { MISSING_PAGE, MOCKUP_POLICY, mockupPage } from '../../mockups/page.js'
import { MockupStore } from '../../mockups/store.js'
import { canOpenNative, canReveal, isLocalRequest, launch, listApps, openCommand } from '../../native-open.js'
import { outsideFilePath } from '../../outside-files.js'
import { listProjectFolders } from '../../projects/folders.js'
import { resolveRealInside, resolveWritableInside } from '../../workspace.js'
import { workspaceImagePath } from '../../workspace-images.js'
import { attachmentHeader } from '../attachment-header.js'
import { parseRange } from '../range.js'
import type { AppContext } from '../context.js'
import { DomainError, notFound, badRequest, forbidden, conflict } from '../errors.js'
import { parseQuery } from '../query.js'
import { requireUser } from '../require-user.js'
import { fileWorkspaceScopes } from './workspace-scopes.js'

/** Bytes inspected to detect binary files. Headers suffice: binary formats nearly always contain null bytes near the start, and reading entire files would incur the very cost this avoids. */
const SNIFF_BYTES = 8192

function extensionOf(path: string): string {
  return extname(path).replace('.', '').toLowerCase()
}

/** Types the raw route serves. */
function viewableType(extension: string): string | undefined {
  return VIEWABLE_IMAGE_TYPES[extension]
    ?? VIEWABLE_DOCUMENT_TYPES[extension]
    ?? VIEWABLE_MEDIA_TYPES[extension]
    ?? VIEWABLE_MODEL_TYPES[extension]
}

/**
 * Body limit for saving a file. JSON escaping inflates content: quotes, backslashes and line
 * breaks take two bytes, control characters six. With the server default, which equals the
 * editable maximum, a file could open and then never save.
 */
const WRITE_BODY_LIMIT = 6 * MAX_EDITABLE_BYTES + 64 * 1024

/** Disk file fingerprint. Size and modification time avoid hashing content: the filesystem supplies both without rereading the file, and distinct writes produce different pairs. */
function fingerprint(size: number, mtimeMs: number, absolute: string): string {
  // A session can move projects: identical metadata in another folder is not the file being edited.
  return `${size}:${Math.round(mtimeMs)}:${createHash('sha256').update(absolute).digest('hex').slice(0, 16)}`
}

/** Workspace file reads and writes for the panel editor. Invariant I2 does not apply: files are live disk state rather than events. Nothing here is journaled. */
export function registerFileRoutes(app: FastifyInstance, ctx: AppContext): void {
  const mockups = new MockupStore(ctx.db, ctx.config.paths.data)

  const canRead = (conversationId: string, userId: string): boolean => {
    try {
      readableConversation(ctx.db, conversationId, userId)
      return true
    } catch {
      return false
    }
  }

  // Conversation and project scopes: see `workspace-scopes.ts`.
  for (const { base, cwdOf } of fileWorkspaceScopes) {
    /** Any project viewer can read and write, including shared projects. */
    const workspaceOf = (id: string, userId: string): string => cwdOf(ctx.db, id, userId)

    // A worktree created during a turn is linked without changing the CLI's resume cwd.
    // Only image reads use this fallback; editor writes retain their workspace boundary.
    const imagePath = (id: string, userId: string, path: string): Promise<string> =>
      workspaceImagePath(ctx.db, workspaceOf(id, userId), base === '/api/conversations/:id' ? id : null, userId, path, conversationOutputsRoot(ctx.config.paths.data))

    /** Additional folders of the scope's project: a thread cites their files by absolute path. */
    const projectFoldersOf = (id: string, userId: string): string[] => {
      const projectId = base === '/api/conversations/:id'
        ? readableConversation(ctx.db, id, userId).projectId
        : base === '/api/projects/:id' ? id : null
      return projectId ? listProjectFolders(ctx.db, projectId).map((folder) => folder.path) : []
    }

    /**
     * Real path behind a path this scope may cite, for every route below. A conversation outputs
     * folder answers for itself, whatever the workspace: a reader of its conversation reads and
     * writes it, anyone else gets a 404 that reveals nothing. Then the workspace, which keeps its
     * own errors for relative paths. An absolute path outside it may still name a file in one of
     * the project's folders, or anywhere else when the admin allows files outside projects.
     */
    const locate = async (id: string, userId: string, path: string, mode: 'read' | 'write'): Promise<string> => {
      const outputsRoot = conversationOutputsRoot(ctx.config.paths.data)
      if (isConversationOutputsPath(outputsRoot, path)) {
        const file = await conversationOutputsFile(ctx.db, outputsRoot, userId, path)
        if (!file) throw notFound('file_not_found', 'File not found.')
        return file
      }
      const inside = (root: string) => mode === 'read' ? resolveRealInside(root, path) : resolveWritableInside(root, path)
      try {
        return await inside(workspaceOf(id, userId))
      } catch (err) {
        if (!isAbsolute(path) || !(err instanceof DomainError) || err.code !== 'path_outside_workspace') throw err
      }
      for (const folder of projectFoldersOf(id, userId)) {
        const found = await inside(folder).catch(() => null)
        if (found) return found
      }
      return outsideFilePath(ctx.db, path, mode)
    }

    /** Images also resolve in the conversation's linked worktrees; `locate` adds what lies outside the workspace. */
    const readImage = (id: string, userId: string, path: string): Promise<string> =>
      imagePath(id, userId, path).catch((err: unknown) => isAbsolute(path) ? locate(id, userId, path, 'read') : Promise.reject(err))

    app.get(`${base}/file`, async (request): Promise<FileContentDto> => {
      const user = requireUser(request)
      const { id } = request.params as { id: string }
      const { path } = parseQuery(filePathQuerySchema, request)

      const absolute = await locate(id, user.id, path, 'read')

      const info = await stat(absolute).catch(() => null)
      if (!info?.isFile()) throw notFound('not_a_file', 'This path is not a file.')
      if (info.size > MAX_EDITABLE_BYTES) {
        throw new DomainError(
          'too_large',
          'File is {sizeKb} KB, above the {maxKb} KB limit, and will not be opened.',
          { status: 413, params: { sizeBytes: info.size, sizeKb: Math.round(info.size / 1024), maxKb: Math.round(MAX_EDITABLE_BYTES / 1024) } },
        )
      }

      const buffer = await readFile(absolute)
      if (buffer.subarray(0, SNIFF_BYTES).includes(0)) {
        throw new DomainError('binary', 'Binary file, not editable as text.', { status: 415, params: { sizeBytes: info.size } })
      }

      return {
        path,
        content: buffer.toString('utf8'),
        fingerprint: fingerprint(info.size, info.mtimeMs, absolute),
        extension: extensionOf(path),
        lossy: !isUtf8(buffer),
      }
    })

    /**
     * Fingerprint alone. An open tab checks it each time its directory changes, which an agent's
     * turn does many times, without downloading up to 2 MB to learn that nothing changed. A missing
     * file is an answer here (null), not an error: deleting an open file is ordinary.
     */
    app.get(`${base}/file/fingerprint`, async (request): Promise<{ fingerprint: string | null }> => {
      const user = requireUser(request)
      const { id } = request.params as { id: string }
      const { path } = parseQuery(filePathQuerySchema, request)

      const absolute = await locate(id, user.id, path, 'read').catch((err: unknown) => {
        if (err instanceof DomainError && err.status === 404) return null
        throw err
      })
      const info = absolute ? await stat(absolute).catch(() => null) : null
      return { fingerprint: info?.isFile() ? fingerprint(info.size, info.mtimeMs, absolute!) : null }
    })

    const citedPath = (id: string, userId: string, path: string) => VIEWABLE_IMAGE_TYPES[extensionOf(path)]
      ? readImage(id, userId, path)
      : locate(id, userId, path, 'read')

    /** Filters candidate paths to files this scope opens (see `locate`). Conversations use this to make only working links clickable. Path-like syntax proves nothing: `text/plain`, `@sillage/protocol` and `fs/promises` all resemble paths, and broken links are worse than text. Uses `POST` for reads because lists fit poorly in URLs and form the client cache key. */
    app.post(`${base}/files/exist`, async (request): Promise<CheckedPathsDto> => {
      const user = requireUser(request)
      const { id } = request.params as { id: string }
      const { paths, desktop } = filesExistBodySchema.parse(request.body)
      const details = desktop && isLocalRequest(request.raw.socket.remoteAddress, request.headers)
      const root = details ? workspaceOf(id, user.id) : null
      const directories: string[] = []
      const aliases: [string, string][] = []

      const checked = await Promise.all(
        paths.map(async (path) => {
          let absolute
          try {
            absolute = await citedPath(id, user.id, path)
          } catch {
            return null
          }
          const info = await stat(absolute).catch(() => null)
          if (root && info?.isDirectory()) directories.push(path)
          if (root && info?.isFile()) {
            // Use the tree's spelling for a citation inside this workspace. Other drives,
            // attached folders and conversation outputs must keep their absolute paths.
            const local = relative(root, absolute).split(sep).join('/')
            if (local && local !== path && !local.startsWith('..') && !isAbsolute(local)) aliases.push([path, local])
          }
          return info?.isFile() ? path : null
        }),
      )

      return { files: checked.filter((path): path is string => path !== null), ...(details ? { directories, aliases } : {}) }
    })

    // Read-only resolution for the trusted Electron main process. No new HTTP launch capability.
    app.get(`${base}/files/native-target`, async (request) => {
      const user = requireUser(request)
      if (!isLocalRequest(request.raw.socket.remoteAddress, request.headers)) {
        throw forbidden('not_local', 'Desktop applications only open from a browser on the machine running Sillage.')
      }
      const { id } = request.params as { id: string }
      const { path } = parseQuery(filePathQuerySchema, request)
      return { path: await citedPath(id, user.id, path) }
    })

    // Check the file handed to the OS, too. A link ending in .pdf can point to another file type.
    const nativeDocument = async (id: string, userId: string, path: string): Promise<string> => {
      const absolute = await realpath(await locate(id, userId, path, 'read')).catch(() => null)
      if (!absolute || !(await stat(absolute).catch(() => null))?.isFile()) throw notFound('file_not_found', 'File not found.')
      if (!isNativeOpenPath(absolute)) throw new DomainError('not_native_openable', 'This file type does not open in a desktop application.', { status: 415 })
      return absolute
    }

    /** Applications of this machine able to open an office document or PDF, for the choice offered on its link (see `native-open.ts` for why only local browsers get any). */
    app.get(`${base}/files/native-apps`, async (request): Promise<NativeAppsDto> => {
      const user = requireUser(request)
      const { id } = request.params as { id: string }
      const { path } = parseQuery(filePathQuerySchema, request)
      if (!isNativeOpenPath(path) || !isLocalRequest(request.raw.socket.remoteAddress, request.headers)) {
        return { available: false, apps: [], canReveal: false }
      }
      const absolute = await nativeDocument(id, user.id, path)
      if (!canOpenNative()) return { available: false, apps: [], canReveal: false }
      return { available: true, apps: await listApps(absolute), canReveal: canReveal() }
    })

    /** Opens a file in a desktop application of this machine, or shows it in the file manager. */
    app.post(`${base}/files/open-native`, async (request, reply) => {
      const user = requireUser(request)
      const { id } = request.params as { id: string }
      const { path, app: application, reveal } = nativeOpenBodySchema.parse(request.body)
      if (!isNativeOpenPath(path)) throw new DomainError('not_native_openable', 'This file type does not open in a desktop application.', { status: 415 })
      if (!isLocalRequest(request.raw.socket.remoteAddress, request.headers)) {
        throw forbidden('not_local', 'Desktop applications only open from a browser on the machine running Sillage.')
      }
      const absolute = await nativeDocument(id, user.id, path)
      // Only an application the system itself offers for this file: `open -a` would launch any program.
      if (application && !(await listApps(absolute)).some((candidate) => candidate.path === application)) {
        throw badRequest('unknown_app', 'This application cannot open this file.')
      }
      const command = openCommand(absolute, { app: application, reveal })
      if (!command || !canOpenNative()) throw new DomainError('unsupported_platform', 'This system cannot do that.', { status: 501 })
      await launch(command).catch(() => {
        throw new DomainError('native_open_failed', 'The file could not be opened.', { status: 500 })
      })
      return reply.code(204).send()
    })

    /** Raw content for displaying images, documents, media and 3D models in tabs. Restricted to an extension allowlist: serving arbitrary binaries with guessed types would invite browser interpretation. Streams content and supports browser-requested `Range` slices to enable seeking and avoid loading hundred-megabyte files into memory. */
    app.get(`${base}/file/raw`, async (request, reply) => {
      const user = requireUser(request)
      const { id } = request.params as { id: string }
      const { path } = parseQuery(filePathQuerySchema, request)

      const extension = extensionOf(path)
      const imageType = VIEWABLE_IMAGE_TYPES[extension]
      const type = viewableType(extension)
      if (!type) throw new DomainError('not_viewable', 'This file type cannot be displayed.', { status: 415 })

      const absolute = imageType
        ? await readImage(id, user.id, path)
        : await locate(id, user.id, path, 'read')
      const info = await stat(absolute).catch(() => null)
      if (!info?.isFile()) throw notFound('file_not_found', 'File not found.')

      // Content-Security-Policy: SVG is a document capable of carrying
      // scripts. Serve SVG as inert images rather than pages. Exclude PDFs:
      // the browser viewer renders them, and this policy would block its own resources,
      // preventing display. `nosniff` still guarantees
      // that browsers apply the declared type.
      if (imageType) {
        reply.header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'")
      }

      reply
        .header('content-type', type)
        .header('accept-ranges', 'bytes')
        .header('x-content-type-options', 'nosniff')
        // Without a filename, the PDF viewer titles its tab after the API URL.
        .header('content-disposition', `inline; filename*=UTF-8''${encodeURIComponent(basename(path))}`)
        .header('cache-control', 'no-store')

      const range = parseRange(request.headers.range, info.size)
      if (range === 'unsatisfiable') {
        return reply.code(416).header('content-range', `bytes */${info.size}`).send()
      }
      if (range) {
        return reply
          .code(206)
          .header('content-range', `bytes ${range.start}-${range.end}/${info.size}`)
          .header('content-length', range.end - range.start + 1)
          .send(createReadStream(absolute, { start: range.start, end: range.end }))
      }
      return reply.header('content-length', info.size).send(createReadStream(absolute))
    })

    /**
     * An HTML mockup a message shows, as the thread's sandboxed frame loads it. Prefers the copy
     * taken with the message (`MockupStore`). A fork repeats its source's messages under a new
     * conversation, so the copy is also looked up in the conversation whose outputs folder the
     * path names, when this account can read it.
     */
    if (base === '/api/conversations/:id') app.get(`${base}/mockup`, async (request, reply) => {
      const user = requireUser(request)
      const { id } = request.params as { id: string }
      const { path, message, scheme } = parseQuery(mockupQuerySchema, request)
      if (!isMockupPath(path)) throw new DomainError('not_viewable', 'This file type cannot be displayed.', { status: 415 })

      const absolute = resolve(workspaceOf(id, user.id), path)
      const source = outputsConversation(conversationOutputsRoot(ctx.config.paths.data), absolute)
      const owners = source && source !== id && canRead(source, user.id) ? [id, source] : [id]
      const frozen = message ? owners.map((owner) => mockups.frozen(owner, message, absolute)).find((file) => file !== null) : undefined
      const file = frozen ?? await locate(id, user.id, path, 'read').catch(() => null)
      const info = file ? await stat(file).catch(() => null) : null

      reply
        .header('content-type', 'text/html; charset=utf-8')
        .header('content-security-policy', MOCKUP_POLICY)
        .header('x-content-type-options', 'nosniff')
        .header('referrer-policy', 'no-referrer')
        .header('cache-control', 'no-store')
      if (!file || !info?.isFile() || info.size > MAX_MOCKUP_BYTES) return reply.code(404).send(MISSING_PAGE)
      return reply.send(mockupPage(await readFile(file, 'utf8'), { state: frozen ? 'frozen' : 'current', scheme }))
    })

    /** All formats can be downloaded without loading entire files into memory. */
    app.get(`${base}/file/download`, async (request, reply) => {
      const user = requireUser(request)
      const { id } = request.params as { id: string }
      const { path } = parseQuery(filePathQuerySchema, request)
      // Check real targets too: symlinks must not grant access outside the workspace. Then open
      // the real path, so the file read is the one checked.
      const checked = await locate(id, user.id, path, 'read')
      const absolute = await realpath(checked).catch(() => {
        throw notFound('file_not_found', 'File not found.')
      })
      // Named pipes must be rejectable without waiting for a writer to open them.
      const file = await open(absolute, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW).catch(() => null)
      if (!file) throw notFound('file_not_found', 'File not found.')
      const info = await file.stat().catch(() => null)
      if (!info?.isFile()) {
        await file.close()
        throw notFound('file_not_found', 'File not found.')
      }

      return reply
        .header('content-type', 'application/octet-stream')
        .header('content-disposition', attachmentHeader(basename(path)))
        .header('content-length', info.size)
        .header('x-content-type-options', 'nosniff')
        .header('cache-control', 'no-store')
        .send(file.createReadStream())
    })

    app.put(`${base}/file`, { bodyLimit: WRITE_BODY_LIMIT }, async (request) => {
      const user = requireUser(request)
      const { id } = request.params as { id: string }
      const body = fileWriteBodySchema.parse(request.body)

      const absolute = await locate(id, user.id, body.path, 'write')

      const info = await stat(absolute).catch(() => null)
      if (info && !info.isFile()) {
        throw badRequest('not_a_file', 'This path is not a file.')
      }

      // Agents write the same files while users edit them. Without this comparison,
      // saving silently overwrites their latest changes, with losses noticed much later.
      // `fingerprint: null` explicitly chooses overwriting
      // after a conflict has been displayed.
      if (body.fingerprint !== null) {
        const current = info ? fingerprint(info.size, info.mtimeMs, absolute) : null
        if (current !== body.fingerprint) {
          throw conflict(
            'stale_write',
            'The file changed on disk since it was opened.',
          )
        }
      }

      await writeFile(absolute, body.content, 'utf8')
      const written = await stat(absolute)
      return { fingerprint: fingerprint(written.size, written.mtimeMs, absolute) }
    })
  }
}
