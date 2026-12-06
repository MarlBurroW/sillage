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
3. Tape dedans. L’onglet nomme le dossier (un worktree affiche le nom de son répertoire, le dossier du projet affiche **workspace**).

Un terminal continue de tourner quand tu fermes le panneau, changes d’onglet ou quittes la page. Un point vert sur l’onglet signifie que le shell est vivant, gris qu’il est terminé, rouge qu’il s’est terminé sur un code d’erreur. Ferme un onglet avec sa croix.

- Sélectionne du texte pour le copier, colle avec <kbd>Ctrl</kbd> + <kbd>V</kbd> ou un clic droit, interromps avec <kbd>Ctrl</kbd> + <kbd>C</kbd>. La ligne sous le terminal rappelle ces touches.
- Un projet contient au plus 6 terminaux. Ils appartiennent au projet : toute personne qui peut l’ouvrir les voit, et ils sont les mêmes sur chaque appareil.
- Après un redémarrage de Sillage, un shell qui tournait s’affiche avec son dernier écran ; clique sur **Relancer ici** pour en démarrer un nouveau dans le même dossier.
- Les terminaux Windows ouvrent PowerShell, de préférence PowerShell 7 s’il est installé.

> [!NOTE]
> Un terminal est un vrai shell sur l’hôte, sous le compte de Sillage. Sur Server, les membres d’un projet partagé peuvent aussi s’en servir.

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

- le bouton **Actions** de l’en-tête, dont le badge compte les services en cours ;
- l’onglet **Actions** du panneau ;
- la palette de commandes (**La palette**).

Chaque ligne a un bouton principal qui suit son état : **Lancer**, **Arrêter** pour un service en cours, ou un moyen d’afficher la sortie d’une tâche en cours. La ligne dit où elle en est : **Jamais lancée**, en cours avec ses ports d’écoute, ou comment le dernier lancement s’est terminé. Le pied de liste indique où elle s’exécute : **S’exécute dans le worktree de cette conversation.** ou **S’exécute à la racine du projet.**

Un lancement te laisse où tu es. À la fin, une notification le signale (par exemple **Réussie**, ou le code de sortie) avec un bouton pour afficher la sortie ; pour un service, la notification propose d’ouvrir l’application dès qu’elle écoute.

Pour un service, le menu propose aussi **Relancer** et, sous systemd, **Suivre le journal**. Pour une tâche, **Voir la dernière sortie** rouvre son terminal.

## Relire une action proposée par un agent

Les agents peuvent écrire des actions quand leur travail montre une commande que tu voudras relancer, et ils peuvent lancer des actions et lire la dernière sortie. Une commande qu’ils ont écrite ne s’exécute pas avant ton approbation, et si un agent change plus tard la commande, le dossier ou l’adresse, on te redemande.

1. Une action proposée affiche **À relire**, et un point sur le bouton éclair et un compteur sur l’onglet **Actions** te le signalent. Le fil la mentionne aussi.
2. Clique sur **Relire**.
3. Lis la commande, puis clique sur **Valider**.

Approuver n’est pas exécuter : ensuite, l’action ne tourne que quand toi, ou un agent, la lancez. Une action que tu crées toi-même est déjà approuvée.
