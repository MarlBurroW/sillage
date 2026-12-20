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

Chaque discussion reçoit son propre dossier géré sur l'hôte, où l'agent travaille et écrit des fichiers. Ouvre **Dossiers des discussions** dans la colonne pour les parcourir : chaque discussion en a un, et un dossier reste là après la suppression de sa discussion (**Dossier conservé · discussion supprimée**). Tu peux le supprimer séparément avec **Supprimer ce dossier** quand plus aucune discussion ne l'utilise ; c'est irréversible. Les forks et les continuations par un autre CLI d'une discussion réutilisent son dossier.

Sur Server, ces fichiers vivent sur l'hôte ; sur Desktop, sur ta machine.

## Tenir une mémoire personnelle

Toutes tes discussions partagent une seule mémoire personnelle : des notes où l'agent garde tes préférences et décisions durables. Elle est séparée de la mémoire de chaque projet.

1. Ouvre **Mémoire personnelle** dans la colonne, ou choisis **Mémoire et consignes** dans le menu **Plus** de l'en-tête d'une discussion (sa carte **Mémoire personnelle**, à côté de celles de tes consignes personnelles et globales).
2. Lis et modifie les notes. **Ajouter un souvenir** en crée une : donne-lui un **Nom du fichier de la note** et écris **Ce qu’il faut retenir**.
3. **Modifications récentes** liste les 100 derniers changements, y compris ceux des agents, avec le texte **Avant** et **Après**.

Supprimer une discussion conserve la mémoire et le dossier. Pour savoir comment les agents utilisent la mémoire et les consignes, vois [consignes et mémoire](instructions-and-memory.md).

## Transformer une discussion en projet

Quand une idée a besoin d'un dépôt, d'un board ou de plusieurs sessions, crée un projet depuis la discussion. La discussion elle-même reste privée, même si le nouveau projet est partagé.

1. Dans l'en-tête de la discussion, clique sur **Créer un projet**.
2. Écris **Résumé pour la nouvelle session** : l'idée, les décisions et les prochaines étapes à emporter. C'est le seul contenu de la conversation qui passe.
3. Si tu veux, coche des fichiers du dossier de la discussion sous **Fichiers à copier (facultatif)** ; tape au moins deux caractères pour chercher dans les sous-dossiers. Ils sont copiés ; les originaux restent.
4. Renseigne le nom, le dossier parent et la visibilité du nouveau projet, comme quand tu crées un projet (vois [projets](projects.md)).
5. Pour lancer l'agent tout de suite, coche **Démarrer l’agent après la création du projet** et modifie **Première demande dans le projet** ; sinon la session est préparée et attend ton message.

Tu arrives dans une nouvelle session du nouveau projet, avec le résumé comme contexte transmis. La discussion liste les sessions créées depuis elle sous **Sessions de projet créées depuis cette discussion**. La nouvelle session utilise le même agent que la discussion.

> [!NOTE]
> Une discussion ne peut pas être déplacée dans un projet existant, seulement servir à en créer un nouveau. Une session démarrée dans un projet peut, elle, être déplacée vers un autre projet (vois [changer d'agent](switch-agents.md)).

Un agent dans une discussion peut aussi lister, lire et infléchir des sessions de projet, en démarrer une, et créer un projet avec un résumé, grâce à ses outils Sillage. Il n'atteint que ce que ton compte peut ouvrir. Vois les [outils des agents](agent-tools.md).
