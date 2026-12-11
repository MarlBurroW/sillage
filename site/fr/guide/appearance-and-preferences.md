# Régler ton apparence et tes préférences personnelles

> Change la langue de l’interface, le fuseau horaire, le thème, les polices, la largeur des conversations, la liste des sessions et l’affichage des outils, les sons, la radio, les flux d’actualités et la dictée.

- Où : **Réglages › Général** (adresse dans Sillage `/settings/general`)
- Où : **Réglages › Apparence** (adresse dans Sillage `/settings/apparence`)
- Où : **Réglages › Sons** (adresse dans Sillage `/settings/sons`)
- Où : **Réglages › Radio** (adresse dans Sillage `/settings/radio`)
- Où : **Réglages › Veille** (adresse dans Sillage `/settings/veille`)
- Où : **Réglages › Dictée** (adresse dans Sillage `/settings/dictee`)
- Qui : Chaque compte règle les siennes. La langue de l’interface et les sons sont propres à chaque appareil. Le fournisseur de dictée est global : un administrateur le règle, chacun dicte.
- Éditions : Desktop et Server

Presque tout l’aspect et le comportement de Sillage se règle à ta main, et les réglages suivent ton compte : une autre personne sur la même instance garde les siens. Deux dépendent de l’appareil : la langue de l’interface et les sons. Cette page les passe en revue. Les notifications ont leur propre page : voir [activity-and-notifications](activity-and-notifications.md).

## Langue, fuseau horaire et format de l’heure

Ouvre **Réglages › Général**.

- **Langue** propose English et Français, chacun nommé dans sa propre langue. Elle ne touche que l’interface : les agents continuent de répondre dans la leur. Le choix se fait appareil par appareil.
- **Fuseau horaire** suit l’appareil par défaut. Choisis une ville pour lire toutes les dates à son heure où que tu sois, par exemple celle de chez toi pendant un voyage. Les plages horaires des [tâches que tu planifies](scheduled-tasks.md#executer-dans-des-plages-horaires) partent de lui aussi.
- **Format de l'heure** : **24 h**, **12 h**, ou **Automatique**, qui écrit les heures comme le veut la langue de l’interface. L’heure actuelle s’affiche à côté.

## Apparence

Ouvre **Réglages › Apparence**. Six onglets découpent la page : **Interface**, **Lecture**, **Polices**, **Animations**, **Code** et **Agent**. Tes choix visuels suivent ton compte sur tous tes appareils.

### Depuis le rail

L’entrée **Apparence** du rail, au-dessus de **Paramètres**, ouvre un court panneau par-dessus la page : tu vois chaque changement sur la conversation derrière. On y trouve le thème, la **Teinte**, l’**Intensité** et la **Luminosité**, la **Taille du texte** et la **Largeur de la conversation**, l’affichage des outils, celui de la réflexion et l’indicateur d’activité. **Tous les réglages d’apparence** ouvre la page complète pour le reste.

Sur un téléphone, l’entrée se trouve dans le rail du tiroir : elle ferme le tiroir et ouvre le panneau en bas de l’écran, la conversation restant visible au-dessus. La largeur n’y figure pas, car un téléphone est plus étroit que la plus étroite des conversations. Ferme le panneau avec **Fermer**.

### Interface : thème et liste des sessions

- **Thème.** **Thème et couleurs** propose **Clair**, **Sombre** et **Sombre contrasté**. Pour les thèmes clair et sombre, choisis un préréglage de couleur, ou ouvre **Réglages fins des couleurs** pour régler la **Teinte** (elle pilote les surfaces et l’accent), la **Intensité** et la **Luminosité**. Le thème à fort contraste est neutre par conception : seule la luminosité le change.
- **Liste des sessions.** **Liste des sessions** choisit ce que chaque session affiche dans la colonne de navigation. Prends l’un des neuf préréglages : **Minimale**, **Standard** (par défaut), **État en clair**, **Modèle et compte**, **Git**, **Usage**, **Organisation**, **Dernier message** et **Complète**. Un aperçu montre tes dernières sessions telles que la liste les affichera.

### Lecture : largeur et confort

**Confort de lecture** règle la **Largeur de la conversation** (la largeur maximale des messages et du composeur), la **Taille du texte**, l’**Interligne**, la **Douceur du texte** et le **Contraste des messages**. Un aperçu en direct se trouve à côté des réglages.

Le mode concentration masque la navigation et les commandes secondaires, et garde la conversation, le composeur et les panneaux de fichiers temporaires. Utilise le bouton **Activer le mode concentration** à droite de l’en-tête d’une conversation, ou la palette de commandes. **Quitter le mode concentration** rétablit la disposition précédente, avec ton brouillon et ta position de lecture.

### Polices

Choisis la **Police de l'interface** (menus, boutons et messages) et la **Police du code** (code, appels d’outils, diffs, éditeur et terminal). Les polices sont fournies avec Sillage : rien n’est demandé à Google, et elles fonctionnent hors ligne. Choisis **Système** pour utiliser celle de ton système.

### Animations

**Indicateur d’activité** choisit l’animation affichée pendant que l’agent réfléchit, écrit ou utilise des outils : **Sillage**, **Onde**, **Orbite**, **Encre**, **Constellation** ou **Souffle**.

### Code

**Coloration syntaxique** choisit le thème de couleurs du code dans le fil, les appels d’outils, les diffs et l’éditeur. Le thème à fort contraste garde sa propre palette.

### Agent : outils et réflexion

- **Outils dans les conversations** choisit comment les outils apparaissent : **Lignes discrètes** (par défaut), **Chronologie**, **Par intention**, **Aperçus utiles**, **Console compacte**, **Classique** ou **Sobre**. Les séquences terminées se replient quand l’agent reprend la parole, sans interrompre ta lecture. Voir [tool-activity](tool-activity.md).
- **Réflexion** choisit comment la réflexion de l’agent apparaît : **Repliée** garde une ligne par pensée avec sa durée, sur laquelle tu cliques pour lire ; **En direct** l’ouvre pendant que l’agent l’écrit et la replie quand la réponse commence ; **Masquée** la retire du fil. Seul l’affichage change : la réflexion passée revient quand tu rebascules.

## Sons

Ouvre **Réglages › Sons** et active **Sons sur cet appareil**. Ils sont désactivés par défaut et réglés pour cet appareil seulement. Règle le **Volume**, puis un son pour chaque événement : **Un agent a terminé**, **Un agent a besoin de toi** et **Un problème**. Chaque choix est un son intégré (**Carillon**, **Clochette**, **Bulle**, **Deux tons**, **Notes descendantes**), **Aucun son**, ou **Mon fichier…**, un court fichier audio de 512 Ko au plus. Écoute n’importe quel choix avec **Écouter ce son**.

Les sons jouent pour ce qui se passe loin de la conversation que tu regardes. **Couper les sons** dans la palette de commandes (<kbd>Ctrl</kbd>+<kbd>K</kbd>) les coupe et les rétablit d’un seul geste.

## Radio

L’interrupteur de la radio dans le rail joue Claude FM, un flux de musique en direct, jusqu’à ce que tu l’arrêtes. Pour jouer autre chose, ouvre **Réglages › Radio**, colle le lien d’une vidéo ou d’un direct YouTube (youtube.com/watch, youtube.com/live ou youtu.be) et enregistre. **Revenir à Claude FM** ramène Claude FM.

## L’actualité pendant que les agents travaillent

L’actualité est désactivée tant que tu ne l’actives pas. Ouvre **Réglages › Veille** :

1. Active **Afficher la veille pendant les tours**. Un titre s’affiche toutes les 12 secondes pendant un tour, et s’arrête quand tu le survoles ou le sélectionnes au clavier.
2. Sous **Ajouter un flux RSS ou Atom**, colle l’adresse publique d’un flux RSS ou Atom, vérifie-la avec **Tester le flux**, puis clique sur **Ajouter la source**. Tu peux avoir jusqu’à 20 sources, sur n’importe quel sujet.
3. Active ou désactive chaque source, ou retire-la, dans **Sources**.

Les sources actives sont relevées toutes les heures tant que l’actualité est active, et **Articles récents** liste les articles des 30 derniers jours. Sur un titre, **Mettre la veille en pause** et **Article suivant** pilotent la rotation, et **Masquer pour ce tour** masque l’actualité pour le tour en cours.

## Dictée

La dictée te permet de dire un prompt à voix haute : le bouton micro du composeur, **Dicter un message**, enregistre, Sillage transcrit l’enregistrement et place le texte dans la zone de message, au curseur. Elle demande un fournisseur de transcription, qui est un réglage unique pour toute l’instance : c’est donc un administrateur qui le configure. Le premier clic sur le micro ouvre **Configurer la dictée** : il y choisit un fournisseur, colle sa clé d’API et clique sur **Activer**.

**Réglages › Dictée** (administrateurs seulement) montre le fournisseur en service, avec **Tester la connexion**, **Changer** et les champs **Avancé**. Les étapes sont dans [le composeur](composer-and-status-line.md).

Les enregistrements vont du navigateur au serveur Sillage, qui les transmet au fournisseur avec un court glossaire du projet, pour que les noms et les termes techniques ressortent bien.
