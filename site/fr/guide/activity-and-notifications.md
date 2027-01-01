# Savoir quand Sillage a besoin de toi

> Vois quelles sessions t’attendent, réponds aux questions et aux décisions depuis une seule liste, lis les messages qui n’appellent pas de réponse, et choisis comment Sillage t’alerte sur chaque appareil.

- Où : **Le rail : tes espaces › Activité** (adresse dans Sillage `/wall`)
- Où : **Le rail : tes espaces › Notifications** (adresse dans Sillage `/notifications`)
- Où : **Décisions** (adresse dans Sillage `/decisions`)
- Où : **Réglages › Sons** (adresse dans Sillage `/settings/sons`)
- Où : **Réglages › Notifications** (adresse dans Sillage `/settings/notifications`)
- Qui : Chaque compte voit et traite ses propres sessions, décisions et notifications. Les sons se règlent par appareil ; le push s’active par appareil, et les interrupteurs d’alerte valent pour tous tes appareils. Les notifications push n’existent que sur Server.
- Éditions : Desktop et Server

Les agents travaillent souvent pendant que tu fais autre chose. Sillage sépare ce qui attend ta
réponse de ce qui t’informe seulement, pour que tu puisses partir et revenir au bon moment.

| Où | Ce que ça contient |
| --- | --- |
| **Activité** | Les sessions qui t’attendent (une permission, une question, un plan), les décisions à prendre, les sessions en cours et les conversations avec des changements non lus. Tout ce qui appelle une réponse. |
| **Notifications** | Les messages qui n’attendent personne : le résultat d’une tâche planifiée, une mise à jour, un site qui a déconnecté un profil de navigateur. |
| Titre de l’onglet, favicon, sons, push | Les mêmes événements, hors de la fenêtre de Sillage. |

## Voir ce qui t’attend dans l’Activité

Choisis **Activité** dans le rail. Sa colonne regroupe les conversations de tous
les projets :

- **À débloquer** : les sessions bloquées sur une demande, les décisions à prendre,
  les exécutions de benchmark bloquées sur une demande et les sessions coupées par un redémarrage que
  tu peux reprendre. Réponds depuis la conversation ; la ligne
  quitte la liste une fois traitée.
- **En cours** : les sessions qui travaillent. Sur un ordinateur, les benchmarks en
  cours ont leur propre titre juste en dessous.
- **Non lues** : les conversations qui ont changé pendant que tu étais ailleurs.
- **Favoris** et tes **Vues** enregistrées.

À côté de la colonne, la page est le mur de sessions : cliquer sur un titre le remplit avec cette
section, et cliquer sur une ligne ouvre sa session par-dessus. Voir [le mur de sessions](session-wall.md).
Quand rien n’attend, la colonne le dit (**Rien ne t’attend et aucune session ne tourne.**).

L’entrée Activité du rail affiche une pastille avec le nombre de sessions et de décisions qui
t’attendent : tu la vois depuis n’importe quel projet. L’entrée Notifications affiche un point tant
que des messages ne sont pas lus.

Activité suit aussi les [machines liées](remote-access.md). Un petit écran identifie chaque session distante. Une question sur un autre ordinateur peut déclencher une alerte tant que Sillage reste ouvert. Utilise **Activité incomplète** pour vérifier la connexion si une machine manque. Les notifications push du téléphone et l’historique des notifications restent sur leur Sillage d’origine.

## Répondre à une décision

Une tâche planifiée, une automatisation par webhook ou la maintenance GitHub peut te demander de
trancher sans surveillance. La question apparaît en toast (**Décision à prendre**) et en ligne
sous **À décider** dans l’Activité. Clique sur **Répondre**,
choisis une réponse suggérée ou écris la tienne, puis **Envoyer**.
**Plus tard** la laisse en attente. Cliquer directement sur une réponse ouvre la même
fenêtre avec cette réponse déjà choisie : rien ne part avant **Envoyer**. L’icône d’historique de la colonne Activité
(**Toutes les décisions**) ouvre la page **Décisions**, avec
**En attente** et **Toutes** (répondues, expirées, retirées). Leur mise
en place est décrite dans [webhooks et issues](webhooks-and-issues.md#laisser-un-agent-sans-surveillance-te-poser-une-question).

## Lire tes notifications

Choisis **Notifications** dans le rail. Une notification est un message qui n’appelle
pas de réponse. La page les liste jour par jour. Sur un ordinateur, ses onglets les trient
(**Toutes**, **Non lues**,
**Messages**, **Alertes**) et la colonne dit qui parle :
**Tout ce qui arrive**, Sillage, puis chaque tâche, session ou profil de navigateur.
Choisis-en un pour ne garder que ses messages.

Sur ordinateur, un message qui attend que tu le fermes s’affiche en haut à droite, sous les barres de
la page ; une courte confirmation apparaît dans le coin du bas et s’en va.

Rien ne s’ouvre tout seul. Ouvre une notification pour la lire, avec ses détails, les fichiers que la
tâche a joints et les liens vers la session ou la tâche (**Ouvrir la session**,
**Ouvrir la tâche**) ; elle s’affiche à côté de la liste, et <kbd>Échap</kbd> la ferme. Certaines portent un bouton d’action, comme
**Mettre à jour** ou **Relancer**.

- **Tout marquer comme lu** remet le compteur de non-lus à zéro.
- Un message qui se répète (une vérification qui échoue chaque heure, le même avertissement de
  disque) fusionne en une seule entrée qui indique combien de fois il est venu
  (**Répétitions**), au lieu de s’empiler.
- **Supprimer** en supprime une. **Supprimer les notifications lues** supprime celles
  que tu as lues, et une notification ouverte peut aussi supprimer tout ce qui vient de sa source.
  Les fichiers partent avec elles.
- Sur la carte d’une tâche ou sur sa notification, **Couper ses notifications** fait taire ce
  qu’elle te dit, et **Rétablir ses notifications** le rétablit. Les messages en sourdine
  arrivent quand même dans l’historique.

Les notifications sont gardées 90 jours, même celles que tes réglages laissent silencieuses, et
disparaissent avec leur projet.

## Le titre de l’onglet et le favicon

L’onglet du navigateur dit ce qui attend sans l’ouvrir. Le titre commence par `(2)` quand deux
sessions t’attendent, et par une coche quand la conversation ouverte s’est terminée pendant que
l’onglet était en arrière-plan. L’icône reçoit un point coloré : ambre pour une attente, vert pour
un tour terminé. Desktop affiche le même titre dans sa fenêtre et ignore l’icône.

## Jouer un son

Les sons sont désactivés par défaut et se règlent par appareil : ton téléphone et ton bureau
gardent chacun les leurs. Ils se déclenchent pour ce qui se passe hors de la conversation que tu
regardes.

1. Ouvre **Réglages › Sons** et active **Sons sur cet appareil**.
2. Règle le **Volume**.
3. Sous **Événements**, choisis un son pour chaque événement : **Un agent a terminé**,
   **Un agent a besoin de toi** et **Un problème**. Prends un son intégré ou
   **Mon fichier…**, un court fichier audio de moins de 512 Ko gardé dans le navigateur.
   **Écouter ce son** le joue.

La palette de commandes (<kbd>Ctrl</kbd>+<kbd>K</kbd>, puis **Couper les sons**) coupe et
rétablit tous les sons d’un seul geste.

## Recevoir des notifications push (Server)

Sur Server, installé comme application web, Sillage peut te notifier quand la fenêtre est fermée.
Desktop n’a pas de push : il garde les toasts et les sons ci-dessus.

1. Ouvre Sillage en HTTPS. Sur iPhone et iPad, ajoute-le d’abord à l’écran d’accueil, puis ouvre-le
   depuis son icône.
2. Ouvre **Réglages › Notifications**, onglet
   **Appareils**, clique sur **Activer sur cet appareil** (**Activer** sur un
   ordinateur), puis accepte la demande d’autorisation du navigateur.
3. Dans l’onglet **Alertes**, chaque type a deux interrupteurs, valables
   pour tous tes appareils : **Dans Sillage** pour un toast quand Sillage est ouvert
   devant toi, et **Appareils** pour une notification sur tes appareils abonnés.
   Par exemple **Décisions à prendre**, **Demandes des agents**,
   **Tours terminés**, **Limite d'usage atteinte**, **Tâche planifiée en échec**,
   **Messages des tâches et automatisations** et **Cloches des terminaux**. Les administrateurs reçoivent aussi des alertes sur le stockage, la mémoire du serveur, les mises
   à jour et l’expiration des connexions des CLI. Couper une alerte ne fait rien perdre : les messages
   restent dans **Notifications**, les questions dans **Activité**.
4. Utilise **Envoyer une notification de test** pour vérifier, avec un délai qui te laisse fermer Sillage et
   verrouiller ton téléphone. **Appareils abonnés** liste chaque appareil, et
   **Retirer cet appareil** en retire un.

Rien n’est envoyé tant que la conversation est ouverte devant toi. L’appareil où Sillage est ouvert
affiche un toast au lieu d’un push. Toucher une notification ouvre sa page dans le Sillage déjà
lancé, et le nombre sur l’icône de l’application installée compte tout ce qui t’attend.
