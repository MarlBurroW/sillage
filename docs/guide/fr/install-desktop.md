---
source: 34a78eda19fc
title: Installer Sillage Desktop
nav: Installer Desktop
summary: Télécharge l’app pour ton système, passe l’avertissement du premier lancement, et sache où vivent ses données.
editions: [desktop]
where: ["{{ui:settings.title > settings.section.about}} | /settings/a-propos"]
keywords: [téléchargement, macos, dmg, windows, exe, linux, deb, appimage, installer, smartscreen, gatekeeper, git, désinstaller, apple silicon, arm64]
features: [desktop, desktop-updates]
related: [getting-started, desktop-or-server, updates-and-release-notes, remote-access, connect-agents]
---

Sillage Desktop est une application pour une personne : elle embarque le serveur de Sillage et son propre Node, les démarre quand tu l’ouvres, et affiche l’interface dans sa propre fenêtre. Pas de serveur à installer, pas de compte à créer, pas de mot de passe.

Télécharge le paquet de ton système depuis la [dernière version](https://github.com/MarlBurroW/sillage/releases/latest) ou la [page de téléchargement](https://usesillage.dev/fr/download.html).

| Système | Paquet |
| --- | --- |
| macOS, Apple Silicon (macOS 13 Ventura ou plus récent) | `Sillage-mac-arm64.dmg` (ou `.zip`) |
| Windows 10 ou 11, x64 | `Sillage-win-x64.exe` |
| Debian, Ubuntu (x64 ou arm64) | `Sillage-linux-amd64.deb`, `Sillage-linux-arm64.deb` |
| Autre Linux (x64 ou arm64) | `Sillage-linux-x86_64.AppImage`, `Sillage-linux-arm64.AppImage` |

La seule chose à installer toi-même est Git (le `.deb` l’installe). Les apps ne sont pas encore signées ni notarisées : chaque système avertit au premier lancement.

## Installer sur macOS

1. Ouvre le `.dmg` et glisse Sillage dans Applications. Laisse-le là : c’est là qu’il peut se mettre à jour.
2. Ouvre Sillage. macOS le refuse la première fois : ouvre Réglages Système, Confidentialité et sécurité, puis clique sur Ouvrir quand même. Depuis le Terminal, `xattr -dr com.apple.quarantine /Applications/Sillage.app` fait la même chose.
3. Si Git manque, lance `xcode-select --install` pour installer les Command Line Tools d’Apple.

## Installer sur Windows

1. Installe [Git for Windows](https://git-scm.com/download/win). Sillage utilise son Git et son Bash, qui exécutent les actions de projet et les vérifications des tâches planifiées ; Claude Code en a aussi besoin.
2. Lance `Sillage-win-x64.exe`. Il s’installe pour ton utilisateur, sans droits d’administrateur.
3. SmartScreen avertit au premier lancement : clique sur Informations complémentaires, puis sur Exécuter quand même.

Les terminaux s’ouvrent dans PowerShell (PowerShell 7 s’il est installé).

## Installer sur Linux

Sur Debian et Ubuntu, utilise le `.deb` :

```bash
sudo apt install ./Sillage-linux-amd64.deb
```

Il installe Git et le profil AppArmor qu’Ubuntu 24.04 et suivants exigent avant que le Chromium de la fenêtre puisse démarrer. L’AppImage convient aux autres distributions ; sous Ubuntu 24.04 et suivants, elle ne démarre pas sans un tel profil.

## Premier lancement

La fenêtre s’ouvre aussitôt sur une page de démarrage pendant que le serveur démarre, puis le premier lancement commence : ce qu’est Sillage et tes agents, puis une conversation avec l’un d’eux, qui règle le reste (apparence, permissions, tes consignes, accès depuis tes autres appareils) et mène à ton premier projet. Ouvres-en une nouvelle depuis {{ui:settings.title > settings.section.about > about.tour.welcome}}. Voir [getting-started](getting-started.md).

Installe depuis l’app les CLI d’agents que tu veux ; elle apporte son propre npm. Elle lit l’environnement de ton shell de connexion au lancement (ton environnement utilisateur sous Windows) : les CLI installés avec Homebrew, npm ou nvm sont trouvés comme dans ton terminal. Voir [connect-agents](connect-agents.md).

## Ce que veut dire faire tourner l’app

- Sur macOS, fermer la fenêtre laisse l’app et ses sessions tourner ; quitte avec <kbd>⌘</kbd> <kbd>Q</kbd>. Sur Windows et Linux, fermer la dernière fenêtre quitte l’app.
- Quitter arrête les sessions en cours et le serveur, ce qui peut prendre quelques secondes sans rien afficher.
- Rien ne tourne pendant la veille de l’ordinateur. Une tâche planifiée arrivée à échéance pendant la veille s’exécute une fois au réveil. Tant que l’accès à distance est actif, l’app empêche l’ordinateur de se mettre en veille ; l’écran peut quand même s’éteindre.
- L’en-tête de la fenêtre suit le thème de l’app. Windows et Linux gardent les boutons natifs de fenêtre ; un bouton de menu ouvre les commandes de l’application.

## Où vivent les données

| Système | Dossier de données |
| --- | --- |
| macOS | `~/Library/Application Support/Sillage` |
| Windows | `%LOCALAPPDATA%\Sillage` |
| Linux | `~/.config/Sillage` |

La base (projets, conversations, réglages) et les fichiers auxquels elle renvoie sont dans `data/` ; le journal du serveur est `logs/server.log`. Les dossiers de tes projets restent où ils sont, hors de ce dossier. Sauvegarde ce dossier pour garder tes conversations : voir [storage-and-backup](storage-and-backup.md).

## Mettre à jour

L’app vérifie au démarrage puis toutes les quatre heures, télécharge une nouvelle version en arrière-plan, et propose {{ui:about.desktop.install}} dans {{ui:settings.title > settings.section.about}}. Sur macOS et avec l’AppImage, une version téléchargée s’installe aussi quand tu quittes l’app. Voir [updates-and-release-notes](updates-and-release-notes.md).

## Désinstaller

- macOS : quitte Sillage, puis supprime `/Applications/Sillage.app` et `~/Library/Application Support/Sillage`.
- Windows : désinstalle Sillage depuis Paramètres, Applications, puis supprime `%LOCALAPPDATA%\Sillage`.
- Linux : `sudo apt remove sillage`, ou supprime l’AppImage, puis supprime `~/.config/Sillage`.

Supprimer le dossier de données supprime tes conversations.
