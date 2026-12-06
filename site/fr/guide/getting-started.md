# Démarrer avec Sillage

> De zéro à une première conversation avec un agent, puis la reprendre depuis un autre appareil.

- Où : **Réglages › À propos › Première visite** (adresse dans Sillage `/settings/a-propos`)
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

## 3. Parcourir la visite de démarrage

La première fois, Sillage ouvre une configuration guidée. Rien n’y est définitif : tout se règle ensuite dans les réglages.

Sur Server, la visite commence par **Créer ton compte**. Une base sans compte n’a pas de page de connexion : tu choisis un **Nom affiché**, un **Identifiant** et un **Mot de passe**, puis tu cliques sur **Créer le compte**. Ce premier compte est l’administrateur, et il n’y a pas d’inscription libre : les comptes suivants se créent depuis **Réglages › Comptes**. Un compte créé pour toi par un administrateur s’ouvre sur sa propre visite, qui commence par **Ton compte**, où tu peux remplacer le mot de passe provisoire.

Les étapes suivantes sont les mêmes dans les deux éditions, avec ces différences :

| Étape | Ce que tu fais |
| --- | --- |
| **Bienvenue** | Lire ce qu’est Sillage. |
| **Apparence** | Choisir un thème et les réglages de lecture. |
| **Tes agents** | Voir quels CLI d’agents sont installés et connectés. |
| **Comment l’agent travaille** | Décider de la latitude de l’agent : permissions, points de contrôle. |
| **Consignes et mémoire** | Écrire tes consignes générales et choisir où vivent les consignes et la mémoire des projets. |
| **Adresse et téléphone** | Server seulement. Un administrateur confirme l’adresse publique ; chacun peut installer l’app sur son téléphone et activer les notifications. |
| **Tes autres appareils** | Desktop seulement. Facultatif : ouvre Sillage à tes autres appareils via Tailscale. |
| **C’est prêt** | Un récapitulatif, puis la sortie vers ton premier projet. |

Clique sur **Passer la visite** pour quitter la visite, ou sur **Plus tard** dans une étape pour y revenir plus tard. Tu peux la rejouer depuis **Réglages › À propos › Première visite**.

## 4. Installer et connecter un agent

Un seul agent connecté suffit pour commencer. Dans l’étape **Tes agents** de la visite, chaque CLI indique s’il est installé et connecté. Un CLI absent a un bouton d’installation sur sa ligne, pour les administrateurs. Si aucun n’est installé, la visite propose de commencer par Claude Code ; les autres comptes sont invités à s’adresser à un administrateur.

Sillage réutilise la connexion qu’un CLI garde déjà sur la machine. Pour utiliser un autre abonnement ou une clé d’API, ajoute un compte depuis la même étape ou depuis **Réglages**. Sur Server, installer un CLI est le travail de l’administrateur.

Plus tard, installe et mets à jour les CLI depuis **Réglages › Versions des CLI**. Voir [connect-agents](connect-agents.md) et [agent-accounts](agent-accounts.md).

## 5. Ouvrir ou créer un projet

Un projet est un dossier de la machine qui fait tourner Sillage. La visite se termine par **Créer mon premier projet**, qui ouvre **Nouveau projet**. Choisis l’**Origine du workspace** :

- **Nouveau dossier** : un dossier vide, nommé d’après le projet.
- **Dossier existant** : un dossier déjà présent sur la machine.
- **Cloner un dépôt** : récupérer un dépôt distant.
- **Projet d’essai** : un petit dépôt écrit par Sillage, avec des tests qui échouent exprès, pour voir un agent lire, corriger et proposer un commit sans aucun risque.

Donne-lui un **Nom** et clique sur **Créer le projet**. Plus tard, l’entrée **Ajouter au rail** du rail ouvre la liste de tes projets avec un bouton **Nouveau projet**. Plus de détails dans [projects](projects.md).

## 6. Lancer une première conversation

1. Ouvre le projet dans le rail, puis clique sur le bouton **Nouvelle session** de sa colonne.
2. Sous **Agent**, choisis l’agent qui va travailler.
3. Écris dans le composeur et envoie. <kbd>Entrée</kbd> envoie, <kbd>Maj</kbd> <kbd>Entrée</kbd> ajoute une ligne.

L’agent travaille dans le dossier du projet, et la conversation montre ce qu’il fait. Un tour continue de tourner navigateur fermé. Voir [conversations](conversations.md) et [composer-and-status-line](composer-and-status-line.md). Pour d’abord faire le tour de l’écran, lis la [visite de l’interface](interface-tour.md).

Si tu n’as pas encore de projet, **Discussions** dans le rail lance une conversation personnelle, hors de tout projet ([personal-discussions](personal-discussions.md)).

## 7. La reprendre depuis un autre appareil

- **Server** : ouvre la même adresse depuis un autre ordinateur ou un téléphone et connecte-toi. Les conversations et les tours en cours vivent sur l’instance, et tes réglages suivent ton compte : tu retrouves tout là où tu l’as laissé. Atteindre l’adresse depuis l’extérieur de chez toi demande un chemin d’accès : voir [remote-access](remote-access.md).
- **Desktop** : l’app n’écoute que sur cet ordinateur. Pour la suivre depuis un téléphone, active **Réglages › Accès distant**, qui passe par Tailscale. Les notifications sur téléphone n’existent pas dans Desktop.

> [!NOTE]
> Fermer le navigateur n’arrête pas un agent. Mettre l’hôte en veille, si.
