---
source: fc0125dce873
title: Choisir les outils que Sillage donne à tes agents
nav: Outils des agents
summary: Active ou coupe les familles d’outils de Sillage pour toute l’instance et pour chaque projet, et sache quels outils restent toujours actifs.
who: Les défauts de l’instance, un administrateur. Le choix d’un projet, son propriétaire. Les membres travaillent avec ce qui est réglé, et ne voient pas la section Agents du projet.
editions: [desktop, server]
where: ["{{ui:settings.title > settings.section.agentTools}} | /settings/outils-agents", "{{ui:project.settings.title > project.section.agents > agentTools.project.title}} | /p/:project?section=agents"]
keywords: [outils, mcp, familles, taille du contexte, jetons, navigateur, outils du board, tableau, coordination, désactiver, search_guide, read_guide]
features: [agent-tools]
related: [mcp-servers, coordinate-sessions, browsers, board, scheduled-tasks, instructions-and-memory]
---

En plus des outils propres à chaque CLI, Sillage donne à chaque agent un jeu d’outils à lui : chercher
dans l’historique, lire et déplacer les cartes du board, lancer ou contacter une autre session,
planifier une tâche, créer un worktree, lancer une action du projet, modifier les consignes. Ils sont
regroupés en **familles**, et tu décides quelles familles une session reçoit.

Couper une famille la retire entièrement de la session : ses outils quittent la liste que voit l’agent,
et les indications qui les mentionnent quittent le contexte de démarrage. Cela compte surtout pour
Codex, OpenCode, Grok Build et Antigravity, qui chargent la description de chaque outil au départ
(environ 12 000 jetons pour tout le serveur Sillage) : alléger les familles raccourcit chacune de leurs
sessions. Claude Code charge les outils à la demande. Une famille dont tu ne te sers jamais est mieux
coupée.

## Les familles

| Famille | Ce qu’elle donne aux agents | Défaut |
| --- | --- | --- |
| {{ui:agentTools.family.history}} | Chercher dans les conversations passées, lire un fil, voir qui travaille sur quoi, le temps passé | Active |
| {{ui:agentTools.family.board}} | Lire et modifier les cartes, laisser des notes, relier cartes et issues GitHub | Active |
| {{ui:agentTools.family.coordination}} | Lancer des sessions, écrire à une autre ou l’attendre, déplacer une session vers son projet | Active |
| {{ui:agentTools.family.automations}} | Planifier du travail récurrent ou différé, consulter, modifier et lancer à l’essai les tâches planifiées, créer des automatisations par webhook et gérer le [suivi des PR GitHub](pull-requests.md) | Active |
| {{ui:agentTools.family.worktrees}} | Créer, lister et nettoyer les worktrees que Sillage suit | Active |
| {{ui:agentTools.family.actions}} | Lister, proposer et lancer les boutons du projet (serveur de dev, tests, scripts), et lire les terminaux du panneau | Active |
| {{ui:agentTools.family.instructions}} | Lire et modifier les consignes partagées quand tu donnes une règle durable | Active |
| {{ui:agentTools.family.project}} | Image du projet, dossiers rattachés, serveurs MCP et skills à proposer | Active |
| {{ui:agentTools.family.browser}} | Un navigateur sans fenêtre que les agents pilotent, que tu peux regarder et reprendre | Coupée |
| {{ui:agentTools.family.userBrowser}} | Les agents agissent dans ton propre navigateur, via l’extension Sillage, tant que tu l’autorises | Active |

Le navigateur est coupé par défaut parce qu’il télécharge un moteur de navigateur et lance des
processus lourds : une instance doit choisir d’y adhérer. {{ui:agentTools.family.userBrowser}} est
active, mais tant que tu n’as pas relié de navigateur elle n’ajoute qu’un petit outil, qui permet à un
agent de te proposer l’extension. Voir [navigateurs](browsers.md). La portée inter-projets est un
réglage voisin dans la même carte de projet, voir [coordonner des sessions](coordinate-sessions.md).

## Régler les défauts de l’instance

1. Ouvre {{ui:settings.title > settings.section.agentTools}} (administrateurs seulement).
2. Active ou coupe chaque famille.
3. Pour la famille navigateur, le groupe {{ui:agentTools.browser.own}} ({{ui:agentTools.browser.title}}
   sur un téléphone) montre le moteur trouvé sur la machine, avec sa version, et propose {{ui:agentTools.browser.install}} pour télécharger ce qui
   manque : Playwright MCP, et un Chromium d’environ 170 Mo quand aucun navigateur n’est trouvé. Quand
   Sillage a un Chromium plus récent à proposer, ou que le navigateur trouvé ne fonctionne pas ici, un
   bouton en télécharge un à côté : les navigateurs déjà ouverts gardent le leur jusqu’à leur fermeture.
   Quand le moteur ne démarre pas, le groupe dit pourquoi et
   [quoi changer](browsers.md#quand-un-navigateur-ne-s-ouvre-pas).

Le même choix est proposé à la première configuration de Sillage, et ces défauts s’appliquent à chaque
projet qui ne les remplace pas.

## Choisir pour un projet

1. Ouvre {{ui:project.settings.title > project.section.agents}} (le propriétaire du projet).
2. Dans la carte {{ui:agentTools.project.title}}, chaque famille a un menu : suivre le défaut de
   l’instance (affiché {{ui:agentTools.project.inherit.on}} ou {{ui:agentTools.project.inherit.off}}), ou
   la forcer {{ui:agentTools.project.on}} ou {{ui:agentTools.project.off}}.

Le choix d’un projet l’emporte sur celui de l’instance. La section {{ui:project.section.agents}} ne
s’affiche que pour le propriétaire du projet : les membres d’un projet partagé travaillent avec ce qui
est réglé.

## Quand un changement s’applique

Un changement s’applique quand une session redémarre son CLI. Une session en cours garde les outils
reçus : ouvre une nouvelle conversation, ou laisse l’actuelle redémarrer, pour voir la différence.

## Les outils toujours actifs

Quelques outils ne sont dans aucune famille et ne se coupent pas :

- Nommer la session et la ranger dans un topic, et présenter l’aperçu d’un serveur de dev dans le fil.
- Lister tes projets.
- Lire et écrire la mémoire du projet, quand le projet garde sa mémoire dans Sillage, car les CLI
  autres que Claude Code l’écrivent par ces outils.
- Te demander une décision et te notifier, seulement dans les sessions autonomes (tâches planifiées,
  automatisations, maintenance du board) dont la source le permet.
- Dans les [discussions personnelles](personal-discussions.md), leurs outils à elles : créer un
  projet, continuer la discussion dans un nouveau projet, supprimer un projet et trouver des fichiers
  dans tes projets.
- `search_guide` et `read_guide`, qui permettent à un agent de répondre depuis ce guide, pour la version
  installée, quand tu demandes ce que Sillage sait faire ou où se trouve un réglage : il répond avec la
  page à ouvrir et qui peut la modifier.
- Te demander un jeton git quand un push ou un fetch échoue faute de jeton, depuis une carte dans la
  conversation ([accès Git](secrets-and-git.md)).
