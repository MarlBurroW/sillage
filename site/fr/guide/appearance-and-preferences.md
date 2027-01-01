# Régler ton apparence et tes préférences personnelles

> Change la langue de l’interface, le fuseau horaire, le thème, les polices, la largeur des conversations, la liste des sessions et l’affichage des outils, les sons, la radio et les flux d’actualités.

- Où : **Réglages › Général** (adresse dans Sillage `/settings/general`)
- Où : **Réglages › Apparence** (adresse dans Sillage `/settings/apparence`)
- Où : **Réglages › Sons** (adresse dans Sillage `/settings/sons`)
- Où : **Réglages › Radio** (adresse dans Sillage `/settings/radio`)
- Où : **Réglages › Veille** (adresse dans Sillage `/settings/veille`)
- Qui : Chaque compte règle les siennes. La langue de l’interface et les sons sont propres à chaque appareil.
- Éditions : Desktop et Server

Presque tout l’aspect et le comportement de Sillage se règle à ta main, et les réglages suivent ton compte : une autre personne sur la même instance garde les siens. Deux dépendent de l’appareil : la langue de l’interface et les sons. Cette page les passe en revue. Les notifications ont leur propre page : voir [activity-and-notifications](activity-and-notifications.md).

## Langue, fuseau horaire et format de l’heure

Ouvre **Réglages › Général**.

- **Langue** propose English et Français, chacun nommé dans sa propre langue. Elle ne touche que l’interface : les agents continuent de répondre dans la leur, et la langue que tu parles se règle [à part](voice.md#parler-une-autre-langue-que-celle-de-l-interface). Le choix se fait appareil par appareil.
- **Fuseau horaire** suit l’appareil par défaut. Choisis une ville pour lire toutes les dates à son heure où que tu sois, par exemple celle de chez toi pendant un voyage. Les plages horaires des [tâches que tu planifies](scheduled-tasks.md#executer-dans-des-plages-horaires) partent de lui aussi.
- **Format de l'heure** : **24 h**, **12 h**, ou **Automatique**, qui écrit les heures comme le veut la langue de l’interface. L’heure actuelle s’affiche à côté.

## Apparence

Ouvre **Réglages › Apparence**. Six onglets découpent la page : **Interface**, **Lecture**, **Polices**, **Animations**, **Code** et **Agent**. Tes choix visuels suivent ton compte sur tous tes appareils. Sur un ordinateur, un même aperçu reste à côté des réglages, quel que soit l’onglet : la liste des sessions et une courte conversation, dans tes couleurs.

### Depuis le rail

L’entrée **Apparence** du rail ouvre un court panneau par-dessus la page : tu vois chaque changement sur la conversation derrière. Elle attend dans le menu **Plus** du rail, juste au-dessus de **Réglages**, sauf si tu la gardes visible ([interface-tour](interface-tour.md#choisir-ce-qui-reste-visible)) ; choisie dans le menu, elle ouvre le panneau à côté. On y trouve le thème, la **Teinte**, l’**Intensité** et la **Luminosité**, la **Taille du texte** et la **Largeur de la conversation**, l’affichage des outils, celui de la réflexion et l’indicateur d’activité. **Tous les réglages d’apparence** ouvre la page complète pour le reste.

Sur un téléphone, l’entrée est dans **Plus**, ou dans la barre du bas si tu l’y gardes, et ouvre le panneau en bas de l’écran, la page restant visible au-dessus. La largeur n’y figure pas, car un téléphone est plus étroit que la plus étroite des conversations. Ferme le panneau avec **Fermer**.

### Interface : thème et liste des sessions

- **Thème.** **Thème et couleurs** propose **Clair**, **Sombre** et **Sombre contrasté**. Pour les thèmes clair et sombre, choisis une **Ambiance** sous **Couleurs**, ou règle toi-même la **Teinte** (elle pilote les surfaces et l’accent), l’**Intensité** et la **Luminosité**. Sur un téléphone, ces trois-là sont sous **Réglages fins des couleurs**. Le thème à fort contraste est neutre par conception : seule la luminosité le change.
- **Liste des sessions.** **Liste des sessions** choisit ce que chaque session affiche dans la colonne de navigation. Prends l’un des neuf préréglages : **Minimale**, **Standard** (par défaut), **État en clair**, **Modèle et compte**, **Git**, **Usage**, **Organisation**, **Dernier message** et **Complète**. L’aperçu montre ce que donne chacun.

### Lecture : largeur et confort

Cet onglet règle la **Largeur de la conversation** (la largeur maximale des messages et du composeur), la **Taille du texte**, l’**Interligne**, la **Douceur du texte** et le **Contraste des messages**. **Défaut** apparaît dès que l’un d’eux a bougé.

Le mode concentration masque la navigation et les commandes secondaires, et garde la conversation, le composeur et les panneaux de fichiers temporaires. Utilise le bouton **Activer le mode concentration** à droite de l’en-tête d’une conversation, ou la palette de commandes. **Quitter le mode concentration** rétablit la disposition précédente, avec ton brouillon et ta position de lecture.

### Polices

Choisis la **Police de l'interface** (menus, boutons et messages) et la **Police du code** (code, appels d’outils, diffs, éditeur et terminal). Les polices sont fournies avec Sillage : rien n’est demandé à Google, et elles fonctionnent hors ligne. Choisis **Système** pour utiliser celle de ton système.

### Animations

**Indicateur d’activité** choisit l’animation affichée pendant que l’agent réfléchit, écrit ou utilise des outils : **Sillage**, **Onde**, **Orbite**, **Encre**, **Constellation** ou **Souffle**.

### Code

**Coloration syntaxique** choisit le thème de couleurs du code dans le fil, les appels d’outils, les diffs et l’éditeur. Le thème à fort contraste garde sa propre palette.

### Agent : outils et réflexion

- **Outils dans les conversations** choisit comment les outils apparaissent : **Lignes discrètes** (par défaut), **Chronologie**, **Par intention**, **Aperçus utiles**, **Console compacte**, **Classique** ou **Sobre**. Les séquences terminées se replient quand l’agent reprend la parole, sans interrompre ta lecture. Voir [tool-activity](tool-activity.md).
- Sous **Réflexion**, **Repliée** garde une ligne par réflexion avec sa durée. **En direct** fait défiler le texte à mesure qu’il arrive, puis garde les premiers mots dès que l’agent répond, lance un outil ou termine son tour. Clique sur une ligne pour tout lire. **Masquée** retire les réflexions du fil. Elles reviennent si tu changes d’avis.

Si tu as dit à la discussion de bienvenue que tu n’es pas technique, tu pars de **Sobre** et **Masquée** tant que tu n’as pas choisi ; un choix fait ici reste, même s’il correspond au réglage par défaut.

## Sons

Ouvre **Réglages › Sons** et active **Sons sur cet appareil**. Ils sont désactivés par défaut et réglés pour cet appareil seulement. Règle le **Volume**, puis un son pour chaque événement : **Un agent a terminé**, **Un agent a besoin de toi** et **Un problème**. Chaque choix est un son intégré (**Carillon**, **Clochette**, **Bulle**, **Deux tons**, **Notes descendantes**), **Aucun son**, ou **Mon fichier…**, un court fichier audio de 512 Ko au plus. Écoute n’importe quel choix avec **Écouter ce son**.

Les sons jouent pour ce qui se passe loin de la conversation que tu regardes. **Couper les sons** dans la palette de commandes (<kbd>Ctrl</kbd>+<kbd>K</kbd>) les coupe et les rétablit d’un seul geste.

## Radio

L’interrupteur de la radio du rail, dans son menu **Plus** sauf si tu le gardes visible, joue Claude FM, un flux de musique en direct, jusqu’à ce que tu l’arrêtes. Quand la radio joue depuis le menu, un point marque **Plus**. Pour jouer autre chose, ouvre **Réglages › Radio**, colle le lien d’une vidéo ou d’un direct YouTube (youtube.com/watch, youtube.com/live ou youtu.be) et enregistre. **Revenir à Claude FM** ramène Claude FM. Pour retirer complètement la radio, éteins-la dans les [fonctionnalités](features.md).

## L’actualité pendant que les agents travaillent

L’actualité est désactivée tant que tu ne l’actives pas. Ouvre **Réglages › Veille** :

1. Dans l’onglet **Sources**, active **Afficher pendant les tours**. Un titre s’affiche toutes les 12 secondes pendant un tour, et s’arrête quand tu le survoles ou le sélectionnes au clavier.
2. Clique sur **Ajouter une source**, colle l’adresse publique d’un flux RSS ou Atom, vérifie-la avec **Tester le flux**, puis ajoute-la avec **Ajouter la source**. Tu peux avoir jusqu’à 20 sources, sur n’importe quel sujet.
3. Active ou désactive une source avec son interrupteur, ou retire-la, dans le même onglet.

Sur téléphone, si tu choisis **Annuler** après avoir saisi une adresse, choisis **Continuer à écrire** pour la corriger ou **Abandonner** pour fermer sans ajouter la source.

Les sources actives sont relevées toutes les heures tant que l’actualité est active, et **Articles récents** liste les articles des 30 derniers jours. Sur un titre, **Mettre la veille en pause** et **Article suivant** pilotent la rotation, et **Masquer pour ce tour** masque l’actualité pour le tour en cours.

## Voix et dictée

La langue que tu parles, la voix qui lit les réponses et la dictée se règlent dans **Réglages › Voix** : voir [mode vocal](voice.md).
