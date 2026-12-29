---
source: 9c9432fa1a27
title: Relire les pull requests GitHub
nav: Relire les pull requests
summary: Retrouve les pull requests qui attendent ta revue dans tous tes dépôts, lis-les, commente des lignes et envoie ton verdict sans quitter Sillage.
who: Chaque compte lit et répond avec son propre jeton GitHub. Tu vois ce que GitHub te montre, et tes revues partent à ton nom.
editions: [desktop, server]
where: ["{{ui:pulls.title}} | /pulls", "{{ui:shell.project.views > pulls.title}} | /p/:project/pulls", "{{ui:settings.title > settings.section.git}} | /settings/git"]
keywords: [github, pull request, PR, revue, relecture, revue guidée, approuver, demander des modifications, fusionner, commentaire de ligne, collègues, SSO, jeton]
features: [pull-request-review]
related: [pull-requests, board, secrets-and-git, projects, features]
---

{{ui:pulls.title}}, dans le rail, rassemble ce que tes collègues te demandent de relire, tous dépôts confondus. Un dépôt sans projet dans Sillage compte aussi. Lis la discussion et les fichiers, écris des remarques sur les lignes, puis envoie le tout en une seule revue.

Pour qu’une session suive la pull request qu’elle a ouverte et corrige ce qui échoue, voir [Suivre les pull requests GitHub](pull-requests.md).

## Relier GitHub

Ouvre {{ui:settings.title > settings.section.git}} et ajoute un jeton github.com. Un jeton classique a besoin de la portée `repo`. Un jeton à accès fin a besoin, pour chaque dépôt que tu relis, d’un accès en écriture aux pull requests et en lecture aux contrôles et aux statuts des commits. La fusion demande aussi l’écriture du contenu. Si ton organisation utilise l’authentification unique (SSO), autorise le jeton pour elle sur GitHub : d’ici là, ses pull requests manquent et la liste le signale.

## Trouver quoi relire

| Liste | Ce qu’elle contient |
| --- | --- |
| {{ui:pulls.tab.review}} | Les pull requests qui demandent ta revue, à ton nom ou par une équipe, et celles qui ont reçu des commits depuis que tu as commenté ou demandé des modifications. Le rail en affiche le nombre. |
| {{ui:pulls.tab.mine}} | Tes pull requests ouvertes, avec ce qui les retient : conflits, contrôles en échec, modifications demandées. |
| {{ui:pulls.tab.all}} | Toutes les pull requests ouvertes des dépôts de tes projets, plus les deux listes précédentes. |

Les lignes sont groupées par projet ; sur un ordinateur, les deux premières listes le sont par ce que chaque pull request attend. {{ui:pulls.search}} en retrouve une par titre, auteur, branche, numéro ou dépôt. Les listes s’actualisent environ toutes les trois minutes tant que Sillage est ouvert ; {{ui:pulls.refresh}} interroge tout de suite.

Sur un ordinateur, la colonne réduit la liste à un projet ou à un dépôt. Une fois une pull request ouverte, elle garde la liste à côté, pour passer à la suivante.

Un projet dont l’`origin` est sur GitHub a aussi une vue {{ui:pulls.title}} sous son nom, limitée à son dépôt.

## Lire et envoyer une revue

1. Ouvre une pull request. {{ui:pulls.talk}} montre ses contrôles, sa description et les échanges, du plus ancien au plus récent. Réponds à un fil ou ajoute un commentaire général : les deux partent aussitôt sur GitHub, avec leur bouton ou <kbd>Ctrl</kbd> <kbd>Entrée</kbd> (<kbd>⌘</kbd> <kbd>Entrée</kbd> sur Mac).
2. Ouvre {{ui:pulls.files}} et clique sur une ligne pour écrire une remarque. Celles des autres s’affichent sous leur ligne.
3. Tes remarques restent sur cet appareil jusqu’à l’envoi, même après un rechargement. Le bouton {{ui:pulls.finish}} les compte.
4. Clique sur {{ui:pulls.finish}}, ajoute un message si tu veux, puis choisis {{ui:pulls.choice.comment}}, {{ui:pulls.choice.approve}} ou {{ui:pulls.choice.requestChanges}}. GitHub exige un message pour ce dernier.

Une revue porte sur le commit que tu as lu. Si de nouveaux commits arrivent entre-temps, Sillage refuse de les approuver sans lecture. Une remarque dont la ligne a changé part dans le message.

## Faire ordonner la lecture par un agent

Sur une grosse pull request, {{ui:review.title}} la fait d’abord lire par un agent, qui la range en étapes, la plus importante d’abord. La revue reste la tienne.

1. Ouvre l’onglet {{ui:review.title}} et clique sur {{ui:review.launch.action}}.
2. Choisis qui lit : un des six CLI, un modèle et un compte. La revue consomme le quota de ce compte, donc Sillage n’en lance jamais une de lui-même.
3. Lis les étapes, clique sur des lignes pour écrire des remarques, et passe à la suite avec {{ui:review.read.mark}}. L’onglet compte les étapes lues.

Ce sont les mêmes remarques que dans {{ui:pulls.files}} : elles partent ensemble quand tu cliques sur {{ui:pulls.finish}}. Si de nouveaux commits arrivent, le guide le signale et propose {{ui:review.again}}.

Le lecteur a besoin du code : le dépôt doit être un projet dans Sillage, et un jeton à accès fin doit pouvoir en lire le contenu. Sillage récupère les commits dans le clone de ce projet, ceux d’un fork aussi. Il ne touche ni à tes fichiers ni à tes branches, ne crée pas de worktree et n’exécute rien de ce code. Toi seul vois le guide. Ceux de plus de trois mois sont effacés quand tu en lances un autre.

> [!WARNING]
> Une pull request peut contenir un texte écrit pour tromper un agent. Le lecteur a pour consigne de ne pas le suivre, et Sillage refuse ses modifications et toute commande pour laquelle son CLI demande une permission. Avec OpenCode, Grok, Copilot et Antigravity, une règle que tu as ajoutée pour toujours autoriser une commande peut encore la laisser passer. Pour la pull request d’un inconnu, préfère Claude Code ou Codex.

## La confier à un agent

Pour voir le changement tourner, ou le faire corriger, clique sur {{ui:pulls.handoff}} en haut de la pull request.

1. Choisis {{ui:pulls.handoff.test}} pour faire lancer les tests et comparer le changement à sa description, ou {{ui:pulls.handoff.fix}} pour le faire corriger et commiter sur une branche locale.
2. Choisis le CLI, le modèle et les permissions, et ajoute une consigne si tu veux. Une correction peut emporter tes remarques pas encore envoyées ; elles restent dans ta revue.
3. Clique sur {{ui:board.launch.submit}}. La session apparaît avec les liens de la pull request ({{ui:pulls.inSillage}}, à droite de la discussion, sur un ordinateur ; au-dessus des onglets sur un téléphone) et tu peux continuer à lire.

L’agent travaille dans un worktree sur le commit de la pull request, celui d’un fork aussi, dans une branche nommée `pr-482` pour le numéro 482. Un lancement suivant reprend ce worktree si aucune session n’y travaille et s’il peut contenir le dernier commit. L’agent a pour consigne de ne rien publier sur GitHub sans ton accord. Les six CLI en sont capables, ainsi que les agents ajoutés par ton administrateur. Le dépôt doit être un projet dans Sillage.

> [!WARNING]
> Ici, le code de l’auteur s’exécute sur la machine qui héberge Sillage, avec les permissions que tu donnes à la session. Le panneau te prévient quand GitHub indique que l’auteur n’est pas membre du dépôt, et nomme les fichiers modifiés qu’un CLI suit ou exécute en ouvrant le dossier, comme `CLAUDE.md` ou `.claude/settings.json`. Lis-les avant de lancer.

## La lier à une carte

{{ui:pulls.card.link}}, au même endroit, rattache la pull request à une carte du board du projet, ou en crée une. La carte montre alors la pull request et son état, et {{ui:pulls.card.add}} fait la même chose depuis la carte. Une pull request ouverte par une session de la carte y apparaît d’elle-même quand Sillage la suit. Si une seule carte du projet est liée, une session lancée depuis la pull request la rejoint.

## Fusionner les tiennes

Sur ta propre pull request, {{ui:pulls.merge}} demande confirmation, puis laisse GitHub appliquer les règles, la méthode et la file de fusion du dépôt. Le bouton demande un droit d’écriture et reste inactif pour un brouillon ou un conflit. Quand une session suit la pull request, {{ui:pr.session}}, en haut, y mène.

## Ce qu’elle ne fait pas

- Seul github.com est pris en charge.
- GitHub ne donne pas de diff pour les fichiers binaires ou très gros. Ceux-là renvoient vers GitHub.
- Marquer un fil comme résolu, modifier un commentaire, changer les étiquettes ou les relecteurs se fait sur GitHub.
- Pour tout masquer, désactive {{ui:features.pullRequests}} dans {{ui:settings.title > features.title}}. Les suivis continuent : ils ont leur propre interrupteur.
