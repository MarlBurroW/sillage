---
source: 8ebd38477106
title: Utiliser plusieurs comptes par agent
nav: Comptes par agent
summary: Ajoute des abonnements ou des clés d’API supplémentaires pour un agent, puis choisis le compte sur lequel chaque conversation tourne.
who: Chaque compte ajoute, renomme et supprime ses propres comptes d’agents, administrateurs compris. Les fournisseurs OpenCode sont globaux : un administrateur les connecte.
editions: [desktop, server]
where: ["{{ui:settings.title > settings.section.claudeAccounts}} | /settings/comptes-claude", "{{ui:settings.title > settings.section.codexAccounts}} | /settings/comptes-codex", "{{ui:settings.title > settings.section.grokAccounts}} | /settings/comptes-grok", "{{ui:settings.title > settings.section.copilotAccounts}} | /settings/comptes-copilot", "{{ui:settings.title > settings.section.antigravityAccounts}} | /settings/comptes-antigravity", "{{ui:settings.title > settings.section.opencodeProviders}} | /settings/fournisseurs-opencode", "{{ui:composer.settings.title > composer.setting.account}}"]
keywords: [abonnement, clé d’api, facturation, travail, perso, jeton, code d’appareil, fournisseur, chatgpt, supergrok, gemini, github, quota]
features: [accounts]
related: [connect-agents, usage-limits, composer-and-status-line, consumption, users-and-permissions]
---

Un CLI se connecte à un seul compte par machine. Sillage te laisse en enregistrer d’autres : un abonnement pro et un perso, une deuxième place quand la première n’a plus de quota, ou une clé d’API facturée à l’usage. Tu choisis ensuite le compte en démarrant une conversation, ou tu le changes plus tard depuis les réglages de la conversation.

Les comptes appartiennent au compte Sillage qui les a enregistrés. Personne d’autre ne les voit ni ne peut les choisir, administrateurs compris, parce qu’un jeton ou une clé fait payer un abonnement ou une facture. C’est vrai sur Server comme sur Desktop, où il n’y a qu’un compte.

## Ce que propose chaque agent

| Agent | Comptes supplémentaires | Connexion |
| --- | --- | --- |
| Claude Code | {{ui:settings.section.claudeAccounts}} | Un abonnement par connexion guidée, ou un jeton ou une clé d’API collé |
| Codex | {{ui:settings.section.codexAccounts}} | Un abonnement ChatGPT par code d’appareil, ou une clé d’API OpenAI |
| Grok Build | {{ui:settings.section.grokAccounts}} | Un abonnement Grok par code d’appareil, ou une clé d’API xAI |
| GitHub Copilot CLI | {{ui:settings.section.copilotAccounts}} | Un compte GitHub par code d’appareil |
| Google Antigravity | {{ui:settings.section.antigravityAccounts}} | Un compte Google, une clé d’API Gemini ou des identifiants Google Cloud |
| OpenCode | {{ui:settings.section.opencodeProviders}} | Une clé d’API par fournisseur, connectée par un administrateur |

Les conversations qui ne choisissent pas de compte utilisent la connexion propre du CLI sur la machine : voir [connect-agents](connect-agents.md).

## Ajouter un compte Claude

1. Ouvre {{ui:settings.title > settings.section.claudeAccounts}} et clique sur {{ui:claudeAccounts.create.open}}.
2. Donne-lui un {{ui:claudeAccounts.label.label}}, comme Travail ou Perso. C’est le nom affiché dans le composeur.
3. Sous {{ui:claudeAccounts.mode.label}}, choisis :
   - {{ui:claudeAccounts.mode.guided}} : clique sur {{ui:claudeAccounts.guided.start}}, ouvre la page d’autorisation connecté au compte Claude voulu, autorise Claude Code, colle le code que la page affiche et clique sur {{ui:claudeAccounts.guided.submit}}. Le compte arrive avec sa jauge d’usage.
   - {{ui:claudeAccounts.mode.paste}} : colle un jeton d’abonnement ou une clé d’API de la console dans {{ui:claudeAccounts.token.label}}, puis clique sur {{ui:claudeAccounts.create.action}}. Une clé d’API est facturée à l’usage et n’a aucune limite de forfait à lire.

Les secrets sont stockés chiffrés et ne sont plus jamais affichés. Un jeton d’abonnement expire au bout d’un an : utilise {{ui:claudeAccounts.action.edit}} pour le remplacer par un nouveau. Laisse le champ vide pour garder le jeton actuel.

## Ajouter un compte Codex, Grok ou Copilot

1. Ouvre la section de l’agent dans {{ui:settings.title}} et clique sur {{ui:codexAccounts.create.open}} (le bouton porte le même nom partout).
2. Saisis un nom et clique sur {{ui:codexAccounts.create.action}}. La connexion s’ouvre aussitôt : un compte non connecté ne sert encore à rien.
3. Choisis comment te connecter :
   - {{ui:codexAccounts.device.action}} : ouvre la page affichée, connecté au compte voulu, saisis le code et attends. Le code reste valable quinze minutes.
   - {{ui:codexAccounts.apiKey.open}} (Codex et Grok) : colle la clé. Sillage la transmet au CLI, qui la range dans le dossier propre au compte. Elle n’est plus jamais affichée.

Copilot n’a que le code d’appareil. Codex refuse les codes d’appareil tant que le compte ChatGPT ne les autorise pas dans ses réglages de sécurité. Un compte supplémentaire a un dossier à lui où seule la connexion diffère : réglages, skills et historique des conversations restent partagés avec ceux du CLI, donc une conversation peut reprendre quel que soit le compte qui l’a ouverte.

Chaque ligne de compte indique {{ui:codexAccounts.status.ready}} ou {{ui:codexAccounts.status.pending}}. Utilise {{ui:codexAccounts.login.open}} sur un compte en attente, {{ui:codexAccounts.action.logout}} pour le déconnecter, {{ui:codexAccounts.action.edit}} pour le renommer et {{ui:codexAccounts.action.delete}} pour le retirer.

## Ajouter un compte Antigravity

1. Ouvre {{ui:settings.title > settings.section.antigravityAccounts}} et clique sur {{ui:antigravityAccounts.create.open}}.
2. Saisis un nom et crée le compte. La connexion s’ouvre aussitôt ; plus tard, {{ui:antigravityAccounts.login.open}} sur sa ligne la rouvre.
3. Choisis le {{ui:antigravityAccounts.method}} et remplis ce qu’il demande :
   - {{ui:antigravityAccounts.method.personal}} : rien de plus.
   - {{ui:antigravityAccounts.method.business}} : le {{ui:antigravityAccounts.project}} et la {{ui:antigravityAccounts.location}}.
   - {{ui:antigravityAccounts.method.key}} : la clé.
   - {{ui:antigravityAccounts.method.platform}} : une clé facultative ; sans clé, le projet et la région Google Cloud, avec les identifiants par défaut (Application Default Credentials) configurés sur la machine.
4. Clique sur {{ui:antigravityAccounts.apiKey.action}}.
5. Pour un compte Google, clique sur {{ui:antigravityAccounts.oauth.open}} et connecte-toi dans les quinze minutes. Sur un serveur distant, ton navigateur peut afficher une page inaccessible après l’accord de Google : copie son adresse complète dans {{ui:antigravityAccounts.callback.label}} et clique sur {{ui:antigravityAccounts.callback.action}}. Sur Desktop, la connexion se termine normalement toute seule.

Supprimer un compte Antigravity arrête ses sessions en cours et retire sa connexion. Les historiques et les artefacts restent : choisis un autre compte connecté pour continuer ces conversations.

## Connecter un fournisseur OpenCode

OpenCode fonctionne avec des fournisseurs plutôt qu’avec des comptes, et un fournisseur sert toutes les conversations de la machine. Seul un administrateur voit cette page.

1. Ouvre {{ui:settings.title > settings.section.opencodeProviders}} et clique sur {{ui:opencodeProviders.connect.open}}.
2. Cherche le {{ui:opencodeProviders.provider.label}}, colle la {{ui:opencodeProviders.key.label}} et, si tu veux, un {{ui:opencodeProviders.name.label}} pour distinguer plusieurs clés. Clique sur {{ui:opencodeProviders.connect.action}}.

OpenCode garde la clé sur la machine, pour toutes les conversations et pour sa propre interface de terminal ; Sillage la transmet une fois et ne la conserve pas. Les connexions autres qu’une clé d’API (ChatGPT, GitHub Copilot, un compte OpenCode) passent par `opencode auth login` dans un terminal. {{ui:opencodeProviders.disconnect.action}} fait oublier une clé à OpenCode : ses modèles disparaissent de toutes les conversations. Sans aucun fournisseur, OpenCode ne propose que ses modèles gratuits.

## Choisir le compte d’une conversation

Quand tu démarres une conversation, le choix {{ui:draft.account.legend}} apparaît juste sous le choix de l’agent dès que tu as un compte supplémentaire pour cet agent ; sans compte supplémentaire, une seule carte montre le quota de la connexion propre du CLI dès qu’il peut être lu. La connexion propre du CLI est listée en premier, puis tes comptes. Chacun montre un anneau pour sa fenêtre de quota la plus chargée, et une note quand il n’y a pas de jauge : {{ui:draft.account.apiKey}}, {{ui:draft.account.noGauge}} ou {{ui:draft.account.copilotUnread}}. Quand le compte sélectionné dépasse 75 % et qu’un autre est plus libre d’au moins 20 points, ce dernier porte la mention {{ui:draft.account.moreRoom}}.

Pour changer plus tard, ouvre {{ui:composer.settings.title}} et choisis un autre {{ui:composer.setting.account}}. Le changement s’applique au prochain redémarrage de la session, comme le mode de permission. Seuls les comptes connectés sont listés. Une conversation réglée sur un compte que tu as supprimé depuis retombe sur la connexion du CLI à son prochain lancement, avec un avis dans le fil.

OpenCode n’a pas de choix de compte : ses modèles viennent des fournisseurs connectés.

## Définir un compte par défaut

Choisis l’agent dans {{ui:settings.title > settings.section.cli}} et règle son {{ui:composer.setting.account}} : chaque nouvelle conversation que tu démarres avec cet agent commence dessus. Le réglage suit ton compte Sillage : deux personnes d’un même projet peuvent démarrer sur des comptes différents. Les conversations déjà ouvertes gardent leur propre choix.

## Comparer l’usage entre comptes

La barre d’état montre le quota du compte sur lequel tourne une conversation, et son panneau liste chaque fenêtre : voir [usage-limits](usage-limits.md) et [composer-and-status-line](composer-and-status-line.md). La page {{ui:consumption.title}} répartit les tokens et le coût par agent, modèle, projet et compte Sillage, pas par compte d’agent : voir [consumption](consumption.md).
