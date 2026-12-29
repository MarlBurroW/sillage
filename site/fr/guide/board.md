# Planifier le travail sur le board du projet

> Garde les tâches d’un projet sous forme de cartes en colonnes, relie-les à des issues GitHub, et lance ou rattache des sessions d’agent depuis une carte.

- Où : **Vues du projet › Board** (adresse dans Sillage `/p/:project/board`)
- Où : **Le panneau › Carte**
- Qui : Toute personne qui travaille dans le projet (propriétaire ou membre) crée et modifie les cartes et lance des sessions depuis elles. Relier un dépôt GitHub et autoriser les agents à créer des tags, le propriétaire du projet.
- Éditions : Desktop et Server

Le board est la liste du travail d’un projet. Chaque tâche est une carte, avec un numéro, une
description, des notes, des pièces jointes et les sessions qui ont travaillé dessus. Les cartes
sont rangées en colonnes : tu les fais glisser de l’une à l’autre, ou tu laisses un agent les
déplacer. Ouvre-le depuis la barre des vues du projet, sous **Board**.

## Les colonnes

Une carte est toujours dans l’une de cinq colonnes : **À faire**,
**En cours**, **À vérifier**, **Terminé** et
**Abandonné**. **Abandonné** n’apparaît que si elle contient des
cartes. **Replier la colonne**, en haut d’une colonne, n’en laisse qu’une bande avec son nom et son
nombre de cartes ; clique sur la bande pour la rouvrir. Les colonnes que tu replies le restent dans ce
projet, pour toi seulement, et **Abandonné** commence repliée. Une colonne repliée
reçoit quand même une carte que tu y déposes, et s’ouvre d’elle-même quand une recherche y trouve
quelque chose. Sur un téléphone, le board montre une colonne à la fois, avec des onglets.

Déplace une carte en la faisant glisser, ou avec **Déplacer vers** dans son menu (clic droit).
Au clavier, va sur la carte avec les flèches, prends-la avec <kbd>Espace</kbd>, porte-la avec les
flèches et pose-la avec <kbd>Espace</kbd> ; <kbd>Échap</kbd> la remet à sa place. Sur un écran tactile,
garde le doigt posé sur la carte, puis déplace-le. Sur un téléphone, sur l’onglet d’une colonne, la
carte y va, et la colonne s’ouvre si tu attends ; au-dessus des onglets, elle revient à sa place. Tenue
sans bouger, une carte ouvre son menu.

Dans une colonne, **Ordre des cartes** choisit
l’ordre : **Ordre manuel** (celui où tu poses les cartes), **Arrivées récentes en tête** ou
**Arrivées anciennes en tête**. Ce choix n’appartient qu’à toi. Réordonner dans une colonne marche en
ordre manuel ; glisser une carte vers une autre colonne marche dans tous les ordres. Le glisser est
coupé tant qu’une recherche ou un filtre est actif. Les filtres s’effacent quand tu quittes le board,
l’ordre reste.

La recherche trouve les cartes par numéro, titre, description ou tag ; `#18` trouve la carte 18 et, sur
un board relié à GitHub, l’issue 18 aussi.

## Créer et modifier une carte

1. Clique sur **Nouvelle carte** dans l’en-tête du board, ou sur le plus en haut d’une
   colonne pour en ajouter une directement dedans.
2. Donne-lui un **Titre**, et si tu veux une **Description** et une
   **Colonne**. Sur un board relié à GitHub, **Où** choisit
   entre une carte locale et une issue.
3. Clique sur **Créer la carte**. Les fichiers s’ajoutent une fois la carte créée.

Clique sur une carte pour l’ouvrir dans le panneau, à côté du board, qui reste utilisable : clique sur
une autre carte et elle prend sa place. <kbd>Entrée</kbd> fait de même au clavier, et <kbd>Échap</kbd>
ferme le panneau. La carte a trois onglets :
**Détails** (description, tags, relations, pièces jointes),
**Activité** (notes) et **Sessions**. **Copier le lien**,
dans son menu **Plus**, donne une adresse qui ouvre le board avec cette carte. Clique sur
**Modifier la carte** pour changer le titre ou la description, puis sur **Enregistrer** (ou
<kbd>Ctrl</kbd>+<kbd>Entrée</kbd>). La description est en Markdown. Écris `card:12` pour référencer
une autre carte : la référence devient un lien, et la carte visée la liste sous
**Référencée par**.

Pour citer une carte dans un message, tape `#` dans le composeur et choisis-la par numéro ou par
titre. Le champ l’affiche `#12`, teinté, avec l’aperçu de la carte au survol ; l’agent reçoit
`card:12`. Un `#12` tapé sans le choisir reste du texte, car il désigne en général une pull request.

Les notes de l’onglet **Activité** gardent ce que la session suivante ne retrouvera pas
seule : une décision, une contrainte, une impasse. Toi et les agents les ajoutez avec
**Ajouter une note**. Les pièces jointes vont jusqu’à 20 Mo par fichier et les agents peuvent
les lire : dépose les fichiers n’importe où sur la carte, ou colle-les.

Supprimer une carte garde ses conversations. Le propriétaire du projet peut supprimer n’importe quelle
carte ; les autres membres suppriment celles qu’ils ont créées.

> [!NOTE]
> Les cartes n’ont pas de champ de priorité. Dis ce qui passe en premier avec la colonne, l’ordre
> manuel et les tags.

## Les tags

Les tags classent les cartes. Chacun a un nom, une couleur et une description que les agents
lisent pour savoir quand l’appliquer. Une carte en porte huit au plus.

1. Ouvre une carte et clique sur **Ajouter des tags** (ou **Modifier les tags**).
2. Choisis un tag, ou tape un nouveau nom et crée-le.

Pour filtrer le board, ouvre **Tags** à côté de la recherche et
coche un ou plusieurs tags. **Tags du board**, dans le même menu, ouvre le catalogue :
renomme un tag, change sa couleur, fusionne-le dans un autre (**Fusionner dans**) ou
supprime-le. Le supprimer l’enlève de ses cartes ; les cartes restent.

Les agents taguent les cartes qu’ils créent ou modifient. Dans **Tags du board**, le
propriétaire du projet peut désactiver **Les agents peuvent créer des tags** : les agents ne réutilisent alors que
les tags existants.

## Relier des cartes entre elles

Les relations disent comment deux cartes dépendent l’une de l’autre. Ouvre une carte, va à
**Relations** dans **Détails**, clique sur **Ajouter une relation**,
choisis le type, trouve l’autre carte par son numéro ou son titre, puis clique sur
**Ajouter le lien**.

Les types : **Bloque** et **Est bloqué par**,
**Est lié à**, **Est un doublon de** et
**A pour doublon**, **Contient la sous-carte** et **Est une sous-carte de**,
**Remplace** et **Est remplacé par**. Une relation apparaît sur les
deux cartes, chacune avec le sens correspondant. Les relations sont informatives : elles restent dans
Sillage, même pour les cartes issues de GitHub, et elles ne bloquent rien.

## Lier des pull requests GitHub

Quand le dépôt du projet est sur GitHub, une carte a aussi une ligne **Pull requests**. **Lier une pull request** y rattache une pull request ouverte et montre son état. Voir [Relire les pull requests GitHub](review-pull-requests.md).

## Afficher les issues GitHub d’un dépôt

Tu peux relier le board à un dépôt GitHub. Ses issues apparaissent alors comme des cartes à côté
de tes cartes locales ; les commentaires arrivent dans le fil de chaque carte, et déplacer une carte
met à jour son issue.

1. Ajoute d’abord un jeton GitHub dans **Réglages › Accès git** (voir
   [Secrets et accès Git](secrets-and-git.md)). Sillage lit et écrit les issues avec lui.
2. Sur le board, clique sur **Relier à GitHub**. Seul le propriétaire du projet voit le
   bouton.
3. Saisis le **Dépôt** sous la forme `owner/name` (il est prérempli depuis le remote
   origin du projet quand il y en a un).
4. Choisis ce que deviennent les **Nouvelles cartes** : **Locales**
   (une carte reste dans Sillage jusqu’à ce que tu la publies) ou
   **Sur GitHub** (chaque carte créée ici, par toi ou par un agent, devient une
   issue).
5. Si tu veux, limite à **Seulement les issues avec le label**, et règle **Garder les issues fermées (jours)**,
   la durée pendant laquelle les issues fermées restent sur le board.
6. Clique sur **Relier**.

Sous **Colonnes et labels**, règle les labels qui marquent En cours et À vérifier côté GitHub,
qui ne connaît que ouvert et fermé. **Terminé** ferme l’issue,
**Abandonné** la ferme comme non planifiée.

Une fois relié, un filtre (**Origine des cartes**) montre les cartes
**Toutes**, **Locales** ou **GitHub**.
Clique sur le nom du dépôt au-dessus du board pour rouvrir la fenêtre,
**Synchroniser** ou (le propriétaire) **Délier**. Délier ne change rien
sur GitHub : les cartes GitHub sans sessions, fichiers ni notes locales quittent le board, les autres
restent comme cartes locales, et **Garder toutes les cartes GitHub, en cartes locales** les garde toutes.

Sur une carte issue d’une issue, le menu **GitHub** propose un lien vers l’issue sur
GitHub et **Ne plus suivre l'issue**. Une carte locale peut être envoyée avec
**Publier sur GitHub** : elle devient une issue, publique si le dépôt l’est. Une note sur une
carte liée à une issue peut aussi être publiée en commentaire de l’issue, publique si le dépôt l’est.

L’onglet **Maintenance** de la même fenêtre fait ouvrir des sessions par
les nouvelles issues et les commentaires ; il est traité dans
[webhooks et issues](webhooks-and-issues.md).

## Lancer une session depuis une carte

1. Clique sur le bouton de lancement d’une carte, qui apparaît quand tu la survoles (ou sur
   **Lancer une session** / **Nouvelle session** au pied de la carte ouverte).
   **Terminé** et **Abandonné** ne le proposent que sur la carte ouverte.
2. Choisis le **CLI** (quand plusieurs sont installés), puis le modèle et l’effort.
   La fenêtre se rouvre sur tes derniers choix.
3. Dans un projet Git, choisis le **Dossier de travail** : **Worktree de la carte**
   (par défaut : un [worktree](worktrees.md) par carte, pour que les sessions en parallèle ne
   partagent pas de dossier ; une carte qui en a déjà un le reprend) ou
   **Dossier du projet**.
4. Écris si tu veux une **Consigne en plus** ; les dernières sont proposées sous
   **Consignes récentes**. Quand le projet a des topics, choisis aussi le
   **Topic**, voir [topics](topics.md).
5. Clique sur **Lancer**. Le board reste ouvert, et une notification mène à la
   nouvelle session.

Choisis **Plus d'options** pour ouvrir la page complète de [nouvelle conversation](conversations.md).
Sur ordinateur, tu peux modifier le premier message, ajouter des pièces jointes et mentionner
un fichier. Vérifie le dossier de travail avant l’envoi. Cette page te propose le worktree
de la carte si elle en a un, sinon le dossier du projet. Pour en créer un, choisis **Nouveau worktree...**.

Une carte en **À faire** passe en **En cours** quand une session
démarre depuis elle. Une fois que la carte a des sessions,
**Reprendre la session** dans son panneau rouvre la plus récente.

Pour lancer plusieurs cartes d’un coup, clique sur **Sélectionner**, choisis les cartes (ou
<kbd>Maj</kbd>-clic), puis **Lancer**. Chaque carte a sa propre session ; un refus
n’arrête pas les autres, et les échecs sont listés.

Tant qu’une session travaille sur une carte, une lumière en fait le tour ; un point ambré dit qu’une
session t’attend. La carte indique aussi combien de sessions et de cartes liées elle a, et l’état des worktrees utilisés. Pendant que tu modifies son texte, **Enregistrer** prend la place
des boutons de lancement.

## Rattacher une session à une carte

Les sessions lancées depuis une carte lui sont rattachées. Pour toute autre session du projet, ouvre
la conversation et utilise le bouton carte de son en-tête : **Lier à une carte**. Cherche par
numéro, titre ou tag, choisis la carte, et le board compte la session comme du travail sur elle.
Seul le propriétaire de la conversation peut la rattacher ou la détacher
(**Détacher**). Les agents peuvent faire de même avec leurs outils du board et,
dans le projet, modifier des cartes, laisser des notes, créer des cartes et fermer ou rouvrir des
issues liées ; le propriétaire du projet peut désactiver cette famille d’outils, voir
[outils des agents](agent-tools.md).

## Voir la carte à côté de la conversation

Une session rattachée affiche le numéro et le titre de la carte dans son en-tête, et
**Carte**, dans le panneau latéral, contient la carte entière : modifie-la, ajoute des
notes, change sa colonne. Le bouton carte de l’en-tête l’affiche ou la masque. Pour la remplacer par une
autre, **Changer de carte** est dans le menu **Plus** de la carte
(**Changer** sur un téléphone).
