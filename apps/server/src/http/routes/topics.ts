import type { EventEmitter } from 'node:events'
import { eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { projects } from '@sillage/db'
import { createTopicBodySchema, reorderTopicsBodySchema, setConversationTopicBodySchema, updateTopicBodySchema } from '@sillage/protocol'
import { readableConversation } from '../../conversations/access.js'
import type { AppContext } from '../context.js'
import { notFound } from '../errors.js'
import { requireUser } from '../require-user.js'
import { createTopic, deleteTopic, listTopics, loadTopic, reorderTopics, setConversationTopic, updateTopic } from '../../topics/topics.js'

/**
 * A project's topics. Anyone who works in the project manages them, like card tags: they organise
 * shared work and configure nothing, so the owner-only rule for project configuration does not
 * apply. Which topics an account folds is personal and lives in its settings.
 *
 * Every change says "lists" on the status bus: other members' session lists and boards follow
 * without a reload, as they do when an agent files a session.
 */
export function registerTopicRoutes(app: FastifyInstance, ctx: AppContext, statusBus?: Pick<EventEmitter, 'emit'>): void {
  const changed = () => statusBus?.emit('lists')
  const loadProject = (projectId: string, userId: string): void => {
    const project = ctx.db.select({ ownerId: projects.ownerId, visibility: projects.visibility }).from(projects).where(eq(projects.id, projectId)).get()
    if (!project || (project.ownerId !== userId && project.visibility !== 'shared')) {
      throw notFound('project_not_found', 'Project not found.')
    }
  }

  app.get('/api/projects/:id/topics', async (request) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    loadProject(id, user.id)
    return listTopics(ctx.db, id)
  })

  app.post('/api/projects/:id/topics', async (request, reply) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const body = createTopicBodySchema.parse(request.body)
    loadProject(id, user.id)
    const topic = createTopic(ctx.db, id, body, { userId: user.id, conversationId: null })
    changed()
    return reply.status(201).send(listTopics(ctx.db, id).find((entry) => entry.id === topic.id))
  })

  app.post('/api/projects/:id/topics/order', async (request) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const body = reorderTopicsBodySchema.parse(request.body)
    loadProject(id, user.id)
    reorderTopics(ctx.db, id, body.ids)
    changed()
    return listTopics(ctx.db, id)
  })

  app.patch('/api/topics/:id', async (request) => {
    const user = requireUser(request)
    const topic = loadTopic(ctx.db, (request.params as { id: string }).id)
    loadProject(topic.projectId, user.id)
    updateTopic(ctx.db, topic, updateTopicBodySchema.parse(request.body))
    changed()
    return listTopics(ctx.db, topic.projectId)
  })

  app.delete('/api/topics/:id', async (request) => {
    const user = requireUser(request)
    const topic = loadTopic(ctx.db, (request.params as { id: string }).id)
    loadProject(topic.projectId, user.id)
    deleteTopic(ctx.db, topic)
    changed()
    return listTopics(ctx.db, topic.projectId)
  })

  /** Any reader of a shared project files any of its sessions, as anyone reorders them. */
  app.put('/api/conversations/:id/topic', async (request, reply) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const body = setConversationTopicBodySchema.parse(request.body)
    const row = readableConversation(ctx.db, id, user.id)
    if (row.projectId === null) throw notFound('conversation_not_found', 'Conversation not found.')
    setConversationTopic(ctx.db, id, body.topicId)
    changed()
    return reply.status(204).send()
  })
}
