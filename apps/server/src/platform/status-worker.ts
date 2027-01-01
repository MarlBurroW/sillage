import { GitRunError, runGit } from './git-runner.js'
import type { StatusReply, StatusRequest } from './status-git.js'

process.on('message', async ({ id, cwd, args, options }: StatusRequest) => {
  let reply: StatusReply
  try {
    reply = { id, result: await runGit(cwd, args, options) }
  } catch (error) {
    reply = { id, reason: error instanceof GitRunError ? error.reason : 'unavailable', message: error instanceof Error ? error.message : String(error) }
  }
  if (process.connected) process.send?.(reply, () => {})
})
