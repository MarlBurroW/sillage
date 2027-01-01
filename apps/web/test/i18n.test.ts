import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { en, type MessageKey } from '../src/lib/i18n/catalog-en'
import { fr } from '../src/lib/i18n/catalog-fr'
import { initLocale, translate, translateError } from '../src/lib/i18n'
import { installPage } from './helpers/page'
import { resetStorage } from './helpers/storage'

test('the document language follows the preloaded English catalog on first load', async t => {
  installPage()
  t.after(() => { resetStorage(); Reflect.deleteProperty(globalThis, 'document') })
  document.documentElement.lang = 'fr'
  localStorage.setItem('sillage.locale', 'en')
  await initLocale()
  assert.equal(document.documentElement.lang, 'en')
})

/** `{name}` markers of a template, sorted: a translation may move them but not rename or drop them. */
function placeholders(template: string): string[] {
  return [...template.matchAll(/\{(\w+)\}/g)].map((match) => match[1]!).sort()
}

// The `Catalog` type catches missing French keys, but not extra ones: `...exportFr` is spread, so
// excess-property checks never see its keys, and a stale key would ship dead text.
test('the French catalog has exactly the English keys', () => {
  const english = new Set(Object.keys(en))
  const french = new Set(Object.keys(fr))
  assert.deepEqual([...french].filter((key) => !english.has(key)), [], 'keys only in French')
  assert.deepEqual([...english].filter((key) => !french.has(key)), [], 'keys only in English')
})

// An empty string is a valid `string` for the compiler but renders as a blank button or label.
test('no catalog entry is empty', () => {
  for (const [name, catalog] of Object.entries({ en, fr })) {
    const empty = Object.entries(catalog).filter(([, text]) => text.trim() === '').map(([key]) => key)
    assert.deepEqual(empty, [], `empty ${name} entries`)
  }
})

// `interpolate` leaves unknown markers visible, so a renamed `{count}` in French would show raw
// braces to French readers only, where English review never sees it.
test('French entries use the same placeholders as English', () => {
  const mismatched = (Object.keys(en) as MessageKey[]).filter(
    (key) => fr[key] !== undefined && placeholders(fr[key]).join() !== placeholders(en[key]).join(),
  )
  assert.deepEqual(mismatched, [])
})

test('translate substitutes markers and keeps unknown ones visible', () => {
  // Under Node no document exists, so the module stays on its English fallback.
  assert.equal(translate('projectSelector.count', { count: 3 }), '3 projects selected')
  assert.equal(translate('projectSelector.count'), '{count} projects selected')
  assert.equal(translate('projectSelector.count', { other: 1 }), '{count} projects selected')
  assert.equal(translate('projectSelector.count', { count: 0 }), '0 projects selected')
})

test('translateError prefers the catalog and falls back on the server message', () => {
  const known = (Object.keys(en) as string[]).find((key) => key.startsWith('error.') && placeholders(en[key as MessageKey]).length === 0)
  assert.ok(known, 'the catalog translates at least one server error code')
  assert.equal(translateError(known.slice('error.'.length), 'ignored', {}), en[known as MessageKey])
  // An unknown code must not surface as a raw identifier: the English sentence is still accurate.
  assert.equal(translateError('no_such_code', 'Project {name} is gone', { name: 'nimbus' }), 'Project nimbus is gone')
})

/*
 * Key usage. The `MessageKey` type catches a key read but never defined, not a key defined but no
 * longer read: dead text then ships in every bundle and gets translated for nothing. A key counts as
 * read when a string literal equal to it appears in code that reads the catalogs, when a guide page
 * names it as {{ui:key}}, or when it belongs to one of the built families below.
 */

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))

/**
 * Code that reads keys: the web, the server (share pages read `export-*.ts`, notices carry keys), the
 * protocol (translatable notices), the UI checks (through `scripts/checks/harness.mjs`) and the
 * prototypes, which build their pages from the catalogs. Unit tests are left out: a key only a test
 * reads is not on any screen.
 */
const SOURCES = ['apps/web/src', 'apps/server/src', 'packages/protocol/src', 'scripts', 'docs/prototypes']

/** Where the keys are defined, not read: every file of a language there, so that a new one is never taken for a reader. */
const DEFINITIONS = /^apps\/web\/src\/lib\/i18n\/(?:[a-z-]+-(?:en|fr)\.ts$|prototypes\/)/

const GUIDE = 'docs/guide'

/**
 * Keys that no literal names because the code computes part of them. In `keys`, `*` stands for one
 * computed segment, `**` for one or more, `{a,b}` for alternatives. `file` builds them and must
 * still contain `source`: an entry whose builder is gone fails rather than keep dead keys alive.
 * With `values`, each computed part must also be a string or number literal under `values.in`,
 * read through `values.as` when the builder transforms it. When a file declares the enum (often in
 * the protocol), point `values.in` at it: a bare `*` also covers every key that merely shares the
 * prefix, which then stays alive after its last reader goes. Families whose part takes any value
 * (an enum the server or a CLI defines) go without, so a dead member of such a family hides from
 * this check: keep the patterns narrow.
 */
interface Family {
  keys: string
  file: string
  source: string
  reason: string
  values?: { in: readonly string[]; as?: (part: string) => string }
}

const WEB = 'apps/web/src/'
const SERVER = 'apps/server/src/'

/** `serverOverloaded` for `server_overloaded`, undoing `codexErrorCode`. */
const camelCase = (code: string) => code.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase())

const FAMILIES: readonly Family[] = [
  // Error codes the server sends, translated by `translateError`.
  { keys: 'error.*', file: `${WEB}lib/i18n/index.ts`, source: 'const key = `error.${code}`', reason: 'translateError reads the code of a server error or notice', values: { in: [SERVER, 'packages/protocol/src'] } },
  { keys: 'error.*_{account_label_taken,account_not_found,login_failed}', file: `${SERVER}http/routes/home-accounts.ts`, source: '`${agent}_account_label_taken`', reason: 'account routes prefix their codes with the CLI', values: { in: [`${SERVER}agents/account-kits.ts`] } },
  { keys: 'error.*_host_auth_failed', file: 'packages/protocol/src/host-logins.ts', source: 'return `${agent}_host_auth_failed`', reason: 'a turn refused for the host sign-in names its CLI', values: { in: ['packages/protocol/src/host-logins.ts'] } },
  { keys: 'error.*', file: `${SERVER}agents/codex/errors.ts`, source: 'name.replace(/[A-Z]/g', reason: 'Codex error names become snake_case codes', values: { in: ['packages/codex-bindings/src/v2/CodexErrorInfo.ts'], as: camelCase } },
  { keys: 'error.error_*', file: `${SERVER}agents/claude/stream-translate.ts`, source: '?? message.subtype,', reason: 'a failed Claude result passes its subtype (error_max_turns…) as the code' },
  // Plural helpers: a prefix literal plus the form.
  { keys: '**.{one,many}', file: `${WEB}lib/signals.ts`, source: 'translate(`${prefix}.${form}`, { count })', reason: 'plural() of the session signals', values: { in: [`${WEB}lib/signals.ts`] } },
  { keys: '**.{one,many}', file: `${WEB}lib/worktrees.ts`, source: "translate(`${of}.${count > 1 ? 'many' : 'one'}`, { count })", reason: 'treeFigure(), what trees hold and what their cleaning takes', values: { in: [`${WEB}lib/worktrees.ts`] } },
  { keys: 'project.remove.*.{one,other}', file: `${WEB}components/project/ProjectGeneral.tsx`, source: "t(`project.remove.${kind}.${count > 1 ? 'other' : 'one'}`", reason: 'what goes with a project, counted', values: { in: [`${WEB}components/project/ProjectGeneral.tsx`] } },
  { keys: 'filetree.clipboard.{copied,cut}.{one,other}', file: `${WEB}components/panel/file-tree/useTreeActions.ts`, source: "t(`filetree.clipboard.${mode === 'cut' ? 'cut' : 'copied'}.${plural}`", reason: 'copy or cut, then the plural form' },
  // Labels keyed by an enum or a code.
  { keys: 'agentTools.browser.engine.*', file: `${WEB}components/agent-tools/AgentTools.tsx`, source: '`agentTools.browser.engine.${engine.source}`', reason: 'where the browser engine comes from' },
  { keys: 'agentTools.family.*.description', file: `${WEB}components/agent-tools/AgentTools.tsx`, source: '`agentTools.family.${family}.description`', reason: 'one line per tool family' },
  { keys: 'agentTools.group.*', file: `${WEB}components/agent-tools/AgentTools.tsx`, source: '`agentTools.group.${group}`', reason: 'tool group headings' },
  { keys: 'automations.hook.at.*', file: `${WEB}components/automation/WebhookParts.tsx`, source: "`automations.hook.at.${service ?? 'other'}`", reason: 'where the address of a webhook goes, by service', values: { in: [`${WEB}components/schedule/run-words.ts`, `${WEB}components/automation/WebhookParts.tsx`] } },
  { keys: 'automations.webhook.*', file: `${WEB}components/schedule/run-words.ts`, source: '`automations.webhook.${service}`', reason: 'a webhook named after its service', values: { in: [`${WEB}components/schedule/run-words.ts`] } },
  { keys: 'board.order.short.*', file: `${WEB}components/board/BoardStrip.tsx`, source: '`board.order.short.${order}`', reason: 'the order of the cards, on its button', values: { in: [`${WEB}components/board/BoardStrip.tsx`] } },
  { keys: 'claudeAccounts.host.*', file: `${WEB}components/cli-settings/ClaudeAccountsTab.tsx`, source: '`claudeAccounts.host.${state}`', reason: 'host sign-in state and expiry', values: { in: ['packages/protocol/src/claude-accounts.ts'] } },
  { keys: 'claudeAccounts.loginError.*', file: `${WEB}components/ClaudeGuidedLogin.tsx`, source: '`claudeAccounts.loginError.${errorCode}`', reason: 'the sign-in failure code the server reports' },
  { keys: 'design.part.*', file: `${WEB}components/DeskKit.tsx`, source: '`design.part.${value}`', reason: 'the tabs of the page of parts', values: { in: [`${WEB}components/DeskKit.tsx`] } },
  { keys: 'export.bench.blocked.*', file: `${SERVER}benchmarks/share-page.ts`, source: '`export.bench.blocked.${item.reason}`', reason: 'why a production cannot be shared' },
  { keys: 'export.bench.status.*', file: `${SERVER}benchmarks/share-page.ts`, source: '`export.bench.status.${run.status', reason: 'how a run ended' },
  { keys: 'export.field.*', file: `${WEB}components/chat/export/PrivacyReview.tsx`, source: "'export.field.' + field.kind", reason: 'the field a privacy finding sits in' },
  // toolCategory's return type; its file also holds field kinds that would match a `*`.
  { keys: 'export.page.{read,change,run,other}', file: `${SERVER}exports/render.ts`, source: "'export.page.' + toolCategory(entry.tool.name)", reason: 'tool category on the shared page' },
  { keys: 'export.page.mask.*', file: `${WEB}components/chat/export/PrivacyReview.tsx`, source: "'export.page.mask.' + finding.kind", reason: 'what a mask hides' },
  { keys: 'export.tools.*Hint', file: `${WEB}components/chat/export/ContentSelection.tsx`, source: "'export.tools.' + value.mode + 'Hint'", reason: 'hint of the chosen tool detail mode' },
  { keys: 'features.*.hint', file: `${WEB}routes/FeaturesSettingsPage.tsx`, source: '`features.${id}.hint`', reason: 'one hint per feature' },
  { keys: 'fonts.*.hint', file: `${WEB}components/FontControls.tsx`, source: '`fonts.${slot}.hint`', reason: 'one hint per font slot' },
  { keys: 'hostLogin.none.*', file: `${WEB}components/HostCliLogin.tsx`, source: '`hostLogin.none.${state}`', reason: 'what the machine is signed in to, when it names no account' },
  { keys: 'mcp.missing.*', file: `${WEB}components/mcp/McpServerRow.tsx`, source: '`mcp.missing.${lacks}`', reason: 'what the form of an MCP server still needs' },
  { keys: 'projects.create.mode.*.hint', file: `${WEB}routes/new-project/use-new-project.tsx`, source: '`projects.create.mode.${value}.hint`', reason: 'what each origin of a project does', values: { in: [`${WEB}lib/new-project.ts`] } },
  { keys: 'projects.create.nested.*', file: `${WEB}components/phone/NewFolderForm.tsx`, source: '`projects.create.nested.${nested}`', reason: 'a project about to be made inside another', values: { in: [`${WEB}lib/new-project.ts`] } },
  { keys: 'start.new.question.*', file: `${WEB}routes/new-project/DeskNewProject.tsx`, source: '`start.new.question.${source}`', reason: 'what the page asks for each origin', values: { in: [`${WEB}lib/new-project.ts`] } },
  { keys: 'start.new.rules.*', file: `${WEB}components/start/project-parts.tsx`, source: '`start.new.rules.${instructionsMode}`', reason: 'instructions mode, in the words of its key', values: { in: ['packages/protocol/src'] } },
  { keys: 'onboarding.agents.about.*', file: `${WEB}components/onboarding/AgentsStep.tsx`, source: '`onboarding.agents.about.${entry.agent}`', reason: 'one line per CLI' },
  { keys: 'onboarding.memory.instructions.*', file: `${WEB}components/welcome/WelcomeCard.tsx`, source: '`onboarding.memory.instructions.${option.value}`', reason: 'instruction modes' },
  { keys: 'onboarding.memory.instructions.*.hint', file: `${WEB}components/welcome/WelcomeCard.tsx`, source: '`onboarding.memory.instructions.${option.value}.hint`', reason: 'instruction mode hints' },
  { keys: 'onboarding.memory.memory.*', file: `${WEB}components/welcome/WelcomeCard.tsx`, source: '`onboarding.memory.memory.${option.value}`', reason: 'memory modes' },
  { keys: 'onboarding.memory.memory.*.hint', file: `${WEB}components/welcome/WelcomeCard.tsx`, source: '`onboarding.memory.memory.${option.value}.hint`', reason: 'memory mode hints' },
  { keys: 'onboarding.work.permission.*', file: `${WEB}components/welcome/WelcomeCard.tsx`, source: '`onboarding.work.permission.${option.value}`', reason: 'permission modes' },
  { keys: 'onboarding.work.permission.*.hint', file: `${WEB}components/welcome/WelcomeCard.tsx`, source: '`onboarding.work.permission.${option.value}.hint`', reason: 'permission mode hints' },
  { keys: 'opencodeProviders.method.*.hint', file: `${WEB}components/opencode/ConnectProviderDialog.tsx`, source: '`opencodeProviders.method.${method.type}.hint`', reason: 'sign-in method hints' },
  { keys: 'opencodeProviders.method.*.in', file: `${WEB}components/cli-settings/OpencodeProvidersTabs.tsx`, source: '`opencodeProviders.method.${connection.method}.in`', reason: 'how a provider was connected' },
  { keys: 'phoneNav.radio.{off,tuning,playing,blocked}', file: `${WEB}components/phone/entries.tsx`, source: '`phoneNav.radio.${radio}`', reason: 'the state of the radio, in « More »' },
  { keys: 'plan.progress.*', file: `${WEB}components/chat/PlanProgress.tsx`, source: '`plan.progress.${step.status}`', reason: 'plan step status' },
  { keys: 'previewSettings.check.*', file: `${WEB}routes/PreviewSettingsPage.tsx`, source: '`previewSettings.check.${check.data.status}`', reason: 'preview domain check result', values: { in: ['packages/protocol/src/previews.ts'] } },
  { keys: 'previewSettings.check.*.fix', file: `${WEB}routes/PreviewSettingsPage.tsx`, source: '`previewSettings.check.${check.data.status}.fix`', reason: 'how to fix a failed check', values: { in: ['packages/protocol/src/previews.ts'] } },
  { keys: 'previewShare.hours.*', file: `${WEB}components/preview/PreviewShareDialog.tsx`, source: '`previewShare.hours.${value}`', reason: 'PREVIEW_SHARE_HOURS durations' },
  { keys: 'push.test.outcome.*', file: `${WEB}components/PushControls.tsx`, source: '`push.test.outcome.${delivery.outcome}`', reason: 'test notification outcome' },
  { keys: 'sessionDoing.asks.{question,plan,form}', file: `${WEB}lib/session-doing.ts`, source: '`sessionDoing.asks.${doing.what}`', reason: 'what a session asks, in the lists' },
  { keys: 'radio.rail.*', file: `${WEB}components/nav/NavRail.tsx`, source: '`radio.rail.${radio}`', reason: 'radio state on the rail' },
  { keys: 'resources.heap.how.*', file: `${WEB}components/resources/ResourcesPanel.tsx`, source: '`resources.heap.how.${raise.how}`', reason: 'how this install raises the heap' },
  { keys: 'sessionMemory.reason.*', file: `${WEB}lib/session-memory.ts`, source: '`sessionMemory.reason.${reason}`', reason: 'why a session process ended for memory' },
  { keys: 'sessionRows.pr.*', file: `${WEB}components/nav/session-pieces.tsx`, source: '`sessionRows.pr.${pull.state}`', reason: 'pull request state' },
  { keys: 'shell.preview.git.*', file: `${WEB}components/SessionPreview.tsx`, source: '`shell.preview.git.${git}`', reason: 'worktree git state in the preview' },
  { keys: 'skills.compat.*', file: `${WEB}routes/SkillEditorPage.tsx`, source: '`skills.compat.${note.code}`', reason: 'compatibility notes from the server', values: { in: ['packages/protocol/src/skill-library.ts'] } },
  { keys: 'skills.problem.*', file: `${WEB}components/skills/SkillList.tsx`, source: '`skills.problem.${skill.problem}`', reason: 'problems of a library skill' },
  { keys: 'skills.problem.*', file: `${WEB}components/skills/LocalSkillsDialog.tsx`, source: '`skills.problem.${skill.problem}`', reason: 'problems of a skill found on disk, skill_name_invalid among them' },
  { keys: 'skills.problem.*.detail', file: `${WEB}routes/SkillEditorPage.tsx`, source: '`skills.problem.${skill.problem}.detail`', reason: 'skill problem details' },
  { keys: 'skills.desk.why.*', file: `${WEB}components/skills/SkillList.tsx`, source: '`skills.desk.why.${skill.problem}`', reason: 'why a library skill is not delivered, or not as written', values: { in: ['packages/protocol/src/skill-library.ts'] } },
  { keys: 'statusBar.item.*.description', file: `${WEB}components/chat/status-bar/StatusBarSettings.tsx`, source: '`statusBar.item.${item.key}.description`', reason: 'one line per status bar item' },
  { keys: 'toolbar.tool.*', file: `${WEB}routes/conversation/use-pinned-conversation-tools.tsx`, source: '`toolbar.tool.${entry}`', reason: 'one name per movable conversation button', values: { in: [`${WEB}lib/toolbars.ts`] } },
  { keys: 'toolcall.workflow.ended.*', file: `${WEB}components/chat/WorkflowStrip.tsx`, source: '`toolcall.workflow.ended.${task.outcome', reason: 'how a workflow ended' },
  { keys: 'usage.resets.outcome.*', file: `${WEB}components/chat/UsagePanel.tsx`, source: '`usage.resets.outcome.${outcome.outcome}`', reason: 'usage reset outcome' },
  { keys: 'userBrowser.install.*Text', file: `${WEB}components/user-browser/InstallBrowserDialog.tsx`, source: '`userBrowser.install.${about}Text`', reason: 'install option texts', values: { in: [`${WEB}components/user-browser/InstallBrowserDialog.tsx`] } },
  { keys: 'userBrowser.rename.*', file: `${WEB}components/user-browser/RenameBrowserDialog.tsx`, source: '`userBrowser.rename.${failure}`', reason: 'rename failures', values: { in: [`${WEB}lib/user-browser.ts`] } },
  { keys: 'voice.connect.*', file: `${WEB}routes/VoiceSettingsPage.tsx`, source: '`voice.connect.${missing}`', reason: 'connect the missing voice job', values: { in: ['packages/protocol/src/voice.ts'] } },
  { keys: 'voice.connect.hint.*', file: `${WEB}components/voice/ConnectDialog.tsx`, source: '`voice.connect.hint.${role}`', reason: 'connect hint per role' },
  { keys: 'voice.connect.provider.*', file: `${WEB}components/voice/ConnectDialog.tsx`, source: '`voice.connect.provider.${role}`', reason: 'provider label per role' },
  { keys: 'voice.job.*.for', file: `${WEB}components/voice/VoiceControls.tsx`, source: '`voice.job.${job}.for`', reason: 'what each voice job serves' },
  { keys: 'voice.job.*.hint', file: `${WEB}components/voice/VoiceControls.tsx`, source: '`voice.job.${job}.hint`', reason: 'voice job hints' },
  { keys: 'voice.missing.*.hint', file: `${WEB}routes/VoiceSettingsPage.tsx`, source: '`voice.missing.${missing}.hint`', reason: 'missing voice job hints' },
  { keys: 'voice.option.pause.*', file: `${WEB}components/voice/VoiceControls.tsx`, source: '`voice.option.pause.${value}`', reason: 'VOICE_PAUSES options' },
  { keys: 'voice.picker.*', file: `${WEB}components/voice/VoiceControls.tsx`, source: '`voice.picker.${voice.gender}`', reason: 'voice gender', values: { in: ['packages/protocol/src/voice.ts'] } },
  { keys: 'voice.provider.*', file: `${WEB}components/voice/ConnectDialog.tsx`, source: '`voice.provider.${id}`', reason: 'voice provider names', values: { in: ['packages/protocol/src/voice.ts'] } },
  { keys: 'voice.provider.custom.*', file: `${WEB}components/voice/VoiceControls.tsx`, source: '`voice.provider.custom.${job}`', reason: 'custom server hint per job' },
  { keys: 'voice.state.*', file: `${WEB}components/voice/VoiceMode.tsx`, source: '`voice.state.${stage}`', reason: 'voice mode stage' },
  { keys: 'voice.tuning.*.hint', file: `${WEB}components/voice/VoiceControls.tsx`, source: '`voice.tuning.${name}.hint`', reason: 'voice tuning hints' },
  { keys: 'wall.card.*', file: `${WEB}components/wall/WallCardSettings.tsx`, source: '`wall.card.${key}`', reason: 'one per piece of information a wall card can show' },
  { keys: 'wall.indicator.*.description', file: `${WEB}components/wall/WallIndicatorSettings.tsx`, source: '`wall.indicator.${key}.description`', reason: 'one line per wall indicator' },
  { keys: 'welcome.profile.*', file: `${WEB}components/welcome/WelcomeCard.tsx`, source: '`welcome.profile.${profile}`', reason: 'welcome profiles' },
  { keys: 'welcome.profile.*.hint', file: `${WEB}components/welcome/WelcomeCard.tsx`, source: '`welcome.profile.${profile}.hint`', reason: 'welcome profile hints' },
  { keys: 'welcome.profile.*.message', file: `${WEB}components/welcome/WelcomeCard.tsx`, source: '`welcome.profile.${profile}.message`', reason: 'the reply a profile sends' },
  { keys: 'pr.autonomy.*.hint', file: `${WEB}components/pull-requests/PullRequestSettings.tsx`, source: '`pr.autonomy.${value}.hint`', reason: 'GitHub PR autonomy labels', values: { in: ['packages/protocol/src/pull-request-watch.ts'] } },
  { keys: 'pr.event.*', file: `${WEB}components/pull-requests/PullRequestSettings.tsx`, source: '`pr.event.${event}`', reason: 'GitHub PR event labels', values: { in: ['packages/protocol/src/pull-request-watch.ts'] } },
  { keys: 'pr.issue.*', file: `${WEB}components/pull-requests/WatchDialog.tsx`, source: '`pr.issue.${watch.issue}`', reason: 'GitHub PR issue labels', values: { in: ['packages/protocol/src/pull-request-watch.ts'] } },
  { keys: 'pr.state.*', file: `${WEB}components/pull-requests/watch-marks.tsx`, source: '`pr.state.${watch.state}`', reason: 'GitHub PR state labels', values: { in: ['packages/protocol/src/pull-request-watch.ts'] } },
  { keys: 'pr.merge.*', file: `${WEB}components/pull-requests/watch-marks.tsx`, source: '`pr.merge.${watch.merge}`', reason: 'GitHub PR merge labels', values: { in: ['packages/protocol/src/pull-request-watch.ts'] } },
  { keys: 'pr.checks.*', file: `${WEB}components/pull-requests/watch-marks.tsx`, source: '`pr.checks.${watch.checks}`', reason: 'the two states of the checks that worktrees have no word for', values: { in: ['packages/protocol/src/pull-request-watch.ts'] } },
  { keys: 'pr.history.*', file: `${WEB}components/pull-requests/WatchDialog.tsx`, source: '`pr.history.${action}`', reason: 'GitHub PR history labels', values: { in: ['packages/protocol/src/pull-request-watch.ts'] } },
  { keys: 'pulls.empty.*', file: `${WEB}components/pulls/PullList.tsx`, source: '`pulls.empty.${tab}`', reason: 'what an empty list says', values: { in: ['apps/web/src/lib/pull-request-inbox.ts'] } },
  { keys: 'pulls.check.*', file: `${WEB}components/pulls/PullTalk.tsx`, source: '`pulls.check.${run.state}`', reason: 'what became of a check', values: { in: ['packages/protocol/src/pull-requests.ts'] } },
  { keys: 'pulls.verdict.*', file: `${WEB}components/pulls/PullDiscussion.tsx`, source: '`pulls.verdict.${entry.verdict}`', reason: 'verdict of a review', values: { in: ['packages/protocol/src/pull-requests.ts'] } },
  { keys: 'pulls.send.*', file: `${WEB}components/pulls/ReviewDialog.tsx`, source: '`pulls.send.${verdict}`', reason: 'the button that publishes a verdict', values: { in: ['packages/protocol/src/pull-requests.ts'] } },
  { keys: 'pulls.handoff.prompt.*', file: `${WEB}lib/pull-request-inbox.ts`, source: '`pulls.handoff.prompt.${task}`', reason: 'what an agent does of a pull request', values: { in: ['apps/web/src/lib/pull-request-inbox.ts'] } },
  { keys: 'pulls.merge.*', file: `${WEB}routes/PullRequestsPage.tsx`, source: '`pulls.merge.${status}`', reason: 'what became of a merge', values: { in: ['packages/protocol/src/pull-requests.ts'] } },
  { keys: 'worktrees.bulk.reason.*', file: `${WEB}components/WorktreeBulkCleanupDialog.tsx`, source: '`worktrees.bulk.reason.${item.reason}`', reason: 'why a bulk cleanup skipped a worktree' },
  { keys: 'worktrees.conversation.{merged,unpushed}', file: `${WEB}components/phone/session-place.tsx`, source: '`worktrees.conversation.${shown}`', reason: 'the two states a phone words with their base branch' },
  { keys: 'worktrees.file.*', file: `${WEB}components/SessionPreview.tsx`, source: '`worktrees.file.${file.kind}`', reason: 'kind of a leftover file' },
  { keys: 'worktrees.link.*', file: `${WEB}components/WorktreeBoard.tsx`, source: '`worktrees.link.${entry.link}`', reason: 'how a session relates to a worktree' },
  { keys: 'worktrees.pr.checks.*', file: `${WEB}components/WorktreePullRequest.tsx`, source: '`worktrees.pr.checks.${pull.checks}`', reason: 'pull request checks state' },
  // The session preview's state, unlike the tag's, can be `unknown`.
  { keys: 'worktrees.state.*', file: `${WEB}components/SessionPreview.tsx`, source: '`worktrees.state.${git}`', reason: 'worktree display state' },
  // Builds that read the catalogs outside the web.
  { keys: 'prototype.typing.**', file: 'docs/prototypes/typing-indicators/build.mjs', source: "key.startsWith('prototype.typing.')", reason: 'the typing-indicator mockup bundles its own texts' },
]

function filesUnder(path: string, extensions: readonly string[]): string[] {
  const absolute = join(ROOT, path)
  if (extensions.some((extension) => path.endsWith(extension))) return [absolute]
  const found: string[] = []
  for (const entry of readdirSync(absolute, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile() || !extensions.some((extension) => entry.name.endsWith(extension))) continue
    if (!entry.parentPath.split(sep).includes('node_modules')) found.push(join(entry.parentPath, entry.name))
  }
  return found
}

/** Every string and number literal of a file, template literals without substitutions included. */
function literalsOf(file: string): Set<string> {
  const text = readFileSync(file, 'utf8')
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : file.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false, kind)
  const literals = new Set<string>()
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isNumericLiteral(node)) literals.add(node.text)
    ts.forEachChild(node, visit)
  }
  visit(source)
  return literals
}

const CODE = ['.ts', '.tsx', '.mts', '.js', '.mjs']
const literalCache = new Map<string, Set<string>>()

function literalsUnder(paths: readonly string[]): Set<string> {
  const all = new Set<string>()
  for (const path of paths) {
    for (const file of filesUnder(path, CODE)) {
      if (DEFINITIONS.test(relative(ROOT, file).split(sep).join('/'))) continue
      let literals = literalCache.get(file)
      if (!literals) literalCache.set(file, (literals = literalsOf(file)))
      for (const literal of literals) all.add(literal)
    }
  }
  return all
}

function patternOf(keys: string): RegExp {
  const parts = keys.split(/(\*\*|\*|\{[^}]+\})/).map((part) => {
    if (part === '**') return '(.+)'
    if (part === '*') return '([^.]+)'
    if (part.startsWith('{')) return `(?:${part.slice(1, -1).split(',').join('|')})`
    return part.replace(/[.+?^$()|[\]\\]/g, '\\$&')
  })
  return new RegExp(`^${parts.join('')}$`)
}

interface Usage {
  unused: string[]
  /** Families whose builder is gone or that cover no key a literal does not already name. */
  stale: string[]
}

function keyUsage(): Usage {
  const keys = Object.keys(en)
  const literals = literalsUnder(SOURCES)
  const named = new Set(keys.filter((key) => literals.has(key)))
  for (const file of filesUnder(GUIDE, ['.md'])) {
    for (const [, reference] of readFileSync(file, 'utf8').matchAll(/\{\{ui:([^}]+)\}\}/g)) {
      // scripts/site-guide.mjs reads `a > b` as a path of labels, and a quoted part as plain text.
      for (const part of reference!.split('>')) named.add(part.trim())
    }
  }
  const covered = new Set<string>()
  const stale: string[] = []
  for (const family of FAMILIES) {
    const label = `${family.keys} (${family.file})`
    if (!existsSync(join(ROOT, family.file))) {
      stale.push(`${label}: the file is gone`)
      continue
    }
    if (!readFileSync(join(ROOT, family.file), 'utf8').includes(family.source)) {
      stale.push(`${label}: the file no longer contains ${JSON.stringify(family.source)}`)
      continue
    }
    const gone = family.values?.in.find((path) => !existsSync(join(ROOT, path)))
    if (gone) {
      stale.push(`${label}: its values path ${gone} is gone`)
      continue
    }
    const pattern = patternOf(family.keys)
    const values = family.values ? literalsUnder(family.values.in) : null
    const read = family.values?.as ?? ((part: string) => part)
    const matched = keys.filter((key) => {
      const match = pattern.exec(key)
      return match !== null && (values === null || match.slice(1).every((part) => values.has(read(part))))
    })
    if (!matched.some((key) => !named.has(key))) {
      stale.push(`${label}: matches no catalog key that a literal does not already name`)
      continue
    }
    for (const key of matched) covered.add(key)
  }
  return { unused: keys.filter((key) => !named.has(key) && !covered.has(key)), stale }
}

const usage = keyUsage()

test('every catalog key is read somewhere', () => {
  assert.deepEqual(usage.unused, [], 'keys no code, guide page or built family reads: delete them, or add the family that builds them')
})

test('every built-key family still matches its builder and a key', () => {
  assert.deepEqual(usage.stale, [], 'stale FAMILIES entries')
})
