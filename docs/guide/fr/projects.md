---
source: 9cf2f059b76e
title: Créer et gérer des projets
nav: Projets
summary: Un projet est un dossier de travail avec ses conversations, son board, ses fichiers et ses réglages ; crée-le depuis un dossier, un clone ou un exemple, puis partage-le, lie d’autres dossiers ou supprime-le.
who: Les réglages d’un projet, son propriétaire. Les membres d’un projet partagé (Server) y travaillent et lisent ses réglages. Chacun crée ses propres projets.
editions: [desktop, server]
where: ["{{ui:shell.rail.add}} > {{ui:projects.create.title}} | /projects/new", "{{ui:project.settings.title > project.section.general}} | /p/:project?section=general", "{{ui:project.settings.title > project.section.agents}} | /p/:project?section=agents"]
keywords: [espace de travail, dépôt, cloner, github, exemple, partager, visibilité, dossiers, supprimer, retirer, logo, image, checkpoints]
features: [project-spaces, project-folders, cross-projects]
related: [interface-tour, users-and-permissions, files-editor-git, worktrees, board, instructions-and-memory, secrets-and-git]
---

Un projet relie un dossier de l’hôte à tout ce que Sillage garde autour : conversations, board, tâches planifiées, fichiers, worktrees, consignes, mémoire et réglages. Les agents travaillent dans ce dossier. Chaque projet a son espace dans le rail, et sa colonne liste ses vues et ses sessions.

## Créer un projet

1. Clique sur {{ui:shell.rail.add}} (le plus sous les marques de projets du rail), puis sur {{ui:projects.create.title}}. Dans la palette, la commande s’appelle {{ui:shell.projects.add}}.
2. Choisis d’où vient le dossier :
   - {{ui:projects.create.mode.new}} crée un dossier vide.
   - {{ui:projects.create.mode.existing}} pointe vers un dossier déjà présent sur l’hôte.
   - {{ui:projects.create.mode.clone}} récupère un dépôt distant, puis crée le projet dessus.
   - {{ui:projects.create.mode.sample}} écrit un petit dépôt avec des tests qui échouent exprès, pour essayer un agent sans risque.
3. Réponds à la seule question posée (un nom, un dossier ou un dépôt), puis clique sur le bouton du champ ({{ui:projects.create.submit}} pour un dossier). Sillage ouvre la première conversation du projet. Sur téléphone, le formulaire est sur une page, avec le bouton en bas ; après un clonage, {{ui:clone.done.open}} t’y emmène.

Pour choisir un dossier ailleurs que là où Sillage le propose, clique sur le chemin affiché, ou sur {{ui:start.new.browse}} pour un dossier existant. Dans l’application Desktop, c’est le sélecteur de dossiers du système qui s’ouvre. Dans un navigateur, y compris à distance sur Desktop, tu parcours les dossiers de la machine hôte, ou tu saisis un chemin. Si tu annules, rien ne change.

### Nouveau dossier

Donne le {{ui:start.new.name}}. Dessous, le chemin final s’écrit au fur et à mesure : le {{ui:projects.create.parentDir}}, que Sillage retient pour le projet suivant, puis le {{ui:projects.create.directory}}, qui suit le nom tant que tu ne le modifies pas. La première fois, Sillage propose `projects` dans ton dossier personnel ; un dossier des projets qui n’existe pas encore est créé avec le projet. Si un dossier non vide porte déjà ce nom, Sillage le dit et propose de l’ajouter tel quel, ou d’ouvrir le projet qu’il est déjà.

> [!WARNING]
> Si le dossier des projets est lui-même un projet, ou porte le nom du nouveau dossier, Sillage prévient que le dossier serait imbriqué dedans ({{ui:projects.create.nested.useExisting}} enregistre le dossier tel quel).

### Dossier existant

Tape le début du {{ui:projects.create.workspacePath}} : les dossiers qui correspondent s’affichent sous le champ. <kbd>↓</kbd> entre dans la liste, <kbd>→</kbd> ouvre un dossier, <kbd>←</kbd> remonte, <kbd>Entrée</kbd> choisit ; un double-clic ouvre aussi un dossier. La liste repère les dépôts Git et les dossiers qui sont déjà un projet. Rien n’est créé ni modifié dans le dossier.

### Cloner un dépôt

Colle l’adresse du dépôt, ou choisis-en un dans ton compte GitHub quand un accès Git à GitHub est enregistré. Sillage propose le nom et le dossier à partir de l’adresse. L’avancement du clonage s’affiche dans le champ, puis la première conversation s’ouvre d’elle-même. Les dépôts privés demandent un accès Git enregistré : vois [secrets et accès Git](secrets-and-git.md).

### Autres choix

Ils tiennent sous le champ (sous le formulaire, sur téléphone) :

- **Dossiers liés** : rattache d’autres dossiers dès le départ (voir plus bas).
- {{ui:project.settings.visibility}} (Server seulement) : {{ui:project.visibility.private}} ou {{ui:project.visibility.shared}}.
- {{ui:instructions.mode}} (sauf pour le projet d’essai) : où vivent les consignes du projet. Vois [consignes et mémoire](instructions-and-memory.md).

## Garder des projets dans le rail

Le rail montre les projets que tu y gardes. {{ui:shell.rail.add}} liste les autres sous {{ui:shell.rail.picker.others}} : ouvre-en un, ou garde-le dans le rail. {{ui:shell.switcher.manage}} liste tous les projets que tu peux ouvrir, les tiens et les partagés. Pour sortir un projet du rail, fais un clic droit sur sa marque (sur un écran tactile, garde le doigt posé dessus), ou passe par le menu `…` de sa colonne, et choisis {{ui:shell.rail.remove}}. Fais glisser les marques pour les réordonner. Cela ne change que ton rail, jamais le projet.

## Réglages du projet

Ouvre {{ui:project.settings.title}} depuis la marque du projet dans sa colonne, ou depuis la vue {{ui:shell.project.settingsLine}}. La page a une section par sujet : {{ui:project.section.general}}, {{ui:project.section.agents}}, {{ui:project.section.instructions}}, {{ui:project.section.memory}}, {{ui:project.section.skills}}, {{ui:project.section.mcp}} et {{ui:project.section.browsers}}. Pour un dépôt Git, les [worktrees](worktrees.md) ont leur propre page sur ordinateur et une section ici sur téléphone. Si `origin` pointe vers GitHub, {{ui:project.section.pullRequests}} permet de régler le [suivi des PR](pull-requests.md). L’adresse `/p/:project?section=<nom>` ouvre directement une section.

Le propriétaire les voit toutes et les modifie. Un membre d’un projet partagé les lit sans rien changer, et ne voit pas {{ui:project.section.agents}} ; {{ui:project.section.general}} affiche le nom du propriétaire et le dossier.

### Général

1. Ouvre {{ui:project.section.general}}.
2. Modifie le {{ui:project.settings.name}}, le {{ui:project.settings.workspacePath}} ou la {{ui:project.settings.visibility}}.
3. Clique sur {{ui:project.settings.save}}, ou sur {{ui:project.settings.cancel}} pour abandonner les modifications.

Si des conversations existent, un changement de chemin est signalé : elles reprennent dans le nouveau dossier, tandis qu’un agent en cours garde l’ancien jusqu’à son prochain démarrage.

L’interrupteur {{ui:project.settings.checkpoints}} s’applique tout de suite. Vois [fichiers, éditeur et Git](files-editor-git.md#checkpoints-autour-de-chaque-tour).

### Image

Sous {{ui:project.image.title}}, clique sur {{ui:project.image.choose}} (PNG, JPEG, GIF, WebP ou SVG), puis plus tard sur {{ui:project.image.replace}} ou {{ui:project.image.remove}}. L’image repère le projet dans le rail. Sans image, les agents sont invités à trouver un logo dans le dépôt ou à dessiner un substitut ; il est remplacé dès que le projet a une vraie image.

### Dossiers hors du dépôt

{{ui:project.folders.title}} liste des dossiers en plus, comme une expérience à côté du dépôt.

1. Dans {{ui:project.section.general}}, clique sur le champ {{ui:project.folders.title}}. Sur un téléphone, touche ensuite {{ui:project.folders.add}}.
2. Choisis un dossier de l’hôte.
3. Pour en retirer un, clique sur le bouton de déliaison à côté de son chemin.

Les dossiers liés apparaissent dans le panneau Fichiers de chaque session du projet, sur tous tes appareils, et le sélecteur de dossier les range sous {{ui:panel.folder.attached}}. Le dossier de travail de l’agent ne change pas. Un agent qui travaille pour le propriétaire du projet peut aussi lier un dossier qu’il a créé. Les membres voient la liste sans pouvoir la modifier.

## Partager un projet

Sur Server, un projet est {{ui:project.visibility.private}} (visible par toi seul) ou {{ui:project.visibility.shared}} (visible par tous les comptes). Change-le sous {{ui:project.section.general}}. Desktop n’a qu’un compte et pas ce choix.

Les membres d’un projet partagé lancent des conversations et utilisent le board, les actions, les terminaux, les fichiers, les worktrees et les tâches planifiées. Ils lisent les réglages, consignes, mémoire, skills et serveurs MCP du projet sans les modifier. Un administrateur n’a aucun droit de plus dans un projet qui n’est pas le sien. Vois [utilisateurs et permissions](users-and-permissions.md).

## Laisser un projet agir sur tes autres projets

Par défaut, les sessions d’un projet restent dedans. Pour qu’elles puissent chercher dans l’historique de tes autres projets, lire et modifier des cartes, lancer des actions et y démarrer des sessions :

1. Ouvre {{ui:project.settings.title > project.section.agents}}.
2. Dans {{ui:agentTools.project.title}}, sous {{ui:agentTools.group.scope}}, active {{ui:project.settings.crossProjects}}.

Seul le propriétaire le peut. Le réglage joue aussi dans les sessions déjà en cours. Chaque session agit avec les droits de son propre compte, et les interrupteurs d’outils de chaque projet continuent de s’y appliquer. Réglage coupé, un agent interrogé sur un autre projet t’indique que le réglage existe.

## Supprimer un projet

1. Ouvre {{ui:project.section.general}}.
2. En bas, clique sur {{ui:project.settings.remove}} et confirme.

La suppression arrête les sessions et les terminaux du projet et efface de Sillage ses conversations, son board, ses pièces jointes, ses skills de projet et ses réglages. Le dossier sur disque n’est pas touché. Seul le propriétaire peut retirer un projet, projet d’essai compris.
