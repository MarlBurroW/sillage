# Brancher des serveurs MCP

> Déclare une intégration une seule fois, pour toute l’instance ou pour un projet, et chaque agent qui doit s’en servir la reçoit.

- Où : **Réglages › Serveurs MCP** (adresse dans Sillage `/settings/mcp`)
- Où : **Réglages du projet › MCP** (adresse dans Sillage `/p/:project?section=mcp`)
- Où : **Réglages de la conversation › Serveurs MCP**
- Où : **Le panneau › MCP**
- Qui : Serveurs globaux, un administrateur. Serveurs d’un projet, son propriétaire. Chacun coche les serveurs globaux dans ses propres conversations.
- Éditions : Desktop et Server

Un serveur MCP donne aux agents des outils en plus : un gestionnaire de tickets, une base de
données, un outil de design, un moteur de recherche. Dans Sillage, tu déclares un serveur une
seule fois, et Sillage le passe au CLI de chaque conversation, Claude Code, Codex, OpenCode,
Grok Build, Antigravity ou Copilot, sans toucher à la configuration de chacun.

Les serveurs existent à deux niveaux :

| Niveau | Déclaré dans | Atteint |
| --- | --- | --- |
| Global | **Réglages › Serveurs MCP** | Proposé à toutes les conversations de l’instance, coché là où il sert |
| Projet | **Réglages du projet › MCP** | Toutes les conversations de ce projet, toujours actif |

Un serveur global est éteint par défaut : chacun lance un processus et prend de la place dans le
contexte de l’agent. Les serveurs d’un projet sont actifs dans toutes ses conversations.

## Déclarer un serveur

1. Ouvre **Réglages › Serveurs MCP** pour un serveur global, ou
   **Réglages du projet › MCP** pour un serveur de projet.
2. Clique sur **Nouveau serveur** (**Déclarer un serveur** sur un téléphone).
3. Donne-lui un **Nom** : lettres, chiffres, tirets et tirets bas. Le CLI s’en sert
   comme préfixe pour les outils du serveur.
4. Choisis le **Transport** :
   - **Commande locale (stdio)** lance une commande sur la machine, avec ses
     **Arguments** et ses **Variables d'environnement**.
   - **HTTP** ou **SSE** se connecte à une adresse distante, avec
     son **URL** et une méthode d’**Authentification**.
5. Clique sur **Déclarer le serveur**.

> [!WARNING]
> Un jeton ou une clé tapé directement dans un champ est stocké en clair. Enregistre-le plutôt
> comme secret et écris `{{secret.NOM}}` dans l’en-tête ou la variable : Sillage le remplace au
> lancement du CLI, et la valeur n’atteint jamais l’agent. Voir [Secrets et accès Git](secrets-and-git.md).

## Activer un serveur global

Un serveur global n’atteint une conversation que là où il est coché :

- **Dans une conversation** : ouvre **Réglages de la conversation** depuis le composeur et coche-le
  sous **Serveurs MCP**.
- **Dans chaque nouvelle conversation d’un projet** :
  **Réglages du projet › Agents › Défauts du projet**.
- **Dans chaque nouvelle conversation que tu ouvres avec un CLI** : **Serveurs MCP**,
  dans l’onglet **Par défaut** de la page de ce CLI dans **Réglages**.

Les conversations déjà ouvertes gardent leur propre choix.

## Se connecter avec OAuth

Les serveurs hébergés comme Linear, Notion, Sentry, Cloudflare ou Atlassian connectent leurs
utilisateurs par leur propre page plutôt qu’avec un jeton.

1. Déclare le serveur avec le transport **HTTP** et choisis
   **Connexion OAuth** sous **Authentification**.
2. Dans la liste des serveurs, clique sur **Se connecter** et termine la connexion chez le
   fournisseur.

Chaque compte se connecte avec son propre compte chez le fournisseur, même sur un serveur global
ou de projet. Sillage garde les jetons, les renouvelle et relaie les requêtes de l’agent : aucun
CLI ne les détient. Quand une connexion expire, le serveur affiche **Se reconnecter**.

> [!NOTE]
> Sur Server, le fournisseur renvoie ton navigateur vers l’adresse publique de l’instance.
> Certains fournisseurs, dont Atlassian, demandent d’abord à un administrateur de ton organisation
> d’autoriser cette adresse.

## Laisser un agent proposer un serveur

Quand une tâche demande une intégration, un agent peut en proposer une dans la conversation. Tu
vois en entier ce qu’il lancerait ou appellerait : vérifie-le, corrige-le sous **Modifier les paramètres**, choisis la
**Portée** (projet ou globale), tape toi-même les secrets, puis clique sur
**Installer** ou **Refuser**. Rien n’est écrit avant ta confirmation,
et les secrets que tu tapes n’atteignent jamais l’agent ni la conversation.

L’installation dans la portée d’un projet revient à son propriétaire ; dans la portée globale, à
un administrateur.

## Vérifier et reconnecter un serveur

L’onglet **MCP** du panneau de la conversation liste les serveurs que la session a
reçus, avec leur état et leurs outils. Un serveur tombé au démarrage de la session revient avec
**Reconnecter**, sans redémarrer la session. Claude Code retente aussi les serveurs en
échec au début de chaque tour.

Les serveurs marqués **Venu du CLI** ont été déclarés dans la configuration du CLI
lui-même, hors de Sillage.

> [!TIP]
> Sillage passe ses serveurs aux CLI en mémoire à chaque lancement et n’écrit rien dans
> `~/.claude.json`, `~/.codex/config.toml` ou `opencode.json`. Une conversation reprise
> directement dans un CLI, hors de Sillage, ne les a pas.

## N’utiliser que les serveurs de Sillage

Claude Code lit aussi les serveurs de `~/.claude.json` et les connecteurs de claude.ai. Pour
limiter une conversation aux serveurs déclarés dans Sillage, active
**N'utiliser que les serveurs déclarés dans Sillage** dans **Réglages de la conversation**. Codex lit toujours son propre
`config.toml`.
