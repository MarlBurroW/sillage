---
source: d643f5c45975
title: Ajouter d’autres agents
nav: Autres agents
summary: Ajoute un agent de code en plus des six CLI intégrés, depuis une liste publique ou par sa commande, donne-lui une clé ou connecte-le, et sache ce qu’il ne fait pas.
who: Ajouter, régler, connecter et retirer un agent, un administrateur. Chacun peut ensuite s’en servir et régler ses propres défauts pour lui.
editions: [desktop, server]
where: ['{{ui:settings.title > acp.settings.title}} | /settings/other-agents']
keywords: [acp, agent client protocol, agent personnalisé, agent tiers, registre, goose, kimi, kimi code, qwen, qwen code, gemini cli, cline, junie, droid, clé d’API, docker, permission, GEMINI_CLI_TRUST_WORKSPACE]
features: [added-agents]
related: [connect-agents, conversations, secrets-and-git, users-and-permissions, api-and-external-mcp, consumption]
---

Sillage est livré avec six agents : voir [connect-agents](connect-agents.md). Un administrateur peut en ajouter d’autres, comme goose, Kimi Code ou Qwen Code. Tu les choisis ensuite comme les six, dans les conversations, les cartes du tableau, les tâches planifiées et les benchmarks.

Un agent peut être ajouté quand il parle ACP, l’Agent Client Protocol : une langue commune entre les agents de code et les applications qui les pilotent. Tu n’as pas besoin d’en savoir plus. Si la documentation d’un agent mentionne ACP, ou s’il est dans la liste que montre Sillage, tu peux l’essayer.

> [!WARNING]
> Un agent ajouté tourne sur la machine qui héberge Sillage, avec les mêmes droits que Sillage, et chaque membre peut s’en servir. Sillage ne vérifie pas ces agents. N’ajoute que ceux dont tu crois l’éditeur digne de confiance.

## Ajouter un agent depuis le registre

Le registre est une liste publique d’agents, tenue par les auteurs du protocole.

1. Ouvre {{ui:settings.title > acp.settings.title}} et clique sur {{ui:acp.list.registry}}.
2. Cherche l’agent et choisis-le. Un agent qui ne peut pas s’installer sur cette machine dit pourquoi.
3. Lis ce qui serait installé : son éditeur, sa version et l’adresse d’où il vient.
4. Si une case te demande d’accepter quelque chose, lis-la d’abord. Elle apparaît quand rien ne garantit le téléchargement, ou quand l’agent veut exécuter du code pendant son installation.
5. Clique sur **Installer**, suivi de la version. La page de l’agent s’ouvre et montre la progression.

Sillage vérifie ensuite l’agent : il le démarre et ouvre une session, sans envoyer de message, donc sans rien coûter. Le groupe {{ui:acp.check.title}} de sa page donne le résultat :

| État | Que faire |
| --- | --- |
| {{ui:acp.state.ready}} | Envoie-lui un premier message. Lui seul prouve que sa clé et son modèle marchent. |
| {{ui:acp.state.signIn}} | [Donne-lui une clé](#lui-donner-une-cle) ou [connecte-le](#le-connecter). |
| {{ui:acp.state.failed}} | Lis la raison sous l’état. Certains agents disent ici qu’il manque une clé ou un réglage. |
| {{ui:acp.state.notFound}} | La commande de l’agent n’est pas sur cette machine : corrige-la. |

Avec npm 11.19, l’installateur du registre refuse les paquets qui exigent des dépendances Git et ignore les dépendances Git facultatives. Si un agent en a besoin, vérifie le paquet avec ton administrateur avant de choisir un autre mode d’installation.

## Ajouter un agent par sa commande

À faire quand l’agent est déjà installé sur la machine, ou n’est pas dans le registre.

1. Ouvre {{ui:settings.title > acp.settings.title}} et clique sur {{ui:acp.list.add}}.
2. Écris un {{ui:mcp.name.label}} : celui que chacun verra.
3. Dans {{ui:mcp.command.label}}, écris le programme seul, par exemple `goose`. Donne son chemin complet si Sillage ne le trouve pas.
4. Clique sur {{ui:mcp.args.add}} pour chaque mot qui le suit. Pour goose, il y en a un : `acp`. La documentation de l’agent dit quels mots le démarrent en mode ACP.
5. Clique sur {{ui:acp.check.action}} pour l’essayer, puis sur {{ui:acp.form.add}} ({{ui:acp.form.add.action}} sur un téléphone).

## Lui donner une clé

La plupart des agents ont besoin d’une clé, fournie par l’entreprise dont ils utilisent le modèle. Elle facture tout ce que chacun fait avec cet agent.

1. Ouvre la page de l’agent : son nom est dans {{ui:settings.title}}, sous {{ui:settings.group.agents}}.
2. Dans le groupe {{ui:acp.launch.title}}, clique sur {{ui:mcp.action.edit}}.
3. Sous {{ui:mcp.env.label}}, clique sur {{ui:mcp.env.add}}. Écris le nom que l’agent attend, choisis {{ui:acp.env.secret}} et colle la clé.
4. Ajoute les autres variables dont l’agent a besoin, comme le nom d’un modèle, en {{ui:acp.env.plain}}.
5. Clique sur {{ui:common.save}}, puis envoie un premier message à l’agent.

Un secret est enregistré chiffré et n’est plus jamais affiché. Voici les noms qui ont marché dans nos essais :

| Agent | La clé | Les autres variables |
| --- | --- | --- |
| Kimi Code | `KIMI_MODEL_API_KEY` | `KIMI_MODEL_NAME`, `KIMI_MODEL_BASE_URL` |
| goose | Celle de son fournisseur, comme `MOONSHOT_API_KEY` | `GOOSE_PROVIDER`, `GOOSE_MODEL` |
| Qwen Code | `OPENAI_API_KEY` | `OPENAI_MODEL`, `OPENAI_BASE_URL` |

L’agent ne reçoit pas les clés que le serveur a déjà pour lui-même. S’il a besoin de l’une d’elles, coche-la sous {{ui:acp.withheld.title > acp.withheld.choose}}.

## Le connecter

Certains agents se connectent plutôt à un compte.

1. Sur la page de l’agent, clique sur {{ui:acp.signIn.action}} dans le groupe {{ui:acp.check.title}}.
2. Choisis une {{ui:acp.signIn.method}} que propose l’agent. Si aucune ne convient, choisis {{ui:acp.signIn.command}} et écris les mots que donne sa documentation : `configure` pour goose.
3. Suis ce qui apparaît : une page à ouvrir avec {{ui:acp.signIn.open}}, un code à copier, ou l’écran de l’agent, où tu écris tes réponses.
4. Si ton navigateur finit sur une page qui ne s’ouvre pas, copie son adresse entière, colle-la dans {{ui:acp.signIn.callback}} et clique sur {{ui:acp.signIn.callback.action}}. Cela arrive quand ton navigateur n’est pas sur la machine qui héberge Sillage.

Tu peux fermer la fenêtre et revenir : la connexion continue pendant 15 minutes.

Il y a une seule connexion par agent, pour tout le serveur. Toute conversation avec cet agent s’en sert, quelle que soit la personne qui écrit. Pour déconnecter l’agent, passe par sa propre commande sur la machine : Sillage n’a pas de bouton pour cela.

## Lui parler

Choisis l’agent quand tu commences une conversation : il vient après les six. Le composeur montre les réglages que l’agent propose, comme {{ui:composer.setting.model}} ou {{ui:composer.setting.mode}}. Laissé sur {{ui:acp.option.agentChoice}}, un réglage n’est pas envoyé et l’agent décide.

> [!NOTE]
> Les noms des modes sont ceux de l’agent. Sillage ne peut pas dire lesquels sont sûrs. Des mots comme `auto` ou `yolo` veulent souvent dire qu’il ne demande plus rien avant d’agir : lis sa documentation. Un agent qui demande peut laisser une tâche planifiée en attente d’une réponse.

Un agent qui sait lister ses anciennes sessions propose celles du dossier du projet sur la page de nouvelle conversation : voir [conversations](conversations.md#reprendre-une-session-lancee-dans-un-terminal).

## Quand l’agent retient une autorisation

Un agent peut demander avant de lancer une commande ou de changer un fichier. La carte dit ce qu’il veut faire. {{ui:permission.allow}} vaut pour cette fois seulement, et {{ui:permission.deny}} refuse.

Certains agents ajoutent des choix qui durent, comme « Always Allow for user ». Sillage les montre avec les mots de l’agent, parce que c’est l’agent qui garde la réponse. C’est lui qui décide pour combien de temps, et pour quels projets. Voici ce que nous avons vu :

- **goose** retient l’outil pour tous les projets de la machine. Si tu autorises toujours son outil `shell`, tu autorises toutes les commandes, partout.
- **Qwen Code** a un choix pour le projet et un pour l’utilisateur. Le premier est écrit dans le dossier du projet, dans `.qwen/settings.json` : il peut finir dans un commit.
- **Kimi Code** retient jusqu’à la fin de la session.

Sillage ne peut pas annuler une telle réponse, même si tu retires l’agent. Annule-la dans les réglages de l’agent : `~/.config/goose/permission.yaml` pour goose, `.qwen/settings.json` pour Qwen Code. Dans le doute, clique sur {{ui:permission.allow}} à chaque fois.

## Ce qu’un agent ajouté ne fait pas

À côté d’un CLI intégré, il manque certaines choses :

- **Un seul compte pour tous.** Personne ne peut ajouter le sien, comme dans [agent-accounts](agent-accounts.md).
- **Les tokens et le coût ne sont pas communiqués.** La [consommation](consumption.md) affiche {{ui:acp.consumption.notReported}}. Regarde la facture du fournisseur de l’agent.
- **Aucune limite affichée.** Sillage ne voit pas son quota, ne te prévient pas avant la fin et ne reprend pas la session après.
- **Un fork commence une nouvelle session**, qui reçoit une copie de la conversation.
- **Ni revue guidée, ni discussion de premier lancement.** Les deux demandent un agent qui ne fait que lire, et Sillage ne peut pas le garantir ici.
- **Ni question en aparté, ni compactage à la demande, ni plafond de budget.** Les commandes slash de l’agent marchent quand même.
- **Les skills seulement quand tu les choisis**, avec `$` dans ton message. L’agent n’en cherche pas de lui-même.
- **Écrire dans un tour en cours dépend de l’agent.** {{ui:composer.steer.aria}} apparaît pour celui qui annonce pouvoir recevoir le message, comme Kimi Code. Sans lui, ton message attend la fin du tour.
- **Aucune mise à jour toute seule.** Un administrateur installe chacune.
- **Un jeton d’API doit nommer l’agent**, et avoir la portée {{ui:apiTokens.scopeLabel.autonomous}} pour le démarrer : voir [api-and-external-mcp](api-and-external-mcp.md).

Deux choses dépendent de l’agent : s’il se sert des [outils](agent-tools.md) de Sillage et de tes [serveurs MCP](mcp-servers.md), et s’il retrouve sa session après un redémarrage. Quand il ne le fait pas, un avis le dit dans la conversation.

## Les agents que nous avons essayés

En décembre 2026, sur Linux seulement :

| Ce que nous avons fait | Agents |
| --- | --- |
| De vraies conversations, avec une clé et le même modèle pour les trois : outils, autorisations, images, arrêt, suite après un redémarrage ou une mise à jour, reprise d’une session antérieure | Kimi Code 2.11.0, goose 1.64.0, Qwen Code 0.31.1 |
| Démarrés, sans jamais envoyer de message | Cline, DeepAgents, Factory Droid, fast-agent, Gemini CLI, GLM Agent, Junie, Poolside, siGit Code, Stakpak |
| Installés, mais inutilisables tels quels | pi ACP, qui a besoin du programme `pi` sur la machine, et Minion Code, qui n’a pas démarré |
| Seule leur fiche dans le registre a été lue | Tous les autres |

Aucun agent ajouté n’a tourné sur macOS, sur Windows ni dans Sillage Desktop, et aucun n’a été connecté à un vrai compte depuis Sillage : les trois utilisaient une clé. Un autre agent peut bien marcher, ou non : un premier message le dit.

## Laisser Gemini CLI travailler dans tes dossiers

Gemini CLI ne fait pas confiance à un dossier tant que personne ne le lui dit. Dans un dossier sans cette confiance, il ignore les réglages du projet, ne démarre aucun serveur MCP, n’a donc aucun des outils de Sillage, et refuse ses modes les plus libres. Sillage ne répond pas à ta place. Tu peux :

- **Faire confiance à un dossier.** Sur la machine, lance `gemini` dans ce dossier et accepte sa question. Il retient la réponse. Quand Sillage l’a installé depuis le registre, cette commande n’existe pas : lance `node` suivi du chemin indiqué dans {{ui:acp.launch.registry}} sur la page de l’agent, sans les mots en dessous.
- **Faire confiance à tous les dossiers.** Sur la page de l’agent, ajoute la variable `GEMINI_CLI_TRUST_WORKSPACE` avec la valeur `true`, en {{ui:acp.env.plain}}. Gemini CLI fait alors confiance à tout projet où il travaille, pour chaque membre, y compris un dépôt cloné il y a une minute. Les réglages, les commandes et les serveurs MCP trouvés dans ce dépôt prennent effet.

## Garder sa connexion avec Docker

Ce que Sillage enregistre est dans son volume de données : l’agent installé, ses réglages dans Sillage et les clés enregistrées comme secrets. Ce que l’agent écrit lui-même n’y est pas : sa connexion, ses propres réglages et ses sessions vont dans son dossier à lui, sous `/home/node`. Ils sont perdus quand le conteneur est remplacé.

Une clé enregistrée comme secret ne demande rien de plus. Pour garder le reste, monte le dossier de l’agent, à côté de ceux des CLI intégrés dans `docker-compose.yml` :

```yaml
    volumes:
      - ~/.config/goose:/home/node/.config/goose
```

Le dossier est `.config/goose` pour goose, `.kimi-code` pour Kimi Code et `.qwen` pour Qwen Code. Pour un autre agent, sa documentation le dit. Crée d’abord le dossier sur l’hôte : Docker le créerait pour `root`, et l’agent ne pourrait pas y écrire. Le chart Helm n’a pas de réglage pour un tel dossier : sur Kubernetes, utilise une clé.

L’image ne contient pas `uv`, dont quelques agents du registre ont besoin. Le registre le dit à côté d’eux.

## Le mettre à jour, le désactiver ou le retirer

Tout cela se fait sur la page de l’agent.

- **Mettre à jour.** {{ui:cliUpdates.available}} apparaît pour un agent du registre. Sillage installe la nouvelle version à côté de l’actuelle, la vérifie, puis passe à elle. {{ui:acp.version.previous.action}} ramène l’ancienne.
- **Désactiver.** {{ui:acp.offer.title}} retire l’agent à tout le monde. Ses conversations restent lisibles. Ouvrir ses réglages par défaut ne lui demande plus sa liste de modèles.
- **Retirer.** {{ui:acp.remove.title}} supprime son installation ou sa commande, et les secrets créés pour lui. Ses conversations restent lisibles et peuvent continuer [avec un autre agent](switch-agents.md). Ses fichiers du dossier personnel restent, sa connexion comprise.
- **Le faire revenir.** Un agent retiré est dans l’onglet {{ui:acp.list.removed}} de {{ui:acp.settings.title}}, avec {{ui:acp.list.restore}}. Ses conversations, ses jetons d’API et ses tâches planifiées marchent à nouveau.

> [!WARNING]
> Une fois qu’un agent ajouté a servi, Sillage 0.63.1 et les versions d’avant ne peuvent plus afficher les listes de conversations, de tâches planifiées, de benchmarks et de jetons d’API, même si l’agent a été retiré. Fais une [sauvegarde](storage-and-backup.md) avant d’ajouter le premier. Si tu es revenu à une telle version, réinstalle la plus récente : les listes reviennent.
