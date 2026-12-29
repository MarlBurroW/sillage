---
source: 2672d5109842
title: Installer et connecter tes agents
nav: Les CLI des agents
summary: Installe les six CLI d’agents depuis leurs pages dans les réglages, garde leurs versions à jour et connecte-les avec les connexions déjà présentes sur la machine ou depuis l’interface.
who: Installer, mettre à jour et renouveler la connexion propre d’un CLI, un administrateur. Chacun ajoute ses propres comptes supplémentaires (voir agent-accounts) et règle ses propres défauts et les options de Claude Code (signature des commits, ne jamais demander). Activer ou désactiver un CLI, qui peut modifier le fichier de configuration de Sillage sur l’hôte.
editions: [desktop, server]
where: ['{{ui:settings.title > "Claude Code"}} | /settings/claude', '{{ui:settings.title > "Codex"}} | /settings/codex', '{{ui:settings.title > "OpenCode"}} | /settings/opencode', '{{ui:settings.title > "Grok Build"}} | /settings/grok', '{{ui:settings.title > "Google Antigravity"}} | /settings/antigravity', '{{ui:settings.title > "GitHub Copilot"}} | /settings/copilot']
keywords: [connecter Claude Code, claude code, nouveau modèle absent, codex, opencode, grok build, antigravity, copilot, cli, installer, mise à jour, version, connexion, expirée, jeton, npm, co-authored-by, generated with claude code, attribution, signature des commits, ne jamais demander, demande de permission, autorisation, rm dangereux, tout autoriser, bypass]
features: [native-agents, cli-updates, cli-settings, sign-in-renewal, claude-never-ask]
related: [added-agents, agent-accounts, usage-limits, switch-agents, desktop-or-server, users-and-permissions]
---

Sillage ne réimplémente pas les agents : il lance les outils en ligne de commande (CLI) des éditeurs, sur la machine qui l’héberge. Les six CLI sont Claude Code, Codex, OpenCode, Grok Build, Google Antigravity et GitHub Copilot CLI. Un administrateur peut en ajouter d’autres : voir [added-agents](added-agents.md). Cette page explique comment installer chacun, garder sa version alignée sur celle que Sillage attend et le connecter.

## Ce que « installé » et « connecté » veulent dire

Un CLI doit être présent sur la machine et connecté à un compte chez son fournisseur avant qu’une conversation puisse l’utiliser. Sillage cherche chaque CLI sous son nom d’exécutable habituel : un CLI que tu as déjà installé est repris tel quel. Sillage peut aussi installer sa propre copie, qu’il préfère ensuite pour les nouvelles conversations.

Un CLI garde une seule connexion par machine : la **connexion de l’hôte**. Toute conversation qui ne nomme pas un autre compte l’utilise. Si le CLI est déjà connecté sur la machine, il n’y a rien à faire dans Sillage. Pour utiliser un autre abonnement ou une clé d’API dans une conversation donnée, ajoute un compte : voir [agent-accounts](agent-accounts.md).

## Trouver les réglages d’un CLI

Chaque CLI a sa page dans {{ui:settings.title}}, listée sous son nom dans {{ui:settings.group.agents}}. Son adresse est `/settings/` suivi du CLI : `claude`, `codex`, `opencode`, `grok`, `antigravity` ou `copilot`. La barre de la page donne l’éditeur et la version installée, avec un badge quand le CLI manque ou a une mise à jour. Pour les administrateurs, un point sur l’entrée d’un CLI dans la liste signale une mise à jour.

| Onglet | Ce qu’il contient |
| --- | --- |
| {{ui:cliSettings.tab.general}} | Sur un ordinateur, si le CLI est prêt, c’est-à-dire installé et connecté, avec un bouton qui démarre une conversation. Puis la version installée, avec le bouton d’installation ou de mise à jour pour les administrateurs ; les autres comptes lisent {{ui:cliUpdates.adminOnly.short}} à sa place. Pour Claude Code, la [signature des commits](#retirer-la-signature-des-commits-de-claude-code). |
| {{ui:cliSettings.tab.defaults}} | Ce avec quoi démarrent tes nouvelles conversations avec ce CLI : les réglages du composeur, comme le modèle, l’effort, les permissions et le compte, et les serveurs MCP. Ils ne valent que pour ton compte : voir [composer-and-status-line](composer-and-status-line.md). |
| {{ui:cliSettings.tab.accounts}} | La connexion de l’hôte, pour les administrateurs (Claude Code, Codex, Grok Build et Copilot), puis tes comptes supplémentaires : voir [agent-accounts](agent-accounts.md). |

Tant qu’un CLI manque, sa page sur un ordinateur ne propose que de l’installer, et les onglets viennent avec lui. Les administrateurs y ont aussi un interrupteur qui affiche ou masque la proposition de l’installer sur la page de nouvelle conversation.

La page s’ouvre sur {{ui:cliSettings.tab.general}} ; les autres onglets ont leur propre adresse, comme `/settings/claude?section=accounts`. Pour OpenCode, le troisième onglet est {{ui:cliSettings.tab.providers}}, ses fournisseurs de modèles. Les administrateurs ont en plus {{ui:cliSettings.tab.endpoints}} et {{ui:cliSettings.tab.models}} ; pour les autres comptes, {{ui:cliSettings.tab.providers}} indique seulement qu’un administrateur les gère. Voir [agent-accounts](agent-accounts.md#connecter-un-fournisseur-opencode).

## Installer un CLI depuis les réglages

1. Ouvre la page du CLI dans {{ui:settings.title}}. Elle le dit quand le CLI n’est pas installé.
2. Clique sur **Installer** suivi de la version recommandée par Sillage. Une ligne de progression montre ce qui est téléchargé. Le paquet pèse plusieurs centaines de mégaoctets : compte quelques minutes. Tu peux continuer à utiliser Sillage pendant ce temps.
3. Si l’installation échoue, clique sur {{ui:agent.install.retry}}.

Quand un CLI manque, la page de nouvelle conversation propose aussi aux administrateurs de l’installer une fois qu’ils l’ont choisi, et un bouton {{ui:agent.install.dismiss}} arrête de le suggérer. Tant que le CLI manque, l’interrupteur {{ui:cliSettings.offerInstall.title}} de sa page rétablit cette suggestion, ou la retire. L’installation demande un administrateur : les autres comptes n’ont ni le bouton ni l’interrupteur. Sur Desktop, l’application embarque l’environnement nécessaire pour installer les CLI : Node.js n’a pas besoin d’être présent sur l’ordinateur.

> [!NOTE]
> Sillage n’installe ni ne met à jour un CLI configuré avec un exécutable personnalisé. Sa ligne indique : {{ui:cliUpdates.custom}}

## Garder les versions à jour

Sillage garde une version recommandée pour chaque CLI et la compare à la version installée quand tu ouvres l’application. Le groupe {{ui:cliSettings.version.title}} de l’onglet {{ui:cliSettings.tab.general}} du CLI montre la version installée et un état, avec la version recommandée quand elle diffère :

| État | Sens |
| --- | --- |
| {{ui:cliUpdates.current}} | La version installée est la version recommandée. |
| {{ui:cliUpdates.available}} | Une version plus ancienne est installée. Pour les administrateurs, un point signale {{ui:settings.title}} et l’entrée du CLI dans sa liste. |
| {{ui:cliUpdates.newer}} | Plus récente que la version recommandée : Sillage ne la signale jamais comme périmée. |
| {{ui:cliUpdates.unknown}} | La version n’a pas pu être lue. |
| {{ui:cliUpdates.missing}} | Pas installé. |
| {{ui:cliUpdates.disabled}} | Désactivé dans la configuration du serveur. |

Pour mettre à jour :

1. Ouvre la page du CLI dans {{ui:settings.title}}. {{ui:cliVersion.check}}, dans le groupe {{ui:cliSettings.version.title}}, relit les versions ; quand une mise à jour attend, c’est la flèche ronde à côté du bouton d’installation.
2. Clique sur **Installer** suivi de la version recommandée (**Mettre à jour vers** sur un téléphone).
3. Si des sessions de ce CLI tournent, la mise à jour attend la fin de ses sessions, de ses questions et de ses tâches d’arrière-plan. {{ui:cliUpdates.cancel}} la retire.

{{ui:cliVersion.place}} donne le chemin de l’exécutable, et l’icône d’information de la ligne de version dit s’il vient de Sillage ou du système. Installer par-dessus une installation du système ajoute une copie gérée par Sillage, que Sillage utilise ensuite ; celle du système n’est pas touchée. Si l’installation du système devient plus récente que la copie de Sillage, sans changer de version majeure, Sillage lance celle du système : un CLI qui se met à jour seul, comme Claude Code, apporte ainsi ses nouveaux modèles sans attendre la version suivante de Sillage. La ligne nomme alors la version de la copie mise de côté, et la liste des modèles suit dans la minute. Passer OpenCode à une nouvelle version majeure migre l’historique OpenCode de la machine à son premier démarrage : la ligne te prévient avant.

Seul un administrateur peut installer ou mettre à jour. Les autres comptes voient les versions, sans les boutons.

## Se connecter

### Reprendre la connexion de la machine

Si tu utilises déjà un CLI dans un terminal sur la même machine, il est déjà connecté, et Sillage reprend cette connexion pour toutes les conversations qui n’ont pas de compte à elles. Rien à saisir. Si le CLI n’est finalement pas connecté, le tour échoue : connecte-le comme décrit plus bas.

### Se connecter depuis l’interface

Un administrateur peut connecter le CLI de l’hôte sans terminal :

1. Ouvre l’onglet {{ui:cliSettings.tab.accounts}} du CLI : {{ui:settings.title > "Claude Code" > cliSettings.tab.accounts}}, ou le même onglet de Codex, Grok Build ou GitHub Copilot.
2. Le premier groupe de l’onglet est la connexion de la machine. Regarde son état : {{ui:hostLogin.state.connected}}, {{ui:hostLogin.state.disconnected}} ou {{ui:hostLogin.state.unavailable}}. Le bouton d’actualisation à côté le relit.
3. Clique sur {{ui:hostLogin.open}}.
4. Ouvre la page que Sillage affiche, connecté au compte que l’instance doit utiliser.
   - Pour Codex, Grok et Copilot, saisis le code affiché. Il reste valable quinze minutes. Codex refuse les codes d’appareil tant que le compte ChatGPT ne les autorise pas dans ses réglages de sécurité.
   - Pour Claude, autorise Claude Code, puis colle le code que la page affiche et valide-le.
5. La fenêtre se ferme toute seule quand le CLI est de nouveau connecté, et un message le dit. Les conversations sans compte à elles l’utilisent dès leur prochain tour.

Fermer la fenêtre avant de confirmer arrête la tentative et laisse la connexion actuelle telle quelle.

Si une variable d’environnement portant un jeton est définie pour le serveur, l’état indique {{ui:hostLogin.state.env}} : elle passe avant la connexion enregistrée, donc se reconnecter ne change rien tant que cette variable est présente.

Antigravity et OpenCode n’ont pas de connexion d’hôte à renouveler ici. Antigravity se connecte par ses comptes, OpenCode par ses fournisseurs : voir [agent-accounts](agent-accounts.md).

## Renouveler une connexion expirée

Quand la connexion de l’hôte de Claude Code, Codex, Grok Build ou Copilot expire, les tours échouent et le tour en échec affiche un bouton de connexion pour les administrateurs ; les autres comptes sont invités à demander à un administrateur. Le même bouton se trouve dans l’onglet {{ui:cliSettings.tab.accounts}} du CLI. Utilise-le comme décrit plus haut : les conversations au repos reprennent la nouvelle connexion à leur prochain tour.

Pour Claude, la ligne {{ui:claudeAccounts.host.title}} montre aussi la date d’expiration estimée et te prévient avant : la date peut être une estimation, et la connexion peut cesser de fonctionner jusqu’à trois jours plus tôt. Les anciennes versions du CLI, les clés d’API et les jetons d’environnement ne donnent aucune date. Les administrateurs reçoivent aussi une notification à l’approche de cette date ; son bouton {{ui:claudeAccounts.hostLogin.open}} ouvre l’onglet et lance la connexion.

## Empêcher Claude Code de demander en « Tout autoriser »

Même en {{ui:composer.permission.bypass}}, Claude Code demande avant une suppression qu’il ne peut pas vérifier : un `rm` sur une variable peut-être vide, un `rm ./*` après un `cd`, ou une commande qu’il ne sait pas lire avec certitude. La session attend alors que quelqu’un réponde. Pour que Sillage accepte ces demandes à ta place, clique sur {{ui:permission.neverAsk.action}} sur l’une d’elles : elle est autorisée, l’interrupteur s’active pour toutes tes sessions en {{ui:composer.permission.bypass}}, et un message te permet d’annuler.

Tu peux aussi l’activer ou le désactiver à tout moment :

- Dans les réglages du champ de message, ouvre {{ui:composer.setting.permission}} : quand {{ui:composer.permission.bypass}} est choisi, {{ui:cliSettings.neverAsk.title}} se trouve sous la liste.
- Ou ouvre {{ui:settings.title > "Claude Code" > cliSettings.tab.general}}, sous {{ui:cliSettings.permissions.title}}. C’est le même interrupteur.

> Ce contrôle est le dernier filet contre un `rm -rf $VAR/*` dont la variable est vide, qui effacerait depuis la racine du disque. Interrupteur activé, plus rien n’arrête cette commande.

L’interrupteur est désactivé par défaut et n’engage que toi : il s’applique tout de suite à tes sessions, même en cours, jamais aux autres comptes. Une demande déjà affichée attend toujours ta réponse. Chaque acceptation vaut pour un seul appel et laisse une ligne dans la conversation, avec le motif de Claude Code. Les questions de l’agent, les plans à valider, et les règles `ask` et hooks de tes propres réglages Claude Code t’attendent toujours, comme tout ce qui se passe dans les autres modes de permission, mode plan compris. Les autres CLI n’ont pas cet interrupteur.

## Retirer la signature des commits de Claude Code

Claude Code termine les commits qu’il écrit par une ligne `Co-Authored-By: Claude`, et ses pull requests par une ligne « Generated with Claude Code ». Pour retirer les deux :

1. Ouvre {{ui:settings.title > "Claude Code" > cliSettings.tab.general}}.
2. Sous {{ui:cliSettings.git.title}}, désactive {{ui:cliSettings.attribution.title}}.

L’interrupteur est à toi : il s’applique aux sessions que tu lances ensuite, pas aux autres comptes, et une session déjà lancée garde sa signature jusqu’à son redémarrage. Activé, par défaut, Sillage ne change rien : les réglages de Claude Code, sur l’hôte ou dans le dépôt, décident. Les autres CLI n’ont pas cet interrupteur : la signature de Codex est un réglage du compte ChatGPT, celle de Copilot ne se règle que dans son propre fichier de réglages, et Grok Build, OpenCode et Antigravity n’en ajoutent aucune.

## Quand Claude Code ne peut pas lire sa configuration

Si le `.claude.json` du CLI est abîmé, toutes les conversations Claude échouent d’un coup. Au lieu d’une erreur vide, le fil affiche un avis qui nomme le fichier ; ses détails donnent le chemin de la sauvegarde la plus récente du CLI et la commande qui la restaure (un `cp -f` de la sauvegarde sur le fichier, à lancer sur la machine qui héberge le CLI). Sans sauvegarde, corrige le JSON ou déplace le fichier : le CLI repart alors des réglages par défaut. Sillage ne le restaure pas à ta place. Les comptes Claude partagent ce fichier : seule leur connexion diffère. Il se trouve sur la machine de Sillage, donc sur le serveur en édition Server, pas sur ton ordinateur.

## Activer ou désactiver un CLI

Activer ou désactiver un CLI relève de la configuration du serveur, pas d’un interrupteur de l’interface. Chaque CLI a un réglage `enabled` (actif par défaut) et l’exécutable à lancer, dans les tables `[agents.<nom>]` du fichier de configuration : `~/.config/sillage/config.toml` sur Server (ou le chemin donné par `SILLAGE_CONFIG`), `config.toml` dans le dossier de données de l’app sur Desktop (voir [install-desktop](install-desktop.md)). Par exemple, `enabled = false` sous `[agents.copilot]`. Un CLI désactivé n’est pas sondé, n’est pas proposé à l’installation, affiche {{ui:cliUpdates.disabled}} sur sa page dans {{ui:settings.title}} et refuse de démarrer une conversation. Redémarre Sillage après avoir modifié le fichier.
