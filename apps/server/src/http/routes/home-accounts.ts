import { z } from 'zod'
import type { FastifyInstance } from 'fastify'
import {
  createAntigravityAccountBodySchema,
  createCodexAccountBodySchema,
  createCopilotAccountBodySchema,
  createGrokAccountBodySchema,
  startAntigravityLoginBodySchema,
  startCodexLoginBodySchema,
  startGrokLoginBodySchema,
  updateAntigravityAccountBodySchema,
  updateCodexAccountBodySchema,
  updateCopilotAccountBodySchema,
  updateGrokAccountBodySchema,
  type AntigravityAccount,
  type AntigravityLoginStatusDto,
  type CodexAccount,
  type CodexLoginStatusDto,
  type CopilotAccount,
  type CopilotLoginStatusDto,
  type GrokAccount,
  type GrokLoginStatusDto,
  type StartAntigravityLogin,
} from '@sillage/protocol'
import type { AccountKits, HomeAccountAgent } from '../../agents/account-kits.js'
import type { AntigravityLoginService } from '../../antigravity-accounts/login.js'
import type { AntigravityAccountStore } from '../../antigravity-accounts/store.js'
import type { CodexLoginService } from '../../codex-accounts/login.js'
import type { CodexAccountStore } from '../../codex-accounts/store.js'
import type { CopilotLoginService } from '../../copilot-accounts/login.js'
import type { CopilotAccountStore } from '../../copilot-accounts/store.js'
import type { GrokLoginService } from '../../grok-accounts/login.js'
import type { GrokAccountStore } from '../../grok-accounts/store.js'
import { DomainError, notFound, conflict } from '../errors.js'
import { requireUser } from '../require-user.js'

/**
 * Additional accounts of the CLIs keeping a home per account (Codex, Grok, Copilot, Antigravity),
 * belonging to the current user: per Sillage account rather than instance, like Claude accounts.
 * Each CLI authenticates inside the account's home, so these routes send API keys one way and
 * never return a secret. Paths, codes and payloads are each CLI's own (`/api/codex-accounts`,
 * `codex_account_not_found`…): the web settings pages and onboarding call them.
 */

interface AccountRows<Account> {
  list(ownerId: string): Account[]
  find(ownerId: string, id: string): Account | undefined
  labelFree(ownerId: string, label: string, exceptId?: string): boolean
  create(ownerId: string, label: string): Account
  rename(ownerId: string, id: string, label: string): boolean
  delete(ownerId: string, id: string): boolean
}

interface AccountSignIns<Status> {
  status(id: string): Status
  cancel(id: string): Promise<void>
  logout(id: string): Promise<void>
  /** Before the row goes: ends a pending sign-in and removes the home. */
  forget(id: string): Promise<void>
}

type LabelBody = z.ZodType<{ label: string }, z.ZodTypeDef, unknown>

/** What differs between the CLIs' account routes. */
export interface HomeAccountRoutes<Account extends { status: 'pending' | 'ready' }, Status extends { state: string }, Start> {
  /** Names the paths and prefixes the error codes. */
  agent: HomeAccountAgent
  /** How a 404 names the account: `Unknown Codex account.` */
  unknownAccount: string
  /** How a refused sign-in names the CLI: `Codex could not sign in: {error}.` */
  cliName: string
  bodies: { create: LabelBody; update: LabelBody }
  accounts: AccountRows<Account>
  login: AccountSignIns<Status>
  /** Reads the sign-in request, before the account is looked up as each route always did. */
  startBody(body: unknown): Start
  /** Starts a sign-in. Device codes answer with the URL and code, progress read through `GET …/login`; an API key is done when this returns. */
  start(id: string, body: Start): Promise<Status>
  /** Routes only this CLI has. */
  extra?(app: FastifyInstance, helpers: { owned(userId: string, id: string): Account; refused(err: unknown): DomainError }): void
}

export function registerHomeAccountRoutes<Account extends { status: 'pending' | 'ready' }, Status extends { state: string }, Start>(
  app: FastifyInstance,
  routes: HomeAccountRoutes<Account, Status, Start>,
): void {
  const { agent, accounts, login } = routes
  const base = `/api/${agent}-accounts`
  const taken = () =>
    conflict(`${agent}_account_label_taken`, 'Another account already has this name.')
  const owned = (userId: string, id: string): Account => {
    const account = accounts.find(userId, id)
    if (!account) throw notFound(`${agent}_account_not_found`, routes.unknownAccount)
    return account
  }
  /** Preserve the CLI's rejection verbatim: it knows the reason. */
  const refused = (err: unknown) =>
    new DomainError(`${agent}_login_failed`, `${routes.cliName} could not sign in: {error}.`, {
      status: 502,
      params: { error: err instanceof Error ? err.message : String(err) },
    })

  app.get(base, async (request): Promise<{ accounts: Account[] }> => {
    const user = requireUser(request)
    return { accounts: accounts.list(user.id) }
  })

  app.post(base, async (request, reply): Promise<Account> => {
    const user = requireUser(request)
    const body = routes.bodies.create.parse(request.body)
    if (!accounts.labelFree(user.id, body.label)) throw taken()
    reply.status(201)
    return accounts.create(user.id, body.label)
  })

  app.patch(`${base}/:id`, async (request, reply) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const body = routes.bodies.update.parse(request.body)
    owned(user.id, id)
    if (!accounts.labelFree(user.id, body.label, id)) throw taken()
    accounts.rename(user.id, id, body.label)
    reply.status(204)
  })

  app.delete(`${base}/:id`, async (request, reply) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    owned(user.id, id)
    await login.forget(id)
    accounts.delete(user.id, id)
    reply.status(204)
  })

  app.post(`${base}/:id/login`, async (request): Promise<Status> => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const body = routes.startBody(request.body)
    owned(user.id, id)
    try {
      return await routes.start(id, body)
    } catch (err) {
      if (err instanceof DomainError) throw err
      throw refused(err)
    }
  })

  routes.extra?.(app, { owned, refused })

  app.get(`${base}/:id/login`, async (request): Promise<Status> => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    owned(user.id, id)
    return login.status(id)
  })

  app.delete(`${base}/:id/login`, async (request, reply) => {
    const user = requireUser(request)
    const { id } = request.params as { id: string }
    const account = owned(user.id, id)
    try {
      // Cancel pending logins; log out homes that are already authenticated.
      if (login.status(id).state === 'pending') await login.cancel(id)
      else if (account.status === 'ready') await login.logout(id)
    } catch (err) {
      throw refused(err)
    }
    reply.status(204)
  })
}

/** A ChatGPT subscription through a device code, or an API key. */
export function codexAccountRoutes(accounts: CodexAccountStore, login: CodexLoginService): HomeAccountRoutes<CodexAccount, CodexLoginStatusDto, z.infer<typeof startCodexLoginBodySchema>> {
  return {
    agent: 'codex',
    unknownAccount: 'Unknown Codex account.',
    cliName: 'Codex',
    bodies: { create: createCodexAccountBodySchema, update: updateCodexAccountBodySchema },
    accounts,
    login,
    startBody: (body) => startCodexLoginBodySchema.parse(body),
    start: async (id, body) => {
      if (body.type === 'deviceCode') return login.startDeviceCode(id)
      await login.loginWithApiKey(id, body.apiKey)
      return login.status(id)
    },
  }
}

/** Same sign-ins as Codex: a device code or an API key. */
export function grokAccountRoutes(accounts: GrokAccountStore, login: GrokLoginService): HomeAccountRoutes<GrokAccount, GrokLoginStatusDto, z.infer<typeof startGrokLoginBodySchema>> {
  return {
    agent: 'grok',
    unknownAccount: 'Unknown Grok account.',
    cliName: 'Grok',
    bodies: { create: createGrokAccountBodySchema, update: updateGrokAccountBodySchema },
    accounts,
    login,
    startBody: (body) => startGrokLoginBodySchema.parse(body),
    start: async (id, body) => {
      if (body.type === 'deviceCode') return login.startDeviceCode(id)
      await login.loginWithApiKey(id, body.apiKey)
      return login.status(id)
    },
  }
}

/** A device code only, so no secret goes through these routes. */
export function copilotAccountRoutes(accounts: CopilotAccountStore, login: CopilotLoginService): HomeAccountRoutes<CopilotAccount, CopilotLoginStatusDto, null> {
  return {
    agent: 'copilot',
    unknownAccount: 'Unknown Copilot account.',
    cliName: 'GitHub Copilot',
    bodies: { create: createCopilotAccountBodySchema, update: updateCopilotAccountBodySchema },
    accounts,
    login,
    startBody: () => null,
    start: (id) => login.startDeviceCode(id),
  }
}

/**
 * Native authentication started asynchronously: Google owns OAuth, polling exposes only the URL
 * and outcome, and the callback route relays the redirect a remote browser could not deliver to
 * the server's loopback.
 */
export function antigravityAccountRoutes(accounts: AntigravityAccountStore, login: AntigravityLoginService): HomeAccountRoutes<AntigravityAccount, AntigravityLoginStatusDto, StartAntigravityLogin> {
  return {
    agent: 'antigravity',
    unknownAccount: 'Unknown Antigravity account.',
    cliName: 'Antigravity',
    bodies: { create: createAntigravityAccountBodySchema, update: updateAntigravityAccountBodySchema },
    accounts,
    login,
    startBody: (body) => startAntigravityLoginBodySchema.parse(body),
    start: (id, body) => login.start(id, body),
    extra: (app, { owned, refused }) => {
      app.post('/api/antigravity-accounts/:id/callback', async (request, reply) => {
        const user = requireUser(request)
        const { id } = request.params as { id: string }
        owned(user.id, id)
        const { url } = z.object({ url: z.string().max(16_384).url() }).parse(request.body)
        try { await login.callback(id, url) } catch (err) { throw refused(err) }
        reply.status(204)
      })
    },
  }
}

/** The account routes of every CLI keeping a home per account. */
export function registerAllHomeAccountRoutes(app: FastifyInstance, kits: Pick<AccountKits, HomeAccountAgent>): void {
  registerHomeAccountRoutes(app, codexAccountRoutes(kits.codex.store, kits.codex.login))
  registerHomeAccountRoutes(app, grokAccountRoutes(kits.grok.store, kits.grok.login))
  registerHomeAccountRoutes(app, copilotAccountRoutes(kits.copilot.store, kits.copilot.login))
  registerHomeAccountRoutes(app, antigravityAccountRoutes(kits.antigravity.store, kits.antigravity.login))
}
