# Regrouper sessions et cartes par topic

> Range les sessions et les cartes d’un projet par topic, avec un nom et une couleur, et filtre le board sur un topic.

- Où : **Nouveau topic** (adresse dans Sillage `/p/:project`)
- Où : **Board › Filtrer par topic** (adresse dans Sillage `/p/:project/board`)
- Qui : Toute personne qui travaille dans le projet (propriétaire ou membre) crée, modifie et utilise les topics. Replier un topic est un choix personnel.
- Éditions : Desktop et Server

Un topic est un groupe nommé et coloré, à l’intérieur d’un projet. Il regroupe les sessions du projet
dans la liste des sessions et ses cartes sur le board, pour que le travail sur un sujet reste
ensemble. Les topics appartiennent au projet et sont partagés par tous ceux qui y travaillent : ils
organisent le travail et ne configurent rien, donc les membres n’ont pas besoin d’être propriétaires.
Les sessions sans topic restent en haut de la liste.

## Créer un topic

1. Dans la colonne du projet, clique sur le bouton de nouveau topic (**Nouveau topic**) à côté
   de l’en-tête **Sessions**.
2. Tape un nom et appuie sur <kbd>Entrée</kbd>. Un nom fait 60 caractères au plus.

Tu peux aussi en créer un là où tu ranges quelque chose : **Nouveau topic…** dans le choix
**Topic** sous le champ d’une nouvelle conversation, ou dans le menu **Déplacer vers** d’une
session, qui range cette session dans le nouveau topic.

## Mettre une session dans un topic

- Fais glisser la session sur l’en-tête d’un topic ou parmi ses sessions. Pour la sortir de tout
  topic, fais-la glisser parmi les sessions sans topic, en haut ; s’il n’y en a aucune, une zone
  **Sans topic** apparaît à cet endroit pendant le glisser. Sur un écran tactile, garde
  d’abord le doigt posé sur la session, puis déplace-le. Le glisser est coupé quand la liste est
  filtrée.
- Ou ouvre le menu de la session et choisis **Déplacer vers**, puis le topic.
- Ou, au moment de lancer une session, choisis le **Topic**. Une session lancée depuis une
  carte commence dans le topic de la carte.

## Gérer un topic

Survole l’en-tête d’un topic : le plus à sa droite démarre une conversation déjà rangée dedans, et le
menu à côté, qu’un clic droit sur l’en-tête ouvre aussi, contient le reste :

- **Nouvelle session ici** démarre une conversation déjà rangée dedans.
- **Voir ses cartes** ouvre le board filtré sur ce topic.
- **Renommer** change son nom.
- **Monter** et **Descendre** réordonnent les topics.
- **Couleur** change sa couleur.
- **Supprimer le topic** supprime le topic seulement : ses sessions et ses cartes restent, hors de
  tout topic.

Clique sur un en-tête pour le replier ou le déplier ; double-clique sur son nom pour le renommer. Un
topic replié montre quand même la session que tu as ouverte, et un point quand une session qu’il
cache t’attend, travaille ou a du nouveau. Replier est personnel et ne change rien pour les autres
membres.

## Utiliser les topics sur le board

Chaque carte peut avoir un topic : clique sur la pastille de topic à côté de la colonne, en haut de
son panneau (**Topic** quand elle n’en a pas). Quand des topics existent, la barre
d’outils du board a un filtre (**Filtrer par topic**) : choisis **Tous les topics**, un
topic ou **Sans topic**. Une carte créée pendant qu’un topic est filtré rejoint ce topic.

Quand tu lances une session depuis une ou plusieurs cartes, le choix **Topic** décide
où elle va : le topic de la carte, un autre, ou aucun.

## Laisser un agent ranger une session

Un agent peut ranger sa propre session avec son outil `set_topic` : il réutilise un topic existant par
son nom (la casse ne compte pas), en crée un si le nom est nouveau, ou sort la session des topics. Les
agents le font quand tu le demandes, pas de leur propre initiative. Une session lancée par une autre
session (voir [coordonner des sessions](coordinate-sessions.md)) peut aussi démarrer dans un topic.
L’outil est toujours actif : il ne fait pas partie d’une famille que tu peux couper dans
[outils des agents](agent-tools.md).
