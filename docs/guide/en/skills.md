---
title: Manage the skill library
nav: Skills
summary: Keep skills for your agents, global or per project, install and update them from git sources and skills.sh, and let agents propose the ones they need.
who: Global skills and sources, an administrator. A project's skills, its owner. Members and other accounts read and use them. Anyone answers an agent's proposal in their own conversation, if their rights cover the scope.
editions: [desktop, server]
where: ["{{ui:settings.title > settings.section.skills}} | /settings/skills", "{{ui:project.settings.title > project.section.skills}} | /p/:project?section=skills", "{{ui:composer.settings.title > composer.setting.skillLibrary}}"]
keywords: [skill, SKILL.md, slash command, skills.sh, plugins, library, update, import, zip, catalog]
features: [skills, skill-proposals]
related: [mcp-servers, instructions-and-memory, agent-tools, secrets-and-git]
---

A skill is a packaged set of instructions, sometimes with scripts and reference files, that an agent
loads when a task calls for it. Sillage keeps one library and delivers it to the CLIs as native
skills, without writing to `~/.claude`, `~/.codex` or `~/.config/opencode`. You write or install a
skill once, and every agent that supports skills gets it: Claude Code, Codex, OpenCode, Grok Build,
Google Antigravity and GitHub Copilot CLI.

A skill is invoked by its command, `/name` in Claude Code and OpenCode and `$name` in Codex, or by the
agent itself when the skill's description fits the request. The description is always in the agent's
context, the rest of the skill only when it is used, so write the description as "when to use it".

The library has two levels:

| Level | Managed in | Reaches |
| --- | --- | --- |
| Global | {{ui:settings.title > settings.section.skills}} | Every conversation of the instance |
| Project | {{ui:project.settings.title > project.section.skills}} | Every conversation of that project, on top of the global skills |

A skill's name must be unique where it is visible. Conversations resumed directly in a CLI, outside
Sillage, do not have the library.

## Install a skill

1. Open the skills page of the level you want (the settings page for a global skill, the project's
   section for a project skill) and go to the {{ui:skills.tabs.discover}} tab.
2. Type what you want in {{ui:skills.discovery.search}} and choose where to search
   ({{ui:skills.discovery.where}}): {{ui:skills.discovery.sources}} (the sources already added) or,
   for an administrator, {{ui:skills.discovery.directory}} (the public directory, including
   repositories not added yet; at least two characters).
3. Read a result's description, then click {{ui:skills.catalog.install}}. The dialog has the whole
   description, and the skill's instructions when it comes from one of your sources; choose the
   {{ui:skills.field.destination}} and click {{ui:skills.install.submit}}.

Installing from a repository adds it as a source, so the skill can be updated later. Only an
administrator can add a source, so only an administrator installs from the public directory.

You can also use {{ui:skills.add.action}} to start from a blank {{ui:skills.add.new}}, import an
archive ({{ui:skills.add.archive}}) or a folder ({{ui:skills.add.folder}}), pick one or several from
a source ({{ui:skills.add.catalog}}, where skills can be ticked and installed together), or bring in a
skill already on the machine ({{ui:skills.add.local}}): bringing it in copies it into the library, so
every CLI receives it, and the original stays where it is.

## Edit and manage a skill

Open a skill from the {{ui:skills.tabs.installed}} tab. You edit its {{ui:skills.field.name}} (also its
folder name and its command), its {{ui:skills.field.description}} and its instructions, then
{{ui:skills.editor.save}} (<kbd>Ctrl</kbd>+<kbd>S</kbd> works too, <kbd>⌘</kbd>+<kbd>S</kbd> on a Mac). Supporting
files, such as scripts, references and assets, are listed beside the instructions (under
{{ui:skills.files.title}} on a phone): create, upload or delete them. On a computer you edit several of
them and save once, for all. Agents read these only when they need them.

If the `SKILL.md` of a skill is damaged, or its name no longer matches its folder, the list and the
page of the skill say so and offer to repair it.

The skill's actions menu offers {{ui:skills.action.disable}} (the skill stays in the library but is not
delivered; on a computer, the switch on its line in the list does it too), {{ui:skills.action.export}}, {{ui:skills.action.duplicate}}, {{ui:skills.action.move}}
(for example from a project to the global library) and {{ui:skills.action.delete}}. Open sessions
follow changes to the library on their own, with no restart on your side: Antigravity and Copilot
restart their process before the next turn, keeping the conversation. A note on the page warns when
a skill ships scripts: the agent runs them with its own rights on the host, in every conversation
that loads the skill. Read an installed skill before trusting it.

You can read any skill you can see. Global skills can be written by administrators only, project
skills by the project's owner.

## Keep skills up to date

A skill installed from a source remembers where it came from. In the {{ui:skills.tabs.updates}} tab,
an administrator clicks {{ui:skills.updates.check}}: Sillage lists the skills whose source has a newer version, and
a tag marks them in the list. Click {{ui:skills.updates.review}} to compare, then
{{ui:skills.update.apply}}, or tick several and update the selection. A skill you
changed locally ({{ui:skills.badge.modified}}) is left out of bulk updates: review it on its own, since
applying the update overwrites your changes. Imported files have no source and are updated by hand.

The {{ui:skills.tabs.sources}} tab (global settings) lists the repositories the library draws
from. Everyone sees it; administrators add one with {{ui:skills.sources.add}} (`owner/repo` or any
git URL, with an optional branch and folder), and refresh or delete it. Deleting a source keeps the skills installed from it, without updates. Private repositories use
your [Git credentials](secrets-and-git.md).

## Skills in the repository

A project's {{ui:skills.tabs.repository}} tab lists skills found in the project folder (such as
`.claude/skills` or `.agents/skills`). Some CLIs read these folders directly, not all of them. Bring
them into the library with {{ui:skills.add.local}} to give every CLI the same skills.

## Let an agent find a skill

When you ask for a skill, or a task clearly needs one, an agent can search the skills already in the
library, your sources and skills.sh, then propose one. The proposal appears in the conversation with
the repository, the commit and the full SKILL.md and files, so you can read what the agent will follow.
Choose the {{ui:skillInstall.scope.label}} ({{ui:skillInstall.scope.project}} or
{{ui:skillInstall.scope.global}}), then click {{ui:skillInstall.install}} or
{{ui:request.decline}}. Nothing is installed before you confirm, and the installed skill reaches
the session without you restarting it.

Only the conversation's owner answers. The usual rights apply: installing in a project takes its owner,
globally an administrator, and a repository that is not yet a source takes an administrator too. If you
lack the rights you can still decline.

## Turn the library off

For a single conversation, open {{ui:composer.settings.title}} and switch {{ui:composer.setting.skillLibrary}}
to {{ui:composer.skillLibrary.off}}: the CLI then sees only the skills it finds on its own. An
administrator can also disable the library for the whole instance in `config.toml`
(`[skills] library`); the skills page then says so.

The skill search and install tools belong to the {{ui:agentTools.family.project}} family, see
[agent tools](agent-tools.md).
