---
source: 7b71a117880f
title: Atteindre Sillage depuis un téléphone ou un autre ordinateur
nav: Accès distant
summary: Relie tes installations de Sillage, ouvre une instance depuis tes autres appareils et configure les notifications push.
who: Chaque compte gère ses liaisons. La détection et le partage sur le réseau local sont réservés aux administrateurs. Régler l’adresse et, sur Desktop, l’accès à distance, revient aux administrateurs. Chaque compte active les notifications pour ses propres appareils.
editions: [desktop, server]
where: ["{{ui:settings.title > features.machines}} | /settings/machines", "{{ui:settings.title > settings.section.remoteAccess}} | /settings/acces-distant", "{{ui:settings.title > settings.section.notifications}} | /settings/notifications", "{{ui:settings.title > settings.section.about > about.tour.welcome}} | /settings/a-propos"]
keywords: [machines liées, plusieurs instances, réseau local, association, CLI distant, activité distante, actions distantes, dictée à distance, recherche de sessions distantes, quotas distants, worktree distant, fichiers distants, éditeur distant, pièces jointes distantes, Git distant, terminal distant, aperçu distant, mentions, mDNS, ouvrir en déplacement, utiliser le téléphone, reprendre sur téléphone, téléphone, tablette, mobile, tailscale, serve, vpn, https, pwa, installer l’app, écran d’accueil, push, notifications, qr code, cloudflare tunnel, wireguard, adresse publique]
features: [remote-access, notifications, linked-machines]
related: [getting-started, desktop-or-server, install-server, install-desktop, activity-and-notifications, users-and-permissions]
---

Fermer le navigateur n’arrête pas un agent : tu peux lancer un tour à ton bureau et le suivre depuis ton téléphone. Il te faut un chemin de cet appareil jusqu’à la machine qui fait tourner Sillage, de préférence en HTTPS. Un VPN apporte la connexion, pas la puissance de calcul : si l’hôte s’endort, Sillage devient indisponible et les agents s’arrêtent.

La façon de procéder dépend de l’édition.

## Relier deux installations de Sillage

Ouvre {{ui:settings.title > features.machines}} sur les deux ordinateurs. Desktop et Server peuvent se connecter directement l’un à l’autre. Une liaison fonctionne dans un sens. L’ordinateur qui héberge le projet exécute le CLI et garde ses comptes, ses fichiers et ses réglages. Il doit rester éveillé avec Sillage ouvert. Répète l’opération dans l’autre sens si besoin.

### Sur le même réseau local

1. Sur la machine qui héberge le projet, ouvre {{ui:machines.grants}} et active {{ui:machines.lan}}. Choisis son adresse IPv4 privée sur un réseau de confiance. Garde cet onglet ouvert.
2. Sur l’autre machine, choisis {{ui:machines.links > machines.connect > machines.local}}. Sélectionne l’ordinateur dans {{ui:machines.nearby}} ou choisis {{ui:machines.manual}} et saisis son nom local (par exemple `studio.local`) ou son adresse IPv4 privée. Clique sur {{ui:machines.request}}.
3. Sur la première machine, ouvre {{ui:machines.verify}}. Compare les trois groupes sur les deux écrans. Refuse toute demande inattendue ou dont le code diffère. Nomme l’appareil et partage tous les projets ou sélectionne ceux que tu veux partager. Si tu veux aussi ouvrir les fichiers, coche {{ui:machines.files.share}} avant de cliquer sur {{ui:machines.approve}}. L’accès reste en lecture seule sauf si tu coches {{ui:machines.write}}.
4. Sur l’autre machine, confirme que les codes correspondent et clique sur {{ui:machines.finish}} dans les trois minutes.

La liaison locale fonctionne sans compte Tailscale. Le partage et la détection des machines voisines demandent un compte administrateur. Si macOS te demande d’autoriser Sillage à accéder au réseau local, accepte. L’ordinateur annonce son nom par mDNS. La liaison chiffrée utilise le port TCP 17319 sur l’adresse choisie. Certains réseaux invités bloquent la détection.

Si l’adresse change sur la même carte réseau et le même sous-réseau, Sillage peut retrouver l’ordinateur automatiquement. Sinon, vérifie l’adresse de partage sur la machine du projet. Sur l’autre machine, ouvre {{ui:machines.links > machines.view > machines.changeAddress}} et saisis la nouvelle IPv4 privée ou le nom local. Sillage vérifie le certificat enregistré lors de l’association avant d’utiliser cette adresse. Le nom de la machine seul ne suffit pas.

### Avec une invitation

Une invitation fonctionne aussi en HTTPS. Sur Desktop, active d’abord l’accès à distance par Tailscale. Les deux ordinateurs doivent être connectés à Tailscale avec le compte du propriétaire. Sur Server, utilise son nom public HTTPS sur le port 443 ou son nom Tailscale Serve. L’ordinateur qui se connecte doit pouvoir joindre cette adresse directement.

1. Sur la machine qui héberge le projet, choisis {{ui:machines.grants > machines.invite}}. Nomme l’appareil, choisis le mode de connexion si proposé, les projets et les droits, puis clique sur {{ui:machines.create}}.
2. Transmets l’invitation en privé. Sur l’autre machine, ouvre {{ui:machines.links > machines.connect}}, sélectionne {{ui:machines.byCode}} si proposé et colle le code entier. Il contient déjà l’adresse, fonctionne une seule fois et expire au bout de dix minutes.

### Modifier les droits d’une machine

Sur l’ordinateur qui fait tourner les sessions, ouvre {{ui:settings.title > features.machines > machines.grants}} et choisis {{ui:machines.editAccess}} à côté de l’appareil. Tu peux modifier les projets et les outils accessibles sans refaire l’association. Choisis {{ui:apiTokens.projects.selected}} pour limiter le partage à ta sélection. {{ui:machines.everyProject}} inclut les projets futurs et tes discussions personnelles.

Si tu as besoin de {{ui:machines.write}}, coche cette case en premier. Passer de la lecture seule à l’écriture décoche les cases Fichiers et Git pour que tu confirmes les nouveaux droits. Retirer un projet ou le droit d’utiliser les terminaux ferme les terminaux ouverts par cette liaison dans les projets concernés. Vérifie d’abord ce qui tourne dedans.

### Suivre une session distante

Cherche le **petit écran sur l’icône du projet** dans le rail ou, sur téléphone, dans la rangée de {{ui:phoneNav.projects}}. Il signale un projet distant. Clique dessus pour voir les sessions du projet dans la colonne habituelle. Le nom de la machine apparaît sous le nom du projet et en tête du fil. Si deux projets portent le même nom, survole leur icône ou consulte la liste des projets pour les distinguer.

Sillage affiche d’abord les trois premiers projets de chaque machine dans l’ordre choisi sur celle-ci. Le bouton **+** du rail ou {{ui:phoneNav.projects.add}} sur téléphone retrouve tous les projets partagés. Recherche un projet ou une machine, puis choisis les projets à garder à portée de main. Ce choix suit ton compte sur ce Sillage. Pour masquer l’ensemble, désactive {{ui:machines.show}} dans {{ui:settings.title > features.machines}}. Le bouton {{ui:machines.view}} à côté d’une machine reste disponible.

Tu retrouves tes sessions non archivées dans les projets auxquels tu as encore accès. Le partage de tous les projets inclut les projets futurs et tes discussions personnelles. Ouvre {{ui:discussions.title}} et choisis le nom de la machine pour les consulter. L’accueil, les benchmarks et les tâches personnelles planifiées restent sur leur machine.

Pour en commencer une, ouvre {{ui:discussions.title}}, choisis la machine puis {{ui:discussions.new}} (le **+** en haut sur téléphone). Il faut partager tous les projets et autoriser l’écriture. Choisis un CLI et un modèle de cette machine. Tu peux joindre un fichier si la liaison le permet. Le premier envoi crée un dossier sur cette machine, en dehors de tes projets. Une ancienne version de Sillage peut proposer uniquement les discussions existantes.

Ouvre une session pour suivre sa réponse au fil de la rédaction. En **lecture seule**, tu vois le texte des messages. Avec le droit d’écriture, tu retrouves aussi la réflexion quand le CLI la fournit et le détail des outils. Déplie un appel pour charger sa commande et le résultat disponible. Si Sillage ne peut en montrer qu’un extrait, ouvre la session sur la machine du projet pour lire la suite.

### Suivre plusieurs ordinateurs à la fois

Ouvre Activité. Un petit écran et le nom de la machine distinguent les sessions distantes. Tant que Sillage reste ouvert, tu peux travailler ailleurs et recevoir une alerte quand un agent a besoin de toi. Si tu vois déjà la demande dans Activité, la bannière s’efface et la session reste en attente. Sur ordinateur, ouvre la session au-dessus du mur et ferme-la pour retrouver ta vue. Sur téléphone, tu peux répondre aux demandes simples dans Activité. Si des machines manquent, un indicateur te permet de réessayer la connexion ou de repérer une installation à mettre à jour.

Avec le droit d’écriture, les favoris et les non-lus suivent le compte sur la machine du projet. Ouvre le fil et va jusqu’au dernier message pour le marquer comme lu. Un coup d’œil au mur le laisse en non-lu. Le menu de la session permet aussi de la marquer comme lue ou de changer son étoile. En lecture seule, tu peux voir les sessions en cours et en attente sans partager ces repères personnels. Au réveil de l’appareil, consulte Activité pour retrouver ce qui a changé. La liaison ne relaie ni les notifications push ni l’historique des notifications.

Avec Ctrl + K (⌘ + K sur Mac), cherche une session distante par son titre. Pour chercher aussi dans les **messages**, tape au moins trois caractères et utilise l’icône d’écran {{ui:machines.searchMessages}}. Choisis un ordinateur ou {{ui:machines.searchAll}}. Seules les machines choisies reçoivent cette recherche. Ouvre un résultat pour retrouver le passage du fil.

Avec {{ui:machines.organize}}, tu peux classer une session dans un topic du projet. Dans son menu, choisis {{ui:shell.topics.moveTo}} puis un topic de la machine, {{ui:shell.topics.newFor}} ou {{ui:shell.topics.none}}. Sur téléphone, maintiens le doigt sur la session pour ouvrir ce menu. Le topic est visible par les autres membres du projet.

Ce menu te permet aussi de renommer ou d’archiver la session sur sa machine. Attends la fin du travail pour l’archiver. L’archivage **efface définitivement les points de restauration du code**. Tu peux restaurer la conversation depuis {{ui:machines.archives}} dans la liste du projet.

### Piloter un tour à distance

Le nom de la machine en haut du fil te dit où l’agent travaille. Si tu changes de projet, il continue sur cette machine. Tu peux remonter le fil sans que la suite de la réponse te ramène en bas. Sillage retient ta position de lecture quand tu quittes la session. Envoyer un message ramène au direct.

Pour retrouver une réponse, ouvre {{ui:conversation.search}} (Ctrl + F ou ⌘ + F) ou choisis {{ui:toolbar.tool.turns}} dans {{ui:toolbar.more}}. Ces commandes parcourent le fil accessible sur cette machine. Sur ordinateur, les traits à gauche du fil te ramènent à un tour. La barre reprend tes boutons épinglés. Sur téléphone, les deux commandes sont dans {{ui:toolbar.more}} en haut du fil.

- Écris dans le champ habituel. Pendant que l’agent travaille, {{ui:composer.send.queue}} garde ton message pour la suite. Tu peux reprendre le texte d’un message en attente, le retirer ou l’envoyer tout de suite avec {{ui:composer.steer.aria}} si le CLI le permet.
- Sur ordinateur, la flèche vers le haut dans le champ vide te mène à la demande en attente. Utilise les flèches pour choisir et Entrée pour répondre. Pendant le tour, Ctrl + Entrée (⌘ + Entrée sur Mac) envoie ta précision avec {{ui:composer.steer.aria}} quand ce bouton est disponible.
- Réponds aux questions dans le fil. Vérifie la commande avant de l’autoriser. Tu peux aussi revoir un plan ou remplir un formulaire. Les questions secrètes, les connexions par lien et les opérations dont Sillage ne peut pas afficher le détail complet demandent de revenir sur la machine du projet.
- Si l’agent délègue une tâche, choisis {{ui:toolcall.subagent.view}} sur l’appel. Le panneau {{ui:panel.agents.title}} suit son travail sur la même machine. Tu peux y ouvrir un autre sous-agent puis revenir d’un niveau. Seul le fil que tu ouvres est chargé en détail. Il faut une liaison en écriture.
- Quand le CLI le permet, {{ui:subagent.pane.stop}} arrête uniquement le sous-agent qui poursuit sa tâche en arrière-plan.
- Utilise {{ui:composer.stop}} pour interrompre le tour en cours. Sur ordinateur, tu peux aussi appuyer deux fois sur Échap. Les messages en attente peuvent lancer la suite. Retire-les si tu veux vider la file.

Un message distant peut contenir jusqu’à 32 000 caractères. Si tu colles un texte plus long, le champ le conserve en entier pour que tu puisses le raccourcir ou le répartir sur plusieurs messages.

Si la liaison se coupe, garde le fil ouvert. Sillage se reconnecte et vérifie quels messages sont arrivés. Si le navigateur autorise le stockage, tu peux retrouver ton brouillon ou ton envoi non confirmé en rechargeant le même onglet pendant 24 heures au maximum. En cas de doute, {{ui:outbox.resend}} réutilise le même identifiant de message. Recharger la page ne renvoie rien automatiquement. Fermer l’onglet ou te déconnecter peut effacer tes textes non envoyés. Une ancienne version sur la machine du projet peut n’afficher que les messages terminés et proposer moins de commandes.

Tape `/` au début du champ pour voir les commandes du CLI distant. Une nouvelle session tient compte du compte et du worktree choisis. Une session ouverte propose les commandes que son CLI a publiées. Pour résumer le contexte entre deux tours, utilise {{ui:conversation.compact.action}} ou `/compact` si le CLI le permet. Une commande avec des arguments ou des pièces jointes arrive au CLI sous forme de message.

Choisis {{ui:conversation.aside.open}} dans la barre du fil ou dans {{ui:toolbar.more}} pour poser une question sans interrompre le tour. Elle consomme le quota du compte distant. Tu peux reprendre la réponse dans ton brouillon avec {{ui:conversation.aside.toComposer}}. Fermer le panneau efface cet échange. Le CLI doit proposer les apartés et déjà connaître la conversation.

Tape `@@` pour citer une session du même projet sur la même machine. Choisis son titre ou passe par **+**. Le lien dans le fil ouvre la session distante. Ta recherche de titre reste sur le Sillage où tu écris.

Utilise le micro pour dicter un premier message ou une réponse. La dictée suit les réglages du Sillage où tu écris. Si tu envoies pendant que tu parles, Sillage attend les derniers mots. En cas d’erreur, tu retrouves ton brouillon pour le relire.

### Essayer une autre piste sur la même machine

Avec le droit d’écriture, survole un de tes messages et choisis {{ui:message.fork.action}}. Sur téléphone, utilise les trois points à côté du message. La branche s’ouvre avec les échanges précédents et le texte choisi dans le composeur. Reformule-le avant l’envoi. Joins à nouveau les fichiers si besoin. Le brouillon du fil d’origine reste en place.

Pour changer de CLI, choisis {{ui:conversation.handoff.menu}} dans la barre du fil ou dans {{ui:toolbar.more}}. La machine distante doit avoir un autre CLI installé et activé. Choisis son modèle, son compte et le budget de contexte. Le nouveau fil conserve le projet, le worktree et le topic d’origine. Tu peux rouvrir le fil source, écrire une nouvelle demande ou choisir {{ui:conversation.continuation.start}}. Ce bouton envoie une demande séparée et garde ton brouillon intact. Le transfert seul ne lance aucun tour.

### Régler le CLI d’une session distante

Avec le droit d’écriture, ouvre le projet distant et choisis {{ui:machines.new}} ou le **+** du bas sur téléphone. Le nom de la machine reste visible en haut. Si tu choisis Codex sur ton Mac du studio, c’est le Codex de ce Mac qui travaille sur ses fichiers.

1. Choisis l’un des CLI disponibles sur cette machine. Le dernier utilisé dans le projet est présélectionné s’il est disponible. Les boutons sont au-dessus du message sur ordinateur. Sur téléphone, touche le nom du CLI près du champ.
2. Compare les comptes sous le champ. Sur téléphone, touche la jauge sous le nom du projet ou ouvre la liste des CLI. Les pourcentages indiquent la part **déjà utilisée**. Si un autre compte a plus de marge, touche-le pour l’utiliser. Le choix reste le tien.
3. Clique sur le modèle pour le changer et régler l’effort de réflexion quand le modèle le propose. Sur téléphone, ce bouton ouvre tous les réglages. Sur ordinateur, {{ui:composer.settings.all}} à côté du modèle donne accès aux autres choix du CLI. Claude Code propose notamment {{ui:composer.setting.budget}} pour plafonner la dépense en dollars.
4. Près du champ, tu peux choisir un worktree ou un topic du projet. Avec {{ui:machines.organize}}, ouvre {{ui:draft.topic}} puis {{ui:shell.topics.newFor}} pour créer un topic sur cette machine. Si la destination disparaît avant l’envoi, Sillage te demande de revoir ce choix et garde ton texte.

Pour créer un worktree, la machine du projet doit aussi autoriser {{ui:machines.trees.create}}. Dans un dépôt Git qui a déjà un commit, ouvre {{ui:worktree.root.label}} puis {{ui:worktree.new}}. Indique la branche et, si nécessaire, son point de départ. Le worktree est créé sur cette machine dès que tu valides, avant l’envoi du message. Si la branche existe, Git la réutilise. Les hooks Git sont désactivés pendant cette création. Si la connexion se coupe, vérifie la liste avant de recommencer.

Tu peux commencer à écrire pendant la lecture des quotas. Sillage utilise les mesures gratuites ou les dernières limites connues par l’autre machine. Pour un abonnement Claude ajouté par jeton, cette page ne lance aucun tour payant pour actualiser la jauge. Les comptes facturés à l’usage, OpenCode et les agents ACP ajoutés n’ont pas de jauge commune.

Un brouillon reprend les valeurs par défaut du projet ou du compte distant. Tu peux les ajuster avant le premier envoi. Si tu changes de CLI puis reviens au premier, tu retrouves ses réglages dans le brouillon. Dans une session existante, chaque choix est enregistré sur sa machine. Si le CLI doit redémarrer pour l’appliquer, le réglage indique la valeur encore active. Les valeurs par défaut des autres sessions restent intactes.

Si le catalogue est indisponible, la sélection enregistrée reste affichée. Utilise {{ui:machines.retry}} pour relire la liste. Si l’autre machine a changé les réglages du brouillon entre-temps, tu peux reprendre ses valeurs en gardant ton texte. Sur une ancienne version de Sillage, les jauges, le choix du worktree ou certains réglages peuvent manquer.

Les connexions aux comptes et les réglages communs à toutes les sessions restent sur la machine du projet. Tu peux autoriser l’ouverture de nouveaux terminaux pendant l’association ou dans {{ui:machines.editAccess}}.

### Ouvrir les fichiers d’un projet distant

Sur la machine du projet, coche {{ui:machines.files.share}} quand tu acceptes une association ou crées une invitation. Cette option est désactivée par défaut. Pour une liaison existante, ouvre {{ui:machines.grants > machines.editAccess}}. Les dossiers partagés peuvent contenir des fichiers cachés, y compris des fichiers de configuration sensibles.

- Ouvre le panneau {{ui:panel.tab.files}} dans le projet distant. Son en-tête indique la machine. Parcours le dossier du projet ou le worktree choisi pour la session. À la racine, recherche un fichier par son nom. Les listes ne contiennent que les noms et les types d’entrées.
- Dans le fil, clique sur un chemin reconnu pour aller au fichier et, si elle est indiquée, à la ligne citée. Ouvre {{ui:machines.files.outputs}} pour retrouver ce que la session a produit. Dans une discussion personnelle, tu as accès aux résultats et aux pièces jointes de la discussion.
- Tu peux lire et télécharger les fichiers même avec une liaison en lecture seule. Sillage affiche les images PNG, JPEG, GIF et WebP jusqu’à 20 Mio. Pour les gros fichiers et les autres formats binaires, utilise {{ui:filetree.entry.download}}.

Avec {{ui:machines.write}}, modifie les fichiers texte UTF-8 existants jusqu’à 2 Mio. {{ui:editor.save}} écrit sur l’autre ordinateur. Si l’agent a changé le même fichier, utilise {{ui:editor.conflict.compare}} avant de choisir la version à garder. Le brouillon reste en mémoire tant que la page reste ouverte. Les résultats et les pièces jointes s’ouvrent en lecture seule.

Dans le composeur, tape **@** et choisis un fichier ou un dossier du projet pour le citer. Tab entre dans le dossier sélectionné. Pour joindre une copie du fichier tel qu’il est enregistré, utilise le trombone dans le panneau. Le menu **+** du composeur, le glisser-déposer et le collage envoient des fichiers de ton appareil vers la machine du projet. Tu peux joindre jusqu’à cinq fichiers de 20 Mio chacun, dès le premier message. Clique sur une pièce jointe dans le fil pour la rouvrir.

Pour gérer les fichiers et les dossiers, coche aussi {{ui:machines.workspace.entries}} sur la machine du projet. Utilise {{ui:machines.files.add}} pour créer un fichier ou un dossier. Le menu à côté de chaque entrée permet de la renommer, de la déplacer ou de la supprimer. Choisis un dossier de destination dans le même projet ou worktree. Vérifie la machine et le chemin avant de confirmer. Supprimer un dossier supprime aussi son contenu. Enregistre ou abandonne d’abord les modifications en attente dans ce dossier.

### Lancer une action du projet

Sur la machine du projet, active {{ui:machines.write}} et {{ui:panel.tab.actions}} pour cette liaison. Ouvre **⚡** dans la barre du fil distant ou dans {{ui:toolbar.more}}. Tu peux lancer une action approuvée dans le dossier de la session, arrêter un service ou consulter la dernière sortie de cette action pour le projet. Valide les propositions sur la machine du projet. Ce droit partage les commandes et leur sortie, même sans accès au terminal interactif.

L’onglet qui a lancé une tâche peut t’avertir quand elle se termine, même si tu as changé de projet. Ouvre l’alerte pour lire la sortie. Si elle est longue, Sillage en affiche la fin.

### Utiliser Git, un terminal et un aperçu à distance

Sur la machine du projet, choisis chaque autorisation séparément pendant l’association ou dans {{ui:machines.editAccess}}. Elles sont décochées par défaut. Le nom de la machine figure en haut du panneau. Sur téléphone, choisis l’outil en bas. Les outils correspondants doivent aussi être activés dans ton Sillage.

- **{{ui:panel.tab.git}}** affiche la branche, les changements, les diffs et l’historique du projet ou du worktree de la session. Le dossier doit être à la racine d’un dépôt Git. Même {{ui:machines.workspace.gitView}} permet de lire du contenu dans les diffs et l’historique. Avec {{ui:machines.workspace.gitEdit}}, utilise **+** et **−** pour inclure ou retirer des fichiers. Vérifie la branche et tous les fichiers préparés avant de valider, y compris ceux déjà préparés sur l’autre machine. Si la branche ou la sélection a changé, actualise et vérifie à nouveau. Le commit reste sur cette machine. La gestion des branches, la résolution des conflits et le push se font en dehors de ce panneau.
- **{{ui:panel.tab.terminals}}** ouvre un nouveau terminal dans le dossier choisi. Cette liaison peut retrouver les terminaux qu’elle a ouverts dans cette session. Si tu fermes le panneau, le terminal continue à tourner. Ferme le terminal lui-même pour l’arrêter. **Les commandes ont les droits du compte système, même en dehors du projet.**
- **{{ui:panel.tab.preview}}** ouvre une vue privée d’une application en cours d’exécution. Dans une session, lance ton serveur de développement depuis son terminal distant, par exemple avec `pnpm dev`, puis ouvre l’onglet. Si la liste est vide et que tu as accès au terminal, utilise {{ui:notifications.terminal.open}}. Si le projet est sur Mac ou Windows, active d’abord les terminaux à l’association pour pouvoir cocher {{ui:machines.workspace.previewLinked}}. Un site lancé depuis un terminal extérieur à Sillage ne figure pas dans la liste. Sous Linux, Sillage retrouve aussi les serveurs démarrés par l’agent de cette session. Choisis un serveur dans la liste. Si tu regardes l’aperçu depuis Server, configure son [domaine d’aperçu](previews.md). Desktop ouvre automatiquement un accès privé. Utilise {{ui:preview.pick}} sur une page compatible pour ajouter un élément à ton brouillon.

L’aperçu prend en charge les formulaires et les WebSockets pour le rechargement à chaud. Tes interactions peuvent modifier des données sur la machine du projet. Les applications qui exigent leurs propres cookies de connexion ou en-têtes d’autorisation peuvent ne pas fonctionner. La liaison ne permet ni de publier une démo publique ni d’ouvrir un port arbitraire.

> [!WARNING]
> Le droit d’écriture permet de voir ce que les outils lisent et renvoient, d’autoriser leurs actions et de choisir le compte connecté, le budget et les permissions du CLI. Le choix du projet limite les sessions visibles. Le CLI conserve les droits de l’utilisateur système de la machine. Réserve cet accès à tes appareils de confiance.

Choisis {{ui:machines.revoke}} dans {{ui:machines.grants}} sur la machine qui héberge le projet pour couper l’accès. Désactiver le partage local suspend les connexions locales. {{ui:machines.forget}} sur l’autre ordinateur supprime le lien enregistré. Révoquer l’accès ferme les terminaux ouverts par cette liaison et coupe les connexions en direct. Les agents continuent à travailler. Si tu veux simplement oublier le lien, ferme d’abord tes terminaux.

Quand tu oublies une machine, l’ancienne autorisation reste sur l’hôte. Tu peux la révoquer sur place. Pour relier à nouveau les deux ordinateurs sur le réseau local, accepte une nouvelle demande sur l’hôte, puis confirme que les codes correspondent sur l’autre ordinateur. Tu peux aussi utiliser une nouvelle invitation.

## Desktop : activer l’accès à distance

L’interface web de Desktop n’écoute que sur `127.0.0.1`. {{ui:settings.title > settings.section.remoteAccess}} l’ouvre à tes propres appareils via Tailscale Serve, sans rien ouvrir sur ta box. La section est réservée aux administrateurs et n’existe que sur Desktop.

1. Installe [Tailscale](https://tailscale.com/download) sur cet ordinateur et sur tes appareils, et connecte-les au même tailnet.
2. Ouvre {{ui:settings.title > settings.section.remoteAccess}} et active {{ui:remoteAccess.toggle.title}}. L’interrupteur reste éteint tant que Tailscale est absent, non connecté, ou que les certificats HTTPS sont désactivés pour le tailnet ; la page dit lequel.
3. Ouvre sur ton téléphone l’adresse affichée sous {{ui:remoteAccess.address.title}}, ou scanne son QR code. L’icône à côté de l’adresse la copie.

Sillage n’accepte que le compte Tailscale propriétaire de la machine. Un appareil connecté à ce compte est connecté à Sillage tout de suite, sans mot de passe. Les autres membres du tailnet, et les visiteurs passant par Funnel, sont refusés ; si la page avertit que Funnel est actif, désactive-le.

Si Tailscale ne laisse pas Sillage configurer Serve lui-même (sous Linux, il faut `sudo` à moins que ton compte soit l’opérateur de Tailscale), la page affiche la commande à lancer une fois. Tant que l’accès à distance est actif, l’app empêche l’ordinateur de s’endormir, même si l’écran peut s’éteindre ; quitter Sillage met fin à l’accès. Desktop n’a ni notifications push ni app installable : le téléphone utilise la page dans un navigateur.

## Server : choisir un chemin d’accès

Sillage Server écoute par défaut sur la boucle locale de l’hôte. Choisis une façon de l’atteindre, et garde la connexion propre à Sillage par-dessus.

| Chemin | Idéal pour |
| --- | --- |
| Tailscale avec Serve (recommandé) | Un accès privé depuis tes propres appareils |
| Un VPN existant comme WireGuard | Un réseau privé que tu gères déjà : ajoute le routage et un proxy inverse HTTPS |
| Cloudflare Tunnel avec Access | Un accès par navigateur sans VPN client : ajoute une politique Access, le tunnel seul ne vérifie pas l’identité |

Avec Tailscale, installe-le sur l’hôte et sur chaque appareil, connecte-les au même tailnet, puis sur l’hôte lance :

```bash
tailscale serve --bg --https=443 7317
tailscale serve status
```

Ouvre l’adresse exacte `https://<hôte>.<tailnet>.ts.net` affichée par Serve, pas l’adresse numérique du VPN. Vérifie-la depuis le téléphone en données mobiles. Serve reste privé à ton tailnet ; Funnel le publierait, ne l’utilise donc pas. Si le port 443 a déjà un mappage, choisis un autre port HTTPS. Windows avec WSL2, macOS et Docker ont leurs détails dans le [guide d’accès à distance](https://github.com/MarlBurroW/sillage/blob/main/docs/remote-access.md).

> [!WARNING]
> Les comptes Sillage font tourner des agents et un terminal sous le compte système de l’hôte. Limite l’accès aux personnes à qui tu fais confiance sur cette machine.

### Régler l’adresse publique

Sillage met son adresse dans les notifications, les URL de webhooks et les liens qu’il donne aux agents. Un administrateur la confirme dans la discussion de bienvenue, sur sa carte {{ui:welcome.address.title}}, sous {{ui:onboarding.address.public}}. Elle part de l’adresse qu’utilise ton navigateur.

Une fois une adresse enregistrée, Sillage ne répond plus que sur cet hôte, en plus de sa propre adresse locale sur l’hôte lui-même. Sillage vérifie que la nouvelle adresse répond, puis t’y emmène pour te reconnecter. Une adresse locale laissée telle quelle n’est pas enregistrée. Pour la régler plus tard, ouvre une discussion de bienvenue depuis {{ui:settings.title > settings.section.about > about.tour.welcome}} et demande l’adresse à l’agent. L’adresse peut aussi se régler avec `public_url` dans la table `[server]` du fichier de configuration ; celle enregistrée depuis la discussion l’emporte.

## Installer Sillage comme une app (Server)

Une app web installable demande du HTTPS. Dans la discussion de bienvenue, la carte {{ui:welcome.address.title}} ({{ui:welcome.address.title.member}} pour les autres comptes) montre un QR code de l’adresse et la marche à suivre :

- iPhone et iPad : Safari, Partager, Sur l’écran d’accueil.
- Android : Chrome, menu, Installer l’application.

Elle s’ouvre en plein écran avec sa propre icône. Sur iPhone, c’est une condition pour les notifications.

## Activer les notifications push (Server)

Les notifications sont propres à chaque appareil et demandent du HTTPS.

1. Sur l’appareil, ouvre l’app installée (sur iPhone, depuis l’icône de l’écran d’accueil).
2. Va dans {{ui:settings.title > settings.section.notifications}}, onglet {{ui:settings.notifications.tab.devices}}.
3. Clique sur {{ui:push.enable}} ({{ui:push.enable.short}} sur un ordinateur).
4. Vérifie avec {{ui:push.test.title}} : choisis un délai, clique sur {{ui:push.test.send}}, et ferme Sillage pour voir la notification arriver.
5. Dans l’onglet {{ui:settings.notifications.tab.alerts}}, la colonne {{ui:push.prefs.column.devices}} choisit ce qui arrive sur tes appareils : décisions, demandes d’agents, tours terminés, limites d’usage, tâches planifiées en échec et plus. Ces choix valent pour tous tes appareils.

{{ui:push.devices.title}} liste chaque appareil, avec un moyen de le retirer. Rien n’est envoyé à l’appareil où Sillage est ouvert devant toi : il affiche une notification dans la page à la place. Une notification ne rend pas joignable un hôte hors ligne.

![Réglages, Notifications : chaque type d’alerte, dans Sillage et sur les appareils](screenshot:editions)

## Quand ça ne marche pas

| Symptôme | À vérifier |
| --- | --- |
| Ça marche sur l’hôte, pas sur le téléphone | L’hôte est éveillé et Sillage tourne ; les deux appareils sont sur le VPN ; tes règles d’accès autorisent le port |
| Erreur HTTPS | Le nom d’hôte complet affiché par Serve ; HTTPS activé pour le tailnet |
| Notifications ou installation indisponibles | Tu es en HTTPS, le navigateur le gère, et sur iPhone tu as ouvert l’app de l’écran d’accueil |
| L’aperçu d’un serveur de dev ne s’ouvre pas | Il lui faut son propre chemin : exposer Sillage n’expose pas les autres ports. Voir [previews](previews.md) |
