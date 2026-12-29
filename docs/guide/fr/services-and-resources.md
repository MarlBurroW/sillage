---
source: ebf3c2223e0b
title: Voir ce qui tourne sur l’hôte et ce que ça coûte
nav: Services et ressources
summary: La page Services liste les processus lancés par Sillage, avec leurs ports, et permet de les arrêter ; la page Ressources montre processeur, mémoire, disque et réseau, et quelles sessions les utilisent.
who: Chaque compte voit et arrête les entrées des projets qu’il peut ouvrir (les siens et les partagés) et de ses discussions personnelles. Les entrées d’origine inconnue, les processus hors Sillage et la taille des dossiers sont réservés aux administrateurs.
editions: [desktop, server]
where: ["{{ui:supervision.title > services.title}} | /services", "{{ui:supervision.title > resources.title}} | /resources"]
keywords: [processus, port, tuer, arrêter, systemd, sillage-app, mémoire, cpu, processeur, disque, réseau, charge, swap, supervision, plafond, limite, tué, 137, détaché]
features: [services, resources, session-memory]
related: [terminals-and-actions, previews, storage-and-backup, consumption, worktrees]
---

Les agents lancent des serveurs de dev, des séries de tests et des commandes d’arrière-plan, et certains survivent à leur conversation. Deux onglets de la page {{ui:supervision.title}} montrent ce que ça coûte : {{ui:services.title}} pour les processus et leurs ports, {{ui:resources.title}} pour la charge de la machine et ce qui la cause. Les deux lisent l’hôte, donc ils sont complets sous Linux. Ailleurs, Services affiche {{ui:services.unsupported}} et Ressources montre les chiffres de la machine que l’hôte fournit, sans le détail par session.

{{ui:supervision.title}} attend dans le menu {{ui:toolbar.more}} du rail, sauf si tu la gardes visible ([interface-tour](interface-tour.md#choisir-ce-qui-reste-visible)). L’entrée rouvre l’onglet que tu as regardé en dernier dans le même onglet du navigateur. Le troisième onglet, {{ui:consumption.title}}, est décrit dans [consumption](consumption.md). Un onglet n’apparaît que si sa fonctionnalité est allumée dans {{ui:settings.title > features.title}}, et quand les trois sont éteintes, l’entrée quitte le rail. Chaque page garde son adresse (`/services`, `/resources`, `/consumption`), et la palette de commandes l’ouvre directement.

## Voir et arrêter ce que Sillage a lancé

Ouvre l’onglet {{ui:services.title}} de {{ui:supervision.title}}. La page se rafraîchit toutes les cinq secondes ({{ui:services.refresh}} force la mise à jour) et a un filtre de projet, sur {{ui:services.allProjects}} par défaut. L’onglet {{ui:services.tab.processes}} contient trois listes :

- **{{ui:services.apps.title}}** : des unités utilisateur systemd nommées `sillage-app-*`, que les agents créent pour ce qui doit rester en ligne. Elles survivent aux conversations et aux redémarrages de Sillage. Chacune affiche son état (en marche, en démarrage, en échec avec sa cause, arrêtée), ses ports, son dossier, sa mémoire, son heure de démarrage et si elle démarre avec la machine.
- **{{ui:services.launchers.title}}** : chaque agent et chaque terminal que Sillage fait tourner, avec les commandes que chacun a lancées. Une commande forme une seule entrée avec tout son arbre de processus replié (`npm run dev` et ses dix workers font une ligne), avec le nombre de processus, les ports d’écoute et la mémoire. Les serveurs MCP d’un agent sont comptés comme des outils, jamais listés comme commandes et jamais arrêtables ici.
- **{{ui:services.detached.title}}** : les commandes dont le lanceur s’est terminé mais que le service Sillage retient encore.

Une entrée montre une ligne de commande raccourcie, la durée, la mémoire, les ports, et un lien vers la conversation ou le terminal du projet qui l’a lancée ({{ui:services.conversation}}). Sur un ordinateur, clique sur une ligne pour voir la commande entière, le numéro du processus, le dossier et le journal. Les lignes de commande sont réduites pour être lisibles : l’enveloppe du CLI est retirée, et les valeurs qui ressemblent à des secrets (tokens, mots de passe, en-têtes d’autorisation) sont masquées.

L’onglet {{ui:services.tab.browsers}} liste les navigateurs que les agents ont ouverts, avec leur profil, leurs onglets et leur conversation : {{ui:browsers.watch}} en montre un, {{ui:browser.close}} le ferme. Vois les [navigateurs](browsers.md).

### Arrêter quelque chose

- Sur une commande, clique sur {{ui:services.stop}} : cela envoie SIGTERM à la commande et à tous les processus en dessous. Si l’entrée reste dans la liste, elle tourne encore, car un processus peut ignorer SIGTERM ou un outil de surveillance relancer son enfant.
- Sur une app permanente, utilise {{ui:services.app.stop}}, {{ui:services.app.restart}} ou {{ui:services.app.start}}, et {{ui:services.app.reset}} pour effacer une app en échec.

> [!NOTE]
> Une app permanente marquée {{ui:services.app.enabled}} revient après un redémarrage même si tu l’arrêtes ici ; lance `systemctl --user disable <unité>` pour l’éviter.

Les entrées marquées {{ui:services.readOnly}} ne peuvent pas être arrêtées d’ici : leur origine est inconnue de Sillage (une app permanente d’origine inconnue reste gérable par un administrateur). Les lanceurs et les outils ne s’arrêtent pas ici non plus : arrête la conversation ou ferme le terminal. Fermer le navigateur n’arrête rien.

### Ce qui est listé

La vue suit la filiation des processus, pas les dossiers : seuls les descendants du serveur Sillage apparaissent, plus les unités `sillage-app-*`. Les services lancés à part, les processus sous tmux ou screen et les autres unités systemd ne sont pas montrés. Les membres d’un projet arrêtent ses entrées ; une entrée d’origine inconnue revient aux administrateurs ; les entrées d’un projet privé ne sont jamais montrées à qui ne peut pas ouvrir le projet, administrateurs compris. Les ports sont une simple information : Sillage ne les expose pas et ne les relaie pas. Pour regarder un serveur de dev, vois les [aperçus](previews.md).

## Voir ce que fait la machine

Ouvre l’onglet {{ui:resources.title}} de {{ui:supervision.title}}. La page indique que les chiffres sont en direct, avec leur intervalle, ou prévient que la connexion est perdue et que les chiffres peuvent être périmés.

- **{{ui:resources.machine}}** : des jauges pour {{ui:resources.cpu.title}}, {{ui:resources.memory.title}} (utilisée, cache, libre, swap), disque et {{ui:resources.network.title}} (reçu et envoyé), chacune avec deux minutes d’historique. Survole un graphique pour lire la valeur sous le pointeur.
- **{{ui:resources.envelope.sessions}}** : ce que tiennent ensemble les CLI, les terminaux et tout ce qu’ils lancent, face à [leur limite](#limiter-la-memoire-des-sessions). Un bandeau prévient quand elle est proche. Sans systemd utilisateur, le serveur partage une même enveloppe de mémoire avec eux et le bloc s’appelle {{ui:resources.envelope.title}} : près du plafond, le système ralentit tout ce qui est dedans, serveur compris.
- **{{ui:resources.heap.title}}** : la mémoire du serveur lui-même, sans les agents, face à la limite qui le fait redémarrer. Si Sillage en a manqué, un bandeau dit aux administrateurs quand, et {{ui:resources.heap.raise}} donne le changement exact pour ton installation, prêt à copier. Desktop ne fixe pas de limite, il montre donc seulement le chiffre.
- **{{ui:resources.consumers.title}}** : chaque session compte son CLI et tout ce qu’elle a lancé (shells, tests, navigateurs), à côté des apps, des terminaux et de Sillage lui-même. Filtre par {{ui:resources.consumers.sessions}}, {{ui:resources.consumers.apps}} ou {{ui:resources.consumers.outside}}, et trie en cliquant sur la colonne {{ui:resources.consumers.memory}} ou {{ui:resources.consumers.cpu}}. L’ordre attend que le pointeur quitte la liste : {{ui:resources.consumers.resort}} la remet en ordre tout de suite.

Un bandeau prévient quand le disque est presque plein : garde de la place, car les journaux, les sauvegardes et les builds échouent sous la marge indiquée. Les administrateurs ont {{ui:resources.disk.see}}, qui mesure ce qui remplit le disque (la base de Sillage, les worktrees, les pièces jointes, les CLI installés, les plus gros dossiers du répertoire personnel) et renvoie vers la gestion du stockage ; vois [stockage et sauvegarde](storage-and-backup.md).

## Limiter la mémoire des sessions

Sous Linux avec un systemd utilisateur (l’installation en une ligne, et Desktop sur la plupart des distributions), chaque CLI et chaque terminal a une limite de mémoire, qui couvre tout ce qu’il lance : tests, builds, serveurs de dev. Au-delà, le système arrête le processus le plus gourmand de cette session. L’agent voit une commande arrêtée avec le code 137 ; Sillage et les autres sessions continuent. L’ensemble des sessions a aussi une limite, qui garde de la place pour Sillage et le reste de la machine.

Le propriétaire de la session reçoit une notification quand elle approche de sa limite et quand un processus a été arrêté, et le fil dit alors pourquoi. {{ui:push.prefs.sessionMemory}}, dans les [réglages de notification](activity-and-notifications.md), coupe l’alerte.

Un administrateur change les deux limites dans {{ui:settings.title > settings.section.sessions}} : {{ui:sessions.memory.each}} et {{ui:sessions.memory.total}}. Un champ vide suit la machine : un cinquième de sa mémoire par session, 8 Go si c’est moins mais jamais plus de la moitié, et 65 % pour l’ensemble. Un changement s’applique tout de suite, y compris aux sessions en cours.

Docker, macOS et Windows n’ont pas ces limites, et {{ui:settings.section.sessions}} ne les propose pas. Les apps permanentes (`sillage-app-*`), les navigateurs des agents et les conteneurs Docker tournent à part et ne sont pas comptés.

Les chiffres par session demandent Linux. Chacun voit les sessions et apps des projets qu’il peut ouvrir ; {{ui:resources.consumers.outside}} (services de l’hôte que Sillage n’a pas lancés) et l’analyse du disque sont réservés aux administrateurs.
