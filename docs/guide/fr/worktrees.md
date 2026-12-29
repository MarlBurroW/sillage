---
source: ccf58a49450b
title: Travailler en parallèle avec les worktrees
nav: Worktrees
summary: Donne à chaque conversation son propre dossier et sa propre branche pour que plusieurs agents travaillent sur un même dépôt, vois ce qui reste à fusionner, et nettoie ce qui est livré.
who: Toute personne qui peut ouvrir le projet lance une conversation sur un worktree. Le nettoyage des worktrees revient au propriétaire du projet.
editions: [desktop, server]
where: ["{{ui:draft.title > worktree.select.label}} | /p/:project/c/new", "{{ui:shell.project.worktrees}} | /p/:project/worktrees"]
keywords: [branche, git worktree, parallèle, fusion, fusionné, push, poussé, à pousser, non validé, pull request, nettoyer, supprimer la branche, fichiers restants, intact, manquant, livraison]
features: [worktrees, worktree-delivery, worktree-cleanup]
related: [projects, files-editor-git, board, conversations, terminals-and-actions, find-your-work]
---

Un worktree est une copie du dépôt sur sa propre branche, dans son propre dossier. Une conversation qui y travaille ne gêne pas les autres : plusieurs agents peuvent donc modifier le même projet en même temps. Sillage crée et suit les worktrees, te dit ce que chacun contient encore que la branche par défaut n’a pas, et nettoie ceux qui sont livrés. Les worktrees n’existent que pour les dépôts Git.

## Lancer une conversation sur un worktree

1. Ouvre une nouvelle conversation dans le projet.
2. Sous le champ, dans {{ui:worktree.select.label}}, choisis :
   - {{ui:worktree.root.label}} : tu travailles dans le dossier du projet lui-même, avec les autres sessions qui s’en servent. La branche courante est indiquée.
   - Un worktree existant, marqué {{ui:worktree.label}} (ou {{ui:worktree.dirty}} s’il contient du travail non commité).
   - {{ui:worktree.new}} : saisis un {{ui:worktree.branch.label}} (par exemple `feat/mon-projet`) et, si tu veux, la branche de départ dans {{ui:worktree.branch.from}} (la branche courante par défaut), puis clique sur {{ui:worktree.create.action}}. Une branche existante du même nom est réutilisée telle quelle.
3. Écris ton message et envoie-le.

Un nom de branche n’accepte que des lettres, des chiffres et `. _ - /`. Le panneau, les terminaux et les actions de la conversation travaillent ensuite dans ce dossier.

Depuis le [board](board.md), une carte travaille par défaut dans son propre worktree, et une carte qui en a déjà un le reprend ; sous {{ui:board.launch.place}}, le panneau de lancement propose plutôt {{ui:board.launch.place.root}}.

## Lire l’état d’un worktree

Chaque état a une couleur et une icône, les mêmes partout :

| Icône | État | Signification |
| --- | --- | --- |
| Triangle d’alerte | {{ui:worktrees.state.missing}} | Le dossier a disparu en dehors de Sillage |
| Crayon | {{ui:worktrees.state.dirty}} | Du travail non commité que la branche par défaut n’a pas |
| Branche bleue | {{ui:worktrees.state.unmerged}} | Des commits que la branche par défaut n’a pas encore |
| Carré en pointillés | {{ui:worktrees.state.untouched}} | Rien n’y a jamais été fait |
| Fichier coché | {{ui:worktrees.state.leftovers}} | Branche livrée, mais des fichiers n’ont jamais été commités |
| Nuage avec une flèche | {{ui:worktrees.state.unpushed}} | Fusionné dans la branche par défaut locale, qui n’a pas encore été poussée : peut aussi être nettoyé sans perte |
| Coche | {{ui:worktrees.state.merged}} | Rien que la branche par défaut n’ait pas : peut être nettoyé sans perte |

Tu les vois :

- **Dans la liste des sessions** : une session qui travaille dans un worktree affiche l’icône d’état sur son bouton de détails, à la place de l’icône d’information ; survole-le ou clique dessus pour {{ui:shell.preview.worktree}}, avec la branche et les fichiers. Les préréglages de ligne {{ui:sessionRows.git}} et {{ui:sessionRows.complete}} affichent aussi la branche avec la même icône, les commits en avance et en retard, et la pull request. Vois [retrouver son travail](find-your-work.md#choisir-ce-que-chaque-ligne-montre).
- **Dans l’en-tête de la conversation** : la branche avec son état, écrit en toutes lettres sur un écran large, qui ouvre la vue Worktrees, {{ui:git.changes.title}} avec leur nombre, qui ouvre l’onglet {{ui:panel.tab.git}}, et les boutons de nettoyage pour le propriétaire du projet.
- **Sur les cartes du board**, et dans le mur de sessions.
- **Dans la vue Worktrees**.

### La vue Worktrees

Ouvre {{ui:shell.project.worktrees}} dans la colonne du projet (sur un téléphone, {{ui:project.section.worktrees}} dans les réglages du projet). La page liste tous les arbres que Git connaît pour le projet, y compris ceux créés depuis un shell en dehors de Sillage ({{ui:worktrees.external}}), dans deux onglets :

- {{ui:worktrees.tab.active}} : les arbres encore au travail, y compris les arbres intacts.
- {{ui:worktrees.tab.done}} : les arbres livrés, ceux dont des fichiers restent, et les arbres manquants.

Chaque ligne donne la branche, la dernière session qui y travaille (les autres derrière un compteur), les changements (fichiers à commiter, commits en avance et en retard, un avertissement si la fusion entrerait en conflit avec la base) et l’ancienneté de la dernière activité. Clique sur les changements pour les lire dans le panneau Git, à côté de la liste. Clique sur le nom de la branche pour les détails : nombre de fichiers modifiés et non suivis, dernière modification ou dernier commit, chemin du dossier, chaque session liée et sa carte, la pull request, {{ui:worktrees.copy.branch}} et {{ui:worktrees.copy.path}}.

## Suivre la livraison

Sillage compare le contenu de chaque worktree à la branche par défaut du projet, pas seulement l’historique : les squash merges, les cherry-picks et les copies à la main comptent donc comme livrés. Il vérifie la branche par défaut locale et la copie récupérée de la branche distante. Un arbre créé et jamais modifié affiche {{ui:worktrees.state.untouched}}, pas fusionné.

À savoir aussi :

- {{ui:worktrees.state.unpushed}} n’apparaît que si le travail a été fusionné en local et que `origin` ne l’a pas. L’état passe à {{ui:worktrees.state.merged}} une fois la branche par défaut poussée. Un travail fusionné par une pull request, ou un dépôt sans remote, ne l’affiche jamais.
- Quand le dépôt du projet est lié à GitHub, une pull request affiche son numéro, son état ({{ui:worktrees.pr.open}}, {{ui:worktrees.pr.draft}}, {{ui:worktrees.pr.merged}}, {{ui:worktrees.pr.closed}}) et ses vérifications, et une pull request fusionnée ne fait passer l’arbre à fusionné que si le commit fusionné est la pointe actuelle de la branche. Les nouveaux commits et les fichiers restants restent visibles après une fusion.
- Pour que l’agent réagisse à un contrôle en échec, consulte le [suivi des PR GitHub](pull-requests.md). Clique sur le numéro de la PR dans la barre de conversation pour voir son suivi, le suspendre ou le reprendre.
- La vue Worktrees se rafraîchit en arrière-plan et affiche {{ui:worktrees.board.refreshing}} pendant ce temps.

## Nettoyer ce qui est livré

Seul le propriétaire du projet nettoie les worktrees, ici ou par un agent dans l’une de ses conversations : l’agent d’une conversation d’un membre est refusé, comme le membre.

### Un arbre

1. Clique sur {{ui:worktrees.clean}} sur la ligne dans la vue Worktrees (une icône pour les arbres pas encore terminés), ou sur la barre de la conversation quand l’arbre est fusionné ou introuvable.
2. Lis la confirmation. Elle liste ce qui est perdu pour de bon ({{ui:worktrees.clean.lost}}, comme les commits que la base n’a pas), la branche supprimée, les sessions archivées, les services arrêtés, les terminaux fermés et la carte du tableau déplacée vers Terminé.
3. Clique sur {{ui:worktrees.clean.confirm}}.

### Tout ce qui est fini, d’un coup

1. Dans l’onglet {{ui:worktrees.tab.done}}, clique sur Tout nettoyer, qui affiche le nombre d’arbres et apparaît dès que deux arbres ou plus sont concernés.
2. Décoche les arbres à garder. Choisis ce qui part avec eux : suppression des branches, archivage des sessions qui y ont travaillé, arrêt des services lancés depuis ces arbres.
3. Clique sur le bouton de confirmation, qui indique le nombre d’arbres.

Le nettoyage groupé ignore les arbres où une session travaille ({{ui:worktrees.bulk.busyTitle}}) et réexamine chaque arbre juste avant de le supprimer ; ceux laissés en place sont listés ensuite sous {{ui:worktrees.bulk.leftTitle}}. Les arbres avec des fichiers restants n’en font jamais partie.

### Fusionné, fichiers restants

Quand la branche est fusionnée mais que des fichiers n’ont jamais été commités, l’arbre est {{ui:worktrees.state.leftovers}}.

1. Clique sur {{ui:worktrees.leftovers.review}}.
2. Commite ce qui a sa place dans le projet.
3. Clique sur {{ui:worktrees.leftovers.keep}} pour le reste, quand il s’agit seulement de matériel de test ou de démo. L’arbre compte alors comme fusionné tant que ces fichiers ne changent pas ; toute modification le ramène.

{{ui:worktrees.kept.forget}} annule cette mise de côté.
