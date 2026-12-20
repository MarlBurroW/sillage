import { z } from 'zod'

/**
 * Model providers connected to OpenCode 2, managed from Sillage (Settings › OpenCode › Providers).
 *
 * OpenCode keeps the credentials itself, in its database for the machine's user: Sillage relays
 * a typed key, or drives a sign-in, on an OpenCode server of its own and never stores or returns
 * a secret. A connection serves every conversation on the machine, so it is global configuration
 * and belongs to administrators (scope rule).
 */

/** One option of a field with choices. */
export interface OpencodeFormOptionDto {
  value: string
  label: string
  description: string | null
}

/** Shows the field only while another one holds (or does not hold) a value. */
export interface OpencodeFormWhenDto {
  key: string
  op: 'eq' | 'neq'
  value: string | number | boolean
}

/**
 * A detail a connection method asks for besides its secret: an Azure resource name, a GitHub
 * Enterprise domain. OpenCode's own shapes, reduced to what the dialog renders.
 */
export interface OpencodeFormFieldDto {
  key: string
  type: 'string' | 'number' | 'integer' | 'boolean' | 'multiselect'
  title: string | null
  description: string | null
  required: boolean
  placeholder: string | null
  /** Offered values; with `custom`, free text is accepted too. */
  options: OpencodeFormOptionDto[]
  custom: boolean
  /** Sent as is when the user leaves the field alone. Hidden fields only carry this. */
  default: string | number | boolean | string[] | null
  hidden: boolean
  when: OpencodeFormWhenDto[]
}

/**
 * How a provider can be connected. `env` is absent: a variable read from the server's
 * environment is shown as a connection, not offered as a method.
 */
export type OpencodeMethodDto =
  | { type: 'key'; label: string | null; fields: OpencodeFormFieldDto[] }
  /** A browser or device-code sign-in, followed as an attempt. */
  | { type: 'oauth'; id: string; label: string; fields: OpencodeFormFieldDto[] }
  /** Credentials another tool already holds on the machine (a Claude Code login, an AWS profile). */
  | { type: 'external'; id: string; label: string; fields: OpencodeFormFieldDto[] }
  /** A command OpenCode runs on the machine, whose output becomes the key. */
  | { type: 'command'; id: string; label: string; command: string[] }

/** The provider cannot be used until something is done outside (sign in again, run a command). */
export interface OpencodeNeedsAuthDto {
  message: string
  url: string | null
}

/** How a provider is reached right now: a saved account, or an environment variable. */
export type OpencodeConnectionDto =
  | {
    type: 'credential'
    id: string
    label: string
    method: 'key' | 'oauth' | 'external'
    /** The account OpenCode uses when the provider has several. */
    active: boolean
    /** Who is signed in, when the provider tells. */
    identity: string | null
    needsAuth: OpencodeNeedsAuthDto | null
  }
  | { type: 'env'; name: string; needsAuth: OpencodeNeedsAuthDto | null }

export interface OpencodeProviderDto {
  id: string
  name: string
  methods: OpencodeMethodDto[]
  connections: OpencodeConnectionDto[]
  /** Declared in Sillage (an endpoint of the user's own), not part of OpenCode's catalog. */
  custom: boolean
}

export interface OpencodeProviderListDto {
  providers: OpencodeProviderDto[]
}

const answerSchema = z.record(z.string().max(200), z.union([z.string().max(2000), z.number(), z.boolean(), z.array(z.string().max(2000)).max(100)]))
const labelSchema = z.string().trim().max(60).optional()
const methodIdSchema = z.string().min(1).max(200)

/** Connections that finish in one request. */
export const connectOpencodeBodySchema = z.discriminatedUnion('method', [
  z.object({
    method: z.literal('key'),
    key: z.string().trim().min(1).max(4096),
    answer: answerSchema.optional(),
    /** Shown in OpenCode's own lists; the provider name when absent. */
    label: labelSchema,
  }),
  z.object({ method: z.literal('external'), methodId: methodIdSchema, answer: answerSchema.optional(), label: labelSchema }),
])
export type ConnectOpencodeBody = z.infer<typeof connectOpencodeBodySchema>

/** Connections the user finishes elsewhere (a browser, a device code) while Sillage waits. */
export const beginOpencodeAttemptBodySchema = z.discriminatedUnion('method', [
  z.object({ method: z.literal('oauth'), methodId: methodIdSchema, answer: answerSchema.optional(), label: labelSchema }),
  z.object({ method: z.literal('command'), methodId: methodIdSchema, label: labelSchema }),
])
export type BeginOpencodeAttemptBody = z.infer<typeof beginOpencodeAttemptBodySchema>

export interface OpencodeAttemptDto {
  id: string
  /** Page to open; null for a command, which runs on the machine. */
  url: string | null
  /** OpenCode's own words, often carrying the code to type. */
  instructions: string | null
  /** What the provider wants read before signing in, such as the terms that apply to a plan. */
  notice: string | null
  /**
   * What the user may have to bring back: nothing (OpenCode sees the sign-in end by itself), a
   * code the page displays, or the address the browser lands on when the sign-in page redirects
   * to the machine running OpenCode and the browser is elsewhere.
   */
  input: 'none' | 'code' | 'redirect'
  expiresAt: number
}

export interface OpencodeAttemptStatusDto {
  status: 'pending' | 'complete' | 'failed' | 'expired'
  /** Why it failed, or what a running command printed last. */
  message: string | null
}

export const completeOpencodeAttemptBodySchema = z.object({ code: z.string().trim().min(1).max(8192) })
export const renameOpencodeCredentialBodySchema = z.object({ label: z.string().trim().min(1).max(60) })

/**
 * Endpoints of the user's own, declared in Sillage and passed to OpenCode at each launch.
 *
 * `openai` and `anthropic` are servers speaking those APIs, with the models listed here.
 * `ollama`, `lmstudio` and `vllm` move OpenCode's built-in local runtimes to another address:
 * OpenCode discovers their models itself, and finds a runtime on its default local port with
 * no entry at all.
 */
export const OPENCODE_CUSTOM_KINDS = ['openai', 'anthropic', 'ollama', 'lmstudio', 'vllm'] as const
export type OpencodeCustomKind = (typeof OPENCODE_CUSTOM_KINDS)[number]

/** Kinds whose ID is OpenCode's own and whose models OpenCode discovers. */
export const OPENCODE_RUNTIME_KINDS: readonly OpencodeCustomKind[] = ['ollama', 'lmstudio', 'vllm']

// A pattern rather than `URL`: this package is compiled without a runtime's globals.
const endpointSchema = z.string().trim().max(500)
  .regex(/^https?:\/\/[^\s/?#]+(?:[/?#]\S*)?$/i, 'The address must start with http:// or https://.')

export const opencodeCustomProviderSchema = z.object({
  /** OpenCode's provider ID, the prefix of its models (`acme/qwen3-coder`). */
  id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,39}$/),
  name: z.string().trim().min(1).max(60),
  kind: z.enum(OPENCODE_CUSTOM_KINDS),
  baseUrl: endpointSchema,
  /** Model IDs as the endpoint names them. Ignored for runtime kinds. */
  models: z.array(z.string().trim().min(1).max(200)).max(500),
}).superRefine((provider, ctx) => {
  const runtime = OPENCODE_RUNTIME_KINDS.includes(provider.kind)
  if (runtime && provider.id !== provider.kind) ctx.addIssue({ code: 'custom', path: ['id'], message: 'A runtime keeps its own ID.' })
  if (!runtime && (OPENCODE_RUNTIME_KINDS as readonly string[]).includes(provider.id)) ctx.addIssue({ code: 'custom', path: ['id'], message: 'This ID belongs to a runtime.' })
  if (!runtime && provider.models.length === 0) ctx.addIssue({ code: 'custom', path: ['models'], message: 'List at least one model.' })
})
export type OpencodeCustomProviderDto = z.infer<typeof opencodeCustomProviderSchema>

export interface OpencodeCustomProviderListDto {
  providers: OpencodeCustomProviderDto[]
}

/** Saving may carry the endpoint's key, relayed to OpenCode like any other and never stored here. */
export const saveOpencodeCustomProviderBodySchema = z.object({
  provider: opencodeCustomProviderSchema,
  key: z.string().trim().max(4096).optional(),
})

/** Asks an endpoint which models it serves, before anything is saved. */
export const probeOpencodeEndpointBodySchema = z.object({
  kind: z.enum(OPENCODE_CUSTOM_KINDS),
  baseUrl: endpointSchema,
  key: z.string().trim().max(4096).optional(),
})

export interface OpencodeEndpointModelsDto {
  models: string[]
}

/**
 * Which models of a provider the model pickers offer, kept per provider ID; a provider absent
 * from it offers all of its models, those it adds later included. Applied by Sillage to the
 * catalog it reads: OpenCode itself has no list of models to keep (probed 2.5.1, it can only
 * disable models one by one), and a conversation already on a model it hides keeps it.
 */
export const OPENCODE_SHOWN_MODELS_MAX = 5000
const offeredModelSchema = z.string().min(1).max(300)
export const opencodeShownModelsSchema = z.record(
  z.string().min(1).max(100),
  z.array(offeredModelSchema).max(OPENCODE_SHOWN_MODELS_MAX),
)
export type OpencodeShownModels = z.infer<typeof opencodeShownModelsSchema>

/** One model as the selection window lists it: `provider/model`, and its name. */
export interface OpencodeOfferedModelDto {
  value: string
  name: string
}

export interface OpencodeProviderModelsDto {
  /** OpenCode's provider ID, the prefix of its models. */
  id: string
  name: string
  /** Every model OpenCode lists for it, hidden ones included. */
  models: OpencodeOfferedModelDto[]
  /** The models offered, null when all are. */
  shown: string[] | null
}

export interface OpencodeProviderModelsListDto {
  providers: OpencodeProviderModelsDto[]
}

/** Null offers every model of the provider again. */
export const setOpencodeShownModelsBodySchema = z.object({
  shown: z.array(offeredModelSchema).max(OPENCODE_SHOWN_MODELS_MAX).nullable(),
})
