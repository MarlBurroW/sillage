---
source: 8f05a5a769aa
title: Piloter Sillage depuis tes propres outils
nav: API et MCP externe
summary: Crée des jetons d’API, appelle l’API des tâches ou le catalogue d’outils partagé depuis des scripts, et connecte un CLI ou une application externe au serveur MCP de Sillage.
who: Chaque compte crée et révoque ses propres jetons. Un jeton agit comme son propriétaire, dans les projets que celui-ci voit et selon les restrictions de projet choisies pour le jeton.
editions: [desktop, server]
where: ["{{ui:settings.title > settings.section.api}} | /settings/api"]
keywords: [ChatGPT, OAuth, API publique, rest, bearer, jeton, clé, portées, automatisation, script, intégration, ci, endpoint, stdio, ssh, streamable http, webhook, client mcp]
features: [task-api, external-mcp, mcp-authorization]
related: [mcp-servers, agent-tools, webhooks-and-issues, scheduled-tasks, remote-access, users-and-permissions]
---

Sillage a une porte d’entrée pour tes propres outils. Un script ou un service peut créer du travail,
suivre ses événements, répondre à une question d’un agent, infléchir ou interrompre une session. Un
agent externe, dans Claude Code ou Codex sur une autre machine, peut lire l’historique, le board,
les consignes et la mémoire d’un projet par le serveur MCP de Sillage. Les deux partagent les mêmes permissions et le même catalogue d’actions. Sur Server, un client MCP peut aussi utiliser OAuth.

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

La liste des sessions affiche {{ui:sessionRows.badge.mcp}} pour les lancements MCP en HTTP ou stdio
et {{ui:sessionRows.badge.api}} pour les appels REST, y compris ceux du catalogue d’outils REST.
Une même clé peut donc donner les deux badges. La session conserve le nom de la connexion et le
badge même si tu supprimes la clé. Un éclair apparaît quand Sillage ne peut plus déterminer comment
une ancienne session externe a été lancée.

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
   | {{ui:apiTokens.scopeLabel.autonomous}} | Approuver automatiquement les permissions supplémentaires et autoriser les modes sans restriction du CLI |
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
(`token_agent_denied`, `token_model_denied`, `token_effort_denied`, `token_budget_denied`).
Ces limites s’appliquent aussi aux valeurs héritées.

## Connecter un client MCP avec OAuth

Sur **Server**, un administrateur doit [régler l’adresse publique HTTPS](remote-access.md).
Ton client MCP doit pouvoir la joindre et prendre en charge l’inscription dynamique (DCR)
et PKCE avec S256. Sur Desktop, utilise une clé d’API locale ou le mode stdio.

1. Ouvre {{ui:settings.title > settings.section.api}}. Sur ordinateur, choisis {{ui:apiKeys.tab.client}}.
   Copie l’adresse de la ligne {{ui:mcpConsent.oauth}}.
2. Ajoute un serveur MCP dans ton client. Colle l’adresse et choisis OAuth avec inscription
   dynamique. Dans ChatGPT, par exemple, ajoute un serveur personnalisé et laisse les champs
   identifiant et secret du client vides.
3. Connecte-toi à Sillage si nécessaire. Vérifie le domaine destinataire et ton compte. Choisis au
   moins un projet. Cette connexion agit au nom du compte affiché.
4. Dans {{ui:mcpConsent.preset}}, choisis ce que cette connexion peut faire.
5. Si le client peut lancer des sessions, coche un ou plusieurs CLI sous {{ui:mcpConsent.agents}}.
   Si tu en coches plusieurs, choisis le {{ui:apiTokens.agent.label}} à utiliser quand le client
   ne précise rien. Clique sur {{ui:mcpConsent.allow}}.

| Préréglage | Ce que le client peut faire |
| --- | --- |
| {{ui:mcpConsent.observer}} (par défaut) | Lire les consignes Sillage, la mémoire et le board du projet. Aucun accès aux sessions. |
| {{ui:mcpConsent.manager}} | En plus, ajouter des cartes et des notes locales, lancer des agents, suivre, guider et arrêter les sessions de cette connexion et répondre à leurs questions. |
| {{ui:mcpConsent.developer}} | En plus, rechercher dans l’historique du projet, sessions des autres membres comprises, piloter tes autres sessions, modifier la mémoire et les consignes et gérer les tâches planifiées. |
| {{ui:mcpConsent.custom}} | Partir des choix actuels et ajuster chaque permission. Retirer un droit retire aussi ceux qui en dépendent. |

Pour laisser le client répondre aux demandes en attente, coche {{ui:mcpConsent.approve}}
dans {{ui:mcpConsent.custom}}. Modifier les cartes existantes ou publier sur un dépôt GitHub lié
exige aussi un droit distinct. Les préréglages gardent les nouvelles cartes et notes en local,
même si le board publie habituellement les nouvelles issues. Sillage vérifie aussi les droits du compte sur chaque projet.

Par exemple, pour déléguer des demandes sur une boutique, sélectionne uniquement son projet et
{{ui:mcpConsent.manager}}. Sillage suggère au client de consulter les consignes et la mémoire
existantes avant de proposer des changements. Le client décide de suivre ou non cette indication.
La session lancée agit en ton nom et peut modifier des fichiers selon les permissions du CLI choisi.
La connexion elle-même ne donne aucun outil d’accès direct au terminal ou aux fichiers.

Dans {{ui:settings.title > settings.section.api}}, ouvre le menu de la ligne **OAuth · domaine**.
Choisis {{ui:apiTokens.edit.action}} pour changer les permissions, les limites ou les valeurs par
défaut sans te reconnecter. Les changements s’appliquent dès l’appel suivant.

Choisis {{ui:apiTokens.action.revoke}} pour couper l’accès. Les connexions
existantes gardent leurs permissions tant que tu ne les modifies pas. L’accès dure jusqu’à 90 jours avec
renouvellement automatique, ou une heure sans renouvellement. Pour changer les projets, révoque l’accès
et reconnecte le client. Les sessions en cours et les tâches planifiées continuent.
L’accès OAuth fonctionne uniquement en MCP.

## Autorisations des sessions lancées par API ou MCP

Sillage autorise ses outils internes de lecture, dont la consultation des consignes, de la
mémoire, des worktrees et des cartes. Quand l’agent demande une permission supplémentaire
pour lancer une commande ou modifier un fichier, Sillage répond immédiatement.
La session peut continuer sans attendre ta réponse.

| {{ui:apiTokens.scopeLabel.autonomous}} | Quand l’agent demande une permission supplémentaire |
| --- | --- |
| Décoché par défaut | Sillage refuse cette action. L’agent peut toujours faire ce que son CLI autorise déjà. |
| Coché | Sillage approuve automatiquement cet appel. Ce droit autorise aussi les modes sans restriction du CLI. |

Pour OAuth, coche la case sous {{ui:mcpConsent.preset}} à la connexion ou plus tard dans
{{ui:apiTokens.edit.action}}. Elle apparaît quand le client peut lancer des agents.
Aucun préréglage ne la coche. Pour une clé d’API, choisis cette portée à la création.
Un client local en mode stdio n’a pas de clé et ne peut accorder de permission supplémentaire.

Sillage vérifie les droits de la connexion d’origine à chaque demande, même en cours de session.
Les questions, les validations de plan et les formulaires de connexion attendent toujours une réponse.
Les sessions ouvertes à la main gardent leurs réglages habituels.

Si le client voit encore l’avancement mais que `steer_task` renvoie `config_requires_autonomous`,
vérifie les réglages de la session. Dans Codex, `never` ou `danger-full-access` suffit pour que
Sillage exige ce droit. Pour reprendre le pilotage sans élargir les droits du client,
remets `on-request` et `workspace-write`. Tu peux garder ces deux réglages même si tu coches
{{ui:apiTokens.scopeLabel.autonomous}}.

## Comment Sillage choisit le modèle

Sur une connexion OAuth ou une clé d’API, ouvre {{ui:apiTokens.edit.action}} et descends jusqu’à
{{ui:apiTokens.model.label}}. Le client peut demander explicitement un CLI et un modèle autorisés.
S’il ne précise pas le CLI, Sillage prend le {{ui:apiTokens.agent.label}}.
S’il ne précise pas le modèle, voici comment Sillage le choisit.

| Choix pour le CLI par défaut | Modèle utilisé pour une nouvelle session |
| --- | --- |
| Un modèle précis | Ce modèle pour tous les projets. |
| {{ui:apiTokens.model.project}} | Le modèle du projet ciblé pour ce CLI. Sans préréglage pour ce CLI, Sillage consulte le compte qui a autorisé la connexion, puis laisse le CLI choisir. |
| {{ui:apiTokens.model.default}} | Le CLI choisit directement, sans consulter les réglages du projet ni du compte. C’est le choix initial des connexions OAuth. |

Si le projet laisse explicitement le CLI choisir le modèle, Sillage respecte ce choix.
Avec {{ui:apiTokens.model.project}}, les changements de modèle s’appliquent aux prochains
lancements. L’effort, les permissions et le budget restent ceux de la connexion.
Pour un autre CLI autorisé, Sillage reprend ses réglages dans le projet ou, à défaut, ceux du compte.

Par exemple, choisis Codex comme CLI par défaut et sélectionne {{ui:apiTokens.model.project}}.
Si le client envoie seulement une consigne pour ta boutique, Codex utilise le modèle de la boutique.
Si ce modèle est interdit, le lancement échoue. Pour imposer un seul modèle, autorise un seul CLI
et coche uniquement ce modèle dans {{ui:apiTokens.policy.models}}.

Tu peux vérifier ce réglage sans lancer de session. Demande à ton client MCP d’appeler
`inspect_access` pour voir si l’héritage est activé, puis `list_task_projects` pour lire
le modèle de départ de chaque projet accessible. Un modèle vide laisse le CLI choisir.

## Connecter un CLI externe au serveur MCP de Sillage

C’est l’inverse de [brancher des serveurs MCP](mcp-servers.md) : un agent ailleurs utilise Sillage
comme serveur. Les outils sont filtrés par les portées du jeton et limités à ses projets.

**En HTTP**, pour un client sur une autre machine. Sous
{{ui:settings.title > settings.section.api}}, {{ui:apiKeys.tab.client}} ({{ui:apiTokens.mcpGuide.toggle}} sur un téléphone) montre les trois
réglages pour une clé d’API : le transport (streamable HTTP, pas stdio ni SSE), l’URL,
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
