---
source: e388753bc0aa
title: Lire ce que fait l'agent
nav: Activité des outils
summary: Choisis comment les appels d'outils et la réflexion s'affichent dans une conversation, et suis les sous-agents, les workflows et les shells de fond depuis le panneau.
who: Les réglages d'affichage appartiennent à chaque compte. Suivre les sous-agents est ouvert à toute personne qui peut lire la conversation ; arrêter un travail de fond revient à son propriétaire.
editions: [desktop, server]
where: ["{{ui:settings.title > settings.section.appearance > appearance.category.tools}} | /settings/apparence", "{{ui:tour.step.panel.title > panel.tab.agents}}"]
keywords: [outils, appels d'outils, chronologie, console, réflexion, raisonnement, sous-agent, workflow, arrière-plan, tâches de fond, shell, moniteur, diff, annuler, point de contrôle]
features: [tool-presentation, agents-pane]
related: [conversations, composer-and-status-line, files-editor-git, terminals-and-actions, appearance-and-preferences]
---

Pendant que l'agent travaille, son fil se remplit d'appels d'outils (lire des fichiers, lancer des commandes, modifier, chercher, naviguer) et, si tu l'autorises, de sa réflexion. Sillage donne aux six CLI la même présentation : tu lis un fil Codex comme un fil Claude Code. Deux réglages décident de ce que tu en vois, et un onglet du panneau suit les agents lancés par l'agent principal.

## Choisir l'aspect des appels d'outils

1. Ouvre {{ui:settings.title > settings.section.appearance}} et passe à la catégorie {{ui:appearance.category.tools}}.
2. Sous {{ui:toolStyle.title}}, clique sur un style. Un aperçu construit avec les vrais composants le montre aussitôt.

Les styles :

- {{ui:toolStyle.inline}} : le style par défaut, une ligne discrète par appel.
- {{ui:toolStyle.timeline}} : les appels le long d'une ligne verticale.
- {{ui:toolStyle.intent}} : les appels regroupés par objectif : vérifier le projet, lire et explorer, faire des changements, lancer des vérifications, naviguer sur le web.
- {{ui:toolStyle.cards}} : un aperçu de ce que chaque appel a renvoyé.
- {{ui:toolStyle.console}} : une liste compacte façon terminal.
- {{ui:toolStyle.classic}} : une carte par appel.
- {{ui:toolStyle.sober}} : une ligne par série d'appels, qui dit de quel genre de travail il s'agit. Il change ce qui est montré, pas seulement la forme, pour qui ne suit pas les détails. C'est le style par défaut si tu as dit à la discussion de bienvenue que tu n'es pas technique.

Les séquences terminées se replient quand l'agent reprend la parole, et les échecs restent visibles. Clique sur un appel pour ouvrir ses détails : {{ui:toolcall.payload.input}} et {{ui:toolcall.payload.output}}, une vue {{ui:toolcall.view.readable}} ou {{ui:toolcall.view.raw}}, et pour les modifications un diff avec le nombre de lignes ajoutées et retirées. Les longues sorties se chargent en entier quand tu les ouvres ; sur un écran tactile elles sont coupées, et {{ui:common.showAll}} ouvre la suite. Pendant qu'une commande tourne, sa sortie se remplit au fur et à mesure (avec Claude Code, au bout de quelques secondes). Un appel fait par un serveur MCP affiche une marque MCP, et un appel des outils propres à Sillage le logo de Sillage, à la place de l'icône de l'outil ; une séquence repliée les compte dans son titre. Un appel de navigateur propose {{ui:toolcall.browser.view}} ; un appel de sous-agent propose {{ui:toolcall.subagent.view}}.

Ce réglage suit ton compte sur tous tes appareils.

Avec OpenCode 2.7, l’appel d’un script indique les pages et les outils consultés. Déplie-le pour voir son code. Pour les requêtes qui modifient des données via l’API d’OpenCode, Sillage applique le réglage le plus strict entre les commandes et la modification de fichiers. La lecture d’une page web reste soumise à ton réglage d’accès au Web.

## Choisir l'affichage de la réflexion

Sous {{ui:thinkingDisplay.title}}, dans la même catégorie :

- {{ui:thinkingDisplay.folded}} : le choix par défaut. Une ligne par pensée avec sa durée ; clique dessus pour la lire.
- {{ui:thinkingDisplay.live}} fait défiler les dernières lignes à mesure qu’elles arrivent. Dès que l’agent répond, lance un outil ou termine son tour, seuls les premiers mots restent visibles. Clique sur la ligne pour tout lire.
- {{ui:thinkingDisplay.hidden}} : retirée du fil. La ligne d'activité indique toujours quand l'agent réfléchit.

Claude Code peut envoyer une estimation du nombre de tokens avant les premiers mots. Tu peux suivre le compteur dans la ligne d’activité. Si Claude envoie tout le résumé en même temps que sa réponse ou un appel d’outil, tu vois directement les premiers mots et tu peux cliquer pour lire la suite.

Avec les modèles Claude récents, ce que l'agent écrit entre deux appels d'outils, y compris sa réponse à un message envoyé pendant qu'il travaille, peut n'arriver dans Sillage que sous forme de résumé. Il s'affiche comme un message normal, marqué **{{ui:message.summarized}}** à côté de l'heure ; le texte exact n'est pas disponible.

## Suivre les sous-agents et le travail de fond

Quand un agent lance des sous-agents, un workflow ou une commande en arrière-plan, ouvre l'onglet {{ui:panel.tab.agents}} du panneau. L'onglet indique combien tournent. Vois [fichiers, éditeur et Git](files-editor-git.md) pour les autres onglets.

- **Sous-agents** : chacun a une ligne avec un résumé de progression, son nombre d'outils et ses tokens, et, quand le CLI les rapporte, le modèle et l'effort avec lesquels il tourne. Clique sur une ligne pour lire son propre fil, présenté comme le fil principal. {{ui:subagent.pane.back}} revient à la liste.
- **Sessions lancées par OpenCode** (à partir de la version 2.6) : quand un agent crée une session par script, chacune de ses exécutions apparaît comme un sous-agent. Il peut continuer après la réponse principale. Tu peux suivre ses outils, répondre à ses demandes et l'arrêter séparément.
- **Les images générées par OpenCode** apparaissent dans le fil quand OpenCode confirme leur enregistrement. Sillage affiche jusqu’à 4 Mio par rendu depuis le projet, les fichiers de sortie de la conversation ou le dossier temporaire de la session OpenCode. Le compte rendu garde les chemins des autres fichiers.
- **Workflows** (Claude Code) : le workflow liste ses phases et ses agents. Clique sur un agent pour lire son fil ; {{ui:panel.workflow.back}} revient en arrière.
- **Travail de fond** : les commandes shell, moniteurs, objectifs et sous-agents passés en arrière-plan sont listés sous {{ui:panel.background.title}}, chacun avec ses enfants en dessous. Une ligne de shell se déplie pour montrer ce qu'il affiche, avec ses couleurs, rafraîchi tant qu'elle est ouverte ; son rapport final arrive dans le fil de l'agent qui l'a lancé. La sortie est disponible pour Claude Code, OpenCode et Grok Build.
- **Arrêter** : {{ui:panel.background.stop}} termine une tâche de fond, et {{ui:subagent.pane.stop}} termine un sous-agent qui tourne en arrière-plan, pour Claude Code et OpenCode. Un objectif Codex peut être mis en pause avec {{ui:panel.background.pauseGoal}}. Avec Copilot, Antigravity et Grok Build, seul le modèle arrête son propre travail de fond. Arrêter revient au propriétaire de la conversation ; les autres membres suivent sans pouvoir arrêter.

Quand il n'y a rien, l'onglet affiche {{ui:subagent.pane.empty.title}}. La barre d'état peut aussi compter les sous-agents et tâches en cours (vois [le composeur et la barre d'état](composer-and-status-line.md)).

## Voir ce qu'un tour a changé

Sous un tour qui a modifié des fichiers, une ligne indique « N fichiers changés par ce tour » avec les lignes ajoutées et retirées. Clique dessus pour voir les changements dans l'onglet Git. {{ui:checkpoint.restore.action}} remet le workspace comme il était avant le tour, y compris ce qui a changé depuis, après une confirmation qui sauvegarde d'abord l'état actuel pour que tu puisses {{ui:checkpoint.undo.action}}. La même fenêtre peut aussi brancher la conversation avant ce tour ({{ui:checkpoint.restore.fork.label}}). Les commits restent ; les fichiers qu'ils contenaient reviennent en modifications non commitées, et l'agent n'en est pas informé. Seul le propriétaire peut revenir en arrière, et pas pendant qu'un tour s'exécute.
