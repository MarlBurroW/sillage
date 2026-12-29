---
source: 2651e96e744e
title: Utiliser les discussions hors projet
nav: Discussions personnelles
summary: Parle à un agent sans choisir de projet, garde ses fichiers et ta mémoire personnelle, et transforme une idée en projet quand elle est mûre.
who: Chaque compte a ses propres discussions, dossiers et mémoire personnelle ; personne d'autre ne les voit. Créer un projet depuis une discussion suit la règle habituelle : tu possèdes le projet que tu crées.
editions: [desktop, server]
where: ["{{ui:discussions.title}} | /discussions/new", "{{ui:discussions.memory}} | /discussions/memory", "{{ui:discussions.files}} | /discussions/files"]
keywords: [personnel, assistant, sans projet, brouillon, idée, brainstorming, mémoire, notes, dossier, créer un projet, continuer dans un projet]
features: [personal-discussions]
related: [conversations, projects, instructions-and-memory, switch-agents, export-and-share]
---

Une discussion est une conversation qui n'appartient à aucun projet. Utilise-la pour explorer une idée, poser une question ou travailler à travers tes projets avant de savoir où le travail vivra. Tout le reste fonctionne comme dans une conversation : agent, modèle, permissions, file d'attente, pièces jointes (vois les [conversations](conversations.md)). Server et Desktop se comportent de la même façon.

## Démarrer une discussion

1. Clique sur {{ui:discussions.title}} dans le rail (son indication dit {{ui:shell.rail.discussionsHint}}).
2. Clique sur {{ui:discussions.new}} au-dessus de la liste des discussions.
3. Choisis l'agent et le compte, puis écris ton premier message, comme dans toute nouvelle conversation.

L'en-tête affiche {{ui:discussions.personal}}. Une discussion n'a ni dossier de projet à choisir, ni worktree, ni carte du board, ni topic : ces notions appartiennent aux projets. La liste contient tes discussions, les archivées étant repliées en bas.

## Où vivent ses fichiers

Chaque discussion reçoit son propre dossier géré sur l'hôte, où l'agent travaille et écrit des fichiers. Ouvre {{ui:discussions.files.short}} en haut de la colonne pour les parcourir : chaque dossier porte le nom de sa discussion, et reste là après la suppression de celle-ci. Cliquer sur un dossier ouvre ses fichiers sur leur propre page. Tu peux le supprimer séparément avec {{ui:discussions.files.delete}} quand plus aucune discussion ne l'utilise ; c'est irréversible. Les forks et les continuations par un autre CLI d'une discussion réutilisent son dossier.

Sur Server, ces fichiers vivent sur l'hôte ; sur Desktop, sur ta machine.

## Tenir une mémoire personnelle

Toutes tes discussions partagent une seule mémoire personnelle : des notes où l'agent garde tes préférences et décisions durables. Elle est séparée de la mémoire de chaque projet.

1. Ouvre {{ui:project.section.memory}} en haut de la colonne, ou choisis {{ui:discussions.context}} dans le menu {{ui:toolbar.more}} de l'en-tête d'une discussion (sa carte {{ui:discussions.memory}}, à côté de celles de tes consignes personnelles et globales).
2. Lis et modifie les notes. {{ui:discussions.memory.add}} en crée une : donne-lui un {{ui:memory.add.name}} et écris {{ui:discussions.memory.content}}.
3. {{ui:discussions.memory.history}} liste les 100 derniers changements, y compris ceux des agents, avec le texte {{ui:discussions.memory.before}} et {{ui:discussions.memory.after}}.

Supprimer une discussion conserve la mémoire et le dossier. Pour savoir comment les agents utilisent la mémoire et les consignes, vois [consignes et mémoire](instructions-and-memory.md).

## Transformer une discussion en projet

Demande à l’agent « Crée un projet Studio à partir de cette discussion » ou « Transfère cette conversation dans le projet Studio ». Tu gardes le même fil, son titre, son historique, ses pièces jointes et son lien. Si l’agent travaille, le déplacement attend la fin du tour et des tâches en arrière-plan. Au prochain message, l’agent utilise le dossier, les consignes et les outils du projet. Il reçoit une sélection des échanges et peut relire tout le fil.

- **Nouveau projet.** Clique sur {{ui:discussions.project.create}} dans l’en-tête et indique le nom et le dossier du [projet](projects.md). Sous {{ui:discussions.project.files}}, coche les fichiers à copier. Tape au moins deux caractères pour chercher dans les sous-dossiers. Pour poursuivre automatiquement, coche {{ui:discussions.project.start}} et adapte {{ui:discussions.project.prompt}}.
- **Projet existant.** Choisis {{ui:discussions.project.move}} dans la barre d’actions ou dans {{ui:toolbar.more}}, sélectionne la destination et clique sur {{ui:conversation.move.action}}. Les fichiers restent dans le dossier d’origine. Les autres sessions du projet restent distinctes.

Le dossier d’origine reste accessible dans {{ui:discussions.files}}. Ta mémoire personnelle reste séparée. Dans un projet partagé, les membres peuvent lire **tout l’historique et les pièces jointes**, y compris les informations sensibles que tu as pu écrire plus tôt.

### Garder la discussion d’origine privée

À la création du projet, coche {{ui:discussions.project.separate}} et remplis {{ui:discussions.project.brief}}. Seuls le résumé, les fichiers choisis et la première demande éventuelle passent dans la nouvelle session. Tu la retrouves sous {{ui:discussions.project.linked}} dans la discussion d’origine.

Les [outils de l’agent](agent-tools.md) sont `continue_in_project` pour un nouveau projet (mode `move` par défaut, ou `brief` pour une session séparée) et `move_session` pour un projet existant.
