---
source: 6431e1d77814
title: Brancher des serveurs MCP
nav: Serveurs MCP
summary: Déclare une intégration une seule fois, pour toute l’instance ou pour un projet, et chaque agent qui doit s’en servir la reçoit.
who: Serveurs globaux, un administrateur. Serveurs d’un projet, son propriétaire. Chacun coche les serveurs globaux dans ses propres conversations.
editions: [desktop, server]
where: ["{{ui:settings.title > settings.section.mcp}} | /settings/mcp", "{{ui:project.settings.title > project.section.mcp}} | /p/:project?section=mcp", "{{ui:composer.settings.title > cliDefaults.mcp.label}}", "{{ui:tour.step.panel.title > panel.tab.mcp}}"]
keywords: [ajouter un serveur MCP, intégrations, outils, oauth, linear, notion, sentry, github, atlassian, connecteurs, model context protocol]
features: [mcp, mcp-oauth, mcp-proposals]
related: [secrets-and-git, agent-tools, skills, api-and-external-mcp]
---

Un serveur MCP donne aux agents des outils en plus : un gestionnaire de tickets, une base de
données, un outil de design, un moteur de recherche. Dans Sillage, tu déclares un serveur une
seule fois, et Sillage le passe au CLI de chaque conversation, Claude Code, Codex, OpenCode,
Grok Build, Antigravity ou Copilot, sans toucher à la configuration de chacun.

Les serveurs existent à deux niveaux :

| Niveau | Déclaré dans | Atteint |
| --- | --- | --- |
| Global | {{ui:settings.title > settings.section.mcp}} | Proposé à toutes les conversations de l’instance, coché là où il sert |
| Projet | {{ui:project.settings.title > project.section.mcp}} | Toutes les conversations de ce projet, toujours actif |

Un serveur global est éteint par défaut : chacun lance un processus et prend de la place dans le
contexte de l’agent. Les serveurs d’un projet sont actifs dans toutes ses conversations.

## Déclarer un serveur

1. Ouvre {{ui:settings.title > settings.section.mcp}} pour un serveur global, ou
   {{ui:project.settings.title > project.section.mcp}} pour un serveur de projet.
2. Clique sur {{ui:mcp.create.title}} ({{ui:mcp.create.open}} sur un téléphone).
3. Donne-lui un {{ui:mcp.name.label}} : lettres, chiffres, tirets et tirets bas. Le CLI s’en sert
   comme préfixe pour les outils du serveur.
4. Choisis le {{ui:mcp.transport.label}} :
   - {{ui:mcp.transport.stdio}} lance une commande sur la machine, avec ses
     {{ui:mcp.args.label}} et ses {{ui:mcp.env.label}}.
   - {{ui:mcp.transport.http}} ou {{ui:mcp.transport.sse}} se connecte à une adresse distante, avec
     son {{ui:mcp.url.label}} et une méthode d’{{ui:mcp.auth.label}}.
5. Clique sur {{ui:mcp.create.action}}.

> [!WARNING]
> Un jeton ou une clé tapé directement dans un champ est stocké en clair. Enregistre-le plutôt
> comme secret et écris `{{secret.NOM}}` dans l’en-tête ou la variable : Sillage le remplace au
> lancement du CLI, et la valeur n’atteint jamais l’agent. Voir [Secrets et accès Git](secrets-and-git.md).

## Activer un serveur global

Un serveur global n’atteint une conversation que là où il est coché :

- **Dans une conversation** : ouvre {{ui:composer.settings.title}} depuis le composeur et coche-le
  sous {{ui:cliDefaults.mcp.label}}.
- **Dans chaque nouvelle conversation d’un projet** :
  {{ui:project.settings.title > project.section.agents > project.defaults.title}}.
- **Dans chaque nouvelle conversation que tu ouvres avec un CLI** : {{ui:cliDefaults.mcp.label}},
  dans l’onglet {{ui:cliSettings.tab.defaults}} de la page de ce CLI dans {{ui:settings.title}}.

Les conversations déjà ouvertes gardent leur propre choix.

## Se connecter avec OAuth

Les serveurs hébergés comme Linear, Notion, Sentry, Cloudflare ou Atlassian connectent leurs
utilisateurs par leur propre page plutôt qu’avec un jeton.

1. Déclare le serveur avec le transport {{ui:mcp.transport.http}} et choisis
   {{ui:mcp.auth.oauth}} sous {{ui:mcp.auth.label}}.
2. Dans la liste des serveurs, clique sur {{ui:mcp.oauth.signIn}} et termine la connexion chez le
   fournisseur.

Chaque compte se connecte avec son propre compte chez le fournisseur, même sur un serveur global
ou de projet. Sillage garde les jetons, les renouvelle et relaie les requêtes de l’agent : aucun
CLI ne les détient. Quand une connexion expire, le serveur affiche {{ui:mcp.oauth.reconnect}}.

> [!NOTE]
> Sur Server, le fournisseur renvoie ton navigateur vers l’adresse publique de l’instance.
> Certains fournisseurs, dont Atlassian, demandent d’abord à un administrateur de ton organisation
> d’autoriser cette adresse.

## Laisser un agent proposer un serveur

Quand une tâche demande une intégration, un agent peut en proposer une dans la conversation. Tu
vois en entier ce qu’il lancerait ou appellerait : vérifie-le, corrige-le sous {{ui:mcpInstall.edit}}, choisis la
{{ui:mcpInstall.scope.label}} (projet ou globale), tape toi-même les secrets, puis clique sur
{{ui:mcpInstall.install}} ou {{ui:request.decline}}. Rien n’est écrit avant ta confirmation,
et les secrets que tu tapes n’atteignent jamais l’agent ni la conversation.

L’installation dans la portée d’un projet revient à son propriétaire ; dans la portée globale, à
un administrateur.

## Vérifier et reconnecter un serveur

L’onglet {{ui:panel.tab.mcp}} du panneau de la conversation liste les serveurs que la session a
reçus, avec leur état et leurs outils. Un serveur tombé au démarrage de la session revient avec
{{ui:panel.mcp.reconnect}}, sans redémarrer la session. Claude Code retente aussi les serveurs en
échec au début de chaque tour.

Les serveurs marqués {{ui:panel.mcp.external}} ont été déclarés dans la configuration du CLI
lui-même, hors de Sillage.

> [!TIP]
> Sillage passe ses serveurs aux CLI en mémoire à chaque lancement et n’écrit rien dans
> `~/.claude.json`, `~/.codex/config.toml` ou `opencode.json`. Une conversation reprise
> directement dans un CLI, hors de Sillage, ne les a pas.

## N’utiliser que les serveurs de Sillage

Claude Code lit aussi les serveurs de `~/.claude.json` et les connecteurs de claude.ai. Pour
limiter une conversation aux serveurs déclarés dans Sillage, active
{{ui:composer.mcp.strict}} dans {{ui:composer.settings.title}}. Codex lit toujours son propre
`config.toml`.
