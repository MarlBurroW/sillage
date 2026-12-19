# Touchpoints: every place that names a CLI

Lists like this go out of date. Treat the greps below as the source of truth, and use the
lists as a map of what each place does. Last checked against `main` at 572a0391b
(November 2026); the account and native-session rows in December 2026, when they became
providers.

```sh
# Every place a kind is named. Antigravity was the last CLI added, so it shows the full surface.
git grep -n -i antigravity -- apps packages scripts deploy ':!*.lock'
# Comparisons outside adapters. These are the branches typecheck will not catch.
git grep -n -E "(===|!==) '(claude|codex|opencode|grok|antigravity)'" -- apps packages ':!apps/server/src/agents/*/**'
# Past integrations, file by file
git show --stat e67c41628   # Antigravity (99 files)
git show --stat 00c16ad12   # Grok merge; follow-ups: be72d3c2b (accounts and gauge),
                            # fcc09ae03 (Windows launch), 37ea9fa92 (login in onboarding)
git show --stat 3ad0c719b   # per-account model catalogs for every CLI
git show --stat f97f29f97   # MCP reconnect (runner contract method)
git show --stat 2eface80f   # managed CLI updates
```

## 1. Declare the kind

First add the kind to `agentKindSchema` in `packages/protocol/src/events.ts`. Then run
`NODE_ENV=development pnpm typecheck`. Every `Record<AgentKind, …>` and every exhaustive
`switch` then reports an error until it has an entry.

**Forced by typecheck** (as of this writing):

| File | Symbol | What to decide |
|---|---|---|
| `packages/protocol/src/capabilities.ts` | `AGENT_CAPABILITIES` | Thirteen flags: `steer`, `compact`, `resyncSessions`, `planReview`, `cliSessions`, `stopBackgroundTask`, `readBackgroundOutput`, `draftCommands`, `nativeFork`, `sideQuestion`, `skillsAsCommands`, `accounts`, `budgetCap`. Each flag says what was probed, and the existing rows comment on why. The row describes the preferred release; the adapter's `capabilities(version)` adjusts it when an installed release differs, and screens read the result through `useAgentCapabilities`. |
| `packages/protocol/src/cli-versions.ts` | `PREFERRED_CLI_RELEASES` | `{package, version}`. Compatibility uses caret rules, and a newer install is never downgraded. |
| `packages/protocol/src/agent-config.ts` | `DEFAULT_CONFIGS` | Default config (see §2). |
| `packages/protocol/src/user-settings.ts` | `ComposerLayout`, `AgentDefaults` interfaces | Composer layout and the user's defaults. |
| `packages/protocol/src/config-descriptors.ts` | `EFFORT_FIELD`, `PERMISSION_POSTURE` | The effort field name, which `effortOf` and `withEffort` read and write for every caller. Whether a configuration `asks`, runs `autonomous` or is `mixed`: `isPermissiveConfig` (the `tasks:autonomous` scope, also in the token form) and `describePermissions` both derive from it. Permission modes go through tables, so a mode added to an enum fails compilation too. |
| `packages/protocol/src/v1.ts` | `OVERRIDABLE_CONFIG_FIELDS`, `LOWER_ONLY_CONFIG_FIELDS` | Which fields API callers may override, and which of those are caps a request may only lower (a `budgetCap` CLI lists `maxBudgetUsd`). |
| `apps/server/src/agents/cli-binary.ts` | `names` in `installable` | Default executable name. |
| `apps/server/src/agents/cli-homes.ts` | `CLI_HOME_DIRS` | The sign-in directory under HOME. Then add it to the `mkdir` of `Dockerfile`, the volumes of `deploy/docker-compose.example.yml` and the `home` subPath mounts of `deploy/helm/sillage/templates/deployment.yaml` (plus the comment in `values.yaml` and the chart README): `deploy-mounts.test.ts` fails until all three mount it. |
| `apps/server/src/conversations/handoff.ts` | `AGENT_NAMES` | Display name used in handoff context. |
| `apps/server/src/exports/render.ts` | `agents` | Name in HTML exports. |
| `apps/server/src/sessions/agent-requests-models.ts` | `ASKS_BEFORE` | The sentence a launching agent reads when the session will ask (`asks` posture). |
| `apps/server/src/agents/account-kits.ts` | `createAccountKits` (`satisfies Record<AgentKind, AccountProvider>`) | The CLI's account provider, even without accounts (`NoAccountProvider`); a home per account is in `platform.md` § Accounts. `AccountProviders.get` throws for a kind without one rather than lending it another CLI's accounts. |
| `apps/web/src/components/AgentIcon.tsx` | `BRAND`, `AGENT_META` | Brand color, label, vendor, blurb key and SVG mark. Put new entries after an entry's doc comment, not inside it. |
| `apps/web/src/lib/onboarding.ts` | `withPermissionChoice` | Mapping of the onboarding permission choice. |
| `apps/web/src/components/onboarding/AgentsStep.tsx` | `CLI_LOGIN` | Login hint. Its `EXTRA_LABEL` follows once the kind has accounts (§3). |

**Silent: no type error.** Each item below compiles even if you forget it.

Protocol:
- `agent-config.ts`:
  - a `<kind>ConfigSchema` in the `agentConfigSchema` union, and `DEFAULT_<KIND>_CONFIG`;
  - every field needs `.default()`, because stored rows from older versions must still parse
    (`parseAgentConfig`).
- `project-defaults.ts`:
  - the interface, `NO_PROJECT_DEFAULTS`, and a schema with `.nullable().default(null).catch(null)`;
  - the `!defaults.x && …` chain in `serializeProjectDefaults`. If you miss it, a preset set
    only for the new CLI serializes to `null`.
- `user-settings.ts` schemas: use `.default(DEFAULT).catch(DEFAULT)`, not `.catch` alone,
  because stored settings don't have the key.
- `index.ts`: export `<kind>-accounts.ts` if the CLI has accounts.

Server:
- `agents/registry.ts`: the `createAgentRegistry` array. A missing entry fails only at
  runtime ("Aucun adaptateur inscrit").
- `agents/<kind>/runner.ts` builds on the shared pieces rather than a copy: `TurnLifecycle`
  for turns, and for an ACP CLI `AcpSessionRunner` and `AcpToolTracker` (see "Runner
  contract" in [events-and-tools](events-and-tools.md)). A runner keeping its own turn flag or
  watchdog compiles, and drifts.
- `config.ts`:
  - `agents.<kind>{binary, enabled}`, and `Paths.<kind>Accounts` if the CLI has accounts;
  - add the same block to `deploy/config.example.toml`.
- `agents/account-kits.ts`, for a CLI with a home per account: typecheck takes a
  `NoAccountProvider` as readily as the real one. Build a `HomeAccountProvider` on the
  store, homes and login, with the CLI's `HomeAccountRules`, and add the kind to
  `HomeAccountAgent`. Sessions (`accountEnv`), catalogs (`modelsFor`), quotas, usage reads,
  host sign-ins and the shutdown reach the account from there, with no branch to add.
  `account-providers.test.ts` holds each CLI's variables and codes.
- `sessions/session-manager.ts`: the memory appendix branches.
- `http/routes/conversations.ts`: the portable fork follows the `nativeFork` capability.
- The adapter's `nativeSessions` when `cliSessions` is true: `sessionId` (the ID shape),
  `perAccount` (sessions live in each account's home) and `list(workspace, home)`.
  `http/routes/native-sessions.ts` then serves `/api/projects/:id/<kind>-sessions` and its
  `/import`, the paths the web builds by kind (`lib/claude-sessions.ts`). There is no route
  to write; `native-session-import.test.ts` fails while `cliSessions` and `nativeSessions`
  disagree.
- `instructions/store.ts`: the string that lists the CLIs.
- `memory/store.ts`: `memoryAppendixForCodex(…, nativeFileAccess)` and how the runner gets
  the appendix.
- `agents/mcp-builtin.ts`: `declaredMcpOnly` applies `strictMcp` to Claude only; the built-in
  server, the browser servers and the browser panel all ask it.
- `agents/cli-install.ts`: npm is the default, so add a branch for anything else.
- `mcp/sillage-mcp.mjs` lists the kinds by hand in four places: the `start_session`
  description, two enums, and the `list_models` enum.
  - It is plain JS outside the module graph, so neither typecheck nor lint checks it.
  - The constants it duplicates from `packages/protocol` must stay in agreement, as its
    comments say.
- `http/routes/home-accounts.ts`: a `<kind>AccountRoutes` spec, added to
  `registerAllHomeAccountRoutes`, serves `/api/<kind>-accounts`, the paths the web builds
  by kind. The shutdown closes every kit's login through `AccountProviders.closeAll`. A
  device-code renewal of the host sign-in goes in `HOST_LOGIN_AGENTS` and the kit's
  `hostLogin`.
- `http/v1/config.ts`, `discovery.ts`, `tasks.ts`, `execution-policy.ts`,
  `routes/api-tokens.ts`: mostly generic through `EFFORT_FIELD`, but read them. Budget
  handling follows `budgetCap` (`hasBudgetCap`), which a protocol test ties to `maxBudgetUsd`
  in the configuration.
- `cli/demo-seed.ts`: demo conversations used for screenshots. Optional.

Web:
- `components/chat/agent-settings.tsx`, `useAgentSettings`: see §3. Its `CLI_SETTINGS`
  table is exhaustive, so typecheck asks for the kind's row in `components/chat/cli-settings/`.
- `components/onboarding/AgentsStep.tsx` and `AccountChoice.tsx` offer accounts by the
  `accounts` capability, which tests tie to `ACCOUNT_SOURCES` and to the server's providers.
- `components/chat/AccountChoice.tsx`: the "shown after its first turn" note follows
  `quotaFromTurns` in `ACCOUNT_SOURCES`. An account change goes through `withAccount`
  (`lib/agent-accounts.ts`), like the composer's account group.
- `routes/DraftConversationPage.tsx`: the account argument to `useProjectCommands`, set for
  Antigravity only today.
- `routes/ApiTokensSettingsPage.tsx`, `components/ApiTokenPermissionsEditor.tsx`,
  `ApiExecutionPolicyEditor.tsx`: the permission select for each CLI. The `tasks:autonomous`
  auto-scope follows `isPermissiveConfig`.
- `routes/SettingsPage.tsx` sections and `App.tsx` routes (`comptes-<kind>`), for the
  accounts page (§3).
- `lib/chat-fold.ts` `noticeText`: notice codes that need a translation.
- `lib/consumption.ts` `SERIES_AGENTS` **and** `styles/consumption.css`: one
  `--series-<kind>` variable per CLI, light and dark, taken in order from the reference
  palette. A kind in the list without its variable draws a transparent share
  (Copilot's first version did).
- `lib/use-chat-stream.ts`: query invalidation on notices, for example
  `antigravity_account_signed_out`.

Tests and scripts that count CLIs:
- `apps/server/test/runner-contract.ts` `RunnerKind`, and a drive plus its `test(...)` line in
  `runner-contract.test.ts`. Without them the new runner is never held to the rules the others
  share, and nothing fails (see [events-and-tools](events-and-tools.md#tests-to-extend)).
- `scripts/windows-feedback-ui-check.mjs` counts the `draft-agent` options.
- `scripts/onboarding-ui-check.mjs` reads the sentence that names the offered CLIs.
- `scripts/disabled-cli-ui-check.mjs`.
- Checks that switch every CLI off list the kinds by hand, and a new kind is enabled
  by default: `git grep -n "'grok', 'antigravity'" -- scripts`.

## 2. Configuration schema

- **Common fields.** Every config has:
  - `agent` (a literal), `model`, an effort field, and the native permission vocabulary;
  - `additionalDirectories`, `mcpServers`, `sillageMcp`, `skillLibrary`;
  - `account` when the CLI has extra accounts.
- **CLI-specific fields** use the CLI's own names, in the CLI's own terms. Examples:
  - Codex `sandbox`, `askForApproval`, `collaborationMode`, `webSearch`, `profile`;
  - opencode `variant`, `primaryAgent`, `permissions{edit,bash,webfetch}`;
  - Grok `permissionMode` (`default|auto|plan|bypassPermissions`), `webSearch`;
  - Antigravity `permissionMode` (`default|auto_edit|yolo`).

  When generated bindings exist, check the types against them (`agent-config.ts`, Codex
  assertions).
- **`CLI_DEFAULT = ''`.** Model and effort are free strings because the catalog decides
  them.
  - Never put a guessed model id in the defaults.
  - `resolveDefaults` (registry contract) replaces the sentinel with what the CLI reports.
    If the catalog can't be reached, it must leave the sentinel so the CLI applies its own
    defaults.
- **No database migration for the kind itself.** The `agent` columns are `text` typed as
  `AgentKind`. Only an accounts table needs a migration:
  - edit `packages/db/src/schema.ts`, then run `pnpm db:generate`;
  - commit the `.sql`, the snapshot and `_journal.json`;
  - renumber on a rebase collision (`f2e4bc7d7`);
  - never edit a published migration.

## 3. Interface

**`useAgentSettings` in `agent-settings.tsx`** gathers what every CLI's settings read
(catalog, accounts, skill library, applied configuration) and builds them through
`CLI_SETTINGS`, an exhaustive table of one function per CLI, `(ctx) => SettingsModel`. The new
CLI needs `components/chat/cli-settings/<kind>.tsx`, returning its `groups` and `summary`, and
its row in the table. Build the shared settings from `cli-settings/shared.tsx` rather than
copying them:
- `modelGroup`: clamps the effort to the new model's levels; `follow` adjusts what else depends
  on the model (Claude's fast mode, Codex's speed tier);
- `effortGroups` / `effortSegments` on `EFFORT_FIELD`: an `EffortStyle` says how an empty
  effort reads (`catalog` default, or OpenCode's `entry`) and narrows an enum field (Claude);
- `accountGroups` / `accountSegments` for every kind in `ExtraAccountAgent`;
- `skillLibraryGroups`, with `live` when the CLI takes the library without a restart (Codex).

Then add its permission options, labeled in the native vocabulary, and `strictMcp` in the
model if the CLI can refuse servers it was not given. The MCP control is built by the hook.
`agent-settings.test.ts` snapshots every CLI's settings: add a scenario for the new kind.

**Group keys are a contract.** They are stored in `composerLayout`, so keep them stable.

- `model` and `effort` make the chip that is always visible (`ComposerSettings.tsx`).
  `effort` renders `EffortSlider`.
- A `mode` or `permission` group with the value `plan` shows the Plan status.
- A summary segment with `tone: 'caution'` raises the warning style, for permissive modes.
- When the model list follows the account, set `modelsFollowSignIn` in `ACCOUNT_SOURCES`:
  `withAccount` then clears `model` and effort on an account change, in the composer and
  `AccountChoice.tsx`.
- `pendingNotice` (`appliedLabel`/`notice()`) shows "pending until restart" from `appliedConfig`,
  for settings the CLI reads only at launch.

**Generic, nothing to add:**
- draft agent cards (`agentKindSchema.options`);
- CLI defaults and project default pages;
- the handoff dialog;
- schedule, automation and board pickers, which start from `startingConfig`
  (`lib/card-launch.ts`) like drafts and card launches;
- availability lookups, through `availabilityOf` (`lib/agents.ts`);
- hidden agents (`hiddenAgent` in `lib/agents.ts`);
- the disabled-CLI handling (`reason: 'disabled'`).

**Accounts**, for a CLI with a home per account. There is no page or hook to write: one
source per CLI drives them all, and each screen keeps its own presentation. Add the kind to
`HomeAccountAgent` in `lib/agent-accounts.ts`, and typecheck asks for every table below.
- `lib/agent-accounts.ts`: its entries in `Accounts`, `StartBodies` and `LoginStatuses`, and
  its `ACCOUNT_SOURCES` row:
  - `cli`, the name shared texts take as `{cli}`;
  - `signIn`, the methods in the order offered, and `deviceCodeBody` when its route reads no
    `type` (Copilot);
  - `home`, true for a kind in `HomeAccountAgent` (typecheck holds them together): onboarding
    and `useExtraAccounts` create the account, then sign it in, through `isHomeAccountAgent`;
  - `modelsFollowSignIn`, when a sign-in changes the model list;
  - `quotaFromTurns`, when the quota is learnt from the account's model calls, so a usage
    without limits before a first turn reads "not read yet" (Copilot);
  - `toSummary`: whether the account is ready, and whether it has a plan to gauge.

  The composer, drafts, the session's account name and onboarding read the accounts through
  `useAgentAccounts` and these summaries.
- `components/AccountLogin.tsx` `DEVICE_CODE_TEXT`: the device-code texts, or `null`.
  `LoginControls`, shared by settings and onboarding, offers what `signIn` lists. A sign-in
  that is neither a device code nor an API key needs its own form there, as Antigravity's
  Google one.
- `routes/AgentAccountsSettingsPage.tsx` `PAGES`: the page's texts and the identity line of
  a signed-in account. The `comptes-<kind>` route and its settings section are not forced:
  they are in the Web list of §1.
- `AgentsStep.tsx` `EXTRA_LABEL`, the name of an account added during onboarding.
- i18n: the shared `accounts.*` texts take `{cli}`. Only what differs gets a
  `<kind>Accounts.*` key: section, banner, empty state, delete warning, identity, device-code
  instructions and hint, the API key's hint.

Claude stays apart: its form (`routes/ClaudeAccountsSettingsPage.tsx`,
`lib/claude-accounts.ts`) creates an account from a token already in hand, and only its list
goes through `useAgentAccounts`.

**i18n**, in `apps/web/src/lib/i18n`. `catalog-en.ts` is the reference for types, and
`catalog-fr.ts` needs the same keys. Antigravity added about 52 keys:
- `agent.blurb.<kind>` and `onboarding.agents.<kind>Label`;
- permission labels, account flows, notices;
- `error.<code>` for every error code the runner emits.

Repository comments and docs are in English. User-facing text is written in both languages.

UI conventions from SILLAGE.md:
- icon-only actions with tooltips;
- forms in a dialog, not under the button that opens them;
- tabs instead of stacked lists;
- the CLI logo visible on every session row.
