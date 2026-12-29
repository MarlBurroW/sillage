---
source: 316e06d88b0f
title: Piloter Sillage depuis tes propres outils
nav: API et MCP externe
summary: Crée des jetons d’API, appelle l’API des tâches ou le catalogue d’outils partagé depuis des scripts, et connecte un CLI ou une application externe au serveur MCP de Sillage.
who: Chaque compte crée et révoque ses propres jetons. Un jeton agit comme son propriétaire, dans les projets que celui-ci voit et selon les restrictions de projet choisies pour le jeton.
editions: [desktop, server]
where: ["{{ui:settings.title > settings.section.api}} | /settings/api"]
keywords: [API publique, rest, bearer, jeton, clé, portées, automatisation, script, intégration, ci, endpoint, stdio, ssh, streamable http, webhook, client mcp]
features: [task-api, external-mcp]
related: [mcp-servers, agent-tools, webhooks-and-issues, scheduled-tasks, remote-access, users-and-permissions]
---

Sillage a une porte d’entrée pour tes propres outils. Un script ou un service peut créer du travail,
suivre ses événements, répondre à une question d’un agent, infléchir ou interrompre une session. Un
agent externe, dans Claude Code ou Codex sur une autre machine, peut lire l’historique, le board,
les consignes et la mémoire d’un projet par le serveur MCP de Sillage. Les deux utilisent les mêmes
clés, les mêmes permissions et le même catalogue d’actions.

| Porte | Pour | Adresse |
| --- | --- | --- |
| API REST | Scripts, CI, services | `/api/v1` |
| MCP en HTTP | Un agent ou une app qui parle MCP | `POST /api/v1/mcp` (streamable HTTP) |
| MCP en stdio | Un CLI sur la machine de Sillage, ou par SSH | le serveur `sillage-mcp.mjs` |

La référence complète se trouve dans le dépôt : la
[référence de l’API](https://github.com/MarlBurroW/sillage/blob/main/docs/api.md) et le
[guide MCP](https://github.com/MarlBurroW/sillage/blob/main/docs/mcp.md). Sur Desktop, l’app
n’écoute que sur l’adresse de bouclage : les clés connectent des clients de cet ordinateur et
n’exposent pas l’app.

## Créer un jeton

1. Ouvre {{ui:settings.title > settings.section.api}}.
2. Clique sur {{ui:apiTokens.new}}. Le même jeton sert à un script et à un client MCP.
3. Donne-lui un {{ui:apiTokens.label.label}} : ce qui s’en sert. Le nom s’affiche sur les tâches
   qu’il lance.
4. Choisis sa {{ui:apiTokens.lifetime.label}} : {{ui:apiTokens.lifetime.none}}, ou une expiration
   de 30, 90 ou 365 jours.
5. Coche les {{ui:apiTokens.scopes.label}}. Toutes sont cochées au départ, sauf la création de
   projets et la portée sans surveillance :

   | Portée | Autorise |
   | --- | --- |
   | {{ui:apiTokens.scopeLabel.projectsRead}} | Lister les projets et conversations que le jeton voit, et les CLI disponibles |
   | {{ui:apiTokens.scopeLabel.projectsWrite}} | Créer des projets (seulement pour un jeton sans restriction de projet) |
   | {{ui:apiTokens.scopeLabel.tasksRead}} | Lire les tâches, leur état et leurs résultats |
   | {{ui:apiTokens.scopeLabel.tasksWrite}} | Lancer, répondre à et arrêter des tâches |
   | {{ui:apiTokens.scopeLabel.autonomous}} | Autoriser une configuration sans garde-fous |
   | {{ui:apiTokens.scopeLabel.tools}} | Les outils de projet : historique, board, mémoire, consignes, worktrees, planification, lancement de sessions, en REST et en MCP |

6. Règle {{ui:apiTokens.projects.access}} sur
   {{ui:apiTokens.projects.all}} (chaque projet que tu vois) ou {{ui:apiTokens.projects.selected}}.
   Un jeton restreint ainsi ne peut pas créer de projets, et atteint moins de choses s’il fuite.
7. Sous {{ui:apiTokens.policy.title}}, règle ce que les sessions qu’il lance peuvent utiliser. Les
   [agents ajoutés par un administrateur](added-agents.md) sont à part, sous
   {{ui:acp.agents.others}}, et désactivés au départ.
8. Quand le jeton peut lancer des sessions, ouvre {{ui:apiKeys.more}} pour le reste : le CLI, le
   modèle, l’effort et les {{ui:apiTokens.permission.label}} utilisés quand le client n’en choisit
   pas, un plafond de budget par session facultatif (Claude seulement,
   {{ui:apiTokens.policy.budget}}) et une {{ui:apiTokens.webhook.label}}. Cette adresse est appelée quand une tâche se termine, se bloque sur une demande, échoue ou est
   arrêtée, et signée avec un secret affiché à la création.
9. Clique sur {{ui:apiKeys.create}} ({{ui:apiTokens.create.action}} sur un téléphone) et copie le jeton tout de suite. Seule son empreinte
   est conservée : il ne peut pas être affiché de nouveau.

{{ui:apiTokens.edit.action}} change les permissions et les valeurs par défaut d’un jeton sans
remplacer le secret, pour les appels suivants, y compris les clients déjà connectés. Les sessions
déjà en cours ne sont pas interrompues. {{ui:apiTokens.action.revoke}} arrête un jeton aussitôt ;
les tâches qu’il a lancées gardent leur historique.

> [!WARNING]
> Un jeton agit en ton nom. Traite-le comme un mot de passe, limite-le aux projets dont il a
> besoin, et donne-lui une expiration quand un script ne sert que pour un temps. Un jeton ne peut
> pas en créer d’autres : cela reste une action humaine dans l’interface.

## Appeler l’API des tâches

Envoie le jeton dans `Authorization: Bearer <jeton>`. Les chemins sont sous `/api/v1` :

| Pour | Appel |
| --- | --- |
| Voir ce que le jeton peut faire | `GET /access` |
| Lister les projets et les CLI | `GET /projects`, `GET /agents` |
| Créer un projet | `POST /projects` (demande la portée de création de projet) |
| Démarrer un travail | `POST /projects/:id/tasks`, avec `prompt`, et en option `agent`, `model`, `effort` |
| Lister et lire les tâches | `GET /tasks`, `GET /tasks/:id` |
| Suivre les événements | `GET /tasks/:id/events` |
| Envoyer un message | `POST /tasks/:id/messages` |
| Infléchir un tour en cours | `POST /tasks/:id/steer` |
| Interrompre | `POST /tasks/:id/interrupt` |
| Répondre à une permission ou une question | `POST /tasks/:id/replies/:requestId` |

Un message ou une inflexion écrit en ton nom, comme si tu le tapais : la tâche remonte en tête de la
liste de son projet, et une tâche archivée sort des archives.

Plutôt que d’attendre en boucle, donne au jeton une {{ui:apiTokens.webhook.label}} et reçois un
appel quand le travail se termine ou demande une réponse.

Les mêmes actions, et les outils de projet, existent aussi sous forme de catalogue :
`GET /api/v1/tools` liste ce que le jeton peut appeler, avec des schémas JSON, et
`POST /api/v1/tools/:name` en appelle un avec ses arguments en corps JSON. Vérifie `isError` dans le
résultat, même sur un HTTP 200.

Une requête qui demande un CLI, un modèle ou un effort que le jeton n’autorise pas est refusée
(`token_agent_denied`, `token_model_denied`, `token_effort_denied`, `token_budget_denied`). Les
valeurs autorisées s’appliquent après la résolution des valeurs par défaut : la requête d’abord,
puis le jeton, le projet et le compte. Une session ne peut pas tourner sans surveillance sans la
portée {{ui:apiTokens.scopeLabel.autonomous}}.

## Connecter un CLI externe au serveur MCP de Sillage

C’est l’inverse de [brancher des serveurs MCP](mcp-servers.md) : un agent ailleurs utilise Sillage
comme serveur. Les outils sont filtrés par les portées du jeton et limités à ses projets.

**En HTTP**, pour un client sur une autre machine. Sous
{{ui:settings.title > settings.section.api}}, {{ui:apiKeys.tab.client}} ({{ui:apiTokens.mcpGuide.toggle}} sur un téléphone) montre les trois
réglages dont tout client a besoin : le transport (streamable HTTP, pas stdio ni SSE), l’URL,
`https://<ton-adresse>/api/v1/mcp`, et l’authentification, un en-tête
`Authorization: Bearer <jeton>`. Sur un ordinateur, choisis ton client pour avoir ses lignes prêtes à copier. Pour Claude Code :

```bash
claude mcp add --transport http sillage https://<ton-adresse>/api/v1/mcp \
  --header "Authorization: Bearer <jeton>"
```

Pour Codex, dans `~/.codex/config.toml` :

```toml
[mcp_servers.sillage]
url = "https://<ton-adresse>/api/v1/mcp"
bearer_token_env_var = "SILLAGE_TOKEN"
```

Quatre sessions MCP au plus restent ouvertes par jeton ; la plus ancienne se ferme au-delà.

**En stdio**, pour un CLI sur la machine de Sillage, ou depuis un autre poste par SSH. Le serveur,
`sillage-mcp.mjs` dans la version installée, tourne avec `node`, lit directement la base et fait
confiance à qui peut le lancer : il n’y a pas de jeton. La variable d’environnement
`SILLAGE_MCP_DB` désigne la base, et `SILLAGE_MCP_PROJECT` le limite à un projet. Les détails et
les chemins sont dans le guide MCP lié plus haut.

> [!NOTE]
> Les messages entre sessions restent à l’intérieur de Sillage : un client externe n’a pas de
> session pour les recevoir. Il peut en revanche lire, infléchir, interrompre, relancer et
> répondre aux sessions de son compte.
