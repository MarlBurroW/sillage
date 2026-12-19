---
source: edc0a6cd98fd
title: Installer et connecter tes agents
nav: Les CLI des agents
summary: Installe les six CLI d’agents depuis les réglages, garde leurs versions à jour et connecte-les avec les connexions déjà présentes sur la machine ou depuis l’interface.
who: Installer, mettre à jour et renouveler la connexion propre d’un CLI, un administrateur. Chacun ajoute ses propres comptes supplémentaires (voir agent-accounts). Activer ou désactiver un CLI, qui peut modifier le fichier de configuration de Sillage sur l’hôte.
editions: [desktop, server]
where: ["{{ui:settings.title > cliUpdates.title}} | /settings/cli-versions", "{{ui:settings.title > settings.section.claudeAccounts}} | /settings/comptes-claude", "{{ui:settings.title > settings.section.codexAccounts}} | /settings/comptes-codex", "{{ui:settings.title > settings.section.opencodeProviders}} | /settings/fournisseurs-opencode"]
keywords: [connecter Claude Code, claude code, codex, opencode, grok build, antigravity, copilot, cli, installer, mise à jour, version, connexion, expirée, jeton, npm]
features: [native-agents, cli-updates, sign-in-renewal]
related: [agent-accounts, usage-limits, switch-agents, desktop-or-server, users-and-permissions]
---

Sillage ne réimplémente pas les agents : il lance les outils en ligne de commande (CLI) des éditeurs, sur la machine qui l’héberge. Les six CLI sont Claude Code, Codex, OpenCode, Grok Build, Google Antigravity et GitHub Copilot CLI. Cette page explique comment installer chacun, garder sa version alignée sur celle que Sillage attend et le connecter.

## Ce que « installé » et « connecté » veulent dire

Un CLI doit être présent sur la machine et connecté à un compte chez son fournisseur avant qu’une conversation puisse l’utiliser. Sillage cherche chaque CLI sous son nom d’exécutable habituel : un CLI que tu as déjà installé est repris tel quel. Sillage peut aussi installer sa propre copie, qu’il préfère ensuite pour les nouvelles conversations.

Un CLI garde une seule connexion par machine : la **connexion de l’hôte**. Toute conversation qui ne nomme pas un autre compte l’utilise. Si le CLI est déjà connecté sur la machine, il n’y a rien à faire dans Sillage. Pour utiliser un autre abonnement ou une clé d’API dans une conversation donnée, ajoute un compte : voir [agent-accounts](agent-accounts.md).

## Installer un CLI depuis les réglages

1. Ouvre {{ui:settings.title > cliUpdates.title}}.
2. Repère le CLI. Son badge indique {{ui:cliUpdates.missing}} quand il n’est pas installé.
3. Clique sur **Installer** suivi de la version recommandée par Sillage. Une ligne de progression montre ce qui est téléchargé. Le paquet pèse plusieurs centaines de mégaoctets : compte quelques minutes. Tu peux continuer à utiliser Sillage pendant ce temps.
4. Si l’installation échoue, clique sur {{ui:agent.install.retry}}.

Quand un CLI manque, la page de nouvelle conversation montre aussi aux administrateurs le même bouton d’installation à côté de lui, ainsi qu’un bouton pour ne plus le suggérer. L’installation demande un administrateur. Sur Desktop, l’application embarque l’environnement nécessaire pour installer les CLI : Node.js n’a pas besoin d’être présent sur l’ordinateur.

> [!NOTE]
> Sillage n’installe ni ne met à jour un CLI configuré avec un exécutable personnalisé. Sa ligne indique : {{ui:cliUpdates.custom}}

## Garder les versions à jour

Sillage garde une version recommandée pour chaque CLI et la compare à la version installée quand tu ouvres l’application. Chaque ligne montre la {{ui:cliUpdates.installed}} et la {{ui:cliUpdates.recommended}}, avec un état :

| État | Sens |
| --- | --- |
| {{ui:cliUpdates.current}} | La version installée est la version recommandée. |
| {{ui:cliUpdates.available}} | Une version plus ancienne est installée. Un point signale {{ui:settings.title}} et l’entrée {{ui:cliUpdates.title}}, pour les administrateurs. |
| {{ui:cliUpdates.newer}} | Plus récente que la version recommandée : Sillage ne la signale jamais comme périmée. |
| {{ui:cliUpdates.unknown}} | La version n’a pas pu être lue. |
| {{ui:cliUpdates.missing}} | Pas installé. |
| {{ui:cliUpdates.disabled}} | Désactivé dans la configuration du serveur. |

Pour mettre à jour :

1. Ouvre {{ui:settings.title > cliUpdates.title}}. Clique sur {{ui:cliUpdates.check}} pour relire les versions.
2. Clique sur **Mettre à jour vers** la version recommandée, sur la ligne du CLI.
3. Si des sessions de ce CLI tournent, la mise à jour attend la fin de ses sessions, de ses questions et de ses tâches d’arrière-plan. {{ui:cliUpdates.cancel}} la retire.

Le détail sous chaque ligne indique si le CLI est géré par Sillage ou s’il s’agit d’une installation du système. Installer par-dessus une installation du système ajoute une copie gérée par Sillage, que Sillage utilise ensuite ; celle du système n’est pas touchée. Passer OpenCode à une nouvelle version majeure migre l’historique OpenCode de la machine à son premier démarrage : la ligne te prévient avant.

Seul un administrateur peut installer ou mettre à jour. Les autres comptes voient les versions et un avis qui le leur dit.

## Se connecter

### Reprendre la connexion de la machine

Si tu utilises déjà un CLI dans un terminal sur la même machine, il est déjà connecté, et Sillage reprend cette connexion pour toutes les conversations qui n’ont pas de compte à elles. Rien à saisir. Si le CLI n’est finalement pas connecté, le tour échoue : connecte-le comme décrit plus bas.

### Se connecter depuis l’interface

Un administrateur peut connecter le CLI de l’hôte sans terminal :

1. Ouvre la section de réglages de l’agent : {{ui:settings.title > settings.section.claudeAccounts}}, {{ui:settings.title > settings.section.codexAccounts}}, {{ui:settings.title > settings.section.grokAccounts}} ou {{ui:settings.title > settings.section.copilotAccounts}}.
2. Dans le groupe {{ui:hostLogin.group}}, regarde l’état : {{ui:hostLogin.state.connected}}, {{ui:hostLogin.state.disconnected}} ou {{ui:hostLogin.state.unavailable}}. Le bouton d’actualisation à côté le relit.
3. Clique sur {{ui:hostLogin.open}}.
4. Ouvre la page que Sillage affiche, connecté au compte que l’instance doit utiliser.
   - Pour Codex, Grok et Copilot, saisis le code affiché. Il reste valable quinze minutes. Codex refuse les codes d’appareil tant que le compte ChatGPT ne les autorise pas dans ses réglages de sécurité.
   - Pour Claude, autorise Claude Code, puis colle le code que la page affiche et valide-le.
5. La fenêtre confirme quand le CLI est de nouveau connecté. Les conversations sans compte à elles l’utilisent dès leur prochain tour.

Fermer la fenêtre avant de confirmer arrête la tentative et laisse la connexion actuelle telle quelle.

Si une variable d’environnement portant un jeton est définie pour le serveur, l’état indique {{ui:hostLogin.state.env}} : elle passe avant la connexion enregistrée, donc se reconnecter ne change rien tant que cette variable est présente.

Antigravity et OpenCode n’ont pas de connexion d’hôte à renouveler ici. Antigravity se connecte par ses comptes, OpenCode par ses fournisseurs : voir [agent-accounts](agent-accounts.md).

## Renouveler une connexion expirée

Quand la connexion de l’hôte de Claude Code, Codex, Grok Build ou Copilot expire, les tours échouent et le tour en échec affiche un bouton de connexion pour les administrateurs ; les autres comptes sont invités à demander à un administrateur. Le même bouton se trouve dans la section de réglages de l’agent. Utilise-le comme décrit plus haut : les conversations au repos reprennent la nouvelle connexion à leur prochain tour.

Pour Claude, la ligne {{ui:claudeAccounts.host.title}} montre aussi la date d’expiration estimée et te prévient avant : la date peut être une estimation, et la connexion peut cesser de fonctionner jusqu’à trois jours plus tôt. Les anciennes versions du CLI, les clés d’API et les jetons d’environnement ne donnent aucune date.

## Quand Claude Code ne peut pas lire sa configuration

Si le `.claude.json` du CLI est abîmé, toutes les conversations Claude échouent d’un coup. Au lieu d’une erreur vide, le fil affiche un avis qui nomme le fichier ; ses détails donnent le chemin de la sauvegarde la plus récente du CLI et la commande qui la restaure (un `cp -f` de la sauvegarde sur le fichier, à lancer sur la machine qui héberge le CLI). Sans sauvegarde, corrige le JSON ou déplace le fichier : le CLI repart alors des réglages par défaut. Sillage ne le restaure pas à ta place. Les comptes Claude partagent ce fichier : seule leur connexion diffère. Il se trouve sur la machine de Sillage, donc sur le serveur en édition Server, pas sur ton ordinateur.

## Activer ou désactiver un CLI

Activer ou désactiver un CLI relève de la configuration du serveur, pas d’un interrupteur de l’interface. Chaque CLI a un réglage `enabled` (actif par défaut) et l’exécutable à lancer, dans les tables `[agents.<nom>]` du fichier de configuration : `~/.config/sillage/config.toml` sur Server (ou le chemin donné par `SILLAGE_CONFIG`), `config.toml` dans le dossier de données de l’app sur Desktop (voir [install-desktop](install-desktop.md)). Par exemple, `enabled = false` sous `[agents.copilot]`. Un CLI désactivé n’est pas sondé, n’est pas proposé à l’installation, affiche {{ui:cliUpdates.disabled}} dans {{ui:cliUpdates.title}} et refuse de démarrer une conversation. Redémarre Sillage après avoir modifié le fichier.
