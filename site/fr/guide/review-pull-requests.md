# Relire les pull requests GitHub

> Retrouve les pull requests qui attendent ta revue dans tous tes dépôts, lis-les, commente des lignes et envoie ton verdict sans quitter Sillage.

- Où : **Pull requests** (adresse dans Sillage `/pulls`)
- Où : **Vues du projet › Pull requests** (adresse dans Sillage `/p/:project/pulls`)
- Où : **Réglages › Accès git** (adresse dans Sillage `/settings/git`)
- Qui : Chaque compte lit et répond avec son propre jeton GitHub. Tu vois ce que GitHub te montre, et tes revues partent à ton nom.
- Éditions : Desktop et Server

**Pull requests**, dans le rail, rassemble ce que tes collègues te demandent de relire, tous dépôts confondus. Un dépôt sans projet dans Sillage compte aussi. Lis la discussion et les fichiers, écris des remarques sur les lignes, puis envoie le tout en une seule revue.

Pour qu’une session suive la pull request qu’elle a ouverte et corrige ce qui échoue, voir [Suivre les pull requests GitHub](pull-requests.md).

## Relier GitHub

Ouvre **Réglages › Accès git** et ajoute un jeton github.com. Un jeton classique a besoin de la portée `repo`. Un jeton à accès fin a besoin, pour chaque dépôt que tu relis, d’un accès en écriture aux pull requests et en lecture aux contrôles et aux statuts des commits. La fusion demande aussi l’écriture du contenu. Si ton organisation utilise l’authentification unique (SSO), autorise le jeton pour elle sur GitHub : d’ici là, ses pull requests manquent et la liste le signale.

## Trouver quoi relire

| Liste | Ce qu’elle contient |
| --- | --- |
| **À relire** | Les pull requests qui demandent ta revue, à ton nom ou par une équipe, et celles qui ont reçu des commits depuis que tu as commenté ou demandé des modifications. Le rail en affiche le nombre. |
| **Les miennes** | Tes pull requests ouvertes, avec ce qui les retient : conflits, contrôles en échec, modifications demandées. |
| **Toutes** | Toutes les pull requests ouvertes des dépôts de tes projets, plus les deux listes précédentes. |

Les lignes sont groupées par projet. **Chercher une pull request** en retrouve une par titre, auteur, branche, numéro ou dépôt. Les listes s’actualisent environ toutes les trois minutes tant que Sillage est ouvert ; **Actualiser depuis GitHub** interroge tout de suite.

Un projet dont l’`origin` est sur GitHub a aussi une vue **Pull requests** sous son nom, limitée à son dépôt.

## Lire et envoyer une revue

1. Ouvre une pull request. **Discussion** montre ses contrôles, sa description et les échanges, du plus ancien au plus récent. Réponds à un fil ou ajoute un commentaire général : les deux partent aussitôt.
2. Ouvre **Fichiers** et clique sur une ligne pour écrire une remarque. Celles des autres s’affichent sous leur ligne.
3. Tes remarques restent sur cet appareil jusqu’à l’envoi, même après un rechargement. La barre du bas les compte.
4. Clique sur **Terminer ma revue**, ajoute un message si tu veux, puis choisis **Commenter**, **Approuver** ou **Demander des modifications**. GitHub exige un message pour ce dernier.

Une revue porte sur le commit que tu as lu. Si de nouveaux commits arrivent entre-temps, Sillage refuse de les approuver sans lecture. Une remarque dont la ligne a changé part dans le message.

## Faire ordonner la lecture par un agent

Sur une grosse pull request, **Revue guidée** la fait d’abord lire par un agent, qui la range en étapes, la plus importante d’abord. La revue reste la tienne.

1. Ouvre l’onglet **Revue guidée** et clique sur **Lancer une revue guidée**.
2. Choisis qui lit : un des six CLI, un modèle et un compte. La revue consomme le quota de ce compte, donc Sillage n’en lance jamais une de lui-même.
3. Lis les étapes, clique sur des lignes pour écrire des remarques, et passe à la suite avec **Marquer comme lu**. L’onglet compte les étapes lues.

Ce sont les mêmes remarques que dans **Fichiers** : elles partent ensemble quand tu cliques sur **Terminer ma revue**. Si de nouveaux commits arrivent, le guide le signale et propose **Refaire la revue**.

Le lecteur a besoin du code : le dépôt doit être un projet dans Sillage, et un jeton à accès fin doit pouvoir en lire le contenu. Sillage récupère les commits dans le clone de ce projet, ceux d’un fork aussi. Il ne touche ni à tes fichiers ni à tes branches, ne crée pas de worktree et n’exécute rien de ce code. Toi seul vois le guide. Ceux de plus de trois mois sont effacés quand tu en lances un autre.

> [!WARNING]
> Une pull request peut contenir un texte écrit pour tromper un agent. Le lecteur a pour consigne de ne pas le suivre, et Sillage refuse ses modifications et toute commande pour laquelle son CLI demande une permission. Avec OpenCode, Grok, Copilot et Antigravity, une règle que tu as ajoutée pour toujours autoriser une commande peut encore la laisser passer. Pour la pull request d’un inconnu, préfère Claude Code ou Codex.

## Fusionner les tiennes

Sur ta propre pull request, **Fusionner** demande confirmation, puis laisse GitHub appliquer les règles, la méthode et la file de fusion du dépôt. Le bouton demande un droit d’écriture et reste inactif pour un brouillon ou un conflit. Quand une session suit la pull request, **Ouvrir la session**, en haut, y mène.

## Ce qu’elle ne fait pas

- Seul github.com est pris en charge.
- GitHub ne donne pas de diff pour les fichiers binaires ou très gros. Ceux-là renvoient vers GitHub.
- Marquer un fil comme résolu, modifier un commentaire, changer les étiquettes ou les relecteurs se fait sur GitHub.
- Pour tout masquer, désactive **Pull requests** dans **Réglages › Fonctionnalités**. Les suivis continuent : ils ont leur propre interrupteur.
