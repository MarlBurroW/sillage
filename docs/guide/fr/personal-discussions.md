---
source: 9761c22599f3
title: Utiliser les discussions hors projet
nav: Discussions personnelles
summary: Parle à un agent sans choisir de projet, garde ses fichiers et ta mémoire personnelle, et transforme une idée en projet quand elle est mûre.
who: Chaque compte a ses propres discussions, dossiers et mémoire personnelle ; personne d'autre ne les voit. Créer un projet depuis une discussion suit la règle habituelle : tu possèdes le projet que tu crées.
editions: [desktop, server]
where: ["{{ui:discussions.title}} | /discussions/new", "{{ui:discussions.memory}} | /discussions/memory", "{{ui:discussions.files}} | /discussions/files"]
keywords: [personnel, assistant, sans projet, brouillon, idée, brainstorming, mémoire, notes, dossier, créer un projet, continuer dans un projet]
features: []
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

Quand une idée a besoin d'un dépôt, d'un board ou de plusieurs sessions, crée un projet depuis la discussion. La discussion elle-même reste privée, même si le nouveau projet est partagé.

1. Dans l'en-tête de la discussion, clique sur {{ui:discussions.project.create}}.
2. Écris {{ui:discussions.project.brief}} : l'idée, les décisions et les prochaines étapes à emporter. C'est le seul contenu de la conversation qui passe.
3. Si tu veux, coche des fichiers du dossier de la discussion sous {{ui:discussions.project.files}} ; tape au moins deux caractères pour chercher dans les sous-dossiers. Ils sont copiés ; les originaux restent.
4. Renseigne le nom, le dossier parent et la visibilité du nouveau projet, comme quand tu crées un projet (vois [projets](projects.md)).
5. Pour lancer l'agent tout de suite, coche {{ui:discussions.project.start}} et modifie {{ui:discussions.project.prompt}} ; sinon la session est préparée et attend ton message.

Tu arrives dans une nouvelle session du nouveau projet, avec le résumé comme contexte transmis. La discussion liste les sessions créées depuis elle sous {{ui:discussions.project.linked}}. La nouvelle session utilise le même agent que la discussion.

> [!NOTE]
> Une discussion ne peut pas être déplacée dans un projet existant, seulement servir à en créer un nouveau. Une session démarrée dans un projet peut, elle, être déplacée vers un autre projet (vois [changer d'agent](switch-agents.md)).

Un agent dans une discussion peut aussi lister, lire et infléchir des sessions de projet, en démarrer une, et créer un projet avec un résumé, grâce à ses outils Sillage. Il n'atteint que ce que ton compte peut ouvrir. Vois les [outils des agents](agent-tools.md).
