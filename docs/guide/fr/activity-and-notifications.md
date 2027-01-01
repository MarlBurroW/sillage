---
source: 0b5128d1d83d
title: Savoir quand Sillage a besoin de toi
nav: Activité et notifications
summary: Vois quelles sessions t’attendent, réponds aux questions et aux décisions depuis une seule liste, lis les messages qui n’appellent pas de réponse, et choisis comment Sillage t’alerte sur chaque appareil.
who: Chaque compte voit et traite ses propres sessions, décisions et notifications. Les sons se règlent par appareil ; le push s’active par appareil, et les interrupteurs d’alerte valent pour tous tes appareils. Les notifications push n’existent que sur Server.
editions: [desktop, server]
where: ["{{ui:tour.step.rail.title > shell.overview.heading}} | /wall", "{{ui:tour.step.rail.title > notifications.page.title}} | /notifications", "{{ui:decision.page.title}} | /decisions", "{{ui:settings.title > sounds.title}} | /settings/sons", "{{ui:settings.title > settings.section.notifications}} | /settings/notifications"]
keywords: [agent attend, alertes, non lu, pastille, toast, push, pwa, favicon, titre de l’onglet, en attente, permission, historique, silence, cloche]
features: [attention, decisions, notifications]
related: [session-wall, webhooks-and-issues, scheduled-tasks, usage-limits, interface-tour, conversations]
---

Les agents travaillent souvent pendant que tu fais autre chose. Sillage sépare ce qui attend ta
réponse de ce qui t’informe seulement, pour que tu puisses partir et revenir au bon moment.

| Où | Ce que ça contient |
| --- | --- |
| **Activité** | Les sessions qui t’attendent (une permission, une question, un plan), les décisions à prendre, les sessions en cours et les conversations avec des changements non lus. Tout ce qui appelle une réponse. |
| **Notifications** | Les messages qui n’attendent personne : le résultat d’une tâche planifiée, une mise à jour, un site qui a déconnecté un profil de navigateur. |
| Titre de l’onglet, favicon, sons, push | Les mêmes événements, hors de la fenêtre de Sillage. |

## Voir ce qui t’attend dans l’Activité

Choisis {{ui:shell.overview.heading}} dans le rail. Sa colonne regroupe les conversations de tous
les projets :

- {{ui:shell.activity.awaiting}} : les sessions bloquées sur une demande, les décisions à prendre,
  les exécutions de benchmark bloquées sur une demande et les sessions coupées par un redémarrage que
  tu peux reprendre. Réponds depuis la conversation ; la ligne
  quitte la liste une fois traitée.
- {{ui:shell.activity.running}} : les sessions qui travaillent. Sur un ordinateur, les benchmarks en
  cours ont leur propre titre juste en dessous.
- {{ui:shell.activity.unread}} : les conversations qui ont changé pendant que tu étais ailleurs.
- {{ui:shell.favorites.heading}} et tes {{ui:shell.activity.views}} enregistrées.

À côté de la colonne, la page est le mur de sessions : cliquer sur un titre le remplit avec cette
section, et cliquer sur une ligne ouvre sa session par-dessus. Voir [le mur de sessions](session-wall.md).
Quand rien n’attend, la colonne le dit ({{ui:shell.activity.quiet}}).

L’entrée Activité du rail affiche une pastille avec le nombre de sessions et de décisions qui
t’attendent : tu la vois depuis n’importe quel projet. L’entrée Notifications affiche un point tant
que des messages ne sont pas lus.

Activité suit aussi les [machines liées](remote-access.md). Un petit écran identifie chaque session distante. Une question sur un autre ordinateur peut déclencher une alerte tant que Sillage reste ouvert. Utilise {{ui:machines.incomplete}} pour vérifier la connexion si une machine manque. Les notifications push du téléphone et l’historique des notifications restent sur leur Sillage d’origine.

## Répondre à une décision

Une tâche planifiée, une automatisation par webhook ou la maintenance GitHub peut te demander de
trancher sans surveillance. La question apparaît en toast ({{ui:toast.decision.title}}) et en ligne
sous {{ui:decision.sidebar.heading}} dans l’Activité. Clique sur {{ui:toast.decision.answer}},
choisis une réponse suggérée ou écris la tienne, puis {{ui:decision.dialog.send}}.
{{ui:decision.dialog.later}} la laisse en attente. Cliquer directement sur une réponse ouvre la même
fenêtre avec cette réponse déjà choisie : rien ne part avant {{ui:decision.dialog.send}}. L’icône d’historique de la colonne Activité
({{ui:decision.sidebar.history}}) ouvre la page {{ui:decision.page.title}}, avec
{{ui:decision.page.pending}} et {{ui:decision.page.all}} (répondues, expirées, retirées). Leur mise
en place est décrite dans [webhooks et issues](webhooks-and-issues.md#laisser-un-agent-sans-surveillance-te-poser-une-question).

## Lire tes notifications

Choisis {{ui:notifications.page.title}} dans le rail. Une notification est un message qui n’appelle
pas de réponse. La page les liste jour par jour. Sur un ordinateur, ses onglets les trient
({{ui:notifications.filter.all}}, {{ui:notifications.filter.unread}},
{{ui:notifications.filter.messages}}, {{ui:notifications.filter.alerts}}) et la colonne dit qui parle :
{{ui:notifications.sender.all}}, Sillage, puis chaque tâche, session ou profil de navigateur.
Choisis-en un pour ne garder que ses messages.

Sur ordinateur, un message qui attend que tu le fermes s’affiche en haut à droite, sous les barres de
la page ; une courte confirmation apparaît dans le coin du bas et s’en va.

Rien ne s’ouvre tout seul. Ouvre une notification pour la lire, avec ses détails, les fichiers que la
tâche a joints et les liens vers la session ou la tâche ({{ui:notifications.notice.session}},
{{ui:notifications.notice.task}}) ; elle s’affiche à côté de la liste, et <kbd>Échap</kbd> la ferme. Certaines portent un bouton d’action, comme
{{ui:notifications.action.update}} ou {{ui:notifications.action.retry}}.

- {{ui:notifications.page.markAllRead}} remet le compteur de non-lus à zéro.
- Un message qui se répète (une vérification qui échoue chaque heure, le même avertissement de
  disque) fusionne en une seule entrée qui indique combien de fois il est venu
  ({{ui:notifications.fact.repeats}}), au lieu de s’empiler.
- {{ui:notifications.delete.one}} en supprime une. {{ui:notifications.delete.read}} supprime celles
  que tu as lues, et une notification ouverte peut aussi supprimer tout ce qui vient de sa source.
  Les fichiers partent avec elles.
- Sur la carte d’une tâche ou sur sa notification, {{ui:notifications.mute.silence}} fait taire ce
  qu’elle te dit, et {{ui:notifications.mute.restore}} le rétablit. Les messages en sourdine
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

1. Ouvre {{ui:settings.title > sounds.title}} et active {{ui:sounds.enabled}}.
2. Règle le {{ui:sounds.volume}}.
3. Sous {{ui:sounds.events}}, choisis un son pour chaque événement : {{ui:sounds.event.done}},
   {{ui:sounds.event.attention}} et {{ui:sounds.event.problem}}. Prends un son intégré ou
   {{ui:sounds.choice.custom}}, un court fichier audio de moins de 512 Ko gardé dans le navigateur.
   {{ui:sounds.test}} le joue.

La palette de commandes (<kbd>Ctrl</kbd>+<kbd>K</kbd>, puis {{ui:sounds.palette.mute}}) coupe et
rétablit tous les sons d’un seul geste.

## Recevoir des notifications push (Server)

Sur Server, installé comme application web, Sillage peut te notifier quand la fenêtre est fermée.
Desktop n’a pas de push : il garde les toasts et les sons ci-dessus.

1. Ouvre Sillage en HTTPS. Sur iPhone et iPad, ajoute-le d’abord à l’écran d’accueil, puis ouvre-le
   depuis son icône.
2. Ouvre {{ui:settings.title > settings.section.notifications}}, onglet
   {{ui:settings.notifications.tab.devices}}, clique sur {{ui:push.enable}} ({{ui:push.enable.short}} sur un
   ordinateur), puis accepte la demande d’autorisation du navigateur.
3. Dans l’onglet {{ui:settings.notifications.tab.alerts}}, chaque type a deux interrupteurs, valables
   pour tous tes appareils : {{ui:push.prefs.column.app}} pour un toast quand Sillage est ouvert
   devant toi, et {{ui:push.prefs.column.devices}} pour une notification sur tes appareils abonnés.
   Par exemple {{ui:push.prefs.decision}}, {{ui:push.prefs.cliRequest}},
   {{ui:push.prefs.turnCompleted}}, {{ui:push.prefs.usageLimit}}, {{ui:push.prefs.scheduleFailed}},
   {{ui:push.prefs.notice}} et {{ui:push.prefs.terminal}}. Les administrateurs reçoivent aussi des alertes sur le stockage, la mémoire du serveur, les mises
   à jour et l’expiration des connexions des CLI. Couper une alerte ne fait rien perdre : les messages
   restent dans {{ui:notifications.page.title}}, les questions dans {{ui:shell.overview.heading}}.
4. Utilise {{ui:push.test.send}} pour vérifier, avec un délai qui te laisse fermer Sillage et
   verrouiller ton téléphone. {{ui:push.devices.title}} liste chaque appareil, et
   {{ui:push.devices.remove}} en retire un.

Rien n’est envoyé tant que la conversation est ouverte devant toi. L’appareil où Sillage est ouvert
affiche un toast au lieu d’un push. Toucher une notification ouvre sa page dans le Sillage déjà
lancé, et le nombre sur l’icône de l’application installée compte tout ce qui t’attend.
