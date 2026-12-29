import { ApiRequestError } from './api'
import { useBranches, useCreateWorktree, useWorktrees } from './worktrees'

/**
 * The worktree of a given name: the live one that has it, or a new one. A name already taken is a
 * place already made, by a first try that failed further on, another tab or an agent.
 */
export function useNamedTree(projectId: string | null) {
  const { data: worktrees, isFetching, refetch } = useWorktrees(projectId)
  const { data: branches } = useBranches(projectId)
  const { mutateAsync: create } = useCreateWorktree(projectId ?? '')

  const treeNamed = async (name: string, baseRef = ''): Promise<string> => {
    const live = worktrees?.find((tree) => tree.name === name)
    if (live) return live.id
    try {
      // From the branch checked out in the project's directory, unless another one was asked for.
      return (await create({ name, baseRef: baseRef || branches?.current || 'HEAD' })).id
    } catch (error) {
      if (error instanceof ApiRequestError && error.code === 'worktree_exists') {
        const { data: fresh } = await refetch()
        const found = fresh?.find((tree) => tree.name === name)
        if (found) return found.id
      }
      throw error
    }
  }
  return {
    worktrees,
    /** The list is being read again: what it lacks may just have been made. */
    reading: isFetching,
    branches,
    treeNamed,
  }
}
