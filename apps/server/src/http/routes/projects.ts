import { deleteProject } from '../../projects/delete.js'
import { and, asc, count, eq, isNull, sql } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { cards, conversations, projectImages, projectPins, projects, users } from '@sillage/db'
import {
  createProjectBodySchema,
  openExplorerFolderBodySchema,
  createSampleProjectBodySchema,
  MAX_PROJECT_IMAGE_BYTES,
  NO_PROJECT_DEFAULTS,
  parseRemoteUrl,
  readProjectDefaults,
  reorderProjectsBodySchema,
  startCloneBodySchema,
  updateProjectBodySchema,
  type CardColumn,
  type CloneJobDto,
  type ProjectDto,
} from '@sillage/protocol'
import type { CloneJobs } from '../../clone-jobs.js'
import type { Services } from '../../composition.js'
import { MENTION_RESULTS, searchWorkspaceEntries } from '../../search/search-files.js'
import { credentialEnv, credentialHelperCommand } from '../../git-credential/helper.js'
import { listBranches, readGitStatus } from '../../git.js'
import type { AppContext } from '../context.js'
import { badRequest, forbidden, notFound } from '../errors.js'
import { parseQuery, queryFlag } from '../query.js'
import { requireUser } from '../require-user.js'
import { projectCwd } from '../../workspace.js'
import { rememberProjectsDir } from '../../settings/user-settings.js'
import { createSampleProject } from '../../projects/sample.js'
import {
  projectImageDto,
  readProjectImage,
  removeProjectImage,
  sniffProjectImage,
  writeProjectImage,
} from '../../projects/image.js'
import { resolveProjectFolderPaths } from '../../projects/folder-path.js'
import { attachProjectFolder, detachProjectFolder, listProjectFolders } from '../../projects/folders.js'
import { reorderProjects, setProjectPin } from '../../projects/lists.js'
import { updateProject } from '../../projects/update.js'
import { readableProjectsFilter, requireReadableProject } from '../../projects/access.js'
import { assertFreeDestination, createProject, insertProject } from '../../projects/create.js'
import { readProjectAgentTools } from '../../agents/agent-tools.js'

/** `?archived=1` lists archived projects with the others. */
const listQuerySchema = z.object({ archived: queryFlag })
/** Text typed after `@`, and the worktree whose directory it searches instead of the project's. */
const filesQuerySchema = z.object({ q: z.string().optional(), worktreeId: z.string().optional() })

/** `sessions` stops a deleted project's conversations; tests that delete none leave it out. */
type ProjectRouteServices = Pick<Services, 'attachments' | 'terminals' | 'events'> & Partial<Pick<Services, 'sessions'>> & {
  /** Clones in progress, which the creation dialog polls. */
  cloneJobs: CloneJobs
}

export function registerProjectRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  { attachments, cloneJobs, terminals, sessions, events }: ProjectRouteServices,
): void {
  // Users see projects they own or that are shared; only owners edit or delete them. An archived
  // project stays reachable here: unarchiving it goes through PATCH.
  const loadVisibleProject = (projectId: string, userId: string) =>
    requireReadableProject(ctx.db, projectId, userId, { archived: 'include' })

  app.get('/api/projects', async (request) => {
    const user = requireUser(request)
    const includeArchived = parseQuery(listQuerySchema, request).archived

    const rows = await ctx.db
      .select({
        project: projects,
        ownerName: users.displayName,
        conversationCount: count(conversations.id),
        // Only timestamp and status: the blob has its own route.
        imageUpdatedAt: projectImages.updatedAt,
        imageProvisional: projectImages.provisional,
        pinnedAt: projectPins.createdAt,
      })
      .from(projects)
      .innerJoin(users, eq(users.id, projects.ownerId))
      .leftJoin(projectImages, eq(projectImages.projectId, projects.id))
      .leftJoin(
        projectPins,
        and(eq(projectPins.projectId, projects.id), eq(projectPins.userId, user.id)),
      )
      .leftJoin(
        conversations,
        and(eq(conversations.projectId, projects.id), isNull(conversations.archivedAt)),
      )
      .where(readableProjectsFilter(user.id, { includeArchived }))
      .groupBy(projects.id)
      // Names break position ties: before any reordering all positions are zero,
      // preserving the original alphabetical order.
      .orderBy(asc(projects.position), sql`${projects.name} collate nocase`)

    // Query separately: joining cards alongside conversations would multiply rows
    // and distort conversation counts. One grouped query
    // suffices for all projects.
    const cardCounts = new Map<string, Partial<Record<CardColumn, number>>>()
    for (const entry of await ctx.db
      .select({ projectId: cards.projectId, column: cards.column, total: count() })
      .from(cards)
      .groupBy(cards.projectId, cards.column)) {
      const counts = cardCounts.get(entry.projectId) ?? {}
      counts[entry.column] = entry.total
      cardCounts.set(entry.projectId, counts)
    }

    // Read git statuses concurrently: a slow repository must not serialize the list.
    return Promise.all(
      rows.map(async ({ project, ownerName, conversationCount, ...row }): Promise<ProjectDto> => {
        return {
          id: project.id,
          name: project.name,
          image: projectImageDto(
            project.id,
            row.imageUpdatedAt === null
              ? null
              : { updatedAt: row.imageUpdatedAt, provisional: row.imageProvisional ?? false },
          ),
          workspacePath: project.workspacePath,
          ownerId: project.ownerId,
          ownerName,
          visibility: project.visibility,
          color: project.color,
          isOwner: project.ownerId === user.id,
          position: project.position,
          archivedAt: project.archivedAt,
          createdAt: project.createdAt,
          conversationCount,
          defaultConfig: readProjectDefaults(project.defaultConfig),
          instructionsMode: project.instructionsMode,
          turnCheckpoints: project.turnCheckpoints,
          crossProjects: project.crossProjects,
          agentTools: readProjectAgentTools(project.agentTools),
          memoryMode: project.memoryMode,
          activeTerminals: terminals.aliveCount(project.id),
          cardCounts: cardCounts.get(project.id) ?? {},
          pinned: row.pinnedAt !== null,
          git: await readGitStatus(project.workspacePath),
        }
      }),
    )
  })

  app.get('/api/projects/:id/folders', async request => {
    const { id } = request.params as { id: string }
    const user = requireUser(request)
    loadVisibleProject(id, user.id)
    return listProjectFolders(ctx.db, id)
  })

  app.post('/api/projects/:id/folders', async request => {
    const { id } = request.params as { id: string }
    const user = requireUser(request)
    const { path } = openExplorerFolderBodySchema.parse(request.body)
    return attachProjectFolder(ctx, events, user, id, path)
  })

  app.delete('/api/projects/:id/folders/:folderId', async (request, reply) => {
    const { id, folderId } = request.params as { id: string; folderId: string }
    detachProjectFolder(ctx, events, requireUser(request), id, folderId)
    return reply.status(204).send()
  })

  app.post('/api/projects', async (request, reply) => {
    const user = requireUser(request)
    const body = createProjectBodySchema.parse(request.body)

    const row = await createProject(ctx, events, user.id, body)
    if ('parentDir' in body) {
      // Only the interface remembers the directory suggested for the next creation.
      rememberProjectsDir(ctx.db, user.id, body.parentDir)
    }

    const dto: ProjectDto = {
      ...row,
      image: null,
      ownerName: user.displayName,
      isOwner: true,
      conversationCount: 0,
      defaultConfig: NO_PROJECT_DEFAULTS,
      agentTools: {},
      activeTerminals: 0,
      cardCounts: {},
      pinned: false,
      git: await readGitStatus(row.workspacePath),
    }
    return reply.status(201).send(dto)
  })

  /** Tour demo project: Sillage writes a small repository, then creates its project. */
  app.post('/api/projects/sample', async (request, reply) => {
    const user = requireUser(request)
    const body = createSampleProjectBodySchema.parse(request.body)

    const row = await createSampleProject(ctx, events, user.id, body)
    rememberProjectsDir(ctx.db, user.id, body.parentDir)

    const dto: ProjectDto = {
      ...row,
      image: null,
      ownerName: user.displayName,
      isOwner: true,
      conversationCount: 0,
      defaultConfig: NO_PROJECT_DEFAULTS,
      agentTools: {},
      activeTerminals: 0,
      cardCounts: {},
      pinned: false,
      git: await readGitStatus(row.workspacePath),
    }
    return reply.status(201).send(dto)
  })

  /** Starts a clone and returns its tracking ID. Create the project only on success: a row pointing to a half-cloned directory offers nothing and would require manual deletion. Return 202 rather than 201 because large repositories take minutes, longer than an HTTP request can stay open. */
  app.post('/api/projects/clone', async (request, reply): Promise<CloneJobDto> => {
    const user = requireUser(request)
    const body = startCloneBodySchema.parse(request.body)

    const remote = parseRemoteUrl(body.url)
    if (!remote) {
      throw badRequest(
        'clone_url_invalid',
        'Expected a repository URL such as https://github.com/owner/repo.git.',
      )
    }
    const destination = await assertFreeDestination(body.parentDir, body.directory, { createParent: true })
    const folderPaths = await resolveProjectFolderPaths(destination, body.folderPaths)
    // Remember the parent directory just as for projects created from scratch.
    rememberProjectsDir(ctx.db, user.id, body.parentDir)

    const job = cloneJobs.start({
      ownerId: user.id,
      // Use the normalized form rather than raw input: git would fail on a URL query
      // copied from a browser.
      url: remote.url,
      destination,
      env: credentialEnv(ctx.config.paths, user.id),
      helper: credentialHelperCommand(ctx.config.paths, user.id),
      createProject: async () => {
        const row = await insertProject(ctx, events, user.id, {
          name: body.name,
          workspacePath: destination,
          visibility: body.visibility,
          color: body.color,
          instructionsMode: body.instructionsMode,
        }, folderPaths)
        return row.id
      },
    })

    return reply.status(202).send(job)
  })

  /** Clone state polled until completion. State does not survive server restarts, which kill git anyway; unknown identifiers therefore mean the clone was lost. */
  app.get('/api/projects/clone/:id', async (request): Promise<CloneJobDto> => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }

    const job = cloneJobs.get(id, user.id)
    if (!job) throw notFound('clone_not_found', 'Unknown or expired clone.')
    return job
  })

  /** Manual project order: see `reorderProjects`. */
  app.post('/api/projects/order', async (request) => {
    const user = requireUser(request)
    const body = reorderProjectsBodySchema.parse(request.body)
    reorderProjects(ctx.db, events, user.id, body.ids)
    return { ok: true }
  })

  app.patch('/api/projects/:id', async (request) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const body = updateProjectBodySchema.parse(request.body)

    const project = loadVisibleProject(id, user.id)
    if (project.ownerId !== user.id) {
      throw forbidden('project_edit_forbidden', 'Only the owner can modify this project.')
    }

    await updateProject(ctx, events, project, body)
    return { ok: true }
  })

  app.delete('/api/projects/:id', async (request, reply) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }

    await deleteProject(ctx, { attachments, terminals, sessions, events }, id, user.id)
    return reply.status(204).send()
  })

  /** Project image, readable by anyone who can see the project, like its name. Client URLs include the image timestamp, giving every version a distinct URL and allowing immutable caching. */
  /** Pins or unpins the project for the caller. Any project viewer may do this: pinning does not modify the project. Both operations are idempotent, like conversation bookmarks, so clients need not know the previous state. */
  app.put('/api/projects/:id/pin', async (request) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    loadVisibleProject(id, user.id)
    setProjectPin(ctx.db, events, id, user.id, true)
    return { pinned: true }
  })

  app.delete('/api/projects/:id/pin', async (request) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    loadVisibleProject(id, user.id)
    setProjectPin(ctx.db, events, id, user.id, false)
    return { pinned: false }
  })

  app.get('/api/projects/:id/image', async (request, reply) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    loadVisibleProject(id, user.id)

    const image = readProjectImage(ctx.db, id)
    if (!image) throw notFound('project_image_not_found', 'This project has no image.')

    return (
      reply
        .type(image.mimeType)
        .header('x-content-type-options', 'nosniff')
        // SVGs opened in their own tabs are documents including scripts, sometimes from
        // cloned repositories: sandboxing reduces them to images.
        .header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox")
        .header('cache-control', 'private, max-age=31536000, immutable')
        .send(image.data)
    )
  })

  /** An image chosen by a person is never provisional. */
  app.put('/api/projects/:id/image', async (request) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const project = loadVisibleProject(id, user.id)
    if (project.ownerId !== user.id) {
      throw forbidden('project_edit_forbidden', 'Only the owner can modify this project.')
    }

    const file = await request.file({ limits: { fileSize: MAX_PROJECT_IMAGE_BYTES } })
    if (!file) throw badRequest('no_file', 'No file received.')
    // `toBuffer` fails on exceeding the limit, as with attachments.
    const data = await file.toBuffer().catch(() => null)
    if (!data) {
      throw badRequest('project_image_too_large', 'Image is too large (maximum {maxKb} KB).', {
        maxKb: Math.round(MAX_PROJECT_IMAGE_BYTES / 1024),
      })
    }

    const mimeType = sniffProjectImage(data)
    if (!mimeType) {
      throw badRequest(
        'project_image_invalid',
        'Expected a PNG, JPEG, GIF, WebP or SVG image.',
      )
    }

    const image = writeProjectImage(ctx.db, events, id, { mimeType, data, provisional: false })
    return { image: projectImageDto(id, image) }
  })

  app.delete('/api/projects/:id/image', async (request, reply) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const project = loadVisibleProject(id, user.id)
    if (project.ownerId !== user.id) {
      throw forbidden('project_edit_forbidden', 'Only the owner can modify this project.')
    }

    removeProjectImage(ctx.db, events, id)
    return reply.status(204).send()
  })

  /** Working-directory files and folders for mention completion, ranked like the palette and the explorer. Project-scoped because the composer offers mentions before a conversation exists. Choosing a worktree changes the directory queried. */
  app.get('/api/projects/:id/files', async (request) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const { q, worktreeId } = parseQuery(filesQuerySchema, request)
    const cwd = projectCwd(ctx.db, id, user.id, worktreeId)

    const { entries } = await searchWorkspaceEntries(cwd, q ?? '', { limit: MENTION_RESULTS })
    return { files: entries.map(({ path, isDirectory }) => ({ path, name: path.slice(path.lastIndexOf('/') + 1), isDirectory })) }
  })

  app.get('/api/projects/:id/branches', async (request) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const project = loadVisibleProject(id, user.id)

    const git = await readGitStatus(project.workspacePath)
    if (!git) return { branches: [], current: null }

    return { branches: await listBranches(project.workspacePath), current: git.branch }
  })
}
