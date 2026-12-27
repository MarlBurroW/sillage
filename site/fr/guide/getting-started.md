# Démarrer avec Sillage

> De zéro à une première conversation avec un agent, puis la reprendre depuis un autre appareil.

- Où : **Réglages › À propos › Ouvrir la discussion de bienvenue** (adresse dans Sillage `/settings/a-propos`)
- Où : **Nouveau projet** (adresse dans Sillage `/projects/new`)
- Éditions : Desktop et Server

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

Sur Server, le premier écran est **Créer ton compte**. Une base sans compte n’a pas de page de connexion : tu choisis un **Nom affiché**, un **Identifiant** et un **Mot de passe**, puis tu cliques sur **Créer le compte**. Ce premier compte est l’administrateur, et il n’y a pas d’inscription libre : les comptes suivants se créent depuis **Réglages › Comptes**. Un compte créé pour toi par un administrateur s’ouvre sur **Ton compte**, où tu peux remplacer le mot de passe provisoire.

Ensuite, dans les deux éditions :

| Étape | Ce que tu fais |
| --- | --- |
| **Bienvenue** | Lire ce qu’est Sillage. |
| **Tes agents** | Voir quels CLI d’agents sont installés et connectés. Quand il y en a plusieurs, choisir sous **Discussion de bienvenue avec** celui à qui tu parleras ensuite ; un CLI connecté est proposé en premier. |

Le dernier bouton, au nom de cet agent, ouvre la discussion de bienvenue. Sans CLI installé, **Terminer** mène plutôt à ton premier projet, et la discussion t’attend dans **Réglages › À propos › Ouvrir la discussion de bienvenue**.

### La discussion de bienvenue

Sillage te demande d’abord où tu en es avec la technique, sur une carte ou avec tes mots, puis un agent prend le relais, avec des mots adaptés à ta réponse. Tu peux changer cette réponse plus tard dans **Réglages › Fonctionnalités**. Rien ne tourne avant ta réponse : tu peux quitter la conversation et la retrouver dans **Discussions**. L’agent te montre les réglages un par un, sous forme de cartes dans la conversation :

- l’apparence de Sillage ;
- combien les agents demandent avant d’agir ;
- ce que Sillage sait faire : les [fonctionnalités](features.md) que ta réponse a allumées, les autres repliées en dessous. Rien à décider, mais tu peux demander à l’agent d’en allumer ;
- un brouillon de tes [consignes personnelles](instructions-and-memory.md), tiré de ce que tu lui as dit, que tu modifies et enregistres ;
- sur Server, l’adresse où l’on joint Sillage, avec comment l’installer sur un téléphone et activer les notifications ; un administrateur y confirme l’adresse. Sur Desktop, l’accès depuis tes autres appareils. Si tu dis ne pas être technique, cette étape attend que tu parles de ton téléphone.

Si tu dis ne pas être technique, l’agent choisit les réglages techniques pour toi et te dit ce qu’il a choisi ; il ne retire jamais les garde-fous : cette décision te revient. Il peut aussi te montrer une partie de l’écran, qui ressort alors avec une courte légende. Un récapitulatif termine la conversation et mène à ton premier projet ; sous **À configurer**, il liste ce que tu as allumé et qui a encore besoin de quelque chose, et chaque nom ouvre ce qu’il lui faut. Demande-lui où les nouveaux projets gardent leurs consignes et leur mémoire, et il te montre aussi ce réglage. Tes conversations suivantes gardent le même composeur simple, et leurs fils commencent sans réflexion, avec une ligne par série d’appels d’outils, ce que **Réglages › Apparence** permet de changer.

L’agent n’utilise que les outils de Sillage : pas de terminal, ni lecture ni modification de fichiers, et aucune autorisation à donner. La conversation montre ce qu’il dit, pas comment il travaille : ni réflexion, ni appels d’outils, ni consommation, ni modèle ou effort, que toutes les autres conversations gardent. Son en-tête s’en tient aussi au parcours : ni partage, ni passage à un autre CLI, ni compaction, et **Créer un projet** ouvre le même formulaire court que le récapitulatif. **Réglages › À propos › Ouvrir la discussion de bienvenue** ouvre une nouvelle discussion de bienvenue, avec le CLI que tu as utilisé en dernier ou un autre choisi à côté du bouton ; rien de ce que tu as réglé n’est défait. Tous les réglages restent dans **Réglages**.

## 4. Installer et connecter un agent

Un seul agent connecté suffit pour commencer. À l’étape **Tes agents** du premier lancement, chaque CLI indique s’il est installé et connecté. Les CLI connectés passent en premier et les autres restent repliés, sauf si aucun n’est connecté : chacun s’ouvre alors sur la façon de le connecter. Un CLI absent a un bouton d’installation sur sa ligne, pour les administrateurs. Si aucun n’est installé, l’étape propose de commencer par Claude Code ; les autres comptes sont invités à s’adresser à un administrateur.

Sillage réutilise la connexion qu’un CLI garde déjà sur la machine. Pour utiliser un autre abonnement ou une clé d’API, ajoute un compte depuis la même étape ou depuis l’onglet **Comptes** de la page du CLI dans **Réglages**. Sur Server, installer un CLI est le travail de l’administrateur.

Plus tard, installe et mets à jour chaque CLI depuis sa page dans **Réglages**, sous **Agents**. Voir [connect-agents](connect-agents.md) et [agent-accounts](agent-accounts.md).

## 5. Ouvrir ou créer un projet

Un projet est un dossier de la machine qui fait tourner Sillage. La discussion de bienvenue se termine par **Créer mon premier projet**, qui ouvre **Nouveau projet**. Choisis l’**Origine du workspace** :

- **Nouveau dossier** : un dossier vide, nommé d’après le projet.
- **Dossier existant** : un dossier déjà présent sur la machine.
- **Cloner un dépôt** : récupérer un dépôt distant.
- **Projet d’essai** : un petit dépôt écrit par Sillage, avec des tests qui échouent exprès, pour voir un agent lire, corriger et proposer un commit sans aucun risque.

Si tu as dit à la discussion de bienvenue que tu n’es pas technique, la page ne demande qu’un nom : le projet va dans `projects`, dans ton dossier personnel, et **Plus d’options** montre les choix ci-dessus, sauf le projet d’essai.

Donne-lui un **Nom** et clique sur **Créer le projet**. Plus tard, l’entrée **Ajouter au rail** du rail ouvre la liste de tes projets avec un bouton **Nouveau projet**. Plus de détails dans [projects](projects.md).

## 6. Lancer une première conversation

1. Ouvre le projet dans le rail, puis clique sur le bouton **Nouvelle conversation** de sa colonne.
2. Sous **Agent**, choisis l’agent qui va travailler. Si tu as dit à la discussion de bienvenue que tu n’es pas technique, la page montre seulement l’agent à qui tu as parlé en dernier et le composeur ; **Plus d’options** montre les autres agents et réglages, et **Moins d’options** les replie.
3. Écris dans le composeur et envoie. <kbd>Entrée</kbd> envoie, <kbd>Maj</kbd> <kbd>Entrée</kbd> ajoute une ligne ; sur un téléphone, c'est le bouton qui envoie.

L’agent travaille dans le dossier du projet, et la conversation montre ce qu’il fait. Un tour continue de tourner navigateur fermé. Voir [conversations](conversations.md) et [composer-and-status-line](composer-and-status-line.md). Pour d’abord faire le tour de l’écran, vois [interface-tour](interface-tour.md).

Si tu n’as pas encore de projet, **Discussions** dans le rail lance une conversation personnelle, hors de tout projet ([personal-discussions](personal-discussions.md)).

## 7. La reprendre depuis un autre appareil

- **Server** : ouvre la même adresse depuis un autre ordinateur ou un téléphone et connecte-toi. Les conversations et les tours en cours vivent sur l’instance, et tes réglages suivent ton compte : tu retrouves tout là où tu l’as laissé. Atteindre l’adresse depuis l’extérieur de chez toi demande un chemin d’accès : voir [remote-access](remote-access.md).
- **Desktop** : l’app n’écoute que sur cet ordinateur. Pour la suivre depuis un téléphone, active **Réglages › Accès distant**, qui passe par Tailscale. Les notifications sur téléphone n’existent pas dans Desktop.

> [!NOTE]
> Fermer le navigateur n’arrête pas un agent. Mettre l’hôte en veille, si.
