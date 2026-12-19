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
 * - `ci`: self-contained and stable; CI's ui-smoke job runs them on pull requests and nightly.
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
  'test:mockups-ui': { tier: 'local' },
  'test:line-links-ui': { tier: 'local' },
  'test:outputs-files-ui': { tier: 'local' },
  'test:local-images-ui': { tier: 'local' },
  'test:api-mcp-ui': { tier: 'local' },
  'test:api-projects-ui': { tier: 'local' },
  'test:agent-tools-ui': { tier: 'local' },
  'test:agent-browser': { tier: 'local' },
  'test:agent-browser-ui': { tier: 'local' },
  'test:browser-profiles': { tier: 'local' },
  'test:browser-profiles-ui': { tier: 'local' },
  'test:browser-hand': { tier: 'local' },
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
  'test:codex-goal-ui': { tier: 'local' },
  'test:codex-auto-review-ui': { tier: 'local' },
  'test:board-priorities-ui': { tier: 'local' },
  'test:claude-sync-ui': { tier: 'local' },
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
  'test:quick-appearance-ui': { tier: 'local' },
  'test:board-ui': { tier: 'local' },
  'test:board-launch-ui': { tier: 'local' },
  'test:board-worktrees-ui': { tier: 'local' },
  'test:cli-updates-ui': { tier: 'local' },
  'test:concentration-ui': { tier: 'local' },
  'test:composer-ui': { tier: 'local' },
  'test:composer-picker-ui': { tier: 'local' },
  'test:usage-resets-ui': { tier: 'local' },
  'test:qol-ui': { tier: 'local' },
  'test:status-bar-ui': { tier: 'local' },
  'test:mentions-ui': { tier: 'local' },
  'test:viewport-ui': { tier: 'local' },
  'test:skill-updates-ui': { tier: 'local' },
  'test:skills-navigation-ui': { tier: 'local' },
  'test:skills-ui': { tier: 'local' },
  'test:tooltips-ui': { tier: 'local' },
  'test:git-ui': { tier: 'local' },
  'test:panel-empty-ui': { tier: 'local' },
  'test:not-found-ui': { tier: 'local' },
  'test:shortcuts-ui': { tier: 'local' },
  'test:checkpoints-ui': { tier: 'local' },
  'test:error-boundary-ui': { tier: 'local' },
  'test:workspace-label-ui': { tier: 'local' },
  'test:palette-ui': { tier: 'local' },
  'test:wall-ui': { tier: 'local' },
  'test:actions-ui': { tier: 'local' },
  'test:terminal-ui': { tier: 'local' },
  'test:automations-ui': { tier: 'local' },
  'test:board-github-ui': { tier: 'local' },
  'test:decisions-ui': { tier: 'local' },
  'test:notifications-ui': { tier: 'local' },
  'test:schedule-check-ui': { tier: 'local' },
  'test:schedule-ui': { tier: 'local' },
  'test:schedule-windows-ui': { tier: 'local' },
  'test:images-ui': { tier: 'local' },
  'test:typing-indicator-ui': { tier: 'local' },
  'test:fonts-ui': { tier: 'local' },
  'test:update-prompt-ui': { tier: 'local' },
  'test:tool-styles-ui': { tier: 'local' },
  'test:thinking-ui': { tier: 'local' },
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
  'test:voice-ui': { tier: 'local' },
  'test:request-cards-ui': { tier: 'local' },
  'test:sidebar-resize-ui': { tier: 'local' },
  'test:sidebar-ui': { tier: 'local' },
  'test:activity-ui': { tier: 'local' },
  'test:sidebar-dnd-ui': { tier: 'local' },
  'test:panel-navigation-ui': { tier: 'local' },
  'test:panel-toggle-ui': { tier: 'local' },
  'test:explorer-ui': { tier: 'local' },
  'test:compact-notices-ui': { tier: 'local' },
  'test:ui': { tier: 'local' },
  'test:settings-navigation-ui': { tier: 'local' },
  'test:project-settings-ui': { tier: 'local' },
  'test:news-ui': { tier: 'local' },
  'test:disabled-cli-ui': { tier: 'local' },
  'test:agent-defaults-ui': { tier: 'local' },
  'test:agent-tiles-ui': { tier: 'local' },
  'test:draft-account-gauges-ui': { tier: 'local' },
  'test:exports-ui': { tier: 'local' },
  'test:benchmark-ui': { tier: 'local' },
  'test:benchmark-waiting-ui': { tier: 'local' },
  'test:benchmark-lineup-ui': { tier: 'local' },
  'test:benchmark-compare-ui': { tier: 'local' },
  'test:benchmark-slides-ui': { tier: 'local' },
  'test:benchmark-follow-up-ui': { tier: 'local' },
  'test:consumption-ui': { tier: 'local' },
  'test:resources-ui': { tier: 'local' },
  'test:storage-ui': { tier: 'local' },
  'test:release-notes-ui': { tier: 'local' },
  'test:whats-new-ui': { tier: 'local' },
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
  'background-output-ui-check.mjs': { why: 'not triaged yet', run: 'node scripts/background-output-ui-check.mjs' },
  'benchmark-concurrency-ui-check.mjs': { why: 'not triaged yet', run: 'node scripts/benchmark-concurrency-ui-check.mjs' },
  'benchmark-share-ui-check.mjs': { why: 'not triaged yet', run: 'node scripts/benchmark-share-ui-check.mjs' },
  'claude-accounts-ui-check.mjs': { why: 'not triaged yet', run: 'node scripts/claude-accounts-ui-check.mjs' },
  'claude-login-ui-check.mjs': { why: 'not triaged yet', run: 'node scripts/claude-login-ui-check.mjs' },
  'codex-accounts-ui-check.mjs': { why: 'not triaged yet', run: 'node scripts/codex-accounts-ui-check.mjs' },
  'conversation-width-ui-check.mjs': { why: 'not triaged yet', run: 'node scripts/conversation-width-ui-check.mjs' },
  'cross-projects-ui-check.mjs': { why: 'not triaged yet', run: 'node scripts/cross-projects-ui-check.mjs' },
  'desktop-diagnostics-check.mjs': { why: 'not triaged yet', run: 'node scripts/desktop-diagnostics-check.mjs' },
  'discussions-ui-check.mjs': { why: 'not triaged yet', run: 'node scripts/discussions-ui-check.mjs' },
  'draft-account-ui-check.mjs': { why: 'not triaged yet', run: 'node scripts/draft-account-ui-check.mjs' },
  'instructions-place-ui-check.mjs': { why: 'not triaged yet', run: 'node scripts/instructions-place-ui-check.mjs' },
  'macos-install-check.sh': { why: "ci.yml's macos job runs it on the release archive" },
  'new-project-nested-ui-check.mjs': { why: 'not triaged yet', run: 'node scripts/new-project-nested-ui-check.mjs' },
  'panel-rail-ui-check.mjs': { why: 'not triaged yet', run: 'node scripts/panel-rail-ui-check.mjs' },
  'project-settings-access-ui-check.mjs': { why: 'not triaged yet', run: 'node scripts/project-settings-access-ui-check.mjs' },
  'project-transfer-ui-check.mjs': { why: 'not triaged yet', run: 'node scripts/project-transfer-ui-check.mjs' },
  'radio-ui-check.mjs': { why: 'not triaged yet', run: 'node scripts/radio-ui-check.mjs' },
  'rail-projects-ui-check.mjs': { why: 'not triaged yet', run: 'node scripts/rail-projects-ui-check.mjs' },
  'services-ui-check.mjs': { why: 'not triaged yet', run: 'node scripts/services-ui-check.mjs' },
  'session-preview-ui-check.mjs': { why: 'not triaged yet', run: 'node scripts/session-preview-ui-check.mjs' },
  'site-ui-check.mjs': { why: 'not triaged yet', run: 'node scripts/site-ui-check.mjs' },
  'usage-limit-ui-check.mjs': { why: 'not triaged yet', run: 'node scripts/usage-limit-ui-check.mjs' },
  'windows-file-links-ui-check.mjs': { why: 'not triaged yet', run: 'node scripts/windows-file-links-ui-check.mjs' },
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
