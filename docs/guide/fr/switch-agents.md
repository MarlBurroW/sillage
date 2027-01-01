---
source: 4ffe595882d4
title: Changer d'agent, forker et relier des conversations
nav: Passage de relais et forks
summary: Continue une conversation dans un autre CLI, forke-la depuis un message antérieur, référence une conversation depuis une autre, ou déplace-la vers un autre projet.
who: Toute personne qui peut lire une conversation peut la continuer dans un autre CLI ou copier sa référence ; la nouvelle conversation lui appartient. Forker et déplacer reviennent au propriétaire de la conversation.
editions: [desktop, server]
where: ["{{ui:toolbar.more > conversation.handoff.menu}}", "{{ui:toolbar.more > conversation.move.title}}", "{{ui:message.fork.action}}", "{{ui:composer.insert.trigger > composer.insert.session}}"]
keywords: [passer le relais, passer de Claude à Codex, passage de relais, continuer, autre CLI, claude vers codex, branche, bifurquer, forker, fork, contexte, transfert, @@, référence de session, déplacer projet]
features: [handoff, session-references]
related: [conversations, agent-accounts, projects, personal-discussions, coordinate-sessions]
---

Chaque conversation reste liée au CLI qui l'a démarrée. Pour changer d'agent, ouvre une conversation liée à la première et choisis la quantité de contexte à transmettre. Tu peux aussi forker à partir d'un message, faire référence à une autre conversation ou déplacer un fil vers un autre projet.

![Relais depuis Claude Code avec Codex sélectionné et 16k jetons de contexte](screenshot:handoff)

## Continuer dans un autre CLI

Tu peux par exemple demander à Codex de relire une modification de Claude Code ou de reprendre le travail quand Claude Code atteint sa limite.

1. Ouvre la conversation et clique sur {{ui:conversation.handoff.menu}} dans le menu {{ui:toolbar.more}} de l'en-tête (dans l'en-tête même si tu le gardes visible).
2. Sous {{ui:conversation.handoff.agent}}, choisis un CLI. Celui en cours n'est pas proposé.
3. Choisis son {{ui:composer.setting.model}} et, si tu en as plusieurs, son {{ui:draft.account.legend}}.
4. Sous {{ui:conversation.handoff.budget.label}}, garde le budget par défaut de 16k jetons ou choisis 8k, 32k ou 64k jetons.
5. Clique sur le bouton « Continuer avec … », qui nomme le CLI choisi.

La nouvelle conversation s'ouvre dans le même worktree, sur la même carte et dans le même topic. Elle affiche {{ui:conversation.continuation.ready}} avec le {{ui:conversation.continuation.context}} : clique sur {{ui:conversation.continuation.start}} pour que l'agent reprenne à partir de là, ou écris ta prochaine demande dans le composeur. Ta demande n'est jamais raccourcie et devient le premier message du fil.

Sur une machine liée, il faut le droit d’écriture pour passer le relais ou bifurquer. Les deux fils et les deux CLI restent sur cette machine. Quand tu ouvres le nouveau fil à distance, tu vois le budget et un lien vers la conversation d’origine. Le bloc d’instructions complet reste sur l’hôte. Le lien vers le fil source reste disponible tant que tu peux le consulter dans le même projet.

### Ce que reçoit le nouvel agent

L'agent ne reçoit pas de résumé. Il reçoit une sélection de l'ancien fil, en texte intégral, avec les rôles, dans cet ordre de priorité :

1. la demande d'origine ;
2. les derniers échanges, en remontant depuis la fin sans sauter de message (les tours interrompus sont signalés comme partiels) ;
3. les appels d'outils de cette fenêtre, les plus récents d'abord, avec les longues entrées et sorties tronquées.

Ce qui ne tient pas est remplacé par une référence qui dit quels messages manquent, et l'agent peut les relire avec l'outil `read_conversation` du serveur MCP de Sillage. La réflexion, les pièces jointes et l'état natif des outils de chaque CLI ne sont pas transférés. Le budget est compté de façon prudente, un token par octet : un budget plus grand laisse moins de place au travail à venir.

Ce bloc reste dans les consignes de la nouvelle conversation pendant toute sa vie. {{ui:conversation.meta.details}}, dans le menu {{ui:toolbar.more}} de l'en-tête, montre le texte exact sous {{ui:conversation.meta.handoff}}, avec une pastille qui renvoie à la source.

La mémoire du projet est partagée entre les CLI et peut contredire le fil transféré quand une session antérieure a écrit autre chose : l'agent est prévenu que le fil continué prime.

## Forker depuis un message

Un fork démarre une nouvelle conversation avec le même CLI, qui reprend l'historique jusqu'au message précédant celui que tu as choisi.

1. Pointe l'un de tes messages et clique sur {{ui:message.fork.action}}.
2. Lis la confirmation ({{ui:conversation.fork.confirm.title}}) et clique sur {{ui:conversation.fork.confirm.action}}.

L'original n'est pas touché. Le message choisi revient dans le composeur de la branche pour que tu le reformules. La branche garde la carte et porte le titre de l'original avec « (branche) » ajouté. Pour Claude Code, Codex, OpenCode et Grok Build, le fork est natif : le CLI branche sa propre session. Antigravity et Copilot n'ont pas de fork natif : la branche démarre une nouvelle session qui reçoit l'historique comme contexte portable, comme dans un passage de relais. Il en va de même pour une conversation qui a été déplacée vers un autre projet.

## Référencer une autre conversation

Tape `@@` dans le composeur pour chercher des sessions par titre, agent ou identifiant. Choisis-en une avec <kbd>Entrée</kbd> ou <kbd>Tab</kbd> : le champ affiche son titre, teinté, avec le détail de la session au survol, et l'agent reçoit une référence `session:`. Le titre forme un bloc : <kbd>Retour arrière</kbd> l'efface d'un coup. Le message envoyé l'affiche comme un lien avec un aperçu. Les sessions archivées apparaissent dès que tu tapes une recherche. Dans une conversation de projet, le menu **+** ({{ui:composer.insert.trigger}}) propose aussi {{ui:composer.insert.session}}. {{ui:sessionRef.copy}}, dans le menu d'une session, copie sa référence pour la coller où tu veux, et une adresse de conversation Sillage collée fonctionne aussi.

Les références dans tes messages et dans les réponses de l'agent montrent le titre, l'agent et l'état de la session, et ouvrent le fil d'origine. Un agent qui reçoit une référence peut lire cette conversation avec ses outils Sillage.

Dans un projet, le sélecteur propose {{ui:sessionRef.picker}}. Si le projet a activé {{ui:project.settings.crossProjects}} ({{ui:project.settings.title > project.section.agents}}), il propose {{ui:sessionRef.picker.all}} à la place, et les références vers ces projets fonctionnent. Dans une discussion personnelle, il liste toutes les sessions que tu peux lire. Une session que tu ne peux pas lire affiche {{ui:sessionRef.unavailable}}.

## Déplacer une conversation vers un autre projet

Utilise-le quand une session a été démarrée dans le mauvais projet.

1. Clique sur {{ui:conversation.move.title}} dans le menu {{ui:toolbar.more}} de l'en-tête.
2. Choisis le {{ui:conversation.move.project}} (tout projet qui t'appartient ou qui est partagé, sauf s'il est archivé) et clique sur {{ui:conversation.move.action}}.

La conversation garde son identifiant, son titre, son historique, ses pièces jointes et sa marque de favori, et son ancien lien l'ouvre toujours. Si l'agent travaille, le déplacement attend la fin du tour et du travail de fond. Le message suivant démarre un nouveau fil natif dans le dossier de destination, avec les consignes, la mémoire, les skills et les serveurs MCP de ce projet ; l'agent reçoit une sélection de messages passés et peut relire le reste. Les fichiers et la mémoire du projet ne sont pas déplacés. La carte, le sujet et le worktree sont détachés, et les anciens points de retour en arrière ne s'appliquent plus. Déplacer vers un projet partagé rend la conversation lisible par ses membres ({{ui:conversation.move.shared}}).

Seul le propriétaire peut déplacer une conversation. Les exécutions planifiées, les benchmarks et la conversation d’accueil ne se déplacent pas. Pour une [discussion personnelle](personal-discussions.md), utilise {{ui:discussions.project.move}} ou {{ui:discussions.project.create}}. L’agent peut déplacer ce même fil avec `move_session` dès que tu lui indiques la destination.
