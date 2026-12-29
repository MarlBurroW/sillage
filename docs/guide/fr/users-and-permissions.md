---
source: 0d1eef2b33f5
title: Gérer les comptes et savoir qui peut changer quoi
nav: Comptes et droits
summary: Crée des comptes sur une instance Server, comprends le rôle d’administrateur et les portées globale, projet et personnelle, et partage un projet avec d’autres comptes.
who: Créer des comptes, changer les rôles et les réglages globaux, un administrateur. La configuration d’un projet, son propriétaire. Les préférences personnelles, chaque compte. Les membres d’un projet partagé lisent sa configuration et y travaillent.
editions: [desktop, server]
where: ["{{ui:settings.title > settings.section.accounts}} | /settings/comptes", "{{ui:settings.title > settings.section.account}} | /settings/compte", "{{ui:project.settings.title > project.section.general}} | /p/:project?section=general"]
keywords: [qui peut voir mes projets, accès aux projets, utilisateurs, admin, administrateur, membre, rôle, mot de passe, partage, projet partagé, privé, propriétaire, permissions, connexion]
features: []
related: [projects, desktop-or-server, remote-access, instructions-and-memory, mcp-servers, secrets-and-git, export-and-share]
---

Sur Server, plusieurs personnes peuvent utiliser une même instance de Sillage, chacune avec son compte. Les administrateurs gèrent l’instance, les propriétaires gèrent leurs projets, et chacun gère ses préférences. Cette page dit qui peut faire quoi, comment ajouter des gens et comment partager un projet.

> [!NOTE]
> Un compte ouvre l’accès à l’instance, pas une isolation entre comptes. Tous les agents et terminaux tournent sous le même utilisateur système sur l’hôte et partagent les mêmes identifiants de CLI. Les permissions de Sillage évitent les accidents et disent qui décide ; elles ne sont pas une frontière de sécurité entre des gens à qui tu ne fais pas confiance.

## Server et Desktop

Server est un service sur un hôte que tu contrôles, avec autant de comptes que tu en crées. Le premier compte, créé par le premier lancement au démarrage de l’instance, est administrateur. Il n’y a pas d’inscription libre.

Desktop est pensé pour une seule personne. Il a un compte unique, administrateur, ouvert par le lanceur : pas de mot de passe, pas de page de connexion, pas de liste de comptes, et pas de partage de projets. Tout ce que cette page dit sur la création de comptes et le partage ne vaut que pour Server. Voir [desktop-or-server](desktop-or-server.md).

## Qui peut changer quoi

Sillage applique une seule règle à tout ce qui a une portée :

| Portée | Revient à | Exemples |
| --- | --- | --- |
| Globale : toute l’instance | Les administrateurs | Comptes, fournisseurs et modèles de voix, archivage et stockage, outils des agents, secrets, fournisseurs OpenCode, [agents ajoutés](added-agents.md), limite de sessions, consignes globales, serveurs MCP et skills globaux, installation et mise à jour des CLI d’agents et renouvellement de leur connexion d’hôte |
| Projet | Le propriétaire du projet, administrateur ou non | Le nom, le dossier, la visibilité et les valeurs par défaut du projet, ses consignes, sa mémoire, ses skills, ses serveurs MCP et ses profils de navigateur, ses réglages de worktrees |
| Personnelle | Chaque compte | Apparence, langue, fuseau horaire, voix, notifications, sons, valeurs par défaut des nouvelles conversations, consignes personnelles, comptes d’agents supplémentaires, identifiants git, barre d’état |

Les membres d’un projet partagé lisent sa configuration et y travaillent : ils démarrent des sessions, utilisent le board, lancent des actions, ouvrent des terminaux et des fichiers, utilisent les worktrees et les tâches planifiées. Ils ne changent pas les réglages du projet. Un administrateur n’a aucun droit particulier dans un projet qui n’est pas le sien, et ne voit même pas le projet privé d’un autre compte.

Les sections de réglages que seuls les administrateurs peuvent utiliser, comme le stockage ou les comptes, ne sont pas listées pour les autres comptes. Les pages globales que tout le monde peut lire, comme les serveurs MCP, les skills et les consignes globales, s’affichent en lecture seule pour les autres comptes.

## Créer un compte

1. Ouvre {{ui:settings.title > settings.section.accounts}}.
2. Clique sur {{ui:users.create.open}}.
3. Remplis le {{ui:users.username.label}}, le {{ui:users.displayName.label}} et le {{ui:users.password.label}}. Le nom d’utilisateur sert à se connecter : lettres, chiffres, point, tiret et tiret bas, 64 caractères au plus. Le mot de passe fait au moins 8 caractères.
4. Choisis le {{ui:users.role.label}} : {{ui:users.role.member.label}} (accès aux projets partagés) ou {{ui:users.role.admin.label}}.
5. Clique sur {{ui:users.create.action}} et transmets à la personne son nom d’utilisateur et son mot de passe.

À sa première connexion, la personne passe par son propre premier lancement. Il s’ouvre sur {{ui:onboarding.step.account.member}}, où elle peut remplacer le mot de passe provisoire par le sien.

## Modifier, promouvoir ou supprimer un compte

La liste {{ui:users.existing.title}} montre le rôle de chaque compte, ainsi que son nombre de projets, de conversations et de sessions ouvertes. Sur un ordinateur, les actions sont dans le menu au bout de sa ligne.

- {{ui:users.edit.open}} change le nom affiché, le nom d’utilisateur ou définit un nouveau mot de passe. Un nouveau mot de passe ferme toutes les sessions du compte.
- Le même menu donne ou retire le rôle d’administrateur ({{ui:users.role.promote}} et {{ui:users.role.remove}} sur un téléphone). Tu ne peux pas retirer ton propre rôle, et le dernier administrateur ne peut pas perdre le sien : retire-le depuis un autre compte administrateur.
- {{ui:users.delete.action}} supprime un compte. Tant que le compte possède encore des projets ou des conversations, Sillage dit lesquels à la place, et tu ne peux pas te supprimer toi-même.

## Changer ton profil et ton mot de passe

Ouvre {{ui:settings.title > settings.section.account}}. Change le nom affiché ou le nom d’utilisateur, ou le mot de passe : saisis d’abord l’actuel. Tes autres appareils sont déconnectés quand tu changes de mot de passe ; celui que tu utilises reste connecté. Ton nom affiché et ton nom d’utilisateur sont ce que les autres comptes voient de toi.

## Partager un projet

Un projet est {{ui:project.visibility.private}} (visible pour toi seul) ou {{ui:project.visibility.shared}} (visible par tous les comptes de l’instance). Le partage est tout ou rien : il n’y a pas de liste par personne.

1. Choisis la {{ui:project.settings.visibility}} à la création du projet, ou ouvre plus tard {{ui:project.settings.title > project.section.general}} sur la page du projet.
2. Règle-la sur {{ui:project.visibility.shared}} et enregistre.

Un projet partagé affiche une icône de partage dans la navigation. Les autres comptes le voient alors, avec son board, ses fichiers et ses conversations, et peuvent y démarrer leurs propres sessions. Ils voient ses réglages en lecture seule, avec un avis qui nomme le propriétaire. Chaque compte n’écrit que dans ses propres conversations : celles des autres dans le projet se lisent, mais on ne peut pas y écrire. Le propriétaire reste celui qui change la configuration du projet.

Repasse le projet en {{ui:project.visibility.private}} pour le masquer de nouveau. Pour confier à quelqu’un une seule conversation ou un lien en lecture seule plutôt qu’un projet, voir [export-and-share](export-and-share.md).

## Où vit le travail de chaque compte

Les sessions, les comptes d’agents supplémentaires, les identifiants git et les préférences suivent le compte qui les a créés. Un autre compte, même administrateur, ne peut pas choisir les comptes d’agents supplémentaires de quelqu’un ni se servir de ses identifiants : voir [agent-accounts](agent-accounts.md) et [secrets-and-git](secrets-and-git.md). Les chiffres de consommation, eux, couvrent toute l’instance pour chaque compte : voir [consumption](consumption.md).
