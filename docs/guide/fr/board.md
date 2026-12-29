---
source: 4bc7f535b5bc
title: Planifier le travail sur le board du projet
nav: Board
summary: Garde les tâches d’un projet sous forme de cartes en colonnes, relie-les à des issues GitHub, et lance ou rattache des sessions d’agent depuis une carte.
who: Toute personne qui travaille dans le projet (propriétaire ou membre) crée et modifie les cartes et lance des sessions depuis elles. Relier un dépôt GitHub et autoriser les agents à créer des tags, le propriétaire du projet.
editions: [desktop, server]
where: ["{{ui:shell.project.views > shell.project.board}} | /p/:project/board", "{{ui:tour.step.panel.title > panel.tab.card}}"]
keywords: [kanban, tickets, tâches, tableau, issues, github, étiquettes, relations, bloquants, lancer, worktree, à faire, relecture]
features: [board, board-launch, card-relations, card-sessions]
related: [topics, worktrees, coordinate-sessions, webhooks-and-issues, secrets-and-git, agent-tools]
---

Le board est la liste du travail d’un projet. Chaque tâche est une carte, avec un numéro, une
description, des notes, des pièces jointes et les sessions qui ont travaillé dessus. Les cartes
sont rangées en colonnes : tu les fais glisser de l’une à l’autre, ou tu laisses un agent les
déplacer. Ouvre-le depuis la barre des vues du projet, sous {{ui:shell.project.board}}.

## Les colonnes

Une carte est toujours dans l’une de cinq colonnes : {{ui:board.column.todo}},
{{ui:board.column.inProgress}}, {{ui:board.column.review}}, {{ui:board.column.done}} et
{{ui:board.column.abandoned}}. {{ui:board.column.abandoned}} n’apparaît que si elle contient des
cartes. {{ui:board.lane.fold}}, en haut d’une colonne, n’en laisse qu’une bande avec son nom et son
nombre de cartes ; clique sur la bande pour la rouvrir. Les colonnes que tu replies le restent dans ce
projet, pour toi seulement, et {{ui:board.column.abandoned}} commence repliée. Une colonne repliée
reçoit quand même une carte que tu y déposes, et s’ouvre d’elle-même quand une recherche y trouve
quelque chose. Sur un téléphone, le board montre une colonne à la fois, avec des onglets.

Déplace une carte en la faisant glisser, ou avec {{ui:board.card.moveTo}} dans son menu (clic droit).
Au clavier, va sur la carte avec les flèches, prends-la avec <kbd>Espace</kbd>, porte-la avec les
flèches et pose-la avec <kbd>Espace</kbd> ; <kbd>Échap</kbd> la remet à sa place. Sur un écran tactile,
garde le doigt posé sur la carte, puis déplace-le. Sur un téléphone, sur l’onglet d’une colonne, la
carte y va, et la colonne s’ouvre si tu attends ; au-dessus des onglets, elle revient à sa place. Tenue
sans bouger, une carte ouvre son menu.

Dans une colonne, {{ui:board.order.label}} choisit
l’ordre : {{ui:board.order.manual}} (celui où tu poses les cartes), {{ui:board.order.recent}} ou
{{ui:board.order.oldest}}. Ce choix n’appartient qu’à toi. Réordonner dans une colonne marche en
ordre manuel ; glisser une carte vers une autre colonne marche dans tous les ordres. Le glisser est
coupé tant qu’une recherche ou un filtre est actif. Les filtres s’effacent quand tu quittes le board,
l’ordre reste.

La recherche trouve les cartes par numéro, titre, description ou tag ; `#18` trouve la carte 18 et, sur
un board relié à GitHub, l’issue 18 aussi.

## Créer et modifier une carte

1. Clique sur {{ui:board.create.title}} dans l’en-tête du board, ou sur le plus en haut d’une
   colonne pour en ajouter une directement dedans.
2. Donne-lui un {{ui:board.card.title}}, et si tu veux une {{ui:board.card.description}} et une
   {{ui:board.card.column}}. Sur un board relié à GitHub, {{ui:board.github.create.where}} choisit
   entre une carte locale et une issue.
3. Clique sur {{ui:board.create.submit}}. Les fichiers s’ajoutent une fois la carte créée.

Clique sur une carte pour l’ouvrir dans le panneau, à côté du board, qui reste utilisable : clique sur
une autre carte et elle prend sa place. <kbd>Entrée</kbd> fait de même au clavier, et <kbd>Échap</kbd>
ferme le panneau. La carte a trois onglets :
{{ui:board.card.details}} (description, tags, relations, pièces jointes),
{{ui:board.card.activity}} (notes) et {{ui:board.card.sessions.title}}. {{ui:board.card.copyLink}},
dans son menu {{ui:actions.more}}, donne une adresse qui ouvre le board avec cette carte. Clique sur
{{ui:board.card.edit}} pour changer le titre ou la description, puis sur {{ui:board.card.save}} (ou
<kbd>Ctrl</kbd>+<kbd>Entrée</kbd>). La description est en Markdown. Écris `card:12` pour référencer
une autre carte : la référence devient un lien, et la carte visée la liste sous
{{ui:board.card.referencedBy}}.

Pour citer une carte dans un message, tape `#` dans le composeur et choisis-la par numéro ou par
titre. Le champ l’affiche `#12`, teinté, avec l’aperçu de la carte au survol ; l’agent reçoit
`card:12`. Un `#12` tapé sans le choisir reste du texte, car il désigne en général une pull request.

Les notes de l’onglet {{ui:board.card.activity}} gardent ce que la session suivante ne retrouvera pas
seule : une décision, une contrainte, une impasse. Toi et les agents les ajoutez avec
{{ui:board.card.notes.add}}. Les pièces jointes vont jusqu’à 20 Mo par fichier et les agents peuvent
les lire : dépose les fichiers n’importe où sur la carte, ou colle-les.

Supprimer une carte garde ses conversations. Le propriétaire du projet peut supprimer n’importe quelle
carte ; les autres membres suppriment celles qu’ils ont créées.

> [!NOTE]
> Les cartes n’ont pas de champ de priorité. Dis ce qui passe en premier avec la colonne, l’ordre
> manuel et les tags.

## Les tags

Les tags classent les cartes. Chacun a un nom, une couleur et une description que les agents
lisent pour savoir quand l’appliquer. Une carte en porte huit au plus.

1. Ouvre une carte et clique sur {{ui:board.tags.add}} (ou {{ui:board.tags.edit}}).
2. Choisis un tag, ou tape un nouveau nom et crée-le.

Pour filtrer le board, ouvre {{ui:board.tags.title}} à côté de la recherche et
coche un ou plusieurs tags. {{ui:board.tags.manage}}, dans le même menu, ouvre le catalogue :
renomme un tag, change sa couleur, fusionne-le dans un autre ({{ui:board.tags.mergeInto}}) ou
supprime-le. Le supprimer l’enlève de ses cartes ; les cartes restent.

Les agents taguent les cartes qu’ils créent ou modifient. Dans {{ui:board.tags.manage}}, le
propriétaire du projet peut désactiver {{ui:board.tags.agents}} : les agents ne réutilisent alors que
les tags existants.

## Relier des cartes entre elles

Les relations disent comment deux cartes dépendent l’une de l’autre. Ouvre une carte, va à
{{ui:board.relations.title}} dans {{ui:board.card.details}}, clique sur {{ui:board.relations.add}},
choisis le type, trouve l’autre carte par son numéro ou son titre, puis clique sur
{{ui:board.relations.save}}.

Les types : {{ui:board.relations.blocks}} et {{ui:board.relations.blocked_by}},
{{ui:board.relations.related}}, {{ui:board.relations.duplicates}} et
{{ui:board.relations.duplicated_by}}, {{ui:board.relations.parent}} et {{ui:board.relations.child}},
{{ui:board.relations.replaces}} et {{ui:board.relations.replaced_by}}. Une relation apparaît sur les
deux cartes, chacune avec le sens correspondant. Les relations sont informatives : elles restent dans
Sillage, même pour les cartes issues de GitHub, et elles ne bloquent rien.

## Lier des pull requests GitHub

Quand le dépôt du projet est sur GitHub, une carte a aussi une ligne {{ui:pulls.title}}. {{ui:pulls.card.add}} y rattache une pull request ouverte et montre son état. Voir [Relire les pull requests GitHub](review-pull-requests.md).

## Afficher les issues GitHub d’un dépôt

Tu peux relier le board à un dépôt GitHub. Ses issues apparaissent alors comme des cartes à côté
de tes cartes locales ; les commentaires arrivent dans le fil de chaque carte, et déplacer une carte
met à jour son issue.

1. Ajoute d’abord un jeton GitHub dans {{ui:settings.title > settings.section.git}} (voir
   [Secrets et accès Git](secrets-and-git.md)). Sillage lit et écrit les issues avec lui.
2. Sur le board, clique sur {{ui:board.github.connect}}. Seul le propriétaire du projet voit le
   bouton.
3. Saisis le {{ui:board.github.repo}} sous la forme `owner/name` (il est prérempli depuis le remote
   origin du projet quand il y en a un).
4. Choisis ce que deviennent les {{ui:board.github.newCards}} : {{ui:board.github.newCards.local}}
   (une carte reste dans Sillage jusqu’à ce que tu la publies) ou
   {{ui:board.github.newCards.github}} (chaque carte créée ici, par toi ou par un agent, devient une
   issue).
5. Si tu veux, limite à {{ui:board.github.labelFilter}}, et règle {{ui:board.github.closedDays}},
   la durée pendant laquelle les issues fermées restent sur le board.
6. Clique sur {{ui:board.github.link}}.

Sous {{ui:board.github.advanced}}, règle les labels qui marquent En cours et À vérifier côté GitHub,
qui ne connaît que ouvert et fermé. {{ui:board.column.done}} ferme l’issue,
{{ui:board.column.abandoned}} la ferme comme non planifiée.

Une fois relié, un filtre ({{ui:board.github.filter}}) montre les cartes
{{ui:board.github.filter.all}}, {{ui:board.github.filter.local}} ou {{ui:board.github.filter.github}}.
Clique sur le nom du dépôt au-dessus du board pour rouvrir la fenêtre,
{{ui:board.github.syncNow}} ou (le propriétaire) {{ui:board.github.unlink}}. Délier ne change rien
sur GitHub : les cartes GitHub sans sessions, fichiers ni notes locales quittent le board, les autres
restent comme cartes locales, et {{ui:board.github.unlink.keep}} les garde toutes.

Sur une carte issue d’une issue, le menu {{ui:board.github.menu}} propose un lien vers l’issue sur
GitHub et {{ui:board.github.detach}}. Une carte locale peut être envoyée avec
{{ui:board.github.publish}} : elle devient une issue, publique si le dépôt l’est. Une note sur une
carte liée à une issue peut aussi être publiée en commentaire de l’issue, publique si le dépôt l’est.

L’onglet {{ui:board.github.tab.maintenance}} de la même fenêtre fait ouvrir des sessions par
les nouvelles issues et les commentaires ; il est traité dans
[webhooks et issues](webhooks-and-issues.md).

## Lancer une session depuis une carte

1. Clique sur le bouton de lancement d’une carte, qui apparaît quand tu la survoles (ou sur
   {{ui:board.card.launch}} / {{ui:board.card.newSession}} au pied de la carte ouverte).
   {{ui:board.column.done}} et {{ui:board.column.abandoned}} ne le proposent que sur la carte ouverte.
2. Choisis le {{ui:board.launch.agent}} (quand plusieurs sont installés), puis le modèle et l’effort.
   La fenêtre se rouvre sur tes derniers choix.
3. Dans un projet Git, choisis le {{ui:board.launch.place}} : {{ui:board.launch.place.worktree}}
   (par défaut : un [worktree](worktrees.md) par carte, pour que les sessions en parallèle ne
   partagent pas de dossier ; une carte qui en a déjà un le reprend) ou
   {{ui:board.launch.place.root}}.
4. Écris si tu veux une {{ui:board.launch.instruction}} ; les dernières sont proposées sous
   {{ui:board.launch.recent}}. Quand le projet a des topics, choisis aussi le
   {{ui:board.launch.topic}}, voir [topics](topics.md).
5. Clique sur {{ui:board.launch.submit}}. Le board reste ouvert, et une notification mène à la
   nouvelle session.

Choisis {{ui:board.launch.more}} pour ouvrir la page complète de [nouvelle conversation](conversations.md).
Sur ordinateur, tu peux modifier le premier message, ajouter des pièces jointes et mentionner
un fichier. Vérifie le dossier de travail avant l’envoi. Cette page te propose le worktree
de la carte si elle en a un, sinon le dossier du projet. Pour en créer un, choisis {{ui:worktree.new}}.

Une carte en {{ui:board.column.todo}} passe en {{ui:board.column.inProgress}} quand une session
démarre depuis elle. Une fois que la carte a des sessions,
{{ui:board.card.resume}} dans son panneau rouvre la plus récente.

Pour lancer plusieurs cartes d’un coup, clique sur {{ui:board.select.toggle}}, choisis les cartes (ou
<kbd>Maj</kbd>-clic), puis {{ui:board.select.launch}}. Chaque carte a sa propre session ; un refus
n’arrête pas les autres, et les échecs sont listés.

Tant qu’une session travaille sur une carte, une lumière en fait le tour ; un point ambré dit qu’une
session t’attend. La carte indique aussi combien de sessions et de cartes liées elle a, et l’état des worktrees utilisés. Pendant que tu modifies son texte, {{ui:board.card.save}} prend la place
des boutons de lancement.

## Rattacher une session à une carte

Les sessions lancées depuis une carte lui sont rattachées. Pour toute autre session du projet, ouvre
la conversation et utilise le bouton carte de son en-tête : {{ui:conversation.card.link}}. Cherche par
numéro, titre ou tag, choisis la carte, et le board compte la session comme du travail sur elle.
Seul le propriétaire de la conversation peut la rattacher ou la détacher
({{ui:conversation.card.detach}}). Les agents peuvent faire de même avec leurs outils du board et,
dans le projet, modifier des cartes, laisser des notes, créer des cartes et fermer ou rouvrir des
issues liées ; le propriétaire du projet peut désactiver cette famille d’outils, voir
[outils des agents](agent-tools.md).

## Voir la carte à côté de la conversation

Une session rattachée affiche le numéro et le titre de la carte dans son en-tête, et
{{ui:panel.tab.card}}, dans le panneau latéral, contient la carte entière : modifie-la, ajoute des
notes, change sa colonne. Le bouton carte de l’en-tête l’affiche ou la masque. Pour la remplacer par une
autre, {{ui:board.card.rebind}} est dans le menu {{ui:actions.more}} de la carte
({{ui:panel.card.change}} sur un téléphone).
