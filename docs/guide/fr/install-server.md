---
source: 7325a6c503b3
title: Installer Sillage Server
nav: Installer Server
summary: Mets Sillage sur un hôte que tu maîtrises avec le script en une ligne, Docker, Kubernetes ou WSL2, crée le premier administrateur et garde le service en marche.
who: Installer et mettre à jour le service revient à l’administrateur de l’hôte. Le premier compte créé dans le navigateur devient l’administrateur de Sillage.
editions: [server]
where: ["{{ui:settings.title > settings.section.about}} | /settings/a-propos", "{{ui:settings.title > settings.section.accounts}} | /settings/comptes"]
keywords: [installer sur un serveur, installer, script, docker, compose, kubernetes, helm, wsl2, macos, systemd, launchd, auto-hébergé, port 7317, premier compte, administrateur, sauvegarde]
features: [server]
related: [getting-started, desktop-or-server, remote-access, users-and-permissions, updates-and-release-notes, storage-and-backup, connect-agents]
---

Sillage Server est un service sur une machine que tu maîtrises : une machine Linux, un Mac, un conteneur ou un cluster. Tu l’ouvres depuis un navigateur, et les agents tournent sur cette machine sous son compte système. Par défaut, il écoute sur l’interface de boucle locale de l’hôte, port 7317 ; pour l’atteindre depuis d’autres appareils, voir [remote-access](remote-access.md).

Choisis l’installation qui convient à l’hôte. Chacune s’ouvre sur le premier lancement dans le navigateur ; sans compte dans la base, il crée le premier, et ce compte est l’administrateur. Voir [getting-started](getting-started.md).

## Linux, avec le script en une ligne

Il faut Linux x64 ou arm64 avec systemd, plus curl, tar et Git. Dans le terminal de l’hôte :

```bash
curl -fsSL https://raw.githubusercontent.com/MarlBurroW/sillage/main/install.sh | bash
```

Le script installe sous `~/.local/share/sillage`, met en place un service utilisateur systemd, active le lingering pour que le service survive à la déconnexion, puis vérifie que le serveur répond avant d’annoncer la réussite. Il utilise le Node du système s’il est en 22.14 ou plus récent ; sinon il télécharge la LTS actuelle de Node pour Sillage seul.

Ouvre `http://localhost:7317` dans un navigateur sur cet hôte (ou par ton propre chemin d’accès).

- Journaux : `journalctl --user -u sillage -f`.
- Mémoire des sessions : chaque CLI et chaque terminal a une limite, et l’ensemble peut utiliser 65 % de la RAM. Un administrateur change les deux dans {{ui:settings.title > settings.section.sessions}} ; vois [services et ressources](services-and-resources.md#limiter-la-memoire-des-sessions).
- Mémoire du serveur seul : 1 Go, sans compter les agents ; l’atteindre redémarre Sillage. {{ui:resources.title}} montre l’usage et comment l’augmenter. Les installations antérieures à ce réglage gardent 256 Mo jusqu’à ce que tu relances le script : la mise à jour depuis l’interface n’y change rien.

## macOS (Apple Silicon)

Lance la même commande dans le Terminal. Git doit être présent : sinon, lance d’abord `xcode-select --install`. Le script installe sous `~/.local/share/sillage` et fait tourner Sillage comme un agent launchd : il démarre avec ta session et continue Terminal fermé, mais rien ne tourne pendant la veille du Mac. Pour une app dans sa propre fenêtre, utilise plutôt [install-desktop](install-desktop.md).

- Journaux : `tail -f ~/.local/share/sillage/logs/sillage.log` (non tourné).
- Arrêt : `launchctl bootout gui/$(id -u)/io.github.marlburrow.sillage`. Relancer le script le redémarre.

La vue des processus ({{ui:services.title}}) n’existe que sous Linux.

## Windows, avec WSL2

Sillage tourne dans WSL2 et tu l’utilises depuis ton navigateur Windows.

1. Dans PowerShell en administrateur, lance `wsl --install`, et redémarre quand on te le demande. Ubuntu s’ouvre et demande un nom d’utilisateur et un mot de passe Linux.
2. Dans le terminal Ubuntu, lance le même script en une ligne. Sous WSL, il active aussi systemd si besoin, demande si Sillage doit démarrer avec Windows, et ajoute une entrée Sillage au menu Démarrer qui garde WSL actif et ouvre le navigateur.
3. Installe et connecte les agents dans Ubuntu : Sillage pilote les CLI Linux, pas ceux de Windows.

Garde les projets dans le système de fichiers Linux (`~/projects`), pas sous `/mnt/c` : les lecteurs Windows sont plusieurs fois plus lents pour Git et les agents. Voir le [guide WSL2](https://github.com/MarlBurroW/sillage/blob/main/docs/windows.md).

## Docker

Les CLI d’agents ne sont pas dans l’image : installe ceux que tu utilises depuis l’interface et ils atterrissent dans le volume de données. Monte tes dossiers d’identifiants pour réutiliser les connexions faites sur l’hôte, ainsi que tes projets. Un [agent ajouté](added-agents.md#garder-sa-connexion-avec-docker) garde sa connexion dans un dossier à lui, à monter aussi.

```bash
curl -fsSLO https://raw.githubusercontent.com/MarlBurroW/sillage/main/deploy/docker-compose.example.yml
mv docker-compose.example.yml docker-compose.yml   # puis adapte les chemins montés
docker compose up -d
```

Sans navigateur sous la main, crée le premier administrateur en ligne de commande :

```bash
docker compose exec -it sillage node /app/server/cli/user-create.js
```

### Des navigateurs pour les agents dans un conteneur

Les [navigateurs des agents](browsers.md) sont éteints par défaut. Une fois activés, ils demandent une option de plus au conteneur : Chromium ouvre les pages dans un bac à sable, que le profil de sécurité par défaut de Docker interdit. Télécharge celui de Sillage à côté de `docker-compose.yml`. C’est celui de Docker, plus ce dont ce bac à sable a besoin :

```bash
curl -fsSLO https://raw.githubusercontent.com/MarlBurroW/sillage/main/deploy/sillage-seccomp.json
```

Ajoute-le au service, puis lance `docker compose up -d` :

```yaml
services:
  sillage:
    security_opt:
      - seccomp=./sillage-seccomp.json
```

Là où tu ne peux pas poser de fichier, `seccomp=unconfined` fonctionne aussi, et lève tout le profil. `--privileged` n’est pas un raccourci : sur Ubuntu, c’est alors l’hôte lui-même qui refuse le bac à sable.

## Kubernetes (Helm)

Un chart s’appuie sur la même image et les mêmes volumes que Compose.

```bash
helm install sillage ./deploy/helm/sillage \
  --namespace sillage --create-namespace \
  --set storage.data.storageClass=<a-block-storage-class> \
  --set ingress.enabled=true --set ingress.host=sillage.example.com
```

Ouvre l’hôte de l’ingress : le premier lancement crée le premier compte. Sans navigateur, `kubectl -n sillage exec -it deploy/sillage -- node /app/server/cli/user-create.js` fait la même chose. Sillage tourne en un seul réplica : son état est une base SQLite sur un volume `ReadWriteOnce`, donne-lui donc une classe de stockage bloc plutôt que du NFS. Le [README du chart](https://github.com/MarlBurroW/sillage/blob/main/deploy/helm/sillage/README.md) couvre l’ingress, les délais WebSocket, les sorties réseau, les navigateurs des agents là où le cluster applique un profil seccomp, et ce qu’il faut sauvegarder.

## Le premier compte

L’étape de compte du premier lancement demande un {{ui:onboarding.account.displayName}}, un {{ui:onboarding.account.username}} et un {{ui:onboarding.account.password}}. Ce compte administre l’instance. Il n’y a pas d’inscription libre : un administrateur crée les autres comptes dans {{ui:settings.title > settings.section.accounts}}, avec un mot de passe temporaire que chacun peut remplacer au début de son propre premier lancement, à sa première connexion. Voir [users-and-permissions](users-and-permissions.md).

Les agents et le terminal tournent sous l’utilisateur système de l’hôte : qui se connecte peut lire et écrire les fichiers de cet utilisateur. Utilise un mot de passe solide et garde Sillage derrière un VPN ou un proxy HTTPS protégé, plutôt qu’ouvert sur Internet.

## Installer les agents

Les CLI sont facultatifs à l’installation. Installe et connecte ceux que tu veux depuis l’étape {{ui:onboarding.step.agents}} du premier lancement, ou plus tard depuis la page de chaque CLI dans {{ui:settings.title}}. Sur Server, installer des CLI revient aux administrateurs. Voir [connect-agents](connect-agents.md).

## Mettre à jour

Sillage prévient les administrateurs quand une version sort et ce qu’elle change. Chaque installation se met à jour à sa façon : voir [updates-and-release-notes](updates-and-release-notes.md).

## Sauvegarder

Tout vit dans le dossier de données : `~/.local/share/sillage` pour le script et macOS, le volume de données pour Docker et Helm (monté sur `/home/node/.local/share/sillage` dans le conteneur). Voir [storage-and-backup](storage-and-backup.md) et le [guide d’installation](https://github.com/MarlBurroW/sillage/blob/main/docs/install.md#back-up-and-restore).

Pour tous les cas en détail, voir le [guide d’installation](https://github.com/MarlBurroW/sillage/blob/main/docs/install.md).
