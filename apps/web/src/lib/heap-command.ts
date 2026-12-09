import type { ServerHeapDto } from '@sillage/protocol'

/** What raises the server's memory limit on each installation, to paste as is. */
export function heapCommand({ how, toMb }: NonNullable<ServerHeapDto['raise']>): { language: string; code: string } {
  switch (how) {
    case 'systemd':
      // A drop-in: install.sh rewrites the unit, never this file.
      return { language: 'bash', code: [
        'mkdir -p ~/.config/systemd/user/sillage.service.d',
        `printf '[Service]\\nEnvironment=SILLAGE_HEAP_MB=${toMb}\\n' > ~/.config/systemd/user/sillage.service.d/memory.conf`,
        'systemctl --user daemon-reload',
        'systemctl --user restart sillage',
      ].join('\n') }
    case 'installer':
      return { language: 'bash', code: `curl -fsSL https://raw.githubusercontent.com/MarlBurroW/sillage/main/install.sh | SILLAGE_HEAP_MB=${toMb} bash` }
    case 'docker':
      return { language: 'yaml', code: `services:\n  sillage:\n    environment:\n      SILLAGE_HEAP_MB: "${toMb}"` }
    case 'helm':
      return { language: 'yaml', code: `extraEnv:\n  - name: SILLAGE_HEAP_MB\n    value: "${toMb}"` }
    case 'command':
      return { language: 'bash', code: `node --max-old-space-size=${toMb} server/main.js` }
  }
}
