---
source: 29c4180ced73
title: Démarrer avec Sillage
nav: Premiers pas avec Sillage
summary: De zéro à une première conversation avec un agent, puis la reprendre depuis un autre appareil.
editions: [desktop, server]
where: ["{{ui:settings.title > settings.section.about > about.tour.welcome}} | /settings/a-propos", "{{ui:projects.create.title}} | /projects/new"]
keywords: [premiers pas, installation, onboarding, première utilisation, tutoriel, démarrage rapide, premier projet, premier compte, discussion de bienvenue, agent guide]
features: [onboarding]
related: [desktop-or-server, install-desktop, install-server, interface-tour, connect-agents, projects, remote-access, conversations]
---

Sillage fait tourner les agents officiels en ligne de commande (Claude Code, Codex, OpenCode, Grok Build, Google Antigravity et GitHub Copilot CLI) sur une machine à toi, et les montre dans une interface web. Cette page te mène de zéro à une première conversation. Chaque étape renvoie vers la page qui va plus loin.

## 1. Choisir une édition

- **Desktop** est une application pour une personne, sur l’ordinateur où tu codes. Pas de page de connexion, pas de mot de passe.
- **Server** est un service sur un hôte que tu maîtrises (une machine Linux, un Mac, un conteneur), atteint depuis un navigateur. Il a plusieurs comptes et un accès à distance, et peut notifier ton téléphone.

Si tu hésites, commence par Desktop. [Desktop ou Server](desktop-or-server.md) les compare.

## 2. Installer et ouvrir

1. Desktop : suis [install-desktop](install-desktop.md), puis ouvre Sillage. La fenêtre s’ouvre toute seule et tu es déjà connecté.
2. Server : suis [install-server](install-server.md), puis ouvre son adresse dans un navigateur.

## 3. Passer le premier lancement

La première fois, Sillage ouvre quelques écrans, puis une conversation avec l’un de tes agents, qui règle le reste. Rien n’y est définitif : tout se règle ensuite dans les réglages.

Sur Server, le premier écran est {{ui:onboarding.step.account.create}}. Une base sans compte n’a pas de page de connexion : tu choisis un {{ui:onboarding.account.displayName}}, un {{ui:onboarding.account.username}} et un {{ui:onboarding.account.password}}, puis tu cliques sur {{ui:onboarding.shell.createAccount}}. Ce premier compte est l’administrateur, et il n’y a pas d’inscription libre : les comptes suivants se créent depuis {{ui:settings.title > settings.section.accounts}}. Un compte créé pour toi par un administrateur s’ouvre sur {{ui:onboarding.step.account.member}}, où tu peux remplacer le mot de passe provisoire.

Ensuite, dans les deux éditions :

| Étape | Ce que tu fais |
| --- | --- |
| {{ui:onboarding.step.welcome}} | Lire ce qu’est Sillage. |
| {{ui:onboarding.step.agents}} | Voir quels CLI d’agents sont installés et connectés. Quand il y en a plusieurs, choisir sous {{ui:onboarding.agents.welcome}} celui à qui tu parleras ensuite ; un CLI connecté est proposé en premier. |

Le dernier bouton, au nom de cet agent, ouvre la discussion de bienvenue. Sans CLI installé, {{ui:onboarding.shell.finish}} mène plutôt à ton premier projet, et la discussion t’attend dans {{ui:settings.title > settings.section.about > about.tour.welcome}}.

### La discussion de bienvenue

Sillage te demande d’abord où tu en es avec la technique, sur une carte ou avec tes mots, puis un agent prend le relais, avec des mots adaptés à ta réponse. Tu peux changer cette réponse plus tard dans {{ui:settings.title > features.title}}. Rien ne tourne avant ta réponse : tu peux quitter la conversation et la retrouver dans {{ui:discussions.title}}. L’agent te montre les réglages un par un, sous forme de cartes dans la conversation :

- l’apparence de Sillage ;
- combien les agents demandent avant d’agir ;
- ce que Sillage sait faire : les [fonctionnalités](features.md) que ta réponse a allumées, les autres repliées en dessous. Rien à décider, mais tu peux demander à l’agent d’en allumer ;
- un brouillon de tes [consignes personnelles](instructions-and-memory.md), tiré de ce que tu lui as dit, que tu modifies et enregistres ;
- sur Server, l’adresse où l’on joint Sillage, avec comment l’installer sur un téléphone et activer les notifications ; un administrateur y confirme l’adresse. Sur Desktop, l’accès depuis tes autres appareils. Si tu dis ne pas être technique, cette étape attend que tu parles de ton téléphone.

Si tu dis ne pas être technique, l’agent choisit les réglages techniques pour toi et te dit ce qu’il a choisi ; il ne retire jamais les garde-fous : cette décision te revient. Il peut aussi te montrer une partie de l’écran, qui ressort alors avec une courte légende. Un récapitulatif termine la conversation et mène à ton premier projet ; sous {{ui:features.setup.todo}}, il liste ce que tu as allumé et qui a encore besoin de quelque chose, et chaque nom ouvre ce qu’il lui faut. Demande-lui où les nouveaux projets gardent leurs consignes et leur mémoire, et il te montre aussi ce réglage. Tes conversations suivantes gardent le même composeur simple, et leurs fils commencent sans réflexion, avec une ligne par série d’appels d’outils, ce que {{ui:settings.title > settings.section.appearance}} permet de changer.

L’agent n’utilise que les outils de Sillage : pas de terminal, ni lecture ni modification de fichiers, et aucune autorisation à donner. La conversation montre ce qu’il dit, pas comment il travaille : ni réflexion, ni appels d’outils, ni consommation, ni modèle ou effort, que toutes les autres conversations gardent. Son en-tête s’en tient aussi au parcours : ni partage, ni passage à un autre CLI, ni compaction, et {{ui:discussions.project.create}} ouvre le même formulaire court que le récapitulatif. {{ui:settings.title > settings.section.about > about.tour.welcome}} ouvre une nouvelle discussion de bienvenue, avec le CLI que tu as utilisé en dernier ou un autre choisi à côté du bouton ; rien de ce que tu as réglé n’est défait. Tous les réglages restent dans {{ui:settings.title}}.

## 4. Installer et connecter un agent

Un seul agent connecté suffit pour commencer. À l’étape {{ui:onboarding.step.agents}} du premier lancement, chaque CLI indique s’il est installé et connecté. Les CLI connectés passent en premier et les autres restent repliés, sauf si aucun n’est connecté : chacun s’ouvre alors sur la façon de le connecter. Un CLI absent a un bouton d’installation sur sa ligne, pour les administrateurs. Si aucun n’est installé, l’étape propose de commencer par Claude Code ; les autres comptes sont invités à s’adresser à un administrateur.

Sillage réutilise la connexion qu’un CLI garde déjà sur la machine. Pour utiliser un autre abonnement ou une clé d’API, ajoute un compte depuis la même étape ou depuis l’onglet {{ui:cliSettings.tab.accounts}} de la page du CLI dans {{ui:settings.title}}. Sur Server, installer un CLI est le travail de l’administrateur.

Plus tard, installe et mets à jour chaque CLI depuis sa page dans {{ui:settings.title}}, sous {{ui:settings.group.agents}}. Voir [connect-agents](connect-agents.md) et [agent-accounts](agent-accounts.md).

## 5. Ouvrir ou créer un projet

Un projet est un dossier de la machine qui fait tourner Sillage. La discussion de bienvenue se termine par {{ui:welcome.recap.project}}, qui ouvre {{ui:projects.create.title}}. Choisis l’{{ui:projects.create.mode}} :

- {{ui:projects.create.mode.new}} : un dossier vide, nommé d’après le projet.
- {{ui:projects.create.mode.existing}} : un dossier déjà présent sur la machine.
- {{ui:projects.create.mode.clone}} : récupérer un dépôt distant.
- {{ui:projects.create.mode.sample}} : un petit dépôt écrit par Sillage, avec des tests qui échouent exprès, pour voir un agent lire, corriger et proposer un commit sans aucun risque.

Si tu as dit à la discussion de bienvenue que tu n’es pas technique, la page ne demande qu’un nom : le projet va dans `projects`, dans ton dossier personnel, et {{ui:projects.create.more}} montre les choix ci-dessus, sauf le projet d’essai.

Donne-lui un {{ui:projects.create.name}} et clique sur {{ui:projects.create.submit}}. Plus tard, l’entrée {{ui:shell.rail.add}} du rail ouvre la liste de tes projets avec un bouton {{ui:projects.create.title}}. Plus de détails dans [projects](projects.md).

## 6. Lancer une première conversation

1. Ouvre le projet dans le rail, puis clique sur le bouton {{ui:draft.title}} de sa colonne.
2. Sous {{ui:draft.cli.legend}}, choisis l’agent qui va travailler. Si tu as dit à la discussion de bienvenue que tu n’es pas technique, la page montre seulement l’agent à qui tu as parlé en dernier et le composeur ; {{ui:draft.more}} montre les autres agents et réglages, et {{ui:draft.less}} les replie.
3. Écris dans le composeur et envoie. <kbd>Entrée</kbd> envoie, <kbd>Maj</kbd> <kbd>Entrée</kbd> ajoute une ligne ; sur un téléphone, c'est le bouton qui envoie.

L’agent travaille dans le dossier du projet, et la conversation montre ce qu’il fait. Un tour continue de tourner navigateur fermé. Voir [conversations](conversations.md) et [composer-and-status-line](composer-and-status-line.md). Pour d’abord faire le tour de l’écran, vois [interface-tour](interface-tour.md).

Si tu n’as pas encore de projet, {{ui:discussions.title}} dans le rail lance une conversation personnelle, hors de tout projet ([personal-discussions](personal-discussions.md)).

## 7. La reprendre depuis un autre appareil

- **Server** : ouvre la même adresse depuis un autre ordinateur ou un téléphone et connecte-toi. Les conversations et les tours en cours vivent sur l’instance, et tes réglages suivent ton compte : tu retrouves tout là où tu l’as laissé. Atteindre l’adresse depuis l’extérieur de chez toi demande un chemin d’accès : voir [remote-access](remote-access.md).
- **Desktop** : l’app n’écoute que sur cet ordinateur. Pour la suivre depuis un téléphone, active {{ui:settings.title > settings.section.remoteAccess}}, qui passe par Tailscale. Les notifications sur téléphone n’existent pas dans Desktop.

> [!NOTE]
> Fermer le navigateur n’arrête pas un agent. Mettre l’hôte en veille, si.
