---
source: 1552cf24b7a2
title: Faire travailler des sessions ensemble
nav: Sessions qui coopèrent
summary: Laisse une session écrire à une autre, attendre qu’elle ait fini, déléguer du travail à une nouvelle session et atteindre tes autres projets.
who: Toute personne qui travaille dans un projet. L’interrupteur qui laisse les agents d’un projet agir sur tes autres projets, et les familles d’outils du projet, sont réglés par le propriétaire du projet ; les défauts de l’instance, par un administrateur. Seul le propriétaire d’une conversation livre ou écarte un message retenu pour elle.
editions: [desktop, server]
where: ["{{ui:project.settings.title > project.section.agents > agentTools.project.title}} | /p/:project?section=agents", "{{ui:settings.title > settings.section.agentTools}} | /settings/outils-agents"]
keywords: [plusieurs agents, multi-agent, déléguer, message, réveiller, notifier, orchestrer, parallèle, sous-session, start_session, inter-projets]
features: [coordination, cross-projects]
related: [agent-tools, worktrees, board, topics, find-your-work, scheduled-tasks]
---

Les sessions d’un projet peuvent se parler. Un agent peut écrire à une autre session, demander à être
repris quand une autre a fini, ou lancer une nouvelle session pour un morceau de travail. Tu n’as rien
à configurer : tu demandes à un agent avec tes mots (« confie les tests à une session Codex »,
« attends l’autre session avant de fusionner »), et il utilise les outils que Sillage lui donne. Tout
reste visible et reprenable, comme une session que tu as lancée toi-même.

## Ce que les agents peuvent faire

- **Écrire à une autre session.** Un agent écrit à une session du même projet grâce à son
  identifiant. Sillage la livre en quelques secondes : dans le tour en cours si la session travaille,
  en la reprenant sinon. La réponse revient de la même façon. C’est fait pour la coordination qui ne
  peut pas attendre que tu sois là : prévenir avant de modifier des fichiers partagés, demander de
  libérer une branche ou un worktree, annoncer qu’une dépendance est prête.
- **Prévenir toutes les sessions qui travaillent.** Pour ce qui les concerne toutes (redémarrer un
  serveur de dev partagé, rebaser un arbre partagé), un agent peut diffuser un message aux autres
  sessions du projet qui travaillent à cet instant. Les sessions au repos ne sont pas reprises et
  personne ne répond.
- **Être prévenu quand une session a fini.** Un agent qui dépend du travail d’une autre demande à
  être notifié, puis termine son tour au lieu d’interroger sans cesse. Quand l’autre session n’a plus
  rien en cours, Sillage reprend la première avec l’état de l’autre et son dernier message. La
  surveillance expire au bout de 24 heures.
- **Déléguer à une nouvelle session.** Un agent peut lancer une conversation dans le projet avec son
  propre CLI, son modèle et son effort, un worktree facultatif et une carte à rattacher, facultative
  aussi. La nouvelle session ne garde aucun souvenir du fil qui l’a lancée : l’agent écrit donc une
  consigne autonome. Elle démarre avec les réglages par défaut du projet pour ce CLI, permissions
  comprises.
- **Se déplacer vers un autre projet.** Quand tu t’aperçois qu’une session a démarré dans le mauvais
  projet, demande-lui de se déplacer : elle garde son historique et continue dans le projet de
  destination après le tour en cours.

Pour les aides qui ne servent que la tâche en cours, les agents utilisent plutôt les sous-agents de
leur CLI ; une session lancée sert au travail que tu veux voir, suivre et reprendre.

## Ce que tu vois

Une session lancée par un agent apparaît dans la liste des sessions comme les autres, sous le projet
(et le topic ou la carte qu’on lui a donnés). Son premier message porte la mention
{{ui:message.peer.launch}}, avec un lien vers la session qui a écrit la consigne.

Dans le fil du destinataire, un message d’une autre session porte la mention {{ui:message.peer.from}},
une annonce {{ui:message.peer.broadcast}}, et un avis de fin {{ui:message.peer.done}}. Un message qui
attend la fin d’un tour en cours s’affiche dans la file avec le titre de l’expéditeur. Tant qu’une
session attend ta réponse (une permission, une question, un plan), les messages des autres sessions
attendent aussi : ils rejoignent son tour dès que tu as répondu.

Sillage arrête les conversations qui s’emballent. Un message qui réveillerait une session au repos est
retenu quand il répond à une chaîne de six réponses ou plus, ou quand d’autres sessions ont déjà
réveillé cette session six fois dans l’heure. Les messages à une session qui travaille et les avis de
fin ne sont pas retenus, et les messages non livrés expirent au bout de 24 heures. Un message retenu
s’affiche dans le fil du destinataire avec sa raison, et le propriétaire de la conversation choisit
{{ui:sessionMessage.release}} ou {{ui:sessionMessage.discard}}.

## Activer ou couper les outils

Les outils de coordination appartiennent à une famille d’outils qu’on peut couper, voir
[outils des agents](agent-tools.md) : un administrateur règle le défaut dans
{{ui:settings.title > settings.section.agentTools}}, et le propriétaire du projet choisit pour son
projet dans {{ui:project.settings.title > project.section.agents > agentTools.project.title}}, sur la
famille {{ui:agentTools.family.coordination}}. Les changements s’appliquent au prochain démarrage du
CLI d’une session.

## Travailler sur tes autres projets

Par défaut, un agent ne voit que son projet. Le propriétaire d’un projet peut l’ouvrir à ses autres
projets :

1. Ouvre {{ui:project.settings.title > project.section.agents}}.
2. Dans la carte {{ui:agentTools.project.title}}, sous {{ui:agentTools.group.scope}}, active
   {{ui:project.settings.crossProjects}}.

Les agents du projet peuvent alors travailler dans tes autres projets en les nommant : chercher dans
leur historique, lire et mettre à jour leurs cartes, lancer leurs actions, gérer leurs worktrees et
leurs tâches planifiées, lire leurs instructions et leur mémoire, et lister, lancer et contacter des
sessions dedans. Chaque session agit avec les droits de son propre compte : elle n’atteint que les
projets que ce compte possède ou qui lui sont partagés, et les familles d’outils de chaque projet s’y
appliquent toujours. La session garde les instructions, les skills et les serveurs de son projet
d’origine. Un destinataire sait de quel projet vient un message. L’interrupteur est éteint par
défaut, et un agent à qui tu parles d’un autre projet pendant qu’il est éteint t’indique que le réglage
existe. Il convient à un projet qui suit ou coordonne les autres, comme des feuilles de temps, où
l’outil de journal de travail additionne le temps par jour et par projet.
