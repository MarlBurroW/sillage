---
source: b6b568672512
title: S’orienter dans l’interface
nav: L’interface
summary: Le rail, la colonne, la conversation, le panneau et la palette, nommés un par un, pour donner et suivre des indications (toi ou un agent).
editions: [desktop, server]
where: ["{{ui:tour.step.rail.title}}", "{{ui:tour.step.column.title}}", "{{ui:tour.step.panel.title}}", "{{ui:tour.step.palette.title}}"]
keywords: [disposition, navigation, barre latérale, menu, raccourcis, clavier, téléphone, mobile, recherche, plan, où est, barre d’outils, épingler, personnaliser, masquer des boutons, supervision]
features: [command-palette, onboarding, custom-rail, phone-navigation]
related: [getting-started, conversations, composer-and-status-line, projects, find-your-work, activity-and-notifications, files-editor-git, appearance-and-preferences]
---

La navigation de Sillage a deux niveaux. Le **rail**, une bande étroite à gauche, choisit un espace. La **colonne** à côté liste ce que contient cet espace. La page elle-même, le plus souvent une conversation, occupe le reste, avec un **panneau** facultatif à sa droite. Cette page nomme chaque partie, comme le fait l’agent de la discussion de bienvenue quand il t’en montre une.

## Le rail

Chaque entrée du rail fait une seule chose : elle choisit un espace. Survole une entrée pour voir son nom et son état. De haut en bas :

| Entrée | Ce qu’elle ouvre |
| --- | --- |
| Le logo | {{ui:start.home}} : une nouvelle conversation, dans le projet que tu choisis ou sans projet. |
| {{ui:shell.search}} | La palette de commandes (voir plus bas). |
| {{ui:shell.overview.heading}} | Toutes les sessions en cours ou qui t’attendent, tous projets confondus. Une pastille chiffrée compte ce qui attend une réponse. Sur un écran large, la page à côté devient le mur des sessions ([session-wall](session-wall.md)). |
| {{ui:notifications.page.title}} | Les messages de Sillage et de tes automatisations, lus ou non. |
| {{ui:discussions.title}} | Les conversations tenues hors de tout projet. |
| {{ui:pulls.title}} | Les pull requests GitHub qui attendent ta revue, dans tous les dépôts : [review-pull-requests](review-pull-requests.md). Une pastille chiffrée les compte. |
| Tes projets | Une pastille par projet. Clic droit sur une pastille pour {{ui:shell.project.settings}} et {{ui:shell.rail.remove}}. Glisse les pastilles pour les réordonner, ou choisis {{ui:shell.topics.up}} et {{ui:shell.topics.down}} dans le même menu. |
| {{ui:shell.rail.add}} | Choisir les projets que garde le rail, ou en créer un ({{ui:projects.create.title}}). Un projet ouvert ainsi sans être gardé reste dans le rail jusqu’à ce que tu choisisses un autre espace. |
| {{ui:toolbar.more}} | Les entrées que tu gardes hors de vue (tableau ci-dessous). Un point signale du nouveau dedans, comme la radio qui joue ou un benchmark qui attend, et l’entrée est marquée comme courante quand une de ses pages est ouverte. |
| {{ui:settings.title}} | Tous les réglages (voir plus bas). Un point signale une mise à jour disponible. |
| Ton initiale | Sur Server, le menu du compte : {{ui:settings.section.account}}, {{ui:shortcuts.title}} et {{ui:shell.logout}}. Desktop n’a pas de compte dont se déconnecter. |

Par défaut, {{ui:toolbar.more}} contient ces entrées :

| Entrée | Ce qu’elle ouvre |
| --- | --- |
| {{ui:benchmark.title}} | Les comparaisons de modèles : [benchmarks](benchmarks.md). |
| {{ui:schedule.title}} | Tes automatisations personnelles et celles de tous les projets dans une seule liste : [scheduled-tasks](scheduled-tasks.md#trouver-une-automatisation). Une pastille signale une exécution en cours, ou un script de vérification qui attend ton approbation. |
| {{ui:radio.title}} | Un interrupteur pour le lecteur radio, pas un espace. |
| {{ui:supervision.title}} | Une seule page en pleine largeur, avec un onglet pour {{ui:consumption.title}}, un pour {{ui:resources.title}} et un pour {{ui:services.title}} : [consumption](consumption.md) et [services-and-resources](services-and-resources.md). |
| {{ui:settings.appearance.title}} | Un panneau avec les principaux réglages d’apparence, pas un espace : [appearance-and-preferences](appearance-and-preferences.md#depuis-le-rail). Choisi dans {{ui:toolbar.more}}, il s’ouvre à côté du menu. |

Ces cinq entrées, {{ui:discussions.title}} et {{ui:pulls.title}} peuvent rester visibles ou être rangées ([plus bas](#choisir-ce-qui-reste-visible)). Gardées visibles, {{ui:discussions.title}}, {{ui:pulls.title}}, {{ui:benchmark.title}} et {{ui:schedule.title}} se placent sous {{ui:notifications.page.title}} ; {{ui:radio.title}}, {{ui:supervision.title}} et {{ui:settings.appearance.title}} au-dessus de {{ui:toolbar.more}}.

Sur un écran large, appuyer sur l’espace où tu es déjà replie sa colonne ; appuie encore pour la rouvrir. Le raccourci est <kbd>Ctrl</kbd> <kbd>B</kbd> (<kbd>⌘</kbd> <kbd>B</kbd> sur Mac). On peut aussi élargir ou rétrécir la colonne en la faisant glisser.

## La colonne

La colonne liste ce que contient l’espace choisi. {{ui:supervision.title}}, {{ui:benchmark.title}} et {{ui:settings.title}} n’en ont pas : ils prennent toute la largeur.

- **{{ui:shell.overview.heading}}** : ce qui t’attend, ce qui tourne, ce qui a changé sans que tu le voies, et tes sessions favorites. À côté d’une page large, choisir une ligne ouvre cette session par-dessus le mur ([session-wall](session-wall.md)). Les questions et les décisions en attente se traitent ici : voir [activity-and-notifications](activity-and-notifications.md).
- **{{ui:notifications.page.title}}** : qui t’envoie des messages, Sillage puis tes tâches, sessions et profils de navigateur. La page liste leurs messages, avec des boutons pour tout marquer comme lu, supprimer les messages lus et ouvrir les réglages de notifications.
- **{{ui:discussions.title}}** : les conversations personnelles, sous deux pages : {{ui:project.section.memory}} et {{ui:discussions.files.short}}.
- **{{ui:pulls.title}}** : celles à relire, les tiennes et toutes celles ouvertes, groupées par projet ([review-pull-requests](review-pull-requests.md)).
- **{{ui:benchmark.title}}** : tes comparaisons de modèles ([benchmarks](benchmarks.md)).
- **{{ui:schedule.title}}** : tes automatisations personnelles, puis celles de tous les projets, sous leur projet ([scheduled-tasks](scheduled-tasks.md#trouver-une-automatisation)).
- **Un projet** : son nom et son dossier en haut, un menu d’actions du projet, puis la **barre des vues**, puis les sessions.

### La barre des vues d’un projet

Une rangée d’icônes sous le nom du projet. Chacune a une infobulle, et la plupart affichent un nombre.

| Vue | Ce qu’elle ouvre |
| --- | --- |
| {{ui:shell.project.board}} | Les cartes du projet : [board](board.md). Le chiffre compte les cartes ouvertes, en ambre quand certaines attendent une relecture. |
| {{ui:shell.project.worktrees}} | Apparaît dès que le projet a des worktrees en plus : [worktrees](worktrees.md). |
| {{ui:pulls.title}} | Apparaît quand l’origine du projet est sur GitHub : [review-pull-requests](review-pull-requests.md). Le chiffre compte celles qui attendent ta revue. |
| {{ui:schedule.sidebar.heading}} | Les tâches planifiées et les automatisations du projet : [scheduled-tasks](scheduled-tasks.md). |
| {{ui:shell.project.settingsLine}} | Les réglages du projet. Les membres les voient en lecture seule. |

### La liste des sessions

Clique sur {{ui:draft.title}} juste sous la barre des vues pour démarrer une conversation dans le projet. Dans {{ui:discussions.title}}, le bouton {{ui:discussions.new}} occupe la même place au-dessus de la liste.

À côté du titre {{ui:shell.project.sessions}}, tu trouveras les boutons {{ui:shell.sessions.filter}} et {{ui:shell.topics.new}}. La liste regroupe les conversations par [topic](topics.md) si tu en utilises. Les sessions archivées sont dans une section repliée en dessous, titrée par leur nombre. L’aspect d’une ligne est un réglage ([appearance-and-preferences](appearance-and-preferences.md)).

## La conversation

Une conversation a trois parties.

**L’en-tête** porte le titre et, à droite, une barre d’outils. Les boutons proposés dépendent de la conversation. Par défaut, ceux-ci restent visibles :

- {{ui:conversation.search}} et {{ui:conversation.aside.open}} ([conversations](conversations.md#poser-une-question-en-aparte)).
- Dans une conversation de projet, {{ui:conversation.card.link}} (ou, une fois une carte liée, un bouton qui l’affiche ou la masque dans le panneau), et {{ui:actions.launcher.label}} pour les actions du projet ([terminals-and-actions](terminals-and-actions.md)).
- {{ui:discussions.project.create}} dans une conversation personnelle.
- {{ui:concentration.enter}}, qui ne garde que la conversation à l’écran ([appearance-and-preferences](appearance-and-preferences.md)).

{{ui:toolbar.more}}, le bouton `…` qui les suit, contient le reste : {{ui:conversation.meta.details}}, {{ui:conversation.usage.title}}, les consignes du projet (ou {{ui:discussions.context}} dans une conversation personnelle), {{ui:conversation.compact.action}}, {{ui:toolbar.tool.turns}} pour retrouver un de tes messages et y aller, {{ui:export.title}} (réservé au propriétaire de la conversation), {{ui:conversation.handoff.menu}} pour la passer à un autre agent ([switch-agents](switch-agents.md)), et {{ui:conversation.move.title}} là où le déplacement est permis. Dans le coin tout à droite, {{ui:conversation.panel.open}} ou {{ui:conversation.panel.close}} ne bouge jamais.

**Le fil** montre les messages, les appels d’outils et ce que l’agent a modifié. Les tours plus anciens se chargent tout seuls quand tu remontes. {{ui:conversation.scroll.bottom}} ramène à la fin, avec un point quand du nouveau est arrivé entre-temps ; dans une conversation assez large, les flèches au-dessus vont d’un de tes messages à l’autre.

**Le composeur** est en bas : écris ton message, et utilise les contrôles autour pour le modèle et l’effort, les permissions et les autres réglages de la conversation. Voir [composer-and-status-line](composer-and-status-line.md). Dans une nouvelle conversation, il est au milieu de la page, avec les agents au-dessus et les comptes dessous ; il rejoint sa place au premier message.

## Choisir ce qui reste visible

Le rail et la barre d’outils de la conversation ont chacun un menu {{ui:toolbar.more}}, et tu choisis lesquels de leurs boutons restent visibles. Ce choix appartient à ton compte : il te suit sur tous tes appareils.

- Dans {{ui:toolbar.more}}, survole une ligne et clique sur son épingle pour faire passer ce bouton dans la barre. Sur un écran tactile, l’épingle est affichée sur chaque ligne.
- Fais un clic droit sur un bouton visible pour {{ui:toolbar.unpin}} ou {{ui:toolbar.customize}}. Les écrans tactiles n’ont pas de clic droit : passe par l’épingle ou par {{ui:toolbar.customize}}.
- {{ui:toolbar.customize}}, à la fin de {{ui:toolbar.more}}, ouvre {{ui:toolbar.settings.title.conversation}} ou {{ui:toolbar.settings.title.rail}} : un interrupteur par bouton le garde visible ou non ; fais glisser les poignées pour changer l’ordre. {{ui:statusBar.settings.reset}} ramène les choix par défaut. Les changements s’appliquent tout de suite.

Certains boutons ne bougent jamais : dans le rail, {{ui:shell.search}}, {{ui:shell.overview.heading}}, {{ui:notifications.page.title}}, tes projets, {{ui:settings.title}} et, sur Server, ton compte ; dans une conversation, le bouton du panneau. Un bouton que la conversation ne propose pas reste caché où que tu le ranges, comme la carte dans une discussion personnelle.

Un bouton qui a un état continue de le montrer depuis le menu : {{ui:actions.launcher.label}} avec une action en cours ou en attente de relecture met un point sur {{ui:toolbar.more}}. Dans une conversation étroite, comme sur un téléphone, les boutons visibles qui ne tiennent pas passent en tête de {{ui:toolbar.more}} au lieu de défiler. La palette de commandes liste les actions de la conversation, où que soit leur bouton.

## Le panneau

Le panneau se tient à côté de la conversation. Il s’ouvre et se ferme avec le bouton du panneau dans l’en-tête ou <kbd>Ctrl</kbd> <kbd>.</kbd>. Ses onglets sont alignés sur une bande étroite à son bord gauche :

| Onglet | Affiché | Contenu |
| --- | --- | --- |
| {{ui:panel.tab.files}} | Toujours | Les fichiers du projet et l’éditeur : [files-editor-git](files-editor-git.md). |
| {{ui:panel.tab.git}} | Toujours | Diff, commits, branches. |
| {{ui:panel.tab.history}} | Dans une conversation | Ce que l’agent a modifié, tour par tour. |
| {{ui:panel.tab.terminals}} | Dans un projet | Les terminaux : [terminals-and-actions](terminals-and-actions.md). |
| {{ui:panel.tab.actions}} | Dans un projet | Les actions du projet. |
| {{ui:panel.tab.preview}} | Dans un projet ou une conversation, tant qu’un de ses serveurs de dev écoute (toujours sur Desktop) | [previews](previews.md). |
| {{ui:panel.tab.card}} | Quand la conversation a une carte | La carte, à côté du fil. |
| {{ui:panel.tab.agents}} | Dans une conversation | Les sous-agents et le travail en arrière-plan. |
| {{ui:panel.tab.browser}} | Là où les agents peuvent utiliser un navigateur | [browsers](browsers.md). |
| {{ui:panel.tab.mcp}} | Dans une conversation | Les serveurs MCP reçus par la session : [mcp-servers](mcp-servers.md). |

Les conversations personnelles n’ont pas de projet : elles n’ont donc pas les onglets propres aux projets.

## La palette de commandes

{{ui:shell.search}} dans le rail, ou <kbd>Ctrl</kbd> <kbd>K</kbd> (<kbd>⌘</kbd> <kbd>K</kbd> sur Mac) depuis n’importe où, ouvre une recherche sur les projets, les conversations et leurs messages, les fichiers, cartes, automatisations, skills, serveurs MCP, réglages et commandes, classés et regroupés par projet. Tape pour filtrer, <kbd>↑</kbd> et <kbd>↓</kbd> pour te déplacer, <kbd>Entrée</kbd> pour ouvrir, <kbd>Échap</kbd> pour fermer. Dans un projet, la palette commence dans ce projet ; appuie de nouveau sur le raccourci pour chercher partout. Voir [find-your-work](find-your-work.md).

Appuie sur <kbd>?</kbd> hors d’un champ de texte pour la liste des raccourcis clavier ({{ui:shortcuts.title}}).

## Les réglages

{{ui:settings.title}} est une page à part avec la liste des sections à gauche (une liste dans laquelle on entre, sur téléphone), regroupées sous {{ui:settings.group.personal}}, {{ui:settings.group.agents}}, {{ui:settings.group.workspace}} et {{ui:settings.group.administration}}, plus un champ de recherche. Les administrateurs voient plus de sections que les autres comptes, et certaines dépendent de l’édition : Desktop n’a pas de section {{ui:settings.section.account}}, {{ui:settings.section.notifications}} ni {{ui:settings.section.accounts}}, et seul Desktop a {{ui:settings.section.remoteAccess}}. L’adresse de chaque section est `/settings/<section>`.

{{ui:settings.group.agents}} commence par une page par CLI, listée sous son nom. Chacune a trois onglets : {{ui:cliSettings.tab.general}} pour sa version, {{ui:cliSettings.tab.defaults}} pour ce avec quoi démarrent tes nouvelles conversations avec lui, et {{ui:cliSettings.tab.accounts}} pour ses connexions (pour OpenCode, {{ui:cliSettings.tab.providers}}, avec deux onglets de plus pour les administrateurs). Les autres onglets ajoutent `?section=` à l’adresse, comme `/settings/claude?section=accounts`. Voir [connect-agents](connect-agents.md#trouver-les-reglages-d-un-cli).

Les réglages d’un projet sont à part : ouvre la vue {{ui:shell.project.settingsLine}} du projet, ou {{ui:shell.project.settings}} depuis son menu.

## Sur téléphone

Il n’y a pas de rail : une barre en bas de l’écran contient {{ui:phoneNav.projects}}, {{ui:shell.overview.heading}}, {{ui:notifications.page.title}}, puis les entrées du rail que tu gardes visibles, autant qu’il en tient, comme {{ui:discussions.title}} et {{ui:pulls.title}}. {{ui:toolbar.more}} contient les autres, les réglages et ton compte, et {{ui:phoneNav.edit}} y choisit ce que montre la barre. Le bouton rond à côté démarre une conversation ; garde le doigt dessus pour créer plutôt un projet ou une discussion personnelle.

Ce que liste la colonne est ici une page. {{ui:phoneNav.projects}} montre un projet à la fois : les pastilles en haut passent de l’un à l’autre, ses vues sont dessous, puis ses sessions. Ce que tu ouvres prend tout l’écran, sans la barre, et la flèche en haut à gauche ramène à la liste. Le panneau recouvre la conversation au lieu de se tenir à côté.

- **Les fenêtres** montent du bas de l’écran. Tire-en une vers le bas pour la fermer ; si tu y as écrit quelque chose, elle demande d’abord. Le panneau se glisse vers la droite.
- **Retour** (le bouton ou le geste d’Android, le balayage depuis le bord sur iPhone) ferme ce qui est au-dessus, une fenêtre, le panneau, une image ou un menu, et te laisse sur la page. S’il n’y a rien au-dessus, il ramène à la liste.
- **Garde le doigt posé** sur une session, un topic, un projet, une carte, un fichier ou un onglet de terminal pour ouvrir son menu. Sans le lever, déplace-le pour emporter une session, une carte ou la pastille d’un projet. Posé sur une icône, il montre son nom et n’appuie sur rien.
- **Touche la barre** en haut d’une page, ou l’onglet déjà ouvert, pour remonter en haut.
- **Les notifications** arrivent une par une sous la barre. Balaie-en une vers le haut ou le côté pour l’écarter.
- **Une image** s’ouvre en plein écran : pince ou touche deux fois pour zoomer, tire-la vers le bas pour la fermer.

Sillage s’ouvre sur le dernier écran où tu étais, même sans réseau, avec ce que cet appareil en a gardé. {{ui:signal.offline}} s’affiche tant que le serveur ne répond pas. Te déconnecter efface ce que l’appareil a gardé.

## Te faire montrer une partie

Dans la discussion de bienvenue, demande à l’agent où se trouve quelque chose : il peut montrer le rail, la colonne, le composeur, le panneau ou la palette, qui ressort alors avec une courte légende. Sur un téléphone, la barre du bas tient lieu de rail et la liste des sessions de colonne ; depuis une page ouverte de là, il montre la flèche qui y ramène. {{ui:settings.title > settings.section.about > about.tour.welcome}} ouvre une nouvelle discussion de bienvenue ; rien de ce que tu as réglé n’est défait. Voir [getting-started](getting-started.md).
