import type { Db } from '@sillage/db'
import type { TreeScope } from '@sillage/protocol'
import { scopeDirectory } from '../../workspace-scopes.js'

interface WorkspaceScope {
  base: string
  cwdOf(db: Db, id: string, userId: string): string
}

/** Where each scope's routes live, and the directory they act on: the one watches resolve too (`scopeDirectory`). */
export const workspaceScope = {
  conversation: { base: '/api/conversations/:id', cwdOf: scopeDirectory.conversation },
  project: { base: '/api/projects/:id', cwdOf: scopeDirectory.project },
  personal: { base: '/api/personal-workspaces/:id', cwdOf: scopeDirectory.personal },
  'project-folder': { base: '/api/project-folders/:id', cwdOf: scopeDirectory['project-folder'] },
  folder: { base: '/api/explorer-folders/:id', cwdOf: scopeDirectory.folder },
} satisfies Record<TreeScope, WorkspaceScope>

// Git operations belong to the session or project. The explorer can open an independent folder.
export const workspaceScopes = [workspaceScope.conversation, workspaceScope.project, workspaceScope.personal]
export const fileWorkspaceScopes = Object.values(workspaceScope)
