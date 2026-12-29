---
source: 3db99682100f
title: Parcourir les fichiers, éditer le code et relire les changements Git
nav: Fichiers, éditeur et Git
summary: Le panneau à côté d’une conversation réunit l’explorateur de fichiers, un éditeur qui suit ce que les agents écrivent, l’historique et la relecture Git, et des checkpoints pour voir et annuler ce que chaque tour a changé.
who: Toute personne qui peut ouvrir le projet, y compris les membres d’un projet partagé. Les checkpoints sont activés ou coupés par le propriétaire du projet, et seul le propriétaire de la conversation en annule un.
editions: [desktop, server]
where: ["{{ui:tour.step.panel.title > panel.tab.files}}", "{{ui:tour.step.panel.title > panel.tab.git}}", "{{ui:tour.step.panel.title > panel.tab.history}}", "{{ui:project.settings.title > project.section.general > project.settings.checkpoints}} | /p/:project?section=general"]
keywords: [explorateur, éditeur, diff, commit, branche, stash, push, pull, historique, annuler, revenir en arrière, ouverture rapide, téléverser, télécharger, lien symbolique, revue de code, revue guidée]
features: [file-explorer, editor, git, checkpoints, guided-review]
related: [conversations, worktrees, projects, terminals-and-actions, secrets-and-git]
---

Le panneau s’ouvre à côté de la conversation, avec le bouton du panneau dans l’en-tête de la conversation ; les vues de projet comme le board l’ont aussi. Dans une conversation, il travaille dans le dossier propre à la session, worktree compris ; depuis une vue de projet, dans le dossier du projet. Les onglets de cette page sont {{ui:panel.tab.files}}, {{ui:panel.tab.git}} et {{ui:panel.tab.history}}.

![L’onglet Fichiers : l’explorateur à gauche, un fichier ouvert dans l’éditeur, les fichiers modifiés marqués](screenshot:panel-files)

Le panneau peut se placer à côté du fil ou par-dessus ({{ui:panel.dock}}, {{ui:panel.expand}}), prendre tout l’écran ({{ui:panel.fullscreen.enter}}) et se redimensionner en tirant sur son bord : un double clic sur ce bord passe de la largeur normale à la grande, et la largeur choisie vaut pour tous les onglets.

## Trouver et gérer les fichiers

L’onglet {{ui:panel.tab.files}} montre l’explorateur ({{ui:filetree.title}}) à côté de l’éditeur. {{ui:panel.tree.hide}} et {{ui:panel.tree.show}} le replient.

- **Chercher un nom** : tape dans {{ui:filetree.search.placeholder}}. Le bouton {{ui:filetree.content.toggle}} cherche à l’intérieur des fichiers et liste les {{ui:filetree.content.results}} ; ouvrir un résultat saute à la ligne.
- **Ouvrir par le nom** : <kbd>Ctrl</kbd> + <kbd>P</kbd> (<kbd>⌘</kbd> + <kbd>P</kbd> sur macOS) ouvre {{ui:editor.quickOpen.title}} ; tape au moins deux caractères.
- **Agir sur une entrée** : le menu d’un fichier ou d’un dossier propose {{ui:filetree.entry.newFile}}, {{ui:filetree.entry.newFolder}}, {{ui:filetree.entry.upload}}, {{ui:filetree.entry.rename}}, {{ui:filetree.entry.duplicate}}, {{ui:filetree.entry.cut}}, {{ui:filetree.entry.copy}}, {{ui:filetree.entry.paste}}, {{ui:filetree.entry.download}} (un dossier en {{ui:filetree.entry.downloadZip}}), {{ui:filetree.entry.copyPath}} et {{ui:filetree.entry.delete}}. Tu peux aussi glisser des entrées d’un dossier à l’autre.
- **Sélectionner plusieurs entrées** : choisis {{ui:filetree.entry.select}} pour agir sur plusieurs à la fois : {{ui:filetree.selection.reference}}, {{ui:filetree.selection.copyPaths}} ou suppression.
- **Citer dans un message** : {{ui:filetree.entry.reference}} ajoute le fichier au composeur.

> [!WARNING]
> La suppression va droit sur le disque, sans corbeille. Seul Git peut ramener un fichier, et seulement s’il était suivi.

Les liens symboliques qui restent dans le dossier de travail s’ouvrent normalement ; un lien qui mène en dehors ne s’ouvre pas. Les très gros dossiers n’affichent que leurs premières entrées : cherche un nom pour trouver les autres.

### Changer de dossier

Le nom du dossier, en tête de {{ui:panel.tab.files}} (sous le titre, sur téléphone), ouvre un sélecteur. {{ui:panel.folder.session}} (ou {{ui:panel.folder.project}} depuis une vue de projet) est le choix par défaut. Il liste aussi les {{ui:panel.folder.attached}} (vois [projets](projects.md#dossiers-hors-du-depot)) et {{ui:panel.folder.recent}}, et {{ui:panel.folder.open}} parcourt l’hôte. Cela change ce que Fichiers affiche, pas le dossier de travail de l’agent. Quand un admin désactive {{ui:files.outside.title}} dans {{ui:settings.title}} › {{ui:settings.section.files}}, seuls les dossiers du projet restent : {{ui:panel.folder.open}} et {{ui:panel.folder.recent}} disparaissent.

### Retrouver un fichier sur ton ordinateur

Dans l’application Desktop, fais un clic droit sur un fichier dans l’arborescence ou ouvre {{ui:toolbar.more}} pour le fichier affiché. Choisis {{ui:native.revealExplorer}} sous Windows ou {{ui:openWith.revealFinder}} sous macOS pour le sélectionner. Sous Linux, {{ui:native.parent}} ouvre son dossier. Un binaire sans aperçu propose la même action et le téléchargement. Enregistre tes modifications pour les retrouver dans une autre application.

Pour un dossier, l’action l’ouvre directement. Le menu en haut de {{ui:panel.tab.files}} suit le dossier affiché. Les réglages du projet, les dossiers liés, la liste des worktrees et le menu de l’onglet du terminal ouvrent chacun leur propre emplacement. Depuis une recherche ou les changements Git, tu peux aussi retrouver le fichier sur disque. Son contenu peut différer de la version affichée par Git.

## Éditer un fichier

Clique sur un fichier pour l’ouvrir dans un onglet de l’éditeur. {{ui:editor.tabs.open}} liste les onglets ouverts ; {{ui:editor.tabs.closeOthers}} et {{ui:editor.tabs.closeAll}} font le ménage.

- **Enregistre** avec {{ui:editor.save}} ou <kbd>Ctrl</kbd> + <kbd>S</kbd>. Un point sur l’onglet marque les changements non enregistrés.
- **Cherche et remplace** avec {{ui:editor.find}} ; {{ui:editor.wrap}} replie les longues lignes ; {{ui:editor.goToLine}} t’y mène. Tout est dans le menu {{ui:toolbar.more}}, en bas de l’éditeur sur ordinateur, où la position ouvre aussi {{ui:editor.goToLine}}.
- Les fichiers Markdown et SVG basculent entre {{ui:editor.view.preview}} et {{ui:editor.view.source}}. Les images, PDF, sons, vidéos et modèles 3D s’ouvrent dans une visionneuse.
- Pour agrandir une image, y compris un SVG, clique ou appuie sur son aperçu. Zoome avec la molette ou en écartant deux doigts, puis fais glisser l’image pour te déplacer. Sur ordinateur, **1:1** affiche la taille réelle.
- Un fichier qui n’est pas du texte UTF-8 s’ouvre en lecture seule, pour que ses caractères ne soient pas altérés.

### Il suit l’agent

Tant qu’un fichier est affiché, l’éditeur le relit quand il change sur le disque : tu vois ce que l’agent écrit pendant un tour. L’explorateur se rafraîchit à la fin d’un tour.

Si tu as des modifications non enregistrées et que le fichier change sur le disque, l’éditeur garde ton brouillon et te demande :

1. Clique sur {{ui:editor.conflict.compare}} pour voir ton brouillon face à la version du disque (en vert ce qui n’existe que dans ton brouillon, en rouge ce qui n’existe que sur le disque). {{ui:editor.compare.keep}} ou {{ui:editor.compare.restore}} chaque bloc.
2. Ou clique sur {{ui:editor.conflict.reload}} pour abandonner ton brouillon, ou sur {{ui:editor.conflict.overwrite}} pour remplacer la version du disque.

Les brouillons restent sur l’appareil tant qu’ils ne sont pas enregistrés, et un bouton liste ceux des onglets fermés. {{ui:editor.discard}} recharge le fichier depuis le disque. Quand tu renommes ou déplaces un fichier ou un dossier dans l’explorateur, les onglets ouverts et les brouillons suivent le nouveau chemin.

## Relire et utiliser Git

L’onglet {{ui:panel.tab.git}} travaille sur le dépôt du dossier courant. Si le dossier n’est pas un dépôt, il propose {{ui:git.init.action}}.

Sur ordinateur, il range le dépôt en quatre onglets : {{ui:git.changes.title}}, {{ui:git.graph.title}}, {{ui:git.branches.title}} et {{ui:git.stash.title}}. L’en-tête montre la branche, ce qu’elle suit et le nombre de commits à pousser ou à tirer. Ses boutons {{ui:git.action.fetch}}, {{ui:git.action.pull}}, {{ui:git.action.push}} (ou {{ui:git.action.publish}} pour une nouvelle branche) et le menu {{ui:git.action.more}} (pull avec merge ou rebase, stash, force push avec lease) parlent au dépôt distant avec les identifiants décrits dans [secrets et accès Git](secrets-and-git.md).

![L’onglet Git : changements, branches et stashes à côté du graphe des commits et d’un diff](screenshot:panel-git)

### Valider des changements

1. Sous {{ui:git.changes.title}}, relis les fichiers : sur ordinateur, leurs lignes se suivent sous la liste (à côté d’elle dans un panneau large) et un clic sur un fichier y mène ; sur téléphone, un appui ouvre son diff. {{ui:git.changes.putIn}} choisit un fichier, et la liste sépare alors {{ui:git.changes.in}} de {{ui:git.changes.out}} ; {{ui:git.changes.takeOut}} l’en retire. {{ui:git.changes.discard}} jette les changements d’un fichier, après confirmation.
2. Écris le {{ui:git.commit.message}}, puis clique sur le bouton à côté. Il commite les fichiers choisis, ou tous quand tu n’en as choisi aucun. <kbd>Ctrl</kbd> + <kbd>Entrée</kbd> valide aussi.
3. {{ui:git.commit.amend}}, dans {{ui:git.action.more}}, réécrit le dernier commit à la place.

Pendant un merge, un rebase, un cherry-pick ou un revert, un bandeau liste les fichiers en conflit. Corrige-les, marque chacun avec {{ui:git.changes.resolve}}, puis {{ui:git.operation.continue}} ou {{ui:git.operation.abort}}.

### Branches et stashes

{{ui:git.branches.title}} liste les branches locales et distantes. Le menu d’une branche permet de basculer dessus, de la fusionner dans la branche courante, de copier son nom ou de la supprimer ; {{ui:git.action.newBranch}} en crée une. Une branche utilisée par un worktree est marquée {{ui:git.branches.inWorktree}}. {{ui:git.stash.title}} met le travail non validé de côté : mets-le en stash, puis applique-le, retire-le (pop) ou abandonne-le.

### Lire l’historique

{{ui:git.graph.title}} ({{ui:panel.tab.history}} sur téléphone) dessine les branches et les merges, pour {{ui:git.graph.current}} ou {{ui:git.graph.all}}. Cherche avec {{ui:git.graph.search}} : les commits qui ne correspondent pas s’estompent. Clique sur un commit pour lire ses changements fichier par fichier. Le menu d’un commit permet de créer une branche à partir de lui, de l’annuler par un nouveau commit, ou de remettre la branche à son niveau ({{ui:git.commits.reset.soft}}, {{ui:git.commits.reset.mixed}} ou {{ui:git.commits.reset.hard}}, ce dernier jetant définitivement le travail non validé).

### Ce que l’agent a écrit

L’onglet {{ui:panel.tab.history}} (conversations seulement) liste, tour par tour, les fichiers que cet agent a modifiés et les modifications elles-mêmes, d’après le journal de la conversation et non d’après le dépôt. Il répond à « qu’a fait l’agent », là où {{ui:panel.tab.git}} répond à « quel est l’état maintenant ».

### Montrer des lignes de code à l’agent

Pour poser une question ou commenter des lignes précises, cite-les dans ton message au lieu de les recopier :

- Dans un diff (changements d’un tour, changements de {{ui:panel.tab.git}}, un commit), clique sur un numéro de ligne, puis sur un autre pour étendre la plage, et choisis {{ui:citations.cite}}.
- Dans l’éditeur, sélectionne les lignes et utilise {{ui:citations.citeSelection}} en bas.

Chaque citation attend au-dessus du composeur avec un champ pour un commentaire facultatif : plusieurs citations commentées forment une revue envoyée en un seul message. Le message porte chaque référence (`src/app.ts:42-60`) avec les lignes telles que tu les as vues, puis ton commentaire.

## Relire un changement étape par étape

Pour une revue guidée, un second agent lit un changement et le range en étapes, la plus importante d’abord : tu commences par ce qui compte, pas par le premier fichier de la liste. Elle marche pour un tour ou pour un worktree entier, avec chacun des six CLI, dans les conversations de projet d’un dépôt Git. Pour le travail d’un collègue, voir [Relire les pull requests GitHub](review-pull-requests.md).

1. Clique sur {{ui:review.title}} sur la ligne du tour dans le fil, ou sur {{ui:review.launch.action}} dans l’en-tête de la conversation. Pour un worktree, le changement est tout ce que sa branche ajoute à la branche par défaut, fichiers non commités compris.
2. Choisis qui lit : CLI, modèle et compte. La revue consomme le quota de ce compte, donc Sillage n’en lance jamais une de lui-même.
3. Le guide s’ouvre dans l’onglet {{ui:panel.tab.git}} quand il est prêt, et tu reçois une notification si tu as quitté la conversation.

Chaque étape dit ce qu’elle fait et cite les lignes qui la portent. L’œil marque une étape « {{ui:review.attention}} ». Le code vient toujours de Git, pas de l’agent, et les fichiers que l’agent a oubliés sont listés dans une dernière étape. {{ui:review.file.whole}} déplie le reste d’un fichier, et {{ui:review.read.mark}} ouvre l’étape suivante.

Clique sur une ligne pour écrire une remarque. Les remarques attendent sur cet appareil jusqu’à ce que tu les envoies, toutes en un message, à la conversation que tu relis.

Le lecteur est une nouvelle session, qui n’a pas écrit le changement. Sillage refuse ses modifications, et toute commande pour laquelle son CLI demande une permission. Avec Claude Code, cela vaut quoi qu’autorisent déjà tes réglages ou ceux du dépôt, et Codex lit dans son bac à sable en lecture seule. Avec les autres CLI, une règle que tu as ajoutée pour toujours autoriser une commande peut encore la laisser passer. Il est archivé une fois le guide publié ; {{ui:review.session.open}} t’y emmène. Si la branche avance, le guide le signale et propose {{ui:review.again}}.

> [!NOTE]
> Seul le propriétaire de la conversation lance une revue, marque les étapes et envoie les remarques. Les autres membres du projet peuvent lire le guide.

## Checkpoints autour de chaque tour

Dans un dépôt Git, Sillage capture le workspace avant et après chaque tour de l’agent, dans des références Git cachées : ta branche, ton index et tes commits ne sont pas touchés. Chaque tour qui a changé des fichiers reçoit une ligne sous lui dans le fil, « N fichiers changés par ce tour », avec les lignes ajoutées et retirées ; son info-bulle indique {{ui:checkpoint.show.title}}. Un dossier qui n’est pas un dépôt Git n’a pas de checkpoints.

### Les activer ou les couper

Ouvre {{ui:project.settings.title > project.section.general}} et utilise l’interrupteur {{ui:project.settings.checkpoints}}. Il vaut pour tout le projet et seul son propriétaire peut le changer. Il existe pour les dépôts si gros que la capture ralentit l’envoi d’un message. Les checkpoints sont activés par défaut.

### Inspecter un tour

Clique sur la ligne du tour pour ouvrir {{ui:checkpoint.view.title}} dans l’onglet {{ui:panel.tab.git}} : chaque fichier avec son diff, tiré des instantanés, donc les tours suivants ne le modifient pas. Les fichiers apportés par un pull, un merge ou un rebase pendant le tour sont masqués et comptés à part. {{ui:checkpoint.view.close}} ramène au dépôt.

### Annuler un tour

1. Clique sur {{ui:checkpoint.restore.action}} sur la ligne du tour, ou dans la vue du diff.
2. Lis la confirmation. Les fichiers reviennent à leur état d’avant le tour, tout comme ce qui a changé dans le workspace depuis. Les commits faits pendant le tour restent, et leurs fichiers reviennent en modifications non commitées. L’état actuel est sauvegardé d’abord. L’agent n’est pas prévenu que ses fichiers ont été rétablis.
3. Coche si tu veux {{ui:checkpoint.restore.fork.label}} : la conversation repart d’un agent qui n’a jamais vu ces changements, avec le message du tour de retour dans le composeur.
4. Clique sur {{ui:checkpoint.restore.confirm.action}}.

{{ui:checkpoint.undo.action}}, sur la même ligne, remet le workspace comme il était juste avant le retour en arrière.

> [!NOTE]
> Seul le propriétaire de la conversation peut revenir en arrière, pas un autre membre qui la lit. Les fichiers ignorés et les fichiers non suivis de plus de 5 Mio ne sont ni capturés ni supprimés par un retour en arrière.
