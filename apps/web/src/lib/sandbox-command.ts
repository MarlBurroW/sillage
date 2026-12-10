import type { BrowserSandboxSetup } from '@sillage/protocol'
import type { MessageKey } from './i18n'

const DOCKER_PROFILE = 'https://raw.githubusercontent.com/MarlBurroW/sillage/main/deploy/sillage-seccomp.json'

/** What allows the browsers' sandbox on each installation, step by step, to paste as is. */
export function sandboxSteps(setup: BrowserSandboxSetup, engine: string): { text: MessageKey; language: string; code: string }[] {
  switch (setup) {
    case 'docker':
      return [
        { text: 'agentTools.browser.sandbox.docker.profile', language: 'bash', code: `curl -fsSLO ${DOCKER_PROFILE}` },
        { text: 'agentTools.browser.sandbox.docker.option', language: 'yaml', code: 'services:\n  sillage:\n    security_opt:\n      - seccomp=./sillage-seccomp.json' },
      ]
    case 'helm':
      return [{ text: 'agentTools.browser.sandbox.helm', language: 'yaml', code: 'containerSecurityContext:\n  seccompProfile:\n    type: Unconfined' }]
    case 'apparmor': {
      // Any revision of it: an update of the browser must not need another profile.
      const path = engine.replace(/\/chromium-\d+\/chrome-linux[^/]*\//, '/chromium-*/chrome-linux*/')
      return [{ text: 'agentTools.browser.sandbox.apparmor', language: 'bash', code: [
        "sudo tee /etc/apparmor.d/sillage-chromium > /dev/null <<'EOF'",
        'abi <abi/4.0>,',
        'include <tunables/global>',
        '',
        `profile sillage-chromium "${path}" flags=(unconfined) {`,
        '  userns,',
        '}',
        'EOF',
        'sudo apparmor_parser -r /etc/apparmor.d/sillage-chromium',
      ].join('\n') }]
    }
  }
}
