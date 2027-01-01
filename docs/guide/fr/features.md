---
source: 03cd086663c5
title: Choisir les fonctionnalités de ton interface
nav: Fonctionnalités
summary: Choisis les fonctionnalités qui apparaissent dans ton interface, à partir du profil que tu as donné, et configure celles qui ont besoin de quelque chose quand tu les allumes.
who: Chaque compte choisit les siennes. Brancher un service de parole et allumer le navigateur des agents pour l’instance reviennent aux administrateurs.
editions: [desktop, server]
where: ["{{ui:settings.title > features.title}} | /settings/fonctionnalites"]
keywords: [feature flags, interrupteur, éteindre, masquer, cacher, désencombrer, simplifier, interface simple, rail, radio, benchmarks, profil, changer de profil, pas technique, préréglage, configuration, propose_feature, suggestion]
related: [getting-started, appearance-and-preferences, voice, secrets-and-git, activity-and-notifications, browsers, agent-tools, usage-limits]
---

Sillage fait beaucoup de choses, et tu n’as peut-être pas besoin de tout. Éteins ce dont tu ne te sers pas : ça quitte ton interface, palette de commandes comprise, et ça revient quand tu le rallumes. Chaque compte fait ses choix : une autre personne sur la même instance garde les siens.

Tant que tu ne touches pas à un interrupteur, le profil que tu donnes dans la [discussion de bienvenue](getting-started.md#la-discussion-de-bienvenue) décide : un développeur a presque tout, une personne qui n’est pas technique a une interface plus légère. La discussion te montre ce que ton profil a allumé, le reste replié en dessous ; il n’y a rien à décider. Pour un compte qui n’est pas passé par elle, tout est allumé.

## Changer de profil

1. Ouvre {{ui:settings.title > features.title}}.
2. Choisis un autre {{ui:features.profile}} dans la barre de la page (en haut de la page sur un téléphone).

Les interrupteurs que tu n’as jamais touchés le suivent aussitôt. {{ui:welcome.profile.nonTechnical}} garde aussi les nouvelles conversations et le composeur simples, et montre l’[activité des outils](tool-activity.md) et la réflexion sous leur forme la plus simple ; un choix fait dans l’[apparence](appearance-and-preferences.md) reste.

## Demander une fonctionnalité à un agent

Demande à n’importe quel agent d’allumer une fonctionnalité, avec tes mots : elle s’allume tout de suite, et une carte dans la conversation le confirme, avec {{ui:features.setup.todo}} s’il lui manque encore quelque chose. Ça vaut aussi pour la veille IA et la reprise après une limite d’usage, tant qu’une autre fonctionnalité est encore éteinte ; une fois tout le reste allumé, allume ces deux-là dans leurs propres réglages.

Quand une fonctionnalité que ton profil a laissée de côté aiderait pour ce que tu demandes, l’agent peut aussi te la proposer sur une carte, avec une phrase qui dit pourquoi. {{ui:features.proposal.accept}} l’allume et ouvre ce dont elle a encore besoin, s’il manque quelque chose. {{ui:request.decline}} la laisse éteinte, et aucun agent ne te la propose plus. Une fonctionnalité que tu as éteinte toi-même ne t’est jamais proposée, mais tu peux toujours la demander.

## Allumer ou éteindre une fonctionnalité

1. Ouvre {{ui:settings.title > features.title}}.
2. Choisis un onglet : {{ui:features.group.spaces}}, {{ui:features.group.conversation}}, {{ui:features.group.projects}} ou {{ui:features.group.background}}.
3. Bascule l’interrupteur sur la ligne de la fonctionnalité.

L’icône de réglages sur une ligne ouvre les réglages propres à la fonctionnalité, qui restent dans {{ui:settings.title}} quand elle est éteinte. Quand ces réglages sont les tiens (voix, radio, veille, accès git, ton navigateur, notifications, limites d’usage), leur page porte le même interrupteur.

## Ce qu’un interrupteur retire

Les agents gardent leurs outils quand tu masques une fonction. Cinq interrupteurs arrêtent aussi des actions en ton nom. Ils contrôlent {{ui:features.userBrowser}}, {{ui:features.phoneNotifications}}, {{ui:features.usageResume}}, {{ui:features.restartResume}} et {{ui:features.pullRequestWatch}}.

| Fonctionnalité | Quand elle est éteinte |
| --- | --- |
| {{ui:features.pullRequests}} | Son entrée quitte le rail, sa vue quitte la colonne du projet, et ses commandes quittent la palette. |
| {{ui:features.benchmarks}} | Son entrée quitte le rail (ou son menu {{ui:toolbar.more}}), et ses commandes quittent la palette. |
| {{ui:features.consumption}}, {{ui:features.services}}, {{ui:features.resources}} | Leur onglet quitte la page {{ui:supervision.title}}, et leurs commandes quittent la palette. Quand les trois sont éteintes, {{ui:supervision.title}} quitte le rail. |
| {{ui:features.radio}} | Son bouton quitte le rail (ou son menu {{ui:toolbar.more}}) et la musique s’arrête. |
| {{ui:features.voice}} | Le composeur perd la dictée et le mode vocal. |
| {{ui:features.news}} | Plus de titres pendant qu’un agent travaille. |
| {{ui:features.sharing}}, {{ui:features.handoff}}, {{ui:features.sideQuestion}}, {{ui:features.threadGoals}}, {{ui:features.compact}} | L’en-tête de la conversation, son menu {{ui:toolbar.more}} compris, et la palette ne les proposent plus. |
| {{ui:features.mcp}}, {{ui:features.skills}} | Leurs contrôles quittent le composeur, le panneau et la palette. |
| {{ui:features.board}} | Le board quitte la colonne du projet, et les cartes quittent les conversations et la palette. |
| {{ui:features.schedules}}, {{ui:features.worktrees}} | Leur vue quitte la colonne du projet. Une nouvelle conversation ne propose plus de worktree. |
| {{ui:features.git}}, {{ui:features.terminals}}, {{ui:features.previews}}, {{ui:features.agentBrowser}}, {{ui:features.backgroundAgents}} | Leur onglet quitte le panneau. Les actions du projet partent avec les terminaux. |
| {{ui:features.userBrowser}} | Les agents perdent tout de suite l’accès à ton navigateur, même dans une session déjà lancée, et les onglets qu’ils tenaient te reviennent, toujours ouverts. |
| {{ui:features.phoneNotifications}} | Tes appareils ne reçoivent plus de notifications système. Les notifications dans Sillage restent. |
| {{ui:features.pullRequestWatch}} | Tes suivis de PR GitHub se mettent en pause. Sillage cesse les contrôles, les réveils et les demandes de fusion. Tu peux reprendre les [suivis existants](pull-requests.md) après réactivation. |
| {{ui:features.usageResume}} | Une session arrêtée par une limite d’usage attend que tu la relances. |
| {{ui:features.restartResume}} | Une session coupée par un redémarrage t’attend dans {{ui:shell.overview.heading}}. Voir [mises à jour](updates-and-release-notes.md). |

Sur Desktop, {{ui:features.phoneNotifications}} et {{ui:features.restartResume}} n’apparaissent pas : les notifications push n’existent que sur Server, et Desktop demande toujours avant de reprendre des sessions.

## Configurer une fonctionnalité quand tu l’allumes

Certaines fonctionnalités ont besoin de quelque chose pour marcher. Quand tu en allumes une sans ça, une fenêtre te le demande tout de suite. Ferme-la pour le faire plus tard : {{ui:features.setup.todo}} sur la ligne de la fonctionnalité la rouvre.

| Fonctionnalité | Ce qu’elle demande |
| --- | --- |
| {{ui:features.voice}} | Un service de parole qui écoute et qui parle. La fenêtre du mode vocal s’ouvre directement et se ferme dès que les deux marchent ; un administrateur le branche pour toute l’instance. Voir [mode vocal](voice.md). |
| {{ui:features.pullRequestWatch}} | Un jeton GitHub sur ton compte pour lire les contrôles, les revues et les commentaires. |
| {{ui:features.git}} | Un jeton pour ta forge, pour que les agents puissent pousser. Voir [secrets et accès git](secrets-and-git.md). |
| {{ui:features.phoneNotifications}} | Cet appareil, inscrit aux notifications. Voir [activité et notifications](activity-and-notifications.md). |
| {{ui:features.userBrowser}} | L’extension Sillage, installée et liée dans ton navigateur. Voir [navigateurs](browsers.md). |
| {{ui:features.agentBrowser}} | Les outils de navigateur, qu’un administrateur allume pour l’instance. Voir [outils des agents](agent-tools.md). |

La même fenêtre s’ouvre depuis la carte d’un agent. Quand une limite d’usage arrête une de tes sessions alors que {{ui:features.usageResume}} est éteinte, l’avis dans le fil propose {{ui:usageLimit.nudge.enable}}, qui l’allume avec ses réglages par défaut. Voir [limites d’usage](usage-limits.md).
