---
title: Store secrets and give agents Git access
nav: Secrets and Git access
summary: Keep tokens in Sillage's encrypted store, reference them from MCP servers, and let your agents' own git and gh commands use your GitHub token.
who: Secrets, an administrator, because declaring one grants access to what it unlocks. Git access, each account for its own tokens.
editions: [desktop, server]
where: ["{{ui:settings.title > settings.section.secrets}} | /settings/secrets", "{{ui:settings.title > settings.section.git}} | /settings/git"]
keywords: [token, api key, credentials, encryption, github, gitlab, clone, push, gh, private repository, personal access token]
features: [github-access]
related: [mcp-servers, board, projects, skills]
---

Sillage keeps two kinds of credentials, in two places. **Secrets** are values an MCP server needs,
such as an API key or a bearer token, stored once for the instance. **Git access** is your own token
for a forge such as GitHub, used to clone private repositories, push, and reach the GitHub API.
Neither is ever shown again after you save it, and neither is sent to the agent.

## Store a secret

Secrets are global, so only administrators see this section in the settings; opened by its address
from another account, it says it is for administrators. On Desktop, the single account is an
administrator.

1. Open {{ui:settings.title > settings.section.secrets}}.
2. Click {{ui:secrets.create.open}}.
3. Give it a {{ui:secrets.name.label}}: letters, digits and underscores.
4. Paste the {{ui:secrets.value.label}} and click {{ui:secrets.create.action}}.

Each stored secret lists the MCP servers that use it ({{ui:secrets.usedBy.none}} when none does) and
the date it was updated. A secret is write-only: to fix a typo, write the whole value again with
{{ui:secrets.action.replace}} (on a phone, add a secret of the same name). {{ui:secrets.action.copy}}
gives what to paste in a server. Deleting one makes the servers that reference it refuse to start, naming the missing
secret.

Values are encrypted at rest with a key stored next to the database, so a leaked copy of the database
or of a backup alone does not expose them. Anyone who can read the server's disk reads the key too:
this is encryption at rest, not a vault.

## Use a secret in an MCP server

In a header or an environment variable of an MCP server, write `{{secret.NAME}}` instead of the
value. Sillage substitutes the real value when the CLI starts. The value never reaches the agent, the
conversation or the journal. See [MCP servers](mcp-servers.md).

A token typed directly into a field is stored as plain text. When an agent proposes an MCP server that
needs a token, you type it in the confirmation form: Sillage stores it as a secret and the model never
sees it.

## Add Git access

Git access belongs to your account: everyone sees and edits only their own, administrators included.
You add one access per forge host.

1. Open {{ui:settings.title > settings.section.git}}.
2. Click {{ui:gitCredentials.create.open}}.
3. Enter the {{ui:gitCredentials.host.label}} as a bare hostname, such as `github.com`.
4. Leave the {{ui:gitCredentials.username.label}} as it is when unsure: GitHub ignores it for a
   personal token and GitLab expects `oauth2`.
5. Paste the {{ui:gitCredentials.token.label}}, a personal access token with the `repo` scope, and
   click {{ui:gitCredentials.create.action}}.

The token is encrypted at rest. When it expires, {{ui:gitCredentials.action.replace}} puts a new one in
its place; on a phone, add an access for the same host. Without one, only public repositories clone and no push goes
through. Deleting an access ({{ui:gitCredentials.action.delete}}) leaves the repositories already
cloned where they are, but their fetches and pushes stop authenticating.

> [!WARNING]
> Agents run under the same account as the server, so an agent can reach whatever git can reach.
> Prefer a token limited to the repositories you need over one that opens the whole account.

## What your tokens do for agents

For every host you added:

- **Private repositories.** Sillage uses the token to clone when you create a project from a
  repository, and to fetch and push in the repositories it cloned.
- **The agent's own git.** `git push` and `git fetch` in a session ask Sillage for the token the moment
  they need it, after the repository's own and your own credential helpers. A session opened before you
  added the token can push right away. If you have set up git yourself (a keychain, `gh auth
  setup-git`), your helpers answer first.
- **Skill sources.** An administrator who adds or refreshes a private source fetches it with their own
  tokens ([skills](skills.md)).

The token for `github.com` also serves:

- **The agent's `gh`.** The token is handed to `gh` as `GH_TOKEN` when the session starts, unless the
  machine already provides one (`GH_TOKEN`, `GITHUB_TOKEN` or a `gh auth login`): those stay in charge.
  A session started before you connected GitHub gets it at its next start.
- **GitHub Copilot sessions never receive it as `gh` access**, because Copilot would take it for its own
  sign-in and change which plan pays.
- **The board.** A board linked to a repository reads and writes its issues with the token of the
  owner who linked it, see [the board](board.md).

The token follows the session's owner: a session acts with the Git access of the account that started
it.

## When an agent cannot push

When a `git push`, `fetch` or `clone` over https fails for want of a token, or because the token lacks
a scope (pushing a change to `.github/workflows` needs `workflow` on GitHub), the agent asks you in the
conversation instead of sending you to the settings. A card names the host and what failed:

1. If you need a new token, follow the card's link to create one: for GitHub and GitLab it opens the
   forge's page with the scopes a push needs already ticked.
2. Paste the token in the card and click {{ui:gitAccess.save}}. For a forge Sillage does not know, also
   give the username the forge expects.

The token goes into your {{ui:settings.section.git}}, exactly as if you had added it there: encrypted,
never passed to the agent nor written in the thread. The agent then retries. When the host already has a token, the card asks to replace it. {{ui:request.decline}}
tells the agent to go on without it. Only the conversation's owner can answer, since the session uses
their Git access. A remote over SSH authenticates with a key: the agent tells you instead of asking
for a token.
