# Créer et gérer des projets

> Un projet est un dossier de travail avec ses conversations, son board, ses fichiers et ses réglages ; crée-le depuis un dossier, un clone ou un exemple, puis partage-le, lie d’autres dossiers ou supprime-le.

- Où : **Ajouter au rail > Nouveau projet** (adresse dans Sillage `/projects/new`)
- Où : **Réglages du projet › Général** (adresse dans Sillage `/p/:project?section=general`)
- Où : **Réglages du projet › Agents** (adresse dans Sillage `/p/:project?section=agents`)
- Qui : Les réglages d’un projet, son propriétaire. Les membres d’un projet partagé (Server) y travaillent et lisent ses réglages. Chacun crée ses propres projets.
- Éditions : Desktop et Server

Un projet relie un dossier de l’hôte à tout ce que Sillage garde autour : conversations, board, tâches planifiées, fichiers, worktrees, consignes, mémoire et réglages. Les agents travaillent dans ce dossier. Chaque projet a son espace dans le rail, et sa colonne liste ses vues et ses sessions.

## Créer un projet

1. Clique sur **Ajouter au rail** (le plus sous les marques de projets du rail), puis sur **Nouveau projet**. Dans la palette, la commande s’appelle **Ajouter un projet**.
2. Choisis d’où vient le dossier :
   - **Nouveau dossier** crée un dossier vide.
   - **Dossier existant** pointe vers un dossier déjà présent sur l’hôte.
   - **Cloner un dépôt** récupère un dépôt distant, puis crée le projet dessus.
   - **Projet d’essai** écrit un petit dépôt avec des tests qui échouent exprès, pour essayer un agent sans risque.
3. Réponds à la seule question posée (un nom, un dossier ou un dépôt), puis clique sur le bouton du champ (**Créer le projet** pour un dossier). Sillage ouvre la première conversation du projet. Sur téléphone, le formulaire est sur une page, avec le bouton en bas ; après un clonage, **Ouvrir le projet** t’y emmène.

Pour choisir un dossier ailleurs que là où Sillage le propose, clique sur le chemin affiché, ou sur **Parcourir** pour un dossier existant. Dans l’application Desktop, c’est le sélecteur de dossiers du système qui s’ouvre. Dans un navigateur, y compris à distance sur Desktop, tu parcours les dossiers de la machine hôte, ou tu saisis un chemin. Si tu annules, rien ne change.

### Nouveau dossier

Donne le **Nom du projet**. Dessous, le chemin final s’écrit au fur et à mesure : le **Dossier des projets**, que Sillage retient pour le projet suivant, puis le **Nom du dossier**, qui suit le nom tant que tu ne le modifies pas. La première fois, Sillage propose `projects` dans ton dossier personnel ; un dossier des projets qui n’existe pas encore est créé avec le projet. Si un dossier non vide porte déjà ce nom, Sillage le dit et propose de l’ajouter tel quel, ou d’ouvrir le projet qu’il est déjà.

> [!WARNING]
> Si le dossier des projets est lui-même un projet, ou porte le nom du nouveau dossier, Sillage prévient que le dossier serait imbriqué dedans (**Ajouter ce dossier tel quel** enregistre le dossier tel quel).

### Dossier existant

Tape le début du **Dossier principal** : les dossiers qui correspondent s’affichent sous le champ. <kbd>↓</kbd> entre dans la liste, <kbd>→</kbd> ouvre un dossier, <kbd>←</kbd> remonte, <kbd>Entrée</kbd> choisit ; un double-clic ouvre aussi un dossier. La liste repère les dépôts Git et les dossiers qui sont déjà un projet. Rien n’est créé ni modifié dans le dossier.

### Cloner un dépôt

Colle l’adresse du dépôt, ou choisis-en un dans ton compte GitHub quand un accès Git à GitHub est enregistré. Sillage propose le nom et le dossier à partir de l’adresse. L’avancement du clonage s’affiche dans le champ, puis la première conversation s’ouvre d’elle-même. Les dépôts privés demandent un accès Git enregistré : vois [secrets et accès Git](secrets-and-git.md).

### Autres choix

Ils tiennent sous le champ (sous le formulaire, sur téléphone) :

- **Dossiers liés** : rattache d’autres dossiers dès le départ (voir plus bas).
- **Visibilité** (Server seulement) : **Privé** ou **Partagé**.
- **Consignes du projet** (sauf pour le projet d’essai) : où vivent les consignes du projet. Vois [consignes et mémoire](instructions-and-memory.md).

## Garder des projets dans le rail

Le rail montre les projets que tu y gardes. **Ajouter au rail** liste les autres sous **Autres projets** : ouvre-en un, ou garde-le dans le rail. **Gérer les projets** liste tous les projets que tu peux ouvrir, les tiens et les partagés. Pour sortir un projet du rail, fais un clic droit sur sa marque (sur un écran tactile, garde le doigt posé dessus), ou passe par le menu `…` de sa colonne, et choisis **Retirer du rail**. Fais glisser les marques pour les réordonner. Cela ne change que ton rail, jamais le projet.

## Réglages du projet

Ouvre **Réglages du projet** depuis la marque du projet dans sa colonne, ou depuis la vue **Réglages**. La page a une section par sujet : **Général**, **Agents**, **Consignes**, **Mémoire**, **Skills**, **MCP** et **Navigateurs**. Pour un dépôt Git, les [worktrees](worktrees.md) ont leur propre page sur ordinateur et une section ici sur téléphone. Si `origin` pointe vers GitHub, **Pull requests** permet de régler le [suivi des PR](pull-requests.md). L’adresse `/p/:project?section=<nom>` ouvre directement une section.

Le propriétaire les voit toutes et les modifie. Un membre d’un projet partagé les lit sans rien changer, et ne voit pas **Agents** ; **Général** affiche le nom du propriétaire et le dossier.

### Général

1. Ouvre **Général**.
2. Modifie le **Nom**, le **Dossier principal** ou la **Visibilité**.
3. Clique sur **Enregistrer**, ou sur **Annuler** pour abandonner les modifications.

Si des conversations existent, un changement de chemin est signalé : elles reprennent dans le nouveau dossier, tandis qu’un agent en cours garde l’ancien jusqu’à son prochain démarrage.

L’interrupteur **Points de reprise par tour** s’applique tout de suite. Vois [fichiers, éditeur et Git](files-editor-git.md#checkpoints-autour-de-chaque-tour).

### Image

Sous **Image du projet**, clique sur **Choisir une image** (PNG, JPEG, GIF, WebP ou SVG), puis plus tard sur **Remplacer l'image** ou **Retirer**. L’image repère le projet dans le rail. Sans image, les agents sont invités à trouver un logo dans le dépôt ou à dessiner un substitut ; il est remplacé dès que le projet a une vraie image.

### Dossiers hors du dépôt

**Dossiers liés** liste des dossiers en plus, comme une expérience à côté du dépôt.

1. Dans **Général**, clique sur le champ **Dossiers liés**. Sur un téléphone, touche ensuite **Lier un dossier**.
2. Choisis un dossier de l’hôte.
3. Pour en retirer un, clique sur le bouton de déliaison à côté de son chemin.

Les dossiers liés apparaissent dans le panneau Fichiers de chaque session du projet, sur tous tes appareils, et le sélecteur de dossier les range sous **Dossiers du projet**. Le dossier de travail de l’agent ne change pas. Un agent qui travaille pour le propriétaire du projet peut aussi lier un dossier qu’il a créé. Les membres voient la liste sans pouvoir la modifier.

## Partager un projet

Sur Server, un projet est **Privé** (visible par toi seul) ou **Partagé** (visible par tous les comptes). Change-le sous **Général**. Desktop n’a qu’un compte et pas ce choix.

Les membres d’un projet partagé lancent des conversations et utilisent le board, les actions, les terminaux, les fichiers, les worktrees et les tâches planifiées. Ils lisent les réglages, consignes, mémoire, skills et serveurs MCP du projet sans les modifier. Un administrateur n’a aucun droit de plus dans un projet qui n’est pas le sien. Vois [utilisateurs et permissions](users-and-permissions.md).

## Laisser un projet agir sur tes autres projets

Par défaut, les sessions d’un projet restent dedans. Pour qu’elles puissent chercher dans l’historique de tes autres projets, lire et modifier des cartes, lancer des actions et y démarrer des sessions :

1. Ouvre **Réglages du projet › Agents**.
2. Dans **Outils des agents**, sous **Portée**, active **Agir sur mes autres projets**.

Seul le propriétaire le peut. Le réglage joue aussi dans les sessions déjà en cours. Chaque session agit avec les droits de son propre compte, et les interrupteurs d’outils de chaque projet continuent de s’y appliquer. Réglage coupé, un agent interrogé sur un autre projet t’indique que le réglage existe.

## Supprimer un projet

1. Ouvre **Général**.
2. En bas, clique sur **Retirer** et confirme.

La suppression arrête les sessions et les terminaux du projet et efface de Sillage ses conversations, son board, ses pièces jointes, ses skills de projet et ses réglages. Le dossier sur disque n’est pas touché. Seul le propriétaire peut retirer un projet, projet d’essai compris.
