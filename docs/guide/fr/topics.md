---
source: 22959d864233
title: Regrouper sessions et cartes par topic
nav: Topics
summary: Range les sessions et les cartes d’un projet par topic, avec un nom et une couleur, et filtre le board sur un topic.
who: Toute personne qui travaille dans le projet (propriétaire ou membre) crée, modifie et utilise les topics. Replier un topic est un choix personnel.
editions: [desktop, server]
where: ["{{ui:shell.topics.new}} | /p/:project", "{{ui:shell.project.board > board.topics.filter}} | /p/:project/board"]
keywords: [groupe, dossier, thème, catégories, sujet, organiser, trier, couleur, filtre, liste des sessions]
features: [topics]
related: [board, find-your-work, coordinate-sessions, conversations]
---

Un topic est un groupe nommé et coloré, à l’intérieur d’un projet. Il regroupe les sessions du projet
dans la liste des sessions et ses cartes sur le board, pour que le travail sur un sujet reste
ensemble. Les topics appartiennent au projet et sont partagés par tous ceux qui y travaillent : ils
organisent le travail et ne configurent rien, donc les membres n’ont pas besoin d’être propriétaires.
Les sessions sans topic restent en haut de la liste.

## Créer un topic

1. Dans la colonne du projet, clique sur le bouton de nouveau topic ({{ui:shell.topics.new}}) à côté
   de l’en-tête {{ui:shell.project.sessions}}.
2. Tape un nom et appuie sur <kbd>Entrée</kbd>. Un nom fait 60 caractères au plus.

Tu peux aussi en créer un là où tu ranges quelque chose : {{ui:shell.topics.newFor}} dans le choix
{{ui:draft.topic}} sous le champ d’une nouvelle conversation, ou dans le menu {{ui:shell.topics.moveTo}} d’une
session, qui range cette session dans le nouveau topic.

## Mettre une session dans un topic

- Fais glisser la session sur l’en-tête d’un topic ou parmi ses sessions. Pour la sortir de tout
  topic, fais-la glisser parmi les sessions sans topic, en haut ; s’il n’y en a aucune, une zone
  {{ui:shell.topics.none}} apparaît à cet endroit pendant le glisser. Sur un écran tactile, garde
  d’abord le doigt posé sur la session, puis déplace-le. Le glisser est coupé quand la liste est
  filtrée.
- Ou ouvre le menu de la session et choisis {{ui:shell.topics.moveTo}}, puis le topic.
- Ou, au moment de lancer une session, choisis le {{ui:draft.topic}}. Une session lancée depuis une
  carte commence dans le topic de la carte.

## Gérer un topic

Survole l’en-tête d’un topic : le plus à sa droite démarre une conversation déjà rangée dedans, et le
menu à côté, qu’un clic droit sur l’en-tête ouvre aussi, contient le reste :

- {{ui:shell.topics.newSession}} démarre une conversation déjà rangée dedans.
- {{ui:shell.topics.cards}} ouvre le board filtré sur ce topic.
- {{ui:shell.rename}} change son nom.
- {{ui:shell.topics.up}} et {{ui:shell.topics.down}} réordonnent les topics.
- {{ui:shell.topics.color}} change sa couleur.
- {{ui:shell.topics.delete}} supprime le topic seulement : ses sessions et ses cartes restent, hors de
  tout topic.

Clique sur un en-tête pour le replier ou le déplier ; double-clique sur son nom pour le renommer. Un
topic replié montre quand même la session que tu as ouverte, et un point quand une session qu’il
cache t’attend, travaille ou a du nouveau. Replier est personnel et ne change rien pour les autres
membres.

## Utiliser les topics sur le board

Chaque carte peut avoir un topic : clique sur la pastille de topic à côté de la colonne, en haut de
son panneau ({{ui:board.card.topic}} quand elle n’en a pas). Quand des topics existent, la barre
d’outils du board a un filtre ({{ui:board.topics.filter}}) : choisis {{ui:board.topics.all}}, un
topic ou {{ui:shell.topics.none}}. Une carte créée pendant qu’un topic est filtré rejoint ce topic.

Quand tu lances une session depuis une ou plusieurs cartes, le choix {{ui:board.launch.topic}} décide
où elle va : le topic de la carte, un autre, ou aucun.

## Laisser un agent ranger une session

Un agent peut ranger sa propre session avec son outil `set_topic` : il réutilise un topic existant par
son nom (la casse ne compte pas), en crée un si le nom est nouveau, ou sort la session des topics. Les
agents le font quand tu le demandes, pas de leur propre initiative. Une session lancée par une autre
session (voir [coordonner des sessions](coordinate-sessions.md)) peut aussi démarrer dans un topic.
L’outil est toujours actif : il ne fait pas partie d’une famille que tu peux couper dans
[outils des agents](agent-tools.md).
