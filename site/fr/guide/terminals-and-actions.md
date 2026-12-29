# Utiliser les terminaux et les actions de projet

> Ouvre des shells à côté de la conversation, et enregistre tes commandes récurrentes (tests, serveurs de dev, scripts) comme actions de projet à lancer en un clic, y compris celles que les agents te proposent.

- Où : **Le panneau › Terminaux**
- Où : **Le panneau › Actions**
- Où : **Actions** (adresse dans Sillage `/p/:project/c/new`)
- Où : **La palette**
- Qui : Toute personne qui peut ouvrir le projet, membres d’un projet partagé compris, utilise les terminaux et crée, modifie, lance et supprime les actions. Une action écrite par un agent doit être approuvée avant de s’exécuter.
- Éditions : Desktop et Server

Le panneau contient un shell pour les vérifications à la main, et la liste des actions du projet : des commandes nommées que tu lances d’un bouton au lieu de les retaper. Les deux travaillent dans le dossier de la conversation, worktree compris, ou dans le dossier du projet quand tu n’es pas dans une conversation.

## Ouvrir un terminal

1. Ouvre l’onglet **Terminaux** du panneau.
2. Clique sur **Nouveau terminal**. Un shell s’ouvre dans le dossier de travail de la conversation, ou dans le dossier du projet depuis une vue de projet.
3. Tape dedans. L’onglet nomme l’endroit où se trouve le shell et suit tes `cd` : **workspace** pour le dossier du projet, sinon le nom du répertoire (un worktree affiche le sien).

Un terminal continue de tourner quand tu fermes le panneau, changes d’onglet ou quittes la page. Un point vert sur l’onglet signifie que le shell est vivant, gris qu’il est terminé, rouge qu’il s’est terminé sur un code d’erreur. Un anneau autour du point signale une sortie que tu n’as pas encore vue, et une cloche un terminal qui a sonné pendant que tu regardais ailleurs. Double-clique sur un onglet pour le renommer, fais-le glisser pour le déplacer, et ferme-le avec sa croix (une action du projet encore en cours demande d’abord confirmation). Sur un écran tactile, garde le doigt posé sur un onglet pour le renommer, le fermer ou copier son chemin, et déplace-le de là pour faire glisser l’onglet. L’ordre est celui du projet, le même sur chaque appareil.

- Un projet contient au plus 6 terminaux. Ils appartiennent au projet : toute personne qui peut l’ouvrir les voit, et ils sont les mêmes sur chaque appareil.
- Les terminaux Windows ouvrent PowerShell, de préférence PowerShell 7 s’il est installé.

> [!NOTE]
> Un terminal est un vrai shell sur l’hôte, sous le compte de Sillage. Sur Server, les membres d’un projet partagé peuvent aussi s’en servir.

## Travailler dans un terminal

- Sélectionne du texte pour le copier (ou <kbd>Ctrl</kbd> + <kbd>Maj</kbd> + <kbd>C</kbd>), colle avec <kbd>Ctrl</kbd> + <kbd>V</kbd> ou un clic droit, interromps avec <kbd>Ctrl</kbd> + <kbd>C</kbd>. **Raccourcis du terminal**, dans le menu **Plus**, rappelle ces touches. Au clavier, <kbd>Maj</kbd> + <kbd>F6</kbd> sort du terminal : <kbd>Tab</kbd> et <kbd>F6</kbd> vont au shell.
- **Rechercher** (<kbd>Ctrl</kbd> + <kbd>Maj</kbd> + <kbd>F</kbd>) cherche dans l’historique : <kbd>Entrée</kbd> passe au résultat suivant, <kbd>Maj</kbd> + <kbd>Entrée</kbd> au précédent.
- **Texte plus grand** et **Texte plus petit** (<kbd>Ctrl</kbd> + <kbd>=</kbd> et <kbd>Ctrl</kbd> + <kbd>-</kbd>, <kbd>Ctrl</kbd> + <kbd>0</kbd> pour revenir) changent la taille du texte sur cet appareil.
- Clique sur une adresse `localhost` affichée par un serveur de dev : elle s’ouvre dans l’onglet [Aperçu](previews.md), sur ce port et cette page. <kbd>Ctrl</kbd> + clic (<kbd>Cmd</kbd> sur macOS) l’ouvre plutôt dans un onglet du navigateur. Les autres liens s’ouvrent dans un nouvel onglet. Sur Server sans domaine d’aperçu, les liens `localhost` s’ouvrent dans un onglet du navigateur.
- Sélectionne une erreur et clique sur **Envoyer la sélection à l’agent** : elle arrive dans le composeur, en bloc de code.
- Sur un écran tactile, un toucher ouvre le clavier et le doigt fait défiler l’historique ; **Revenir à la fin** ramène à la dernière ligne. Garde le doigt posé sur un mot pour le sélectionner : une barre propose **Copier**, **Coller**, **Tout sélectionner** et **Envoyer à l’agent**.
- Sur un téléphone ou une tablette, une rangée de touches ajoute **Échap**, Tab, Ctrl (pour la prochaine touche tapée), Ctrl+C, les flèches, quelques symboles, **Coller** et **Copier**.

## Connexion, appareils et redémarrages

- Quand la connexion tombe (un portable qui sort de veille, un téléphone qui change de réseau), le terminal se reconnecte tout seul et redessine son écran.
- Un terminal ouvert sur deux appareils a une seule taille. L’appareil sur lequel tu tapes la fixe, et l’autre affiche la même grille jusqu’à ce que tu cliques dedans ou utilises le bouton dans son coin.
- Après un redémarrage de Sillage, un terminal qui tournait affiche son dernier écran. **Relancer ici** démarre un nouveau shell dans le même onglet et le même dossier, sous cet écran ; le terminal d’une action propose **Relancer**.
- Un programme qui fait sonner le terminal (par exemple `printf '\a'` à la fin d’un long build) pendant que personne ne le regarde envoie une notification à la personne qui l’a ouvert : un toast, ou un push sur Server. Coupe-la avec **Cloches des terminaux** dans les [réglages des notifications](activity-and-notifications.md).

## Laisser un agent lire un terminal

Les agents du projet peuvent lister les terminaux du panneau et lire ce que l’un d’eux affiche, sans les couleurs : demande « regarde l’erreur dans mon terminal » au lieu de la coller. Ils ne peuvent pas taper dans tes terminaux. Ces outils font partie de **Actions et terminaux** dans les [outils des agents](agent-tools.md).

## Enregistrer une action

Les actions appartiennent au projet et sont visibles par tous ceux qui le voient. Un projet en contient jusqu’à 30.

1. Clique sur le bouton éclair **Actions** dans l’en-tête de la conversation (le board et la page de nouvelle conversation l’ont aussi), puis sur **Nouvelle action**. Ou ouvre l’onglet **Actions** du panneau et clique sur **Nouvelle action**.
2. Donne un **Libellé** et choisis le **Nature** :
   - **Tâche** : une commande qui se termine. Elle s’exécute dans un terminal du panneau et garde sa sortie et son code de retour.
   - **Service** : une commande qui continue de tourner, comme un serveur de dev. Sous Linux avec systemd, elle s’exécute en arrière-plan comme unité utilisateur, survit aux redémarrages de Sillage et apparaît dans les [services](services-and-resources.md) ; ailleurs, elle tourne dans un terminal du panneau.
3. Saisis la **Commande**. Ton shell de connexion l’exécute (Git Bash sous Windows), et rien n’est écrit dans le dépôt.
4. Si tu veux, renseigne un **Dossier** (relatif au worktree, sans `..`), une **Description** et, pour un service, une **Adresse** affichée comme lien tant qu’il tourne, où `{port}` devient le port d’écoute.
5. Clique sur **Créer**.

**Plus** sur une ligne propose **Modifier** et **Supprimer** (le bouton disparaît pour tout le monde ; un service s’arrête).

## Lancer une action

Lance-la depuis l’un de ces endroits :

- le bouton **Actions** de l’en-tête, dont le badge compte les services en cours : un clic sur l’un d’eux montre sa sortie, et une ligne à part l’arrête ;
- l’onglet **Actions** du panneau ;
- la palette de commandes (**La palette**).

Chaque ligne a un bouton principal qui suit son état : **Lancer**, **Arrêter** pour un service en cours, ou un moyen d’afficher la sortie d’une tâche en cours. La ligne dit où elle en est : **Jamais lancée**, en cours avec ses ports d’écoute, ou comment le dernier lancement s’est terminé. La liste indique où elle s’exécute : **S’exécute dans le worktree de cette conversation.** ou **S’exécute à la racine du projet.**

Un lancement te laisse où tu es. À la fin, une notification le signale (par exemple **Réussie**, ou le code de sortie) avec un bouton pour afficher la sortie ; pour un service, la notification propose d’ouvrir l’application dès qu’elle écoute.

Quand un service tourne, un bouton **Relancer** à côté de **Arrêter** le redémarre en un clic ; sous systemd, le menu propose aussi **Suivre le journal**. Pour une tâche, **Voir la dernière sortie** rouvre son terminal.

## Relire une action proposée par un agent

Les agents peuvent écrire des actions quand leur travail montre une commande que tu voudras relancer, et ils peuvent lancer des actions et lire la dernière sortie. Une commande qu’ils ont écrite ne s’exécute pas avant ton approbation, et si un agent change plus tard la commande, le dossier ou l’adresse, on te redemande.

1. Une action proposée affiche **À relire**, et un point sur le bouton éclair et un compteur sur l’onglet **Actions** te le signalent. Le fil la mentionne aussi.
2. Clique sur **Relire**.
3. Lis la commande, puis clique sur **Valider**.

Approuver n’est pas exécuter : ensuite, l’action ne tourne que quand toi, ou un agent, la lancez. Une action que tu crées toi-même est déjà approuvée.
