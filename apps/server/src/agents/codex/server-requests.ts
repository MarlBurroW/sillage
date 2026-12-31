import { CODEX_BUILTIN_MCP_SERVER_NAME, parseElicitationFields, type AgentQuestion } from '@sillage/protocol'
import type { RequestId } from '@sillage/codex-bindings'
import type {
  CommandExecutionRequestApprovalParams,
  CommandExecutionRequestApprovalResponse,
  FileChangeRequestApprovalParams,
  FileChangeRequestApprovalResponse,
  McpServerElicitationRequestParams,
  McpServerElicitationRequestResponse,
  PermissionsRequestApprovalParams,
  PermissionsRequestApprovalResponse,
  ToolRequestUserInputParams,
  ToolRequestUserInputResponse,
} from '@sillage/codex-bindings/v2'
import type { PendingInteractions } from '../interactions.js'
import type { PermissionDecision } from '../types.js'
import { CodexRpcError } from './app-server-client.js'

/** What the server requests need from their runner. */
export interface CodexServerRequestsHost {
  /** The main thread's id: a request naming no thread belongs to it. */
  readonly threadId: string | null
  notice(code: string, message: string, level: 'info' | 'warning', details?: unknown): void
}

/**
 * Normalize item/tool/requestUserInput questions. Codex lacks Claude multiSelect: responses are
 * arrays but nothing says questions accept multiple answers. Keep multiSelect false rather than
 * inventing support. Questions with null options expect free-text answers.
 */
function toQuestions(params: ToolRequestUserInputParams): AgentQuestion[] {
  return params.questions.map((question) => ({
    id: question.id,
    header: question.header,
    question: question.question,
    multiSelect: false,
    allowOther: question.isOther || !question.options?.length,
    secret: question.isSecret,
    options: (question.options ?? []).map((option) => ({
      label: option.label,
      description: option.description,
      // Unlike Claude, Codex supplies no option previews.
      preview: null,
    })),
  }))
}

/**
 * Requests app-server sends and waits on (approvals, questions, MCP elicitations), each shown as a
 * prompt and answered with its native response once someone decides or the prompt expires. Each
 * request remembers the thread and turn it came from: a turn's end expires its own prompts and
 * leaves those of a sub-agent still running, which outlive the main turn.
 *
 * Kept apart from `CodexRunner` so the request side of the protocol reads in one place; the
 * prompts themselves live in `PendingInteractions`, shared with the runner's answers.
 */
export class CodexServerRequests {
  /** Prompt of each request still waiting, by JSON-RPC id. */
  private readonly prompts = new Map<RequestId, string>()
  /** Thread and turn of each request still being handled. */
  private readonly scopes = new Map<RequestId, { threadId: string | null; turnId: string | null }>()

  constructor(
    private readonly interactions: PendingInteractions,
    private readonly host: CodexServerRequestsHost,
  ) {}

  /**
   * All three Codex approval requests map to the same event as Claude canUseTool, sharing one
   * permission UI.
   */
  async handle(method: string, params: unknown, rpcId: RequestId): Promise<unknown> {
    const scope = params as { threadId?: string; turnId?: string } | null
    this.scopes.set(rpcId, { threadId: scope?.threadId ?? this.host.threadId, turnId: scope?.turnId ?? null })
    try { return await this.dispatch(method, params, rpcId) }
    finally { this.scopes.delete(rpcId) }
  }

  /**
   * `serverRequest/resolved`: Codex no longer waits on the request (answered elsewhere, or its turn
   * moved on), so its prompt expires, and only its own. Returns whether it was waiting.
   */
  resolved(rpcId: RequestId): boolean {
    const requestId = this.prompts.get(rpcId)
    if (!requestId) return false
    this.interactions.withdraw(requestId)
    this.prompts.delete(rpcId)
    return true
  }

  /**
   * Once turns finish nobody awaits answers: remaining prompts died with them. Leaving them open
   * blocked approval-interrupted conversations: later Allow clicks restored running state for
   * nonexistent turns, with no subsequent event capable of clearing it. A request naming no turn
   * belongs to whichever turn of its thread ends first.
   */
  expireTurn(threadId: string, turnId: string): void {
    for (const [rpcId, requestId] of this.prompts) {
      const scope = this.scopes.get(rpcId)
      if (scope?.threadId === threadId && (scope.turnId === null || scope.turnId === turnId)) {
        this.interactions.expire(requestId)
      }
    }
  }

  private dispatch(method: string, params: unknown, rpcId: RequestId): Promise<unknown> {
    switch (method) {
      case 'item/commandExecution/requestApproval': {
        const p = params as CommandExecutionRequestApprovalParams
        // The reason is the card's only clue when Codex asks twice for one command: since 0.179.0
        // a command the sandbox blocked needs a fresh approval to rerun outside it, with the same
        // itemId, an `approvalId` of its own and the reason "command failed; retry without sandbox?".
        return this.askPermission(
          rpcId, 'Bash',
          { command: p.command, cwd: p.cwd, reason: p.reason, kind: p.kind, network: p.networkApprovalContext },
          p.reason,
          (allowed, scope): CommandExecutionRequestApprovalResponse => ({
            decision: allowed ? (scope === 'session' ? 'acceptForSession' : 'accept') : 'decline',
          }),
        )
      }

      case 'item/fileChange/requestApproval': {
        const p = params as FileChangeRequestApprovalParams
        return this.askPermission(
          rpcId, 'Edit',
          { reason: p.reason, grantRoot: p.grantRoot },
          p.reason,
          (allowed, scope): FileChangeRequestApprovalResponse => ({
            decision: allowed ? (scope === 'session' ? 'acceptForSession' : 'accept') : 'decline',
          }),
        )
      }

      case 'item/permissions/requestApproval': {
        const p = params as PermissionsRequestApprovalParams
        return this.askPermission(
          rpcId, 'Permissions',
          { reason: p.reason, cwd: p.cwd, permissions: p.permissions },
          p.reason,
          (allowed, scope): PermissionsRequestApprovalResponse => ({
            // Denying grants no permissions: the protocol has no denial variant,
            // only the actually granted profile.
            //
            // Granting copies the requested profile except unrequested sections:
            // null sections must become absent in granted profiles.
            permissions: allowed
              ? {
                  network: p.permissions.network ?? undefined,
                  fileSystem: p.permissions.fileSystem ?? undefined,
                }
              : {},
            scope: scope === 'session' ? 'session' : 'turn',
          }),
        )
      }

      case 'item/tool/requestUserInput': {
        const p = params as ToolRequestUserInputParams
        return this.askQuestion(p, rpcId)
      }

      case 'mcpServer/elicitation/request': {
        const p = params as McpServerElicitationRequestParams
        return this.askElicitation(p, rpcId)
      }

      default:
        this.host.notice('codex_unsupported_request', `Codex asks for an interaction Sillage does not support: ${method}.`, 'warning', { method, params })
        return Promise.reject(new CodexRpcError(`Unhandled server request: ${method}`, -32601))
    }
  }

  private askQuestion(params: ToolRequestUserInputParams, rpcId: RequestId): Promise<ToolRequestUserInputResponse> {
    return new Promise<ToolRequestUserInputResponse>((resolve) => {
      const requestId = this.interactions.requestQuestion(toQuestions(params), (answer) => {
        this.prompts.delete(rpcId)
        // Cancellation/expiry returns empty answers because the protocol has no
        // no-answer variant and leaving RPC requests unanswered
        // would freeze turns.
        const answers = answer === null || answer.status === 'cancelled' ? {} : answer.answers
        resolve({
          answers: Object.fromEntries(
            Object.entries(answers).map(([id, values]) => [id, { answers: values }]),
          ),
        })
      }, params.isBlocking !== false)
      this.prompts.set(rpcId, requestId)
    })
  }

  /**
   * MCP elicitation. Previously default rejection made input-requesting MCP servers fail entire
   * turns. This was the only missing interaction channel causing failures rather than merely lost
   * functionality.
   */
  private askElicitation(
    params: McpServerElicitationRequestParams,
    rpcId: RequestId,
  ): Promise<McpServerElicitationRequestResponse> {
    // Codex 0.180 reports approval of an MCP call as an empty form. Use the protocol
    // marker, never the server's free text. Real forms and sign-in URLs still need a person.
    const meta = params._meta
    if (params.mode === 'form' && params.requestedSchema?.type === 'object'
      && params.requestedSchema.properties && Object.keys(params.requestedSchema.properties).length === 0
      && !params.requestedSchema.required?.length && meta && typeof meta === 'object' && !Array.isArray(meta)
      && meta.codex_approval_kind === 'mcp_tool_call' && typeof meta.tool_name === 'string') {
      const tool = params.serverName === CODEX_BUILTIN_MCP_SERVER_NAME ? `${params.serverName}/${meta.tool_name}` : 'MCP'
      const decision = this.interactions.automaticPermission(tool)
      if (decision) {
        const allow = decision.decision === 'allowed'
        return Promise.resolve({ action: allow ? 'accept' : 'decline', content: allow ? {} : null, _meta: null })
      }
    }
    return new Promise<McpServerElicitationRequestResponse>((resolve) => {
      const requestId = this.interactions.requestElicitation(
        {
          serverName: params.serverName,
          // openai/form schemas are untyped by the protocol: use the same parser,
          // tolerant of shapes it does not
          // recognize.
          mode: params.mode === 'url' ? 'url' : 'form',
          message: params.message,
          url: params.mode === 'url' ? params.url : null,
          fields: params.mode === 'url' ? [] : parseElicitationFields(params.requestedSchema),
          title: null,
        },
        (answer) => {
          this.prompts.delete(rpcId)
          if (answer === null) {
            // Use cancel rather than decline: MCP distinguishes explicit refusal
            // from requests never delivered to anyone.
            resolve({ action: 'cancel', content: null, _meta: null })
            return
          }
          resolve({
            action: answer.action,
            content: answer.action === 'accept' ? answer.content : null,
            _meta: null,
          })
        },
      )
      this.prompts.set(rpcId, requestId)
    })
  }

  private askPermission<T>(
    rpcId: RequestId,
    toolName: string,
    input: unknown,
    reason: string | null | undefined,
    buildResponse: (allowed: boolean, scope: PermissionDecision['scope']) => T,
  ): Promise<T> {
    return new Promise<T>((resolve) => {
      const requestId = this.interactions.requestPermission({ toolName, input, description: reason || null }, (decision) => {
        this.prompts.delete(rpcId)
        // Expiry means one-time refusal: send the same response as no because
        // the CLI has no unanswered variant.
        const allowed = decision !== null && decision.decision === 'allowed'
        resolve(buildResponse(allowed, decision?.scope ?? 'once'))
      })
      this.prompts.set(rpcId, requestId)
    })
  }
}
