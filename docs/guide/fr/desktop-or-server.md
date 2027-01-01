---
source: 40b6d1f9f225
title: Choisir entre Desktop et Server
nav: Desktop ou Server
summary: Sillage existe en deux éditions, avec les mêmes agents et les mêmes outils de projet ; cette page dit ce qui diffère, pour que tu choisisses.
editions: [desktop, server]
where: ["{{ui:settings.title > settings.section.about}} | /settings/a-propos"]
keywords: [édition, comparer, application de bureau, auto-hébergé, comptes, mot de passe, push, pwa, webhook, lequel choisir, différence]
features: [desktop, server]
related: [getting-started, install-desktop, install-server, remote-access, users-and-permissions]
---

Les deux éditions font tourner le même Sillage : les mêmes agents, conversations, projets, board, panneau et réglages. Elles diffèrent par l’endroit où Sillage vit et par qui peut l’atteindre.

- **Desktop** est une application pour une personne, installée sur l’ordinateur où tu codes. Elle s’ouvre dans sa propre fenêtre et embarque son serveur.
- **Server** est un service sur un hôte que tu maîtrises, atteint depuis un navigateur, avec des comptes pour les personnes de confiance.

## Les comparer

| Critère | Desktop | Server |
| --- | --- | --- |
| Pour qui | Une personne | Une personne ou plusieurs personnes de confiance |
| Installé comme | Une application : macOS (Apple Silicon), Windows (x64), Linux (x64, arm64) | Un service : script en une ligne sur Linux ou macOS (Apple Silicon), Docker, Kubernetes (Helm), WSL2 sous Windows |
| Ouvert dans | Sa propre fenêtre | Un navigateur, depuis tout appareil qui peut l’atteindre |
| Connexion | Aucune. Ni mot de passe ni page de connexion : le lanceur ouvre l’unique compte | Comptes avec mot de passe. Le premier compte est l’administrateur |
| Comptes | Un | Plusieurs, créés par un administrateur dans {{ui:settings.title > settings.section.accounts}} |
| Projets partagés | Non : personne avec qui partager | Oui : un projet est {{ui:project.visibility.private}} ou {{ui:project.visibility.shared}} |
| Réseau | L’interface web écoute sur `127.0.0.1`. Les machines liées peuvent utiliser une connexion locale distincte | Boucle locale par défaut. Un VPN ou un proxy HTTPS peut servir l’interface |
| Machines liées | En direct sur le réseau local ou via Tailscale Serve | En direct sur le réseau local, via Tailscale Serve ou en HTTPS public |
| Accès à distance | Interrupteur {{ui:settings.title > settings.section.remoteAccess}}, via Tailscale ([remote-access](remote-access.md)) | Ton propre chemin : Tailscale, un VPN, un tunnel |
| App web installable et notifications push | Non | Oui, en HTTPS (voir [remote-access](remote-access.md)) |
| Webhooks depuis Internet, liens publics de conversation, liens de démo de serveurs de dev | Non (le banc d’essai des webhooks fonctionne) | Oui |
| Aperçus de serveurs de dev | Ouvre directement les ports de la boucle locale, rien à configurer | Via un domaine et un écouteur d’aperçu, réglés par un administrateur |
| Mises à jour | L’app les télécharge et redémarre toute seule | Un administrateur met à jour depuis {{ui:settings.title > settings.section.about}}, par script ou en tirant une nouvelle image |
| Données | Dans le dossier propre à l’app | Dans le dossier de données de l’installation, ou le volume Docker ou Helm |

Desktop et Server gardent des données séparées. Un Server sur la même machine a ses propres données et son propre port.

## Ce qui reste pareil

Les agents utilisent tes propres connexions et réglages de CLI sur la machine, une session lancée dans Sillage peut être reprise dans le CLI, et les projets, le board, les worktrees, les terminaux, les tâches planifiées et les benchmarks sont dans les deux. Les agents se mettent en pause quand l’hôte s’endort (Desktop empêche la mise en veille tant que l’accès à distance est actif), et sur Desktop, quitter l’app arrête les sessions en cours.

## Comment choisir

Choisis **Desktop** pour essayer Sillage, ou quand tu travailles sur une seule machine et que tu veux seulement suivre un agent là. Choisis **Server** quand les agents doivent continuer à travailler ordinateur fermé, quand tu veux les suivre depuis un téléphone avec des notifications, quand plusieurs personnes utilisent la même instance, ou quand des automatisations doivent être appelées depuis Internet.

> [!WARNING]
> Sur Server, les agents et les terminaux tournent sous le compte système de l’hôte : un compte Sillage peut lire et écrire ce que ce compte peut. Ne crée de comptes que pour des personnes à qui tu fais confiance sur la machine.

Changer d’édition plus tard ne déplace pas les données : les conversations restent dans l’édition qui les détient.
