---
title: Add other agents
nav: Other agents
summary: Add a coding agent beyond the six built-in CLIs, from a public list or by its command, give it a key or sign it in, and know what it does not do.
who: Adding, setting, signing in and removing an agent, an administrator. Everyone can then use it and set their own defaults for it.
editions: [desktop, server]
where: ['{{ui:settings.title > acp.settings.title}} | /settings/other-agents']
keywords: [acp, agent client protocol, custom agent, third-party agent, registry, goose, kimi, kimi code, qwen, qwen code, gemini cli, cline, junie, droid, api key, docker, permission, GEMINI_CLI_TRUST_WORKSPACE]
features: [added-agents]
related: [connect-agents, conversations, secrets-and-git, users-and-permissions, api-and-external-mcp, consumption]
---

Sillage comes with six agents: see [connect-agents](connect-agents.md). An administrator can add others, such as goose, Kimi Code or Qwen Code. You then choose them like the six, in conversations, board cards, scheduled tasks and benchmarks.

An agent can be added when it speaks ACP, the Agent Client Protocol: a common language between coding agents and the apps that drive them. You do not need to know more about it. If an agent's documentation mentions ACP, or if it is in the list Sillage shows, you can try it.

> [!WARNING]
> An added agent runs on the machine that hosts Sillage, with the same rights as Sillage, and every member can use it. Sillage does not review these agents. Add only the ones whose publisher you trust.

## Add an agent from the registry

The registry is a public list of agents, kept by the authors of the protocol.

1. Open {{ui:settings.title > acp.settings.title}} and click {{ui:acp.list.registry}}.
2. Search for the agent and choose it. An agent that cannot be installed on this machine says why.
3. Read what would be installed: its publisher, its version, and the address it comes from.
4. If a box asks you to accept something, read it first. It appears when nothing vouches for the download, or when the agent wants to run code while it is installed.
5. Click **Install**, followed by the version. The agent's page opens and shows the progress.

Sillage then checks the agent: it starts it and opens a session, without sending any message, so this costs nothing. The {{ui:acp.check.title}} group of its page gives the result:

| State | What to do |
| --- | --- |
| {{ui:acp.state.ready}} | Send it a first message. Only this proves that its key and its model work. |
| {{ui:acp.state.signIn}} | [Give it a key](#give-it-a-key) or [sign it in](#sign-it-in). |
| {{ui:acp.state.failed}} | Read the reason under the state. Some agents say here that a key or a setting is missing. |
| {{ui:acp.state.notFound}} | The command of the agent is not on this machine: correct it. |

With npm 11.19, the registry installer rejects packages that require Git dependencies and skips optional Git dependencies. If an agent needs one, check the package with your administrator before choosing another installation method.

## Add an agent with its command

Use this when the agent is already installed on the machine, or is not in the registry.

1. Open {{ui:settings.title > acp.settings.title}} and click {{ui:acp.list.add}}.
2. Type a {{ui:mcp.name.label}}: the one everyone will see.
3. In {{ui:mcp.command.label}}, type the program alone, for example `goose`. Give its full path if Sillage does not find it.
4. Click {{ui:mcp.args.add}} for each word that follows it. For goose, there is one: `acp`. The agent's documentation says which words start it in ACP mode.
5. Click {{ui:acp.check.action}} to try it, then {{ui:acp.form.add}} ({{ui:acp.form.add.action}} on a phone).

## Give it a key

Most agents need a key from the company whose model they use. That company bills what everyone does with this agent.

1. Open the agent's page: its name is in {{ui:settings.title}}, under {{ui:settings.group.agents}}.
2. In the {{ui:acp.launch.title}} group, click {{ui:mcp.action.edit}}.
3. Under {{ui:mcp.env.label}}, click {{ui:mcp.env.add}}. Type the name the agent expects, choose {{ui:acp.env.secret}}, and paste the key.
4. Add the other variables the agent needs, such as the name of a model, as {{ui:acp.env.plain}}.
5. Click {{ui:common.save}}, then send the agent a first message.

A secret is stored encrypted and never shown again. These are the names that worked in our tests:

| Agent | The key | The other variables |
| --- | --- | --- |
| Kimi Code | `KIMI_MODEL_API_KEY` | `KIMI_MODEL_NAME`, `KIMI_MODEL_BASE_URL` |
| goose | The one of its provider, such as `MOONSHOT_API_KEY` | `GOOSE_PROVIDER`, `GOOSE_MODEL` |
| Qwen Code | `OPENAI_API_KEY` | `OPENAI_MODEL`, `OPENAI_BASE_URL` |

The agent does not receive the keys the server already has for itself. If it needs one of them, tick it under {{ui:acp.withheld.title > acp.withheld.choose}}.

## Sign it in

Some agents sign in to an account instead.

1. On the agent's page, click {{ui:acp.signIn.action}} in the {{ui:acp.check.title}} group.
2. Choose a {{ui:acp.signIn.method}} the agent offers. If none suits, choose {{ui:acp.signIn.command}} and type the words its documentation gives: `configure` for goose.
3. Follow what appears: a page to open with {{ui:acp.signIn.open}}, a code to copy, or the agent's own screen, where you type your answers.
4. If your browser ends on a page that does not open, copy its whole address, paste it in {{ui:acp.signIn.callback}} and click {{ui:acp.signIn.callback.action}}. This happens when your browser is not on the machine that hosts Sillage.

You can close the window and come back: the sign-in goes on for 15 minutes.

There is one sign-in per agent, for the whole server. Every conversation with this agent uses it, whoever writes. To sign out, use the agent's own command on the machine: Sillage has no button for it.

## Talk to it

Choose the agent when you start a conversation: it comes after the six. The composer shows the settings the agent offers, such as {{ui:composer.setting.model}} or {{ui:composer.setting.mode}}. Left on {{ui:acp.option.agentChoice}}, a setting is not sent and the agent decides.

> [!NOTE]
> The names of the modes are the agent's. Sillage cannot tell which ones are safe. Words like `auto` or `yolo` usually mean that it no longer asks before it acts: read its documentation. An agent that does ask may leave a scheduled task waiting for an answer.

An agent that can list its past sessions offers those of the project's folder on the new-conversation page: see [conversations](conversations.md#resume-a-session-started-in-a-terminal).

## When the agent remembers a permission

An agent may ask before it runs a command or changes a file. The card says what it wants to do. {{ui:permission.allow}} is for this time only, and {{ui:permission.deny}} refuses.

Some agents add choices that last, such as "Always Allow for user". Sillage shows them in the agent's own words, because the agent keeps the answer itself. It decides how long, and for which projects. Here is what we saw:

- **goose** remembers the tool for every project on the machine. If you always allow its `shell` tool, you allow every command, everywhere.
- **Qwen Code** has a choice for the project and one for the user. The first is written in the project's folder, in `.qwen/settings.json`: it can end up in a commit.
- **Kimi Code** remembers until the end of the session.

Sillage cannot take such an answer back, even if you remove the agent. Undo it in the agent's own settings: `~/.config/goose/permission.yaml` for goose, `.qwen/settings.json` for Qwen Code. When in doubt, click {{ui:permission.allow}} each time.

## What an added agent does not do

Beside a built-in CLI, some things are missing:

- **One account for everyone.** Nobody can add their own, as they can in [agent-accounts](agent-accounts.md).
- **Tokens and cost are not reported.** [Consumption](consumption.md) shows {{ui:acp.consumption.notReported}}. Look at the bill of the agent's provider.
- **No limits shown.** Sillage does not see its quota, does not warn you before it ends, and does not resume the session afterwards.
- **A fork starts a new session**, which receives a copy of the conversation.
- **No guided review and no first-run chat.** Both need an agent that only reads, and Sillage cannot guarantee it here.
- **No side question, no compaction on request, no budget cap.** The agent's own slash commands still work.
- **Skills only when you pick them**, with `$` in your message. The agent does not look for one by itself.
- **Writing into a running turn depends on the agent.** {{ui:composer.steer.aria}} appears for one that says it can take the message, such as Kimi Code. Without it, your message waits for the end of the turn.
- **No update by itself.** An administrator installs each one.
- **An API token must name the agent**, and have the scope {{ui:apiTokens.scopeLabel.autonomous}} to start it: see [api-and-external-mcp](api-and-external-mcp.md).

Two things depend on the agent: whether it uses Sillage's [tools](agent-tools.md) and your [MCP servers](mcp-servers.md), and whether it finds its session again after a restart. When it does not, a notice says so in the conversation.

## Which agents we tried

In December 2026, on Linux only:

| What we did | Agents |
| --- | --- |
| Real conversations, with a key and the same model for the three: tools, permissions, images, stopping, going on after a restart or an update, taking over an earlier session | Kimi Code 2.11.0, goose 1.64.0, Qwen Code 0.31.1 |
| Started, without ever sending a message | Cline, DeepAgents, Factory Droid, fast-agent, Gemini CLI, GLM Agent, Junie, Poolside, siGit Code, Stakpak |
| Installed, but not usable as they came | pi ACP, which needs the `pi` program on the machine, and Minion Code, which did not start |
| Only read their entry in the registry | All the others |

No added agent was run on macOS, on Windows or in Sillage Desktop, and none was signed in to a real account from Sillage: the three used a key. Another agent may work well, or not: a first message tells.

## Let Gemini CLI work in your folders

Gemini CLI does not trust a folder until someone says so. In a folder it does not trust, it ignores the project's settings, starts no MCP server, so it has none of Sillage's tools, and refuses its freer modes. Sillage does not answer in your place. You can:

- **Trust one folder.** On the machine, run `gemini` in this folder and accept its question. It remembers the answer. When Sillage installed it from the registry, that command does not exist: run `node` followed by the path shown in {{ui:acp.launch.registry}} on the agent's page, without the words under it.
- **Trust every folder.** On the agent's page, add the variable `GEMINI_CLI_TRUST_WORKSPACE` with the value `true`, as {{ui:acp.env.plain}}. Gemini CLI then trusts every project it works in, for every member, a repository someone has cloned a minute ago included. The settings, commands and MCP servers found in that repository take effect.

## Keep its sign-in with Docker

What Sillage stores is in its data volume: the installed agent, its settings in Sillage, and the keys saved as secrets. What the agent writes itself is not: its sign-in, its own settings and its sessions go in its own folder of `/home/node`. They are lost when the container is replaced.

A key saved as a secret needs nothing more. To keep the rest, mount the agent's folder, next to those of the built-in CLIs in `docker-compose.yml`:

```yaml
    volumes:
      - ~/.config/goose:/home/node/.config/goose
```

The folder is `.config/goose` for goose, `.kimi-code` for Kimi Code and `.qwen` for Qwen Code. For another agent, its documentation says. Create the folder on the host first: Docker would create it for `root`, and the agent could not write in it. The Helm chart has no setting for such a folder: on Kubernetes, use a key.

The image does not contain `uv`, which a few agents of the registry need. The registry says so beside them.

## Update, turn off or remove it

All of this is on the agent's page.

- **Update.** {{ui:cliUpdates.available}} appears for an agent of the registry. Sillage installs the new version beside the current one, checks it, then switches. {{ui:acp.version.previous.action}} returns to the former one.
- **Turn off.** {{ui:acp.offer.title}} withdraws the agent from everyone. Its conversations stay readable. Opening the defaults page no longer asks it for its models.
- **Remove.** {{ui:acp.remove.title}} deletes its installation or its command, and the secrets made for it. Its conversations stay readable and can go on [with another agent](switch-agents.md). Its files in the home folder stay, its sign-in included.
- **Bring it back.** A removed agent is in the {{ui:acp.list.removed}} tab of {{ui:acp.settings.title}}, with {{ui:acp.list.restore}}. Its conversations, API tokens and scheduled tasks work again.

> [!WARNING]
> Once an added agent has been used, Sillage 0.63.1 and earlier can no longer show the lists of conversations, scheduled tasks, benchmarks and API tokens, even if the agent was removed. Make a [backup](storage-and-backup.md) before you add the first one. If you have gone back to such a version, install the newer one again: the lists return.
