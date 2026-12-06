# S’orienter dans l’interface

> Le rail, la colonne, la conversation, le panneau et la palette, nommés un par un, pour donner et suivre des indications (toi ou un agent).

- Où : **Le rail : tes espaces**
- Où : **La colonne : ce que contient l’espace**
- Où : **Le panneau**
- Où : **La palette**
- Où : **Réglages › À propos › Revoir le tour de l’interface** (adresse dans Sillage `/settings/a-propos`)
- Éditions : Desktop et Server

La navigation de Sillage a deux niveaux. Le **rail**, une bande étroite à gauche, choisit un espace. La **colonne** à côté liste ce que contient cet espace. La page elle-même, le plus souvent une conversation, occupe le reste, avec un **panneau** facultatif à sa droite. Cette page nomme chaque partie, comme le fait la visite guidée de l’interface.

## Le rail

Chaque entrée du rail fait une seule chose : elle choisit un espace. Survole une entrée pour voir son nom et son état. De haut en bas :

| Entrée | Ce qu’elle ouvre |
| --- | --- |
| **Rechercher** | La palette de commandes (voir plus bas). |
| **Activité** | Toutes les sessions en cours ou qui t’attendent, tous projets confondus. Une pastille chiffrée compte ce qui attend une réponse. Sur un écran large, la page à côté devient le mur des sessions ([session-wall](session-wall.md)). |
| **Notifications** | Les messages de Sillage et de tes automatisations, lus ou non. |
| **Discussions** | Les conversations tenues hors de tout projet. |
| **Benchmarks** | Les comparaisons de modèles. |
| Tes projets | Une pastille par projet. Clic droit sur une pastille pour **Réglages du projet** et **Retirer du rail**. Glisse les pastilles pour les réordonner. |
| **Ajouter au rail** | Choisir les projets que garde le rail, ou en créer un (**Nouveau projet**). Un projet ouvert ainsi sans être gardé reste dans le rail jusqu’à ce que tu choisisses un autre espace. |
| **Radio** | Un interrupteur pour le lecteur radio, pas un espace. |
| **Apparence** | Un panneau par-dessus la page avec les principaux réglages d’apparence, pas un espace : [appearance-and-preferences](appearance-and-preferences.md#depuis-le-rail). |
| **Services**, **Ressources**, **Consommation** | Des pages d’outils en pleine largeur : [services-and-resources](services-and-resources.md) et [consumption](consumption.md). |
| **Paramètres** | Tous les réglages (voir plus bas). Un point signale une mise à jour disponible. |
| Ton initiale | Sur Server, le menu du compte avec **Se déconnecter**. Desktop n’a pas de compte dont se déconnecter. |

Sur un écran large, appuyer sur l’espace où tu es déjà replie sa colonne ; appuie encore pour la rouvrir. Le raccourci est <kbd>Ctrl</kbd> <kbd>B</kbd> (<kbd>⌘</kbd> <kbd>B</kbd> sur Mac). On peut aussi élargir ou rétrécir la colonne en la faisant glisser.

## La colonne

La colonne liste ce que contient l’espace choisi. **Services**, **Ressources**, **Consommation** et **Paramètres** n’en ont pas : ils prennent toute la largeur.

- ****Activité**** : ce qui t’attend, ce qui tourne, ce qui a changé sans que tu le voies, et tes sessions favorites. À côté d’une page large, choisir une ligne amène la tuile de cette session au premier plan sur le mur ([session-wall](session-wall.md)). Les questions et les décisions en attente se traitent ici : voir [activity-and-notifications](activity-and-notifications.md).
- ****Notifications**** : les messages, avec des boutons pour tout marquer comme lu, supprimer les messages lus et ouvrir les réglages de notifications.
- ****Discussions**** : les conversations personnelles, plus **Mémoire personnelle** et **Dossiers des discussions**.
- ****Benchmarks**** : tes comparaisons de modèles ([benchmarks](benchmarks.md)).
- **Un projet** : son nom et son dossier en haut, un menu d’actions du projet, puis la **barre des vues**, puis les sessions.

### La barre des vues d’un projet

Une rangée d’icônes sous le nom du projet. Chacune a une infobulle, et la plupart affichent un nombre.

| Vue | Ce qu’elle ouvre |
| --- | --- |
| **Board** | Les cartes du projet : [board](board.md). Le chiffre compte les cartes ouvertes, en ambre quand certaines attendent une relecture. |
| **Worktrees** | Apparaît dès que le projet a des worktrees en plus : [worktrees](worktrees.md). |
| **Automatisations** | Les tâches planifiées et les automatisations du projet : [scheduled-tasks](scheduled-tasks.md). |
| **Réglages** | Les réglages du projet. Les membres les voient en lecture seule. |

### La liste des sessions

Sous la barre, **Sessions** liste les conversations du projet, regroupées par topics quand tu en utilises ([topics](topics.md)). Trois boutons se trouvent dans son titre : **Filtrer les sessions**, **Nouveau topic** et **Nouvelle session**. Les sessions archivées sont dans une section repliée en dessous, titrée par leur nombre. L’aspect d’une ligne est un réglage ([appearance-and-preferences](appearance-and-preferences.md)).

## La conversation

Une conversation a trois parties.

**L’en-tête** porte le titre et, à droite, une barre d’actions. Selon la conversation, elle contient :

- **Consommation du compte**, les consignes du projet (ou **Mémoire et consignes** dans une conversation personnelle) et **Rechercher dans la conversation**.
- **Exporter et partager** (réservé au propriétaire de la conversation), **Compacter le contexte** et **Détails de la session**.
- **Créer un projet** dans une conversation personnelle, **Continuer dans un autre CLI...** pour la passer à un autre agent ([switch-agents](switch-agents.md)), et **Déplacer vers un autre projet** là où le déplacement est permis.
- Dans une conversation de projet, **Lier à une carte** (ou, une fois une carte liée, un bouton qui l’affiche ou la masque dans le panneau), et **Actions** pour les actions du projet ([terminals-and-actions](terminals-and-actions.md)).
- **Activer le mode concentration**, qui ne garde que la conversation à l’écran ([appearance-and-preferences](appearance-and-preferences.md)).
- Dans le coin tout à droite, **Ouvrir le panneau** ou **Fermer le panneau**.

**Le fil** montre les messages, les appels d’outils et ce que l’agent a modifié.

**Le composeur** est en bas : écris ton message, et utilise les contrôles autour pour le modèle et l’effort, les permissions et les autres réglages de la conversation. Voir [composer-and-status-line](composer-and-status-line.md). Dans une nouvelle conversation, tu choisis d’abord l’agent, sous **Agent**.

## Le panneau

Le panneau se tient à côté de la conversation. Il s’ouvre et se ferme avec le bouton du panneau dans l’en-tête ou <kbd>Ctrl</kbd> <kbd>.</kbd>. Ses onglets sont alignés sur une bande étroite à son bord gauche :

| Onglet | Affiché | Contenu |
| --- | --- | --- |
| **Fichiers** | Toujours | Les fichiers du projet et l’éditeur : [files-editor-git](files-editor-git.md). |
| **Git** | Toujours | Diff, commits, branches. |
| **Historique** | Dans une conversation | Ce que l’agent a modifié, tour par tour. |
| **Terminaux** | Dans un projet | Les terminaux : [terminals-and-actions](terminals-and-actions.md). |
| **Actions** | Dans un projet | Les actions du projet. |
| **Aperçu** | Dans un projet, tant qu’un serveur de dev écoute (toujours sur Desktop) | [previews](previews.md). |
| **Carte** | Quand la conversation a une carte | La carte, à côté du fil. |
| **Agents et tâches de fond** | Dans une conversation | Les sous-agents et le travail en arrière-plan. |
| **Navigateur** | Là où les agents peuvent utiliser un navigateur | [browsers](browsers.md). |
| **MCP** | Dans une conversation | Les serveurs MCP reçus par la session : [mcp-servers](mcp-servers.md). |

Les conversations personnelles n’ont pas de projet : elles n’ont donc pas les onglets propres aux projets.

## La palette de commandes

**Rechercher** dans le rail, ou <kbd>Ctrl</kbd> <kbd>K</kbd> (<kbd>⌘</kbd> <kbd>K</kbd> sur Mac) depuis n’importe où, ouvre une recherche sur les projets, les conversations et leurs messages, les fichiers, cartes, automatisations, skills, serveurs MCP, réglages et commandes, classés et regroupés par projet. Tape pour filtrer, <kbd>↑</kbd> et <kbd>↓</kbd> pour te déplacer, <kbd>Entrée</kbd> pour ouvrir, <kbd>Échap</kbd> pour fermer. Dans un projet, la palette commence dans ce projet ; appuie de nouveau sur le raccourci pour chercher partout. Voir [find-your-work](find-your-work.md).

Appuie sur <kbd>?</kbd> hors d’un champ de texte pour la liste des raccourcis clavier (**Raccourcis clavier**).

## Les réglages

**Paramètres** est une page à part avec la liste des sections à gauche (une liste dans laquelle on entre, sur téléphone), regroupées sous **Personnel**, **Agents**, **Projets et outils** et **Administration**, plus un champ de recherche. Les administrateurs voient plus de sections que les autres comptes, et certaines dépendent de l’édition : Desktop n’a pas de section **Compte**, **Notifications** ni **Comptes**, et seul Desktop a **Accès distant**. L’adresse de chaque section est `/settings/<section>`.

Les réglages d’un projet sont à part : ouvre la vue **Réglages** du projet, ou **Réglages du projet** depuis son menu.

## Sur téléphone

Il n’y a pas de rail à l’écran. Le bouton de menu en haut à gauche (**Ouvrir la navigation**) ouvre un tiroir qui contient le rail et la colonne. Choisir un espace avec une liste garde le tiroir ouvert dessus ; choisir une session ou une page d’outils le ferme. Le panneau recouvre la page au lieu de se tenir à côté.

## Rejouer les visites

**Réglages › À propos › Première visite** a deux boutons : **Revoir la visite** pour la configuration guidée, et **Revoir le tour de l’interface** pour les bulles qui pointent le rail, la colonne, le choix de l’agent, le composeur, le panneau et la palette. Aucun des deux n’annule ce que tu as réglé. Les bulles s’affichent une fois, la première fois que le composeur d’une conversation est à l’écran après la configuration ; une étape dont l’élément n’est pas à l’écran est omise.
