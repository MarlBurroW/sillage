import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Every UI check and where it runs. `pnpm test:<name>` stays the way to run one check;
 * scripts/ui-checks.mjs reads this list for sweeps and for CI's ui-smoke job, and its `--verify`
 * (run in CI's preflight) keeps the list whole: each `test:*` script of package.json is listed
 * here, and each scripts/*-check file is reached by one of them or listed in SCRIPTS with why.
 * Without it, checks nobody ran broke silently: 15 of 70 on 27 Nov, 14 of 110 on 11 Dec.
 *
 * Tiers:
 * - `ci`: CI's ui-smoke job runs them, two at a time, on pull requests that touch what they
 *   exercise (ci.yml's preflight lists the paths) and every night. Such a check needs nothing but
 *   Node, git and Chromium: no systemd user manager or session bus, Docker, agent CLI, sign-in,
 *   host git identity or network beyond localhost. It joins after passing twice that way, each
 *   run within about a minute. Every check added here lengthens every pull request: a few per
 *   surface.
 * - `local`: part of a local sweep (`node scripts/ui-checks.mjs`).
 * - `host`: needs something only a real host has; `needs` says what.
 * - `workflow`: a CI workflow runs it in its own job; `needs` says which.
 */
export const TIERS = ['ci', 'local', 'host', 'workflow']

export const CHECKS = {
  'test:project-loading-ui': { tier: 'local' },
  'test:code-citations-ui': { tier: 'local' },
  'test:code-excerpt-ui': { tier: 'local' },
  'test:thread-scroll-ui': { tier: 'local' },
  'test:thread-gestures-ui': { tier: 'local' },
  'test:thread-content-ui': { tier: 'local' },
  'test:touch-ui': { tier: 'local' },
  'test:sheets-ui': { tier: 'local' },
  // Over a hundred screens at five sizes, then hundreds of dialogs, focus checks and live turns.
  'test:desk-frame': { tier: 'local', timeoutSeconds: 2400 },
  'test:desk-conversation-ui': { tier: 'local' },
  'test:desk-board-ui': { tier: 'local' },
  'test:desk-automations-ui': { tier: 'local' },
  'test:desk-narrow-ui': { tier: 'local' },
  'test:desk-navigation-ui': { tier: 'local' },
  'test:phone-kit-ui': { tier: 'local' },
  'test:continuity-ui': { tier: 'local' },
  'test:mockups-ui': { tier: 'local' },
  'test:line-links-ui': { tier: 'local' },
  'test:windows-file-links-ui': { tier: 'local' },
  'test:outputs-files-ui': { tier: 'local' },
  'test:desktop-files-ui': { tier: 'local' },
  'test:local-images-ui': { tier: 'local' },
  'test:message-images-ui': { tier: 'local' },
  'test:api-mcp-ui': { tier: 'local' },
  'test:mcp-provider-ui': { tier: 'local' },
  'test:api-projects-ui': { tier: 'local' },
  'test:machines-ui': { tier: 'local' },
  'test:machine-turn-ui': { tier: 'local' },
  'test:machine-activity-ui': { tier: 'local' },
  'test:machine-files-ui': { tier: 'local' },
  'test:machine-workspace-ui': { tier: 'local' },
  'test:agent-tools-ui': { tier: 'local' },
  'test:agent-browser': { tier: 'local' },
  'test:agent-browser-ui': { tier: 'local' },
  'test:browser-profiles': { tier: 'local' },
  'test:browser-profiles-ui': { tier: 'local' },
  'test:browser-hand': { tier: 'local' },
  'test:browser-tabs-ui': { tier: 'local' },
  'test:browser-orphans': { tier: 'local' },
  'test:browser-failures-ui': { tier: 'local' },
  'test:docker-browsers': { tier: 'host', needs: 'a Docker daemon and the built image' },
  'test:dev-previews': { tier: 'local' },
  'test:mcp-auth-ui': { tier: 'local' },
  'test:mcp-install-ui': { tier: 'local' },
  'test:mcp-oauth-ui': { tier: 'local' },
  'test:skill-install-ui': { tier: 'local' },
  'test:codex-ui': { tier: 'local' },
  'test:subagent-pane-ui': { tier: 'local' },
  'test:subagent-tree-ui': { tier: 'local' },
  'test:background-output-ui': { tier: 'local' },
  'test:codex-goal-ui': { tier: 'local' },
  'test:codex-auto-review-ui': { tier: 'local' },
  'test:codex-accounts-ui': { tier: 'local' },
  'test:board-priorities-ui': { tier: 'local' },
  'test:claude-sync-ui': { tier: 'local' },
  'test:claude-accounts-ui': { tier: 'local' },
  'test:claude-login-ui': { tier: 'local' },
  'test:claude-login-expiry-ui': { tier: 'local' },
  'test:claude-host-relogin-ui': { tier: 'local' },
  'test:cli-relogin-ui': { tier: 'local' },
  'test:opencode-ui': { tier: 'local' },
  'test:opencode-agents-ui': { tier: 'local' },
  'test:opencode-providers-ui': { tier: 'local' },
  'test:grok-ui': { tier: 'local' },
  'test:grok-accounts-ui': { tier: 'local' },
  'test:antigravity-ui': { tier: 'local' },
  'test:copilot-ui': { tier: 'local' },
  'test:side-question-ui': { tier: 'local' },
  'test:copilot-accounts-ui': { tier: 'local' },
  'test:card-relations-ui': { tier: 'local' },
  'test:card-tags-ui': { tier: 'local' },
  'test:topics-ui': { tier: 'local' },
  'test:session-rows-ui': { tier: 'local' },
  'test:session-preview-ui': { tier: 'local' },
  'test:quick-appearance-ui': { tier: 'local' },
  'test:board-ui': { tier: 'ci' },
  'test:board-launch-ui': { tier: 'local' },
  'test:board-worktrees-ui': { tier: 'local' },
  'test:cli-updates-ui': { tier: 'local' },
  'test:cli-settings-ui': { tier: 'local' },
  'test:concentration-ui': { tier: 'local' },
  'test:toolbars-ui': { tier: 'local' },
  'test:composer-ui': { tier: 'ci' },
  'test:model-fallback-ui': { tier: 'local' },
  'test:composer-picker-ui': { tier: 'local' },
  'test:usage-resets-ui': { tier: 'local' },
  'test:restart-resume-ui': { tier: 'local' },
  'test:usage-limit-ui': { tier: 'local' },
  'test:qol-ui': { tier: 'local' },
  'test:status-bar-ui': { tier: 'local' },
  'test:mentions-ui': { tier: 'ci' },
  'test:viewport-ui': { tier: 'local' },
  'test:typing-ui': { tier: 'local' },
  'test:mobile-screens-ui': { tier: 'local' },
  'test:phone-navigation-ui': { tier: 'local' },
  'test:conversation-phone-ui': { tier: 'local' },
  'test:phone-board-ui': { tier: 'local' },
  'test:phone-pages-ui': { tier: 'local' },
  'test:phone-panel-ui': { tier: 'local' },
  'test:skill-updates-ui': { tier: 'local' },
  'test:skills-navigation-ui': { tier: 'local' },
  'test:skills-ui': { tier: 'local' },
  'test:tooltips-ui': { tier: 'local' },
  'test:git-ui': { tier: 'local' },
  'test:panel-empty-ui': { tier: 'local' },
  'test:not-found-ui': { tier: 'local' },
  'test:shortcuts-ui': { tier: 'local' },
  'test:checkpoints-ui': { tier: 'ci' },
  'test:error-boundary-ui': { tier: 'local' },
  'test:workspace-label-ui': { tier: 'local' },
  'test:palette-ui': { tier: 'ci' },
  'test:wall-ui': { tier: 'local' },
  'test:session-latency-ui': { tier: 'local' },
  'test:actions-ui': { tier: 'local' },
  'test:terminal-ui': { tier: 'local' },
  'test:automations-ui': { tier: 'local' },
  'test:board-github-ui': { tier: 'local' },
  'test:decisions-ui': { tier: 'local' },
  'test:notifications-ui': { tier: 'local' },
  'test:schedule-check-ui': { tier: 'local' },
  'test:automations-overview-ui': { tier: 'local' },
  'test:unreadable-ui': { tier: 'local' },
  'test:automation-cards-ui': { tier: 'local' },
  'test:schedule-ui': { tier: 'local' },
  'test:schedule-windows-ui': { tier: 'local' },
  'test:images-ui': { tier: 'local' },
  'test:typing-indicator-ui': { tier: 'local' },
  'test:fonts-ui': { tier: 'local' },
  'test:conversation-width-ui': { tier: 'local' },
  'test:update-prompt-ui': { tier: 'local' },
  'test:tool-styles-ui': { tier: 'ci' },
  'test:thinking-ui': { tier: 'local' },
  'test:review-guide-ui': { tier: 'local' },
  'test:pull-request-guide-ui': { tier: 'local' },
  'test:pull-request-work-ui': { tier: 'local' },
  'test:pull-requests-ui': { tier: 'local' },
  'test:pr-watch-ui': { tier: 'local' },
  'test:worktrees-ui': { tier: 'local' },
  'test:workflow-progress-ui': { tier: 'local' },
  'test:desktop-ui': { tier: 'workflow', needs: 'an electron-builder package; desktop.yml launches it' },
  'test:desktop-mac-install': { tier: 'workflow', needs: "CI's main job runs it (no browser)" },
  'test:desktop-updates-ui': { tier: 'local' },
  'test:desktop-update': { tier: 'workflow', needs: 'two packaged app versions; desktop.yml runs it' },
  'test:onboarding-ui': { tier: 'local' },
  'test:login-ui': { tier: 'local' },
  'test:windows-feedback-ui': { tier: 'local' },
  'test:board-feedback-ui': { tier: 'local' },
  'test:session-references-ui': { tier: 'local' },
  'test:git-access-ui': { tier: 'local' },
  'test:welcome-ui': { tier: 'local' },
  'test:discussions-ui': { tier: 'local' },
  'test:voice-ui': { tier: 'local' },
  'test:browser-dictation-ui': { tier: 'local' },
  'test:radio-ui': { tier: 'local' },
  'test:request-cards-ui': { tier: 'local' },
  'test:sidebar-resize-ui': { tier: 'local' },
  'test:sidebar-ui': { tier: 'ci' },
  'test:rail-projects-ui': { tier: 'local' },
  'test:activity-ui': { tier: 'ci' },
  'test:sidebar-dnd-ui': { tier: 'local' },
  'test:panel-navigation-ui': { tier: 'local' },
  'test:panel-toggle-ui': { tier: 'local' },
  'test:panel-rail-ui': { tier: 'local' },
  'test:explorer-ui': { tier: 'ci' },
  'test:compact-notices-ui': { tier: 'local' },
  'test:ui': { tier: 'local' },
  'test:settings-navigation-ui': { tier: 'local' },
  'test:project-settings-ui': { tier: 'local' },
  'test:cross-projects-ui': { tier: 'local' },
  'test:instructions-place-ui': { tier: 'local' },
  'test:project-settings-access-ui': { tier: 'local' },
  'test:project-transfer-ui': { tier: 'local' },
  'test:new-project-nested-ui': { tier: 'local' },
  'test:news-ui': { tier: 'local' },
  'test:disabled-cli-ui': { tier: 'local' },
  'test:agent-defaults-ui': { tier: 'local' },
  'test:agent-tiles-ui': { tier: 'local' },
  'test:start-ui': { tier: 'local' },
  'test:added-agents-ui': { tier: 'ci' },
  'test:added-agents-places-ui': { tier: 'ci' },
  'test:acp-agents-ui': { tier: 'local' },
  'test:acp-sign-in-ui': { tier: 'local' },
  'test:acp-registry-ui': { tier: 'local' },
  'test:draft-account-gauges-ui': { tier: 'local' },
  'test:draft-account-ui': { tier: 'local' },
  'test:exports-ui': { tier: 'local' },
  'test:benchmark-ui': { tier: 'local' },
  'test:benchmark-waiting-ui': { tier: 'local' },
  'test:benchmark-lineup-ui': { tier: 'local' },
  'test:benchmark-compare-ui': { tier: 'local' },
  'test:benchmark-slides-ui': { tier: 'local' },
  'test:benchmark-follow-up-ui': { tier: 'local' },
  'test:benchmark-concurrency-ui': { tier: 'local' },
  'test:benchmark-share-ui': { tier: 'local' },
  'test:consumption-ui': { tier: 'local' },
  'test:session-memory-ui': { tier: 'local' },
  'test:resources-ui': { tier: 'local' },
  'test:services-ui': { tier: 'local' },
  'test:storage-ui': { tier: 'ci' },
  'test:release-notes-ui': { tier: 'local' },
  'test:whats-new-ui': { tier: 'local' },
  'test:site-ui': { tier: 'local' },
  'test:user-browser': { tier: 'local' },
  'test:user-browser-ui': { tier: 'local' },
  'test:user-browser-desktop': { tier: 'local' },
  'test:extension-popup-ui': { tier: 'local' },
}

/**
 * Check scripts without a `test:*` alias: run by a workflow, or kept for a manual run. `run` is
 * the command `ui-checks.mjs --scripts` uses to try them.
 */
export const SCRIPTS = {
  'desktop-diagnostics-check.mjs': {
    why: 'needs the Linux app packaged as desktop.yml does it (apps/desktop/release/linux-unpacked/sillage) and a display; no workflow runs it yet',
    run: 'xvfb-run -a node scripts/desktop-diagnostics-check.mjs',
  },
  'macos-install-check.sh': { why: "ci.yml's macos job runs it on the release archive" },
}

/** What makes this list lie: an alias it does not list, a script nothing reaches, an unknown tier. */
export function manifestProblems(root = join(import.meta.dirname, '../..')) {
  const aliases = Object.fromEntries(
    Object.entries(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts).filter(([name]) => name.startsWith('test:')),
  )
  const problems = []
  for (const name of Object.keys(aliases)) {
    if (!CHECKS[name]) problems.push(`${name} is in package.json but not in scripts/checks/manifest.mjs`)
  }
  for (const [name, entry] of Object.entries(CHECKS)) {
    if (!aliases[name]) problems.push(`${name} is in the manifest but package.json has no such script`)
    if (!TIERS.includes(entry.tier)) problems.push(`${name}: unknown tier ${entry.tier}`)
    if (entry.timeoutSeconds !== undefined && (!Number.isSafeInteger(entry.timeoutSeconds) || entry.timeoutSeconds < 1)) {
      problems.push(`${name}: timeoutSeconds must be a positive integer`)
    }
    if ((entry.tier === 'host' || entry.tier === 'workflow') && !entry.needs) problems.push(`${name}: a ${entry.tier} check says what it needs`)
  }
  const reached = new Set(Object.values(aliases).flatMap((command) => [...command.matchAll(/scripts\/([\w.-]+\.(?:mjs|sh))/g)].map((match) => match[1])))
  for (const file of readdirSync(join(root, 'scripts')).filter((name) => /-check\.(mjs|sh)$/.test(name))) {
    if (!reached.has(file) && !SCRIPTS[file]) problems.push(`scripts/${file} has no test:* alias and is not listed in SCRIPTS`)
  }
  for (const file of Object.keys(SCRIPTS)) {
    if (reached.has(file)) problems.push(`scripts/${file} has an alias now: remove it from SCRIPTS`)
  }
  return problems
}
