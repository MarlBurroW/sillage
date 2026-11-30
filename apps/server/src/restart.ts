import { spawn } from 'node:child_process'

/** `systemctl --user restart` kills this process mid-call, so detach children to survive. If systemctl is unreachable without user buses, exit with failure so unit `Restart=` relaunches through the activated `current` link. launchd `KeepAlive` restarts on any exit; self-SIGTERM triggers graceful main.ts cleanup without knowing agent labels. */
export function restartService(): void {
  setTimeout(() => {
    if (process.platform === 'darwin') {
      process.kill(process.pid, 'SIGTERM')
      return
    }
    try {
      const child = spawn('systemctl', ['--user', 'restart', 'sillage.service'], {
        detached: true,
        stdio: 'ignore',
      })
      child.on('error', () => process.exit(1))
      child.unref()
    } catch {
      process.exit(1)
    }
  }, 500)
}
