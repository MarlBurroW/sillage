---
source: 45c4092e6757
title: Retrouver conversations, fichiers et commandes
nav: Recherche et palette
summary: Cherche des messages, projets, cartes et fichiers depuis la palette, cherche dans un fil, filtre la liste des sessions et déplace-toi au clavier.
who: Tout le monde, dans les projets qu'il peut ouvrir. L'apparence de la liste des sessions est personnelle à chaque compte.
editions: [desktop, server]
where: ["{{ui:shell.search}}", "{{ui:shortcuts.title}}", "{{ui:settings.title > settings.section.appearance > appearance.category.interface}} | /settings/apparence"]
keywords: [recherche, texte intégral, palette, palette de commandes, ctrl k, cmd k, raccourcis, clavier, filtre, archivées, favoris, préréglages, liste des sessions, retrouver]
features: [search, command-palette, keyboard-shortcuts, session-origins]
related: [conversations, projects, board, session-wall, appearance-and-preferences, activity-and-notifications]
---

![La palette de recherche qui trouve une carte, une conversation et des extraits de messages](screenshot:search)

## Ouvrir la palette

Appuie sur <kbd>Ctrl</kbd> <kbd>K</kbd> (<kbd>Cmd</kbd> <kbd>K</kbd> sur Mac), ou clique sur {{ui:shell.search}} en haut du rail. {{ui:search.empty.start}}

Avant de taper, la palette place en premier ce qui t'attend ({{ui:search.group.attention}}) : les sessions qui demandent une réponse, celles qui ont échoué sans que tu l'aies vu, et les décisions ouvertes. Viennent ensuite tes conversations récentes, les commandes de la conversation ouverte, les actions et les pages du projet, puis tes autres projets. Sur un ordinateur, chaque groupe montre quelques lignes ; clique sur « Afficher … de plus », ou appuie sur <kbd>→</kbd> à sa dernière ligne, pour voir le reste.

Tape pour filtrer ; les pages de Sillage répondent aussi à des mots de tous les jours, comme « paramètres » ou « tâches ». Les résultats sont classés par nature : d'abord les éléments nommés (projets, conversations, cartes, automatisations, skills, serveurs MCP, réglages, actions, commandes), puis les fichiers, puis les extraits de messages.

- **Messages** : à partir de trois caractères, la palette cherche dans le texte de tes conversations, le dernier mot étant pris comme début de mot. Les extraits montrent la correspondance ; ouvre-en un pour aller dans le fil. La recherche couvre ce que toi et les agents avez écrit, pas les titres de conversations (ceux-ci se filtrent pendant que tu tapes), et laisse de côté les conversations archivées.
- **Portée** : dans un projet, la palette cherche d'abord dans ce projet et affiche une pastille à son nom. Appuie sur <kbd>Tab</kbd> quand le texte tapé nomme un projet pour restreindre la recherche à lui ; sinon, <kbd>Tab</kbd> passe d'un groupe de résultats au suivant. Appuie sur <kbd>Retour arrière</kbd> au début du champ, ou de nouveau sur <kbd>Ctrl</kbd> <kbd>K</kbd>, pour chercher partout ; {{ui:search.widen}} liste les résultats des autres projets quand rien ne correspond ici.
- **Préfixes** : commence par `>` pour les commandes, `#` pour les cartes et `/` pour les fichiers, ou clique sur ces boutons au pied de la palette. Le pied dit aussi ce que font les touches avec la ligne choisie.
- **Ouvrir à côté** : <kbd>Ctrl</kbd> <kbd>Entrée</kbd> ouvre le résultat dans un nouvel onglet (une nouvelle fenêtre sur Desktop).
- **Créer** : dans un projet, un texte de trois caractères ou plus propose {{ui:search.create.session}} et {{ui:search.create.card}} à partir de lui. Quand rien n’est trouvé, aucune ligne n’est choisie : <kbd>Entrée</kbd> ne crée rien par surprise.
- **Actions sur la conversation ouverte** : quand une conversation est ouverte, la palette liste ses actions : la renommer, l'archiver, la lier à une carte, la ranger dans un topic, l'exporter, ouvrir un onglet du panneau, etc. Elle lance aussi les actions du projet et applique un thème d’apparence. <kbd>Échap</kbd> revient d’un pas à la fois : l’étape en cours, puis le texte, puis la palette.

La recherche de messages ne voit que ce que tu peux ouvrir : tes discussions personnelles, et les conversations de tes propres projets et des projets partagés.

Avec des [machines liées](remote-access.md), retire le filtre de projet pour chercher sur plusieurs ordinateurs. Les titres des sessions apparaissent au fil de ta saisie. Pour inclure les messages distants, tape au moins trois caractères et choisis {{ui:machines.searchMessages}}. Sélectionne une machine ou {{ui:machines.searchAll}} pour envoyer cette recherche. Changer le texte n’envoie pas la recherche suivante.

## Chercher dans une conversation

Clique sur {{ui:conversation.search}} dans l'en-tête, ou appuie sur <kbd>Ctrl</kbd> <kbd>F</kbd>. Tape dans {{ui:thread.search.placeholder}}, puis utilise {{ui:thread.search.next}} et {{ui:thread.search.previous}} ; le champ indique sur quelle correspondance tu es.

## Utiliser le clavier

Appuie sur <kbd>?</kbd>, ou cherche « {{ui:shortcuts.title}} » dans la palette, pour la liste complète ; <kbd>?</kbd> la referme aussi. Sur Mac, <kbd>Ctrl</kbd> devient <kbd>Cmd</kbd> et <kbd>Alt</kbd> devient <kbd>Option</kbd>.

| Touches | Fait |
| --- | --- |
| <kbd>Ctrl</kbd> <kbd>K</kbd> | {{ui:shortcuts.palette}} |
| <kbd>Ctrl</kbd> <kbd>F</kbd> | {{ui:shortcuts.find}} |
| <kbd>Ctrl</kbd> <kbd>Maj</kbd> <kbd>O</kbd> | {{ui:shortcuts.newConversation}} |
| <kbd>Alt</kbd> <kbd>↑</kbd> / <kbd>↓</kbd> | {{ui:shortcuts.stepSession}} |
| <kbd>Ctrl</kbd> <kbd>J</kbd> | {{ui:shortcuts.nextWaiting}} |
| <kbd>Ctrl</kbd> <kbd>.</kbd> | {{ui:shortcuts.togglePanel}} |
| <kbd>Ctrl</kbd> <kbd>B</kbd> | {{ui:shortcuts.toggleColumn}} |
| <kbd>F6</kbd> | {{ui:shortcuts.regions}} |
| <kbd>Maj</kbd> <kbd>F10</kbd> | {{ui:shortcuts.openMenu}} |
| <kbd>Ctrl</kbd> <kbd>,</kbd> | {{ui:shortcuts.settings}} |
| <kbd>/</kbd> | {{ui:shortcuts.focusComposer}} |
| <kbd>Ctrl</kbd> <kbd>Entrée</kbd> | {{ui:shortcuts.openAside}} (sur une ligne d’une liste) |
| <kbd>?</kbd> | {{ui:shortcuts.help}} |

<kbd>/</kbd> et <kbd>?</kbd> ne font rien quand tu tapes dans un champ. Les terminaux et l'éditeur de code gardent ces touches pour eux, et rien ne répond derrière une fenêtre ouverte. Changer de session suit l'ordre et le filtre de la colonne.

- **Où mène <kbd>Ctrl</kbd> <kbd>J</kbd>** : à la prochaine session qui t'attend, puis à celles qui ont du nouveau, tous projets confondus.
- **Se déplacer sans la souris** : <kbd>F6</kbd> va du rail à la colonne, à la page puis au panneau, <kbd>Maj</kbd> <kbd>F6</kbd> dans l'autre sens. <kbd>Tab</kbd> s'arrête une fois par liste ; les flèches, <kbd>Début</kbd> et <kbd>Fin</kbd> s'y déplacent et <kbd>Entrée</kbd> ouvre. Le premier <kbd>Tab</kbd> d'une page propose {{ui:shell.skip}}.

## Parcourir et filtrer la liste des sessions

Sélectionner un projet dans le rail liste ses sessions dans la colonne. Activité rassemble, tous projets confondus, les sessions qui attendent une réponse ({{ui:shell.activity.awaiting}}), celles qui tournent ({{ui:shell.activity.running}}), celles qui ont du nouveau ({{ui:shell.activity.unread}}) et tes {{ui:shell.favorites.heading}}. Vois [activité et notifications](activity-and-notifications.md) et le [mur de sessions](session-wall.md).

Dans la colonne d'un projet :

1. Clique sur {{ui:shell.sessions.filter}} (la loupe à côté du titre), puis tape dans le champ qui prend la place du titre. Le filtre porte sur les titres, les topics et les noms de worktree ou de branche. <kbd>Échap</kbd> ou {{ui:shell.sessions.clear}} rend la liste entière.
2. Les sessions rangées sous des topics se replient et se déplient ; le filtre ouvre les groupes qui correspondent. Vois les [topics](topics.md).
3. Les sessions archivées sont au bas de la colonne sous « Archivées », repliées. Ouvre ce pli pour les lire, et utilise {{ui:shell.conversation.unarchive}} sur une ligne pour en ramener une.
4. {{ui:shell.refresh}} recharge la liste depuis le menu `…` de la colonne.

Survole une ligne pour voir un aperçu des détails de la session, ou ouvre son menu `…` pour renommer, mettre en favori, classer dans un topic ou archiver (vois les [conversations](conversations.md)). Sur un écran tactile, garde le doigt posé sur la ligne pour ouvrir ce menu ; sa première entrée, {{ui:shell.conversation.details}}, montre l’aperçu.

### Choisir ce que chaque ligne montre

Dans tous les préréglages, même {{ui:sessionRows.minimal}}, un badge à droite identifie les sessions
lancées depuis un outil externe. {{ui:sessionRows.badge.mcp}} indique un lancement par le serveur MCP
de Sillage et {{ui:sessionRows.badge.api}} un appel REST. Un éclair signale une ancienne session
externe dont le mode de lancement est inconnu. Tu retrouves ces repères sur téléphone et dans
les projets distants. Pour voir le nom de la connexion, ouvre la fiche de la session sur la
machine qui l’héberge.

1. Ouvre {{ui:settings.title > settings.section.appearance}} et la catégorie {{ui:appearance.category.interface}}.
2. Sous {{ui:sessionRows.title}}, choisis un préréglage. Un aperçu en dessous montre tes dernières sessions dessinées avec lui.

Les préréglages vont de {{ui:sessionRows.minimal}} (titre, état et worktree) à {{ui:sessionRows.complete}} : {{ui:sessionRows.standard}} (par défaut) ajoute l'âge, la carte et le favori ; {{ui:sessionRows.status}} dit ce que fait une session et depuis combien de temps ; {{ui:sessionRows.model}} montre le modèle, l'effort et le compte ; {{ui:sessionRows.git}} montre la branche, les commits, les fichiers et la pull request ; {{ui:sessionRows.usage}} montre le coût, les tokens, le contexte et les tours ; {{ui:sessionRows.organisation}} montre la carte, l'origine, le propriétaire et la création ; {{ui:sessionRows.message}} montre le début du dernier message. Ce choix suit ton compte sur tous tes appareils.
