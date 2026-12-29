# Utiliser les discussions hors projet

> Parle à un agent sans choisir de projet, garde ses fichiers et ta mémoire personnelle, et transforme une idée en projet quand elle est mûre.

- Où : **Discussions** (adresse dans Sillage `/discussions/new`)
- Où : **Mémoire personnelle** (adresse dans Sillage `/discussions/memory`)
- Où : **Dossiers des discussions** (adresse dans Sillage `/discussions/files`)
- Qui : Chaque compte a ses propres discussions, dossiers et mémoire personnelle ; personne d'autre ne les voit. Créer un projet depuis une discussion suit la règle habituelle : tu possèdes le projet que tu crées.
- Éditions : Desktop et Server

Une discussion est une conversation qui n'appartient à aucun projet. Utilise-la pour explorer une idée, poser une question ou travailler à travers tes projets avant de savoir où le travail vivra. Tout le reste fonctionne comme dans une conversation : agent, modèle, permissions, file d'attente, pièces jointes (vois les [conversations](conversations.md)). Server et Desktop se comportent de la même façon.

## Démarrer une discussion

1. Clique sur **Discussions** dans le rail (son indication dit **Hors projet**).
2. Clique sur **Nouvelle discussion** au-dessus de la liste des discussions.
3. Choisis l'agent et le compte, puis écris ton premier message, comme dans toute nouvelle conversation.

L'en-tête affiche **Discussion personnelle · sans projet**. Une discussion n'a ni dossier de projet à choisir, ni worktree, ni carte du board, ni topic : ces notions appartiennent aux projets. La liste contient tes discussions, les archivées étant repliées en bas.

## Où vivent ses fichiers

Chaque discussion reçoit son propre dossier géré sur l'hôte, où l'agent travaille et écrit des fichiers. Ouvre **Dossiers** en haut de la colonne pour les parcourir : chaque dossier porte le nom de sa discussion, et reste là après la suppression de celle-ci. Cliquer sur un dossier ouvre ses fichiers sur leur propre page. Tu peux le supprimer séparément avec **Supprimer ce dossier** quand plus aucune discussion ne l'utilise ; c'est irréversible. Les forks et les continuations par un autre CLI d'une discussion réutilisent son dossier.

Sur Server, ces fichiers vivent sur l'hôte ; sur Desktop, sur ta machine.

## Tenir une mémoire personnelle

Toutes tes discussions partagent une seule mémoire personnelle : des notes où l'agent garde tes préférences et décisions durables. Elle est séparée de la mémoire de chaque projet.

1. Ouvre **Mémoire** en haut de la colonne, ou choisis **Mémoire et consignes** dans le menu **Plus** de l'en-tête d'une discussion (sa carte **Mémoire personnelle**, à côté de celles de tes consignes personnelles et globales).
2. Lis et modifie les notes. **Ajouter un souvenir** en crée une : donne-lui un **Nom de la note** et écris **Ce qu’il faut retenir**.
3. **Modifications récentes** liste les 100 derniers changements, y compris ceux des agents, avec le texte **Avant** et **Après**.

Supprimer une discussion conserve la mémoire et le dossier. Pour savoir comment les agents utilisent la mémoire et les consignes, vois [consignes et mémoire](instructions-and-memory.md).

## Transformer une discussion en projet

Demande à l’agent « Crée un projet Studio à partir de cette discussion » ou « Transfère cette conversation dans le projet Studio ». Tu gardes le même fil, son titre, son historique, ses pièces jointes et son lien. Si l’agent travaille, le déplacement attend la fin du tour et des tâches en arrière-plan. Au prochain message, l’agent utilise le dossier, les consignes et les outils du projet. Il reçoit une sélection des échanges et peut relire tout le fil.

- **Nouveau projet.** Clique sur **Créer un projet** dans l’en-tête et indique le nom et le dossier du [projet](projects.md). Sous **Fichiers à copier**, coche les fichiers à copier. Tape au moins deux caractères pour chercher dans les sous-dossiers. Pour poursuivre automatiquement, coche **Démarrer l’agent après la création du projet** et adapte **Première demande dans le projet**.
- **Projet existant.** Choisis **Déplacer vers un projet** dans la barre d’actions ou dans **Plus**, sélectionne la destination et clique sur **Déplacer la session**. Les fichiers restent dans le dossier d’origine. Les autres sessions du projet restent distinctes.

Le dossier d’origine reste accessible dans **Dossiers des discussions**. Ta mémoire personnelle reste séparée. Dans un projet partagé, les membres peuvent lire **tout l’historique et les pièces jointes**, y compris les informations sensibles que tu as pu écrire plus tôt.

### Garder la discussion d’origine privée

À la création du projet, coche **Garder cette discussion privée et créer une session avec un résumé** et remplis **Résumé pour la nouvelle session**. Seuls le résumé, les fichiers choisis et la première demande éventuelle passent dans la nouvelle session. Tu la retrouves sous **Sessions de projet créées depuis cette discussion** dans la discussion d’origine.

Les [outils de l’agent](agent-tools.md) sont `continue_in_project` pour un nouveau projet (mode `move` par défaut, ou `brief` pour une session séparée) et `move_session` pour un projet existant.
