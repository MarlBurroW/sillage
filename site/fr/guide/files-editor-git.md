# Parcourir les fichiers, éditer le code et relire les changements Git

> Le panneau à côté d’une conversation réunit l’explorateur de fichiers, un éditeur qui suit ce que les agents écrivent, l’historique et la relecture Git, et des checkpoints pour voir et annuler ce que chaque tour a changé.

- Où : **Le panneau › Fichiers**
- Où : **Le panneau › Git**
- Où : **Le panneau › Historique**
- Où : **Réglages du projet › Général › Points de reprise par tour** (adresse dans Sillage `/p/:project?section=general`)
- Qui : Toute personne qui peut ouvrir le projet, y compris les membres d’un projet partagé. Les checkpoints sont activés ou coupés par le propriétaire du projet, et seul le propriétaire de la conversation en annule un.
- Éditions : Desktop et Server

Le panneau s’ouvre à côté de la conversation, avec le bouton du panneau dans l’en-tête de la conversation ; les vues de projet comme le board l’ont aussi. Dans une conversation, il travaille dans le dossier propre à la session, worktree compris ; depuis une vue de projet, dans le dossier du projet. Les onglets de cette page sont **Fichiers**, **Git** et **Historique**.

![L’onglet Fichiers : l’explorateur à gauche, un fichier ouvert dans l’éditeur, les fichiers modifiés marqués](https://usesillage.dev/screenshots/panel-files-light.webp)

Le panneau peut se placer à côté du fil ou par-dessus (**Remettre à côté de la page**, **Passer par-dessus la page**), prendre tout l’écran (**Plein écran**) et se redimensionner en tirant sur son bord : un double clic sur ce bord passe de la largeur normale à la grande, et la largeur choisie vaut pour tous les onglets.

## Trouver et gérer les fichiers

L’onglet **Fichiers** montre l’explorateur (**Explorateur**) à côté de l’éditeur. **Masquer l'arborescence** et **Afficher l'arborescence** le replient.

- **Chercher un nom** : tape dans **Chercher un fichier...**. Le bouton **Chercher dans le contenu des fichiers** cherche à l’intérieur des fichiers et liste les **Lignes trouvées** ; ouvrir un résultat saute à la ligne.
- **Ouvrir par le nom** : <kbd>Ctrl</kbd> + <kbd>P</kbd> (<kbd>⌘</kbd> + <kbd>P</kbd> sur macOS) ouvre **Ouvrir un fichier** ; tape au moins deux caractères.
- **Agir sur une entrée** : le menu d’un fichier ou d’un dossier propose **Nouveau fichier**, **Nouveau dossier**, **Téléverser des fichiers ici...**, **Renommer**, **Dupliquer**, **Couper**, **Copier**, **Coller**, **Télécharger** (un dossier en **Télécharger en .zip**), **Copier le chemin** et **Supprimer**. Tu peux aussi glisser des entrées d’un dossier à l’autre.
- **Sélectionner plusieurs entrées** : choisis **Sélectionner** pour agir sur plusieurs à la fois : **Référencer les fichiers dans le prompt**, **Copier les chemins relatifs** ou suppression.
- **Citer dans un message** : **Référencer dans le prompt** ajoute le fichier au composeur.

> [!WARNING]
> La suppression va droit sur le disque, sans corbeille. Seul Git peut ramener un fichier, et seulement s’il était suivi.

Les liens symboliques qui restent dans le dossier de travail s’ouvrent normalement ; un lien qui mène en dehors ne s’ouvre pas. Les très gros dossiers n’affichent que leurs premières entrées : cherche un nom pour trouver les autres.

### Changer de dossier

Le nom du dossier, en tête de **Fichiers** (sous le titre, sur téléphone), ouvre un sélecteur. **Dossier de la session** (ou **Dossier du projet** depuis une vue de projet) est le choix par défaut. Il liste aussi les **Dossiers du projet** (vois [projets](projects.md#dossiers-hors-du-depot)) et **Ouverts récemment**, et **Ouvrir un dossier…** parcourt l’hôte. Cela change ce que Fichiers affiche, pas le dossier de travail de l’agent. Quand un admin désactive **Fichiers hors des projets** dans **Réglages** › **Fichiers**, seuls les dossiers du projet restent : **Ouvrir un dossier…** et **Ouverts récemment** disparaissent.

### Retrouver un fichier sur ton ordinateur

Dans l’application Desktop, fais un clic droit sur un fichier dans l’arborescence ou ouvre **Plus** pour le fichier affiché. Choisis **Afficher dans l’Explorateur** sous Windows ou **Afficher dans le Finder** sous macOS pour le sélectionner. Sous Linux, **Ouvrir le dossier parent** ouvre son dossier. Un binaire sans aperçu propose la même action et le téléchargement. Enregistre tes modifications pour les retrouver dans une autre application.

Pour un dossier, l’action l’ouvre directement. Le menu en haut de **Fichiers** suit le dossier affiché. Les réglages du projet, les dossiers liés, la liste des worktrees et le menu de l’onglet du terminal ouvrent chacun leur propre emplacement. Depuis une recherche ou les changements Git, tu peux aussi retrouver le fichier sur disque. Son contenu peut différer de la version affichée par Git.

## Éditer un fichier

Clique sur un fichier pour l’ouvrir dans un onglet de l’éditeur. **Fichiers ouverts** liste les onglets ouverts ; **Fermer les autres** et **Fermer tout** font le ménage.

- **Enregistre** avec **Enregistrer** ou <kbd>Ctrl</kbd> + <kbd>S</kbd>. Un point sur l’onglet marque les changements non enregistrés.
- **Cherche et remplace** avec **Rechercher dans le fichier** ; **Retour à la ligne automatique** replie les longues lignes ; **Aller à la ligne** t’y mène. Tout est dans le menu **Plus**, en bas de l’éditeur sur ordinateur, où la position ouvre aussi **Aller à la ligne**.
- Les fichiers Markdown et SVG basculent entre **Rendu** et **Source**. Les images, PDF, sons, vidéos et modèles 3D s’ouvrent dans une visionneuse.
- Pour agrandir une image, y compris un SVG, clique ou appuie sur son aperçu. Zoome avec la molette ou en écartant deux doigts, puis fais glisser l’image pour te déplacer. Sur ordinateur, **1:1** affiche la taille réelle.
- Un fichier qui n’est pas du texte UTF-8 s’ouvre en lecture seule, pour que ses caractères ne soient pas altérés.

### Il suit l’agent

Tant qu’un fichier est affiché, l’éditeur le relit quand il change sur le disque : tu vois ce que l’agent écrit pendant un tour. L’explorateur se rafraîchit à la fin d’un tour.

Si tu as des modifications non enregistrées et que le fichier change sur le disque, l’éditeur garde ton brouillon et te demande :

1. Clique sur **Comparer** pour voir ton brouillon face à la version du disque (en vert ce qui n’existe que dans ton brouillon, en rouge ce qui n’existe que sur le disque). **Garder** ou **Rétablir** chaque bloc.
2. Ou clique sur **Utiliser la version du disque** pour abandonner ton brouillon, ou sur **Remplacer par mon brouillon** pour remplacer la version du disque.

Les brouillons restent sur l’appareil tant qu’ils ne sont pas enregistrés, et un bouton liste ceux des onglets fermés. **Abandonner les modifications** recharge le fichier depuis le disque. Quand tu renommes ou déplaces un fichier ou un dossier dans l’explorateur, les onglets ouverts et les brouillons suivent le nouveau chemin.

## Relire et utiliser Git

L’onglet **Git** travaille sur le dépôt du dossier courant. Si le dossier n’est pas un dépôt, il propose **Initialiser un dépôt**.

Sur ordinateur, il range le dépôt en quatre onglets : **Changements**, **Graphe**, **Branches** et **Stashs**. L’en-tête montre la branche, ce qu’elle suit et le nombre de commits à pousser ou à tirer. Ses boutons **Fetch**, **Pull**, **Push** (ou **Publier la branche** pour une nouvelle branche) et le menu **Autres actions git** (pull avec merge ou rebase, stash, force push avec lease) parlent au dépôt distant avec les identifiants décrits dans [secrets et accès Git](secrets-and-git.md).

![L’onglet Git : changements, branches et stashes à côté du graphe des commits et d’un diff](https://usesillage.dev/screenshots/panel-git-light.webp)

### Valider des changements

1. Sous **Changements**, relis les fichiers : sur ordinateur, leurs lignes se suivent sous la liste (à côté d’elle dans un panneau large) et un clic sur un fichier y mène ; sur téléphone, un appui ouvre son diff. **Mettre dans le commit** choisit un fichier, et la liste sépare alors **Dans le commit** de **Hors du commit** ; **Retirer du commit** l’en retire. **Abandonner les changements** jette les changements d’un fichier, après confirmation.
2. Écris le **Message du commit**, puis clique sur le bouton à côté. Il commite les fichiers choisis, ou tous quand tu n’en as choisi aucun. <kbd>Ctrl</kbd> + <kbd>Entrée</kbd> valide aussi.
3. **Amender le dernier commit**, dans **Autres actions git**, réécrit le dernier commit à la place.

Pendant un merge, un rebase, un cherry-pick ou un revert, un bandeau liste les fichiers en conflit. Corrige-les, marque chacun avec **Marquer comme résolu**, puis **Continuer** ou **Abandonner**.

### Branches et stashes

**Branches** liste les branches locales et distantes. Le menu d’une branche permet de basculer dessus, de la fusionner dans la branche courante, de copier son nom ou de la supprimer ; **Nouvelle branche** en crée une. Une branche utilisée par un worktree est marquée **dans un worktree**. **Stashs** met le travail non validé de côté : mets-le en stash, puis applique-le, retire-le (pop) ou abandonne-le.

### Lire l’historique

**Graphe** (**Historique** sur téléphone) dessine les branches et les merges, pour **Branche courante** ou **Toutes les branches**. Cherche avec **Rechercher un commit…** : les commits qui ne correspondent pas s’estompent. Clique sur un commit pour lire ses changements fichier par fichier. Le menu d’un commit permet de créer une branche à partir de lui, de l’annuler par un nouveau commit, ou de remettre la branche à son niveau (**Soft**, **Mixed** ou **Hard**, ce dernier jetant définitivement le travail non validé).

### Ce que l’agent a écrit

L’onglet **Historique** (conversations seulement) liste, tour par tour, les fichiers que cet agent a modifiés et les modifications elles-mêmes, d’après le journal de la conversation et non d’après le dépôt. Il répond à « qu’a fait l’agent », là où **Git** répond à « quel est l’état maintenant ».

### Montrer des lignes de code à l’agent

Pour poser une question ou commenter des lignes précises, cite-les dans ton message au lieu de les recopier :

- Dans un diff (changements d’un tour, changements de **Git**, un commit), clique sur un numéro de ligne, puis sur un autre pour étendre la plage, et choisis **Citer dans le message**.
- Dans l’éditeur, sélectionne les lignes et utilise **Citer la sélection dans le message** en bas.

Chaque citation attend au-dessus du composeur avec un champ pour un commentaire facultatif : plusieurs citations commentées forment une revue envoyée en un seul message. Le message porte chaque référence (`src/app.ts:42-60`) avec les lignes telles que tu les as vues, puis ton commentaire.

## Relire un changement étape par étape

Pour une revue guidée, un second agent lit un changement et le range en étapes, la plus importante d’abord : tu commences par ce qui compte, pas par le premier fichier de la liste. Elle marche pour un tour ou pour un worktree entier, avec chacun des six CLI, dans les conversations de projet d’un dépôt Git. Pour le travail d’un collègue, voir [Relire les pull requests GitHub](review-pull-requests.md).

1. Clique sur **Revue guidée** sur la ligne du tour dans le fil, ou sur **Lancer une revue guidée** dans l’en-tête de la conversation. Pour un worktree, le changement est tout ce que sa branche ajoute à la branche par défaut, fichiers non commités compris.
2. Choisis qui lit : CLI, modèle et compte. La revue consomme le quota de ce compte, donc Sillage n’en lance jamais une de lui-même.
3. Le guide s’ouvre dans l’onglet **Git** quand il est prêt, et tu reçois une notification si tu as quitté la conversation.

Chaque étape dit ce qu’elle fait et cite les lignes qui la portent. L’œil marque une étape « **À regarder de près** ». Le code vient toujours de Git, pas de l’agent, et les fichiers que l’agent a oubliés sont listés dans une dernière étape. **Voir tout le diff du fichier** déplie le reste d’un fichier, et **Marquer comme lu** ouvre l’étape suivante.

Clique sur une ligne pour écrire une remarque. Les remarques attendent sur cet appareil jusqu’à ce que tu les envoies, toutes en un message, à la conversation que tu relis.

Le lecteur est une nouvelle session, qui n’a pas écrit le changement. Sillage refuse ses modifications, et toute commande pour laquelle son CLI demande une permission. Avec Claude Code, cela vaut quoi qu’autorisent déjà tes réglages ou ceux du dépôt, et Codex lit dans son bac à sable en lecture seule. Avec les autres CLI, une règle que tu as ajoutée pour toujours autoriser une commande peut encore la laisser passer. Il est archivé une fois le guide publié ; **Ouvrir la session du lecteur** t’y emmène. Si la branche avance, le guide le signale et propose **Refaire la revue**.

> [!NOTE]
> Seul le propriétaire de la conversation lance une revue, marque les étapes et envoie les remarques. Les autres membres du projet peuvent lire le guide.

## Checkpoints autour de chaque tour

Dans un dépôt Git, Sillage capture le workspace avant et après chaque tour de l’agent, dans des références Git cachées : ta branche, ton index et tes commits ne sont pas touchés. Chaque tour qui a changé des fichiers reçoit une ligne sous lui dans le fil, « N fichiers changés par ce tour », avec les lignes ajoutées et retirées ; son info-bulle indique **Voir ce que ce tour a changé dans le dépôt**. Un dossier qui n’est pas un dépôt Git n’a pas de checkpoints.

### Les activer ou les couper

Ouvre **Réglages du projet › Général** et utilise l’interrupteur **Points de reprise par tour**. Il vaut pour tout le projet et seul son propriétaire peut le changer. Il existe pour les dépôts si gros que la capture ralentit l’envoi d’un message. Les checkpoints sont activés par défaut.

### Inspecter un tour

Clique sur la ligne du tour pour ouvrir **Changements du tour** dans l’onglet **Git** : chaque fichier avec son diff, tiré des instantanés, donc les tours suivants ne le modifient pas. Les fichiers apportés par un pull, un merge ou un rebase pendant le tour sont masqués et comptés à part. **Retour au dépôt** ramène au dépôt.

### Annuler un tour

1. Clique sur **Revenir à l'état d'avant ce tour** sur la ligne du tour, ou dans la vue du diff.
2. Lis la confirmation. Les fichiers reviennent à leur état d’avant le tour, tout comme ce qui a changé dans le workspace depuis. Les commits faits pendant le tour restent, et leurs fichiers reviennent en modifications non commitées. L’état actuel est sauvegardé d’abord. L’agent n’est pas prévenu que ses fichiers ont été rétablis.
3. Coche si tu veux **Brancher aussi la conversation avant ce tour** : la conversation repart d’un agent qui n’a jamais vu ces changements, avec le message du tour de retour dans le composeur.
4. Clique sur **Revenir en arrière**.

**Annuler le retour**, sur la même ligne, remet le workspace comme il était juste avant le retour en arrière.

> [!NOTE]
> Seul le propriétaire de la conversation peut revenir en arrière, pas un autre membre qui la lit. Les fichiers ignorés et les fichiers non suivis de plus de 5 Mio ne sont ni capturés ni supprimés par un retour en arrière.
