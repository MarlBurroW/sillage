---
source: 36b1cb7a548a
title: Atteindre Sillage depuis un téléphone ou un autre ordinateur
nav: Accès distant
summary: Donne à Sillage une adresse HTTPS privée, ouvre-le depuis tes autres appareils, installe-le comme une app et active les notifications push.
who: Régler l’adresse et, sur Desktop, l’accès à distance, revient aux administrateurs. Chaque compte active les notifications pour ses propres appareils.
editions: [desktop, server]
where: ["{{ui:settings.title > settings.section.remoteAccess}} | /settings/acces-distant", "{{ui:settings.title > settings.section.notifications}} | /settings/notifications", "{{ui:settings.title > settings.section.about > about.tour.welcome}} | /settings/a-propos"]
keywords: [ouvrir en déplacement, utiliser le téléphone, reprendre sur téléphone, téléphone, tablette, mobile, tailscale, serve, vpn, https, pwa, installer l’app, écran d’accueil, push, notifications, qr code, cloudflare tunnel, wireguard, adresse publique]
features: [remote-access, notifications]
related: [getting-started, desktop-or-server, install-server, install-desktop, activity-and-notifications, users-and-permissions]
---

Fermer le navigateur n’arrête pas un agent : tu peux lancer un tour à ton bureau et le suivre depuis ton téléphone. Il te faut un chemin de cet appareil jusqu’à la machine qui fait tourner Sillage, de préférence en HTTPS. Un VPN apporte la connexion, pas la puissance de calcul : si l’hôte s’endort, Sillage devient indisponible et les agents s’arrêtent.

La façon de procéder dépend de l’édition.

## Desktop : activer l’accès à distance

Desktop n’écoute que sur `127.0.0.1`. {{ui:settings.title > settings.section.remoteAccess}} l’ouvre à tes propres appareils via Tailscale Serve, sans rien ouvrir sur ta box. La section est réservée aux administrateurs et n’existe que sur Desktop.

1. Installe [Tailscale](https://tailscale.com/download) sur cet ordinateur et sur tes appareils, et connecte-les au même tailnet.
2. Ouvre {{ui:settings.title > settings.section.remoteAccess}} et active {{ui:remoteAccess.toggle.title}}. L’interrupteur reste éteint tant que Tailscale est absent, non connecté, ou que les certificats HTTPS sont désactivés pour le tailnet ; la page dit lequel.
3. Ouvre sur ton téléphone l’adresse affichée sous {{ui:remoteAccess.address.title}}, ou scanne son QR code. L’icône à côté de l’adresse la copie.

Sillage n’accepte que le compte Tailscale propriétaire de la machine. Un appareil connecté à ce compte est connecté à Sillage tout de suite, sans mot de passe. Les autres membres du tailnet, et les visiteurs passant par Funnel, sont refusés ; si la page avertit que Funnel est actif, désactive-le.

Si Tailscale ne laisse pas Sillage configurer Serve lui-même (sous Linux, il faut `sudo` à moins que ton compte soit l’opérateur de Tailscale), la page affiche la commande à lancer une fois. Tant que l’accès à distance est actif, l’app empêche l’ordinateur de s’endormir, même si l’écran peut s’éteindre ; quitter Sillage met fin à l’accès. Desktop n’a ni notifications push ni app installable : le téléphone utilise la page dans un navigateur.

## Server : choisir un chemin d’accès

Sillage Server écoute par défaut sur la boucle locale de l’hôte. Choisis une façon de l’atteindre, et garde la connexion propre à Sillage par-dessus.

| Chemin | Idéal pour |
| --- | --- |
| Tailscale avec Serve (recommandé) | Un accès privé depuis tes propres appareils |
| Un VPN existant comme WireGuard | Un réseau privé que tu gères déjà : ajoute le routage et un proxy inverse HTTPS |
| Cloudflare Tunnel avec Access | Un accès par navigateur sans VPN client : ajoute une politique Access, le tunnel seul ne vérifie pas l’identité |

Avec Tailscale, installe-le sur l’hôte et sur chaque appareil, connecte-les au même tailnet, puis sur l’hôte lance :

```bash
tailscale serve --bg --https=443 7317
tailscale serve status
```

Ouvre l’adresse exacte `https://<hôte>.<tailnet>.ts.net` affichée par Serve, pas l’adresse numérique du VPN. Vérifie-la depuis le téléphone en données mobiles. Serve reste privé à ton tailnet ; Funnel le publierait, ne l’utilise donc pas. Si le port 443 a déjà un mappage, choisis un autre port HTTPS. Windows avec WSL2, macOS et Docker ont leurs détails dans le [guide d’accès à distance](https://github.com/MarlBurroW/sillage/blob/main/docs/remote-access.md).

> [!WARNING]
> Les comptes Sillage font tourner des agents et un terminal sous le compte système de l’hôte. Limite l’accès aux personnes à qui tu fais confiance sur cette machine.

### Régler l’adresse publique

Sillage met son adresse dans les notifications, les URL de webhooks et les liens qu’il donne aux agents. Un administrateur la confirme dans la discussion de bienvenue, sur sa carte {{ui:welcome.address.title}}, sous {{ui:onboarding.address.public}}. Elle part de l’adresse qu’utilise ton navigateur.

Une fois une adresse enregistrée, Sillage ne répond plus que sur cet hôte, en plus de sa propre adresse locale sur l’hôte lui-même. Sillage vérifie que la nouvelle adresse répond, puis t’y emmène pour te reconnecter. Une adresse locale laissée telle quelle n’est pas enregistrée. Pour la régler plus tard, ouvre une discussion de bienvenue depuis {{ui:settings.title > settings.section.about > about.tour.welcome}} et demande l’adresse à l’agent. L’adresse peut aussi se régler avec `public_url` dans la table `[server]` du fichier de configuration ; celle enregistrée depuis la discussion l’emporte.

## Installer Sillage comme une app (Server)

Une app web installable demande du HTTPS. Dans la discussion de bienvenue, la carte {{ui:welcome.address.title}} ({{ui:welcome.address.title.member}} pour les autres comptes) montre un QR code de l’adresse et la marche à suivre :

- iPhone et iPad : Safari, Partager, Sur l’écran d’accueil.
- Android : Chrome, menu, Installer l’application.

Elle s’ouvre en plein écran avec sa propre icône. Sur iPhone, c’est une condition pour les notifications.

## Activer les notifications push (Server)

Les notifications sont propres à chaque appareil et demandent du HTTPS.

1. Sur l’appareil, ouvre l’app installée (sur iPhone, depuis l’icône de l’écran d’accueil).
2. Va dans {{ui:settings.title > settings.section.notifications}}, onglet {{ui:settings.notifications.tab.devices}}.
3. Clique sur {{ui:push.enable}} ({{ui:push.enable.short}} sur un ordinateur).
4. Vérifie avec {{ui:push.test.title}} : choisis un délai, clique sur {{ui:push.test.send}}, et ferme Sillage pour voir la notification arriver.
5. Dans l’onglet {{ui:settings.notifications.tab.alerts}}, la colonne {{ui:push.prefs.column.devices}} choisit ce qui arrive sur tes appareils : décisions, demandes d’agents, tours terminés, limites d’usage, tâches planifiées en échec et plus. Ces choix valent pour tous tes appareils.

{{ui:push.devices.title}} liste chaque appareil, avec un moyen de le retirer. Rien n’est envoyé à l’appareil où Sillage est ouvert devant toi : il affiche une notification dans la page à la place. Une notification ne rend pas joignable un hôte hors ligne.

![Réglages, Notifications : chaque type d’alerte, dans Sillage et sur les appareils](screenshot:editions)

## Quand ça ne marche pas

| Symptôme | À vérifier |
| --- | --- |
| Ça marche sur l’hôte, pas sur le téléphone | L’hôte est éveillé et Sillage tourne ; les deux appareils sont sur le VPN ; tes règles d’accès autorisent le port |
| Erreur HTTPS | Le nom d’hôte complet affiché par Serve ; HTTPS activé pour le tailnet |
| Notifications ou installation indisponibles | Tu es en HTTPS, le navigateur le gère, et sur iPhone tu as ouvert l’app de l’écran d’accueil |
| L’aperçu d’un serveur de dev ne s’ouvre pas | Il lui faut son propre chemin : exposer Sillage n’expose pas les autres ports. Voir [previews](previews.md) |
