---
source: 03dd7ac372c2
title: Régler ton apparence et tes préférences personnelles
nav: Apparence et préférences
summary: Change la langue de l’interface, le fuseau horaire, le thème, les polices, la largeur des conversations, la liste des sessions et l’affichage des outils, les sons, la radio et les flux d’actualités.
who: Chaque compte règle les siennes. La langue de l’interface et les sons sont propres à chaque appareil.
editions: [desktop, server]
where: ["{{ui:settings.title > settings.section.general}} | /settings/general", "{{ui:settings.title > settings.section.appearance}} | /settings/apparence", "{{ui:settings.title > sounds.title}} | /settings/sons", "{{ui:settings.title > radio.settings.title}} | /settings/radio", "{{ui:settings.title > news.title}} | /settings/veille"]
keywords: [changer le thème, thème, sombre, clair, contraste, réglages rapides, police, langue, français, anglais, fuseau horaire, horloge, 12 heures, 24 heures, son, volume, radio, claude fm, rss, atom, flux, mode concentration, coloration syntaxique]
features: [reading, news]
related: [features, voice, activity-and-notifications, composer-and-status-line, tool-activity, conversations, users-and-permissions]
---

Presque tout l’aspect et le comportement de Sillage se règle à ta main, et les réglages suivent ton compte : une autre personne sur la même instance garde les siens. Deux dépendent de l’appareil : la langue de l’interface et les sons. Cette page les passe en revue. Les notifications ont leur propre page : voir [activity-and-notifications](activity-and-notifications.md).

## Langue, fuseau horaire et format de l’heure

Ouvre {{ui:settings.title > settings.section.general}}.

- {{ui:settings.language.title}} propose English et Français, chacun nommé dans sa propre langue. Elle ne touche que l’interface : les agents continuent de répondre dans la leur, et la langue que tu parles se règle [à part](voice.md#parler-une-autre-langue-que-celle-de-l-interface). Le choix se fait appareil par appareil.
- {{ui:settings.timeZone.title}} suit l’appareil par défaut. Choisis une ville pour lire toutes les dates à son heure où que tu sois, par exemple celle de chez toi pendant un voyage. Les plages horaires des [tâches que tu planifies](scheduled-tasks.md#executer-dans-des-plages-horaires) partent de lui aussi.
- {{ui:settings.clock.title}} : {{ui:settings.clock.24h}}, {{ui:settings.clock.12h}}, ou {{ui:settings.clock.auto}}, qui écrit les heures comme le veut la langue de l’interface. L’heure actuelle s’affiche à côté.

## Apparence

Ouvre {{ui:settings.title > settings.section.appearance}}. Six onglets découpent la page : {{ui:appearance.category.interface}}, {{ui:appearance.category.reading}}, {{ui:appearance.category.fonts}}, {{ui:appearance.category.motion}}, {{ui:appearance.category.code}} et {{ui:appearance.category.tools}}. Tes choix visuels suivent ton compte sur tous tes appareils. Sur un ordinateur, un même aperçu reste à côté des réglages, quel que soit l’onglet : la liste des sessions et une courte conversation, dans tes couleurs.

### Depuis le rail

L’entrée {{ui:settings.appearance.title}} du rail ouvre un court panneau par-dessus la page : tu vois chaque changement sur la conversation derrière. Elle attend dans le menu {{ui:toolbar.more}} du rail, juste au-dessus de {{ui:settings.title}}, sauf si tu la gardes visible ([interface-tour](interface-tour.md#choisir-ce-qui-reste-visible)) ; choisie dans le menu, elle ouvre le panneau à côté. On y trouve le thème, la {{ui:appearance.hue.title}}, l’{{ui:appearance.tint.title}} et la {{ui:appearance.lift.title}}, la {{ui:appearance.readingSize.title}} et la {{ui:appearance.conversationWidth.title}}, l’affichage des outils, celui de la réflexion et l’indicateur d’activité. {{ui:quickAppearance.all}} ouvre la page complète pour le reste.

Sur un téléphone, l’entrée est dans {{ui:toolbar.more}}, ou dans la barre du bas si tu l’y gardes, et ouvre le panneau en bas de l’écran, la page restant visible au-dessus. La largeur n’y figure pas, car un téléphone est plus étroit que la plus étroite des conversations. Ferme le panneau avec {{ui:common.close}}.

### Interface : thème et liste des sessions

- **Thème.** {{ui:settings.theme.title}} propose {{ui:theme.light}}, {{ui:theme.dark}} et {{ui:theme.darkContrast}}. Pour les thèmes clair et sombre, choisis une {{ui:appearance.ambience.title}} sous {{ui:appearance.colours.group}}, ou règle toi-même la {{ui:appearance.hue.title}} (elle pilote les surfaces et l’accent), l’{{ui:appearance.tint.title}} et la {{ui:appearance.lift.title}}. Sur un téléphone, ces trois-là sont sous {{ui:appearance.advanced}}. Le thème à fort contraste est neutre par conception : seule la luminosité le change.
- **Liste des sessions.** {{ui:sessionRows.title}} choisit ce que chaque session affiche dans la colonne de navigation. Prends l’un des neuf préréglages : {{ui:sessionRows.minimal}}, {{ui:sessionRows.standard}} (par défaut), {{ui:sessionRows.status}}, {{ui:sessionRows.model}}, {{ui:sessionRows.git}}, {{ui:sessionRows.usage}}, {{ui:sessionRows.organisation}}, {{ui:sessionRows.message}} et {{ui:sessionRows.complete}}. L’aperçu montre ce que donne chacun.

### Lecture : largeur et confort

Cet onglet règle la {{ui:appearance.conversationWidth.title}} (la largeur maximale des messages et du composeur), la {{ui:appearance.readingSize.title}}, l’{{ui:appearance.readingLeading.title}}, la {{ui:appearance.readingSoftness.title}} et le {{ui:appearance.messageContrast.title}}. {{ui:appearance.reset}} apparaît dès que l’un d’eux a bougé.

Le mode concentration masque la navigation et les commandes secondaires, et garde la conversation, le composeur et les panneaux de fichiers temporaires. Utilise le bouton {{ui:concentration.enter}} à droite de l’en-tête d’une conversation, ou la palette de commandes. {{ui:concentration.exit}} rétablit la disposition précédente, avec ton brouillon et ta position de lecture.

### Polices

Choisis la {{ui:fonts.sans.title}} (menus, boutons et messages) et la {{ui:fonts.mono.title}} (code, appels d’outils, diffs, éditeur et terminal). Les polices sont fournies avec Sillage : rien n’est demandé à Google, et elles fonctionnent hors ligne. Choisis {{ui:fonts.system}} pour utiliser celle de ton système.

### Animations

{{ui:settings.typingIndicator.title}} choisit l’animation affichée pendant que l’agent réfléchit, écrit ou utilise des outils : {{ui:typingIndicator.sillage}}, {{ui:typingIndicator.wave}}, {{ui:typingIndicator.orbit}}, {{ui:typingIndicator.ink}}, {{ui:typingIndicator.constellation}} ou {{ui:typingIndicator.breath}}.

### Code

{{ui:settings.syntax.title}} choisit le thème de couleurs du code dans le fil, les appels d’outils, les diffs et l’éditeur. Le thème à fort contraste garde sa propre palette.

### Agent : outils et réflexion

- {{ui:toolStyle.title}} choisit comment les outils apparaissent : {{ui:toolStyle.inline}} (par défaut), {{ui:toolStyle.timeline}}, {{ui:toolStyle.intent}}, {{ui:toolStyle.cards}}, {{ui:toolStyle.console}}, {{ui:toolStyle.classic}} ou {{ui:toolStyle.sober}}. Les séquences terminées se replient quand l’agent reprend la parole, sans interrompre ta lecture. Voir [tool-activity](tool-activity.md).
- Sous {{ui:thinkingDisplay.title}}, {{ui:thinkingDisplay.folded}} garde une ligne par réflexion avec sa durée. {{ui:thinkingDisplay.live}} fait défiler le texte à mesure qu’il arrive, puis garde les premiers mots dès que l’agent répond, lance un outil ou termine son tour. Clique sur une ligne pour tout lire. {{ui:thinkingDisplay.hidden}} retire les réflexions du fil. Elles reviennent si tu changes d’avis.

Si tu as dit à la discussion de bienvenue que tu n’es pas technique, tu pars de {{ui:toolStyle.sober}} et {{ui:thinkingDisplay.hidden}} tant que tu n’as pas choisi ; un choix fait ici reste, même s’il correspond au réglage par défaut.

## Sons

Ouvre {{ui:settings.title > sounds.title}} et active {{ui:sounds.enabled}}. Ils sont désactivés par défaut et réglés pour cet appareil seulement. Règle le {{ui:sounds.volume}}, puis un son pour chaque événement : {{ui:sounds.event.done}}, {{ui:sounds.event.attention}} et {{ui:sounds.event.problem}}. Chaque choix est un son intégré ({{ui:sounds.preset.chime}}, {{ui:sounds.preset.bell}}, {{ui:sounds.preset.pop}}, {{ui:sounds.preset.twoTone}}, {{ui:sounds.preset.descend}}), {{ui:sounds.choice.off}}, ou {{ui:sounds.choice.custom}}, un court fichier audio de 512 Ko au plus. Écoute n’importe quel choix avec {{ui:sounds.test}}.

Les sons jouent pour ce qui se passe loin de la conversation que tu regardes. {{ui:sounds.palette.mute}} dans la palette de commandes (<kbd>Ctrl</kbd>+<kbd>K</kbd>) les coupe et les rétablit d’un seul geste.

## Radio

L’interrupteur de la radio du rail, dans son menu {{ui:toolbar.more}} sauf si tu le gardes visible, joue Claude FM, un flux de musique en direct, jusqu’à ce que tu l’arrêtes. Quand la radio joue depuis le menu, un point marque {{ui:toolbar.more}}. Pour jouer autre chose, ouvre {{ui:settings.title > radio.settings.title}}, colle le lien d’une vidéo ou d’un direct YouTube (youtube.com/watch, youtube.com/live ou youtu.be) et enregistre. {{ui:radio.settings.reset}} ramène Claude FM. Pour retirer complètement la radio, éteins-la dans les [fonctionnalités](features.md).

## L’actualité pendant que les agents travaillent

L’actualité est désactivée tant que tu ne l’actives pas. Ouvre {{ui:settings.title > news.title}} :

1. Dans l’onglet {{ui:news.sources}}, active {{ui:news.enabled.short}}. Un titre s’affiche toutes les 12 secondes pendant un tour, et s’arrête quand tu le survoles ou le sélectionnes au clavier.
2. Clique sur {{ui:news.sources.add}}, colle l’adresse publique d’un flux RSS ou Atom, vérifie-la avec {{ui:news.test}}, puis ajoute-la avec {{ui:news.addSource}}. Tu peux avoir jusqu’à 20 sources, sur n’importe quel sujet.
3. Active ou désactive une source avec son interrupteur, ou retire-la, dans le même onglet.

Sur téléphone, si tu choisis {{ui:common.cancel}} après avoir saisi une adresse, choisis {{ui:sheet.discard.keep}} pour la corriger ou {{ui:sheet.discard.confirm}} pour fermer sans ajouter la source.

Les sources actives sont relevées toutes les heures tant que l’actualité est active, et {{ui:news.recent}} liste les articles des 30 derniers jours. Sur un titre, {{ui:news.pause}} et {{ui:news.next}} pilotent la rotation, et {{ui:news.hide}} masque l’actualité pour le tour en cours.

## Voix et dictée

La langue que tu parles, la voix qui lit les réponses et la dictée se règlent dans {{ui:settings.title > settings.section.voice}} : voir [mode vocal](voice.md).
