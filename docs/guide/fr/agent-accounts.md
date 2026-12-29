---
source: d1c3e6ff81fb
title: Utiliser plusieurs comptes par agent
nav: Comptes par agent
summary: Ajoute des abonnements ou des clés d’API supplémentaires pour un agent, puis choisis le compte sur lequel chaque conversation tourne.
who: Chaque compte ajoute, renomme et supprime ses propres comptes d’agents, administrateurs compris. Les fournisseurs OpenCode sont globaux : un administrateur les connecte.
editions: [desktop, server]
where: ['{{ui:settings.title > "Claude Code" > cliSettings.tab.accounts}} | /settings/claude?section=accounts', '{{ui:settings.title > "Codex" > cliSettings.tab.accounts}} | /settings/codex?section=accounts', '{{ui:settings.title > "Grok Build" > cliSettings.tab.accounts}} | /settings/grok?section=accounts', '{{ui:settings.title > "GitHub Copilot" > cliSettings.tab.accounts}} | /settings/copilot?section=accounts', '{{ui:settings.title > "Google Antigravity" > cliSettings.tab.accounts}} | /settings/antigravity?section=accounts', '{{ui:settings.title > "OpenCode" > cliSettings.tab.providers}} | /settings/opencode?section=accounts', "{{ui:composer.settings.title > composer.setting.account}}"]
keywords: [deuxième compte, multicompte, abonnement, clé d’api, facturation, travail, perso, jeton, code d’appareil, fournisseur, chatgpt, supergrok, gemini, github, quota, modèles, masquer des modèles, openrouter, nanogpt]
features: [accounts]
related: [connect-agents, usage-limits, composer-and-status-line, consumption, users-and-permissions]
---

Un CLI se connecte à un seul compte par machine. Sillage te laisse en enregistrer d’autres : un abonnement pro et un perso, une deuxième place quand la première n’a plus de quota, ou une clé d’API facturée à l’usage. Tu choisis ensuite le compte en démarrant une conversation, ou tu le changes plus tard depuis les réglages de la conversation.

Les comptes appartiennent au compte Sillage qui les a enregistrés. Personne d’autre ne les voit ni ne peut les choisir, administrateurs compris, parce qu’un jeton ou une clé fait payer un abonnement ou une facture. C’est vrai sur Server comme sur Desktop, où il n’y a qu’un compte.

## Ce que propose chaque agent

Chaque CLI a sa page dans {{ui:settings.title}}, sous {{ui:settings.group.agents}}. Ses comptes sont dans l’un de ses onglets :

| Agent | Comptes supplémentaires | Connexion |
| --- | --- | --- |
| Claude Code | {{ui:"Claude Code" > cliSettings.tab.accounts}} | Un abonnement par connexion guidée, ou un jeton ou une clé d’API collé |
| Codex | {{ui:"Codex" > cliSettings.tab.accounts}} | Un abonnement ChatGPT par code d’appareil, ou une clé d’API OpenAI |
| Grok Build | {{ui:"Grok Build" > cliSettings.tab.accounts}} | Un abonnement Grok par code d’appareil, ou une clé d’API xAI |
| GitHub Copilot CLI | {{ui:"GitHub Copilot" > cliSettings.tab.accounts}} | Un compte GitHub par code d’appareil |
| Google Antigravity | {{ui:"Google Antigravity" > cliSettings.tab.accounts}} | Un compte Google, une clé d’API Gemini ou des identifiants Google Cloud |
| OpenCode | {{ui:"OpenCode" > cliSettings.tab.providers}} | Par fournisseur, une clé d’API, une connexion ou des identifiants déjà sur la machine, et tes propres adresses ; connectés par un administrateur |

Les conversations qui ne choisissent pas de compte utilisent la connexion propre du CLI sur la machine : voir [connect-agents](connect-agents.md).

## Ajouter un compte Claude

1. Ouvre {{ui:settings.title > "Claude Code" > cliSettings.tab.accounts}} et clique sur {{ui:claudeAccounts.create.open}}, à côté de {{ui:claudeAccounts.existing.title}}.
2. Donne-lui un {{ui:claudeAccounts.label.label}}, comme Travail ou Perso. C’est le nom affiché dans le composeur.
3. Sous {{ui:claudeAccounts.mode.label}}, choisis :
   - {{ui:claudeAccounts.mode.guided}} : clique sur {{ui:claudeAccounts.guided.start}}, ouvre la page d’autorisation connecté au compte Claude voulu, autorise Claude Code, colle le code que la page affiche et clique sur {{ui:claudeAccounts.guided.submit}}. Le compte arrive avec sa jauge d’usage.
   - {{ui:claudeAccounts.mode.paste}} : colle un jeton d’abonnement ou une clé d’API de la console dans {{ui:claudeAccounts.token.label}}, puis clique sur {{ui:claudeAccounts.create.action}}. Une clé d’API est facturée à l’usage et n’a aucune limite de forfait à lire.

Les secrets sont stockés chiffrés et ne sont plus jamais affichés. Un jeton d’abonnement expire au bout d’un an : utilise {{ui:claudeAccounts.action.edit}} pour le remplacer par un nouveau. Laisse le champ vide pour garder le jeton actuel.

## Ajouter un compte Codex, Grok ou Copilot

1. Ouvre l’onglet {{ui:cliSettings.tab.accounts}} de la page du CLI dans {{ui:settings.title}} et clique sur {{ui:accounts.create.open}}, à côté de {{ui:accounts.existing.title}} (le bouton porte le même nom pour chaque CLI).
2. Saisis un nom et clique sur {{ui:signIn.createAndSignIn}} ({{ui:accounts.create.action}} sur un téléphone). La connexion s’ouvre aussitôt : un compte non connecté ne sert encore à rien.
3. Connecte-toi :
   - Avec un code d’appareil : Sillage en demande un au CLI aussitôt (sur un téléphone, clique sur {{ui:accounts.device.action}}). Ouvre la page affichée, connecté au compte voulu, saisis le code et attends : la fenêtre se ferme toute seule. Le code reste valable quinze minutes.
   - Avec une clé (Codex et Grok) : clique sur {{ui:signIn.useKey}} ({{ui:accounts.apiKey.open}} sur un téléphone) et colle-la. Sillage la transmet au CLI, qui la range dans le dossier propre au compte. Elle n’est plus jamais affichée.

Copilot n’a que le code d’appareil. Codex refuse les codes d’appareil tant que le compte ChatGPT ne les autorise pas dans ses réglages de sécurité. Un compte supplémentaire a un dossier à lui où seule la connexion diffère : réglages, skills et historique des conversations restent partagés avec ceux du CLI, donc une conversation peut reprendre quel que soit le compte qui l’a ouverte.

Chaque ligne de compte indique {{ui:accounts.status.ready}} ou {{ui:accounts.status.pending}}. Utilise {{ui:accounts.login.open}} sur un compte en attente. Le menu au bout de sa ligne a le reste : {{ui:accounts.action.edit}}, {{ui:accounts.action.logout}} et {{ui:accounts.action.delete}}.

## Ajouter un compte Antigravity

1. Ouvre {{ui:settings.title > "Google Antigravity" > cliSettings.tab.accounts}} et clique sur {{ui:accounts.create.open}}.
2. Saisis un nom et crée le compte. La connexion s’ouvre aussitôt ; plus tard, {{ui:accounts.login.open}} sur sa ligne la rouvre.
3. Choisis le {{ui:antigravityAccounts.method}} et remplis ce qu’il demande :
   - {{ui:antigravityAccounts.method.personal}} : rien de plus.
   - {{ui:antigravityAccounts.method.business}} : le {{ui:antigravityAccounts.project}} et la {{ui:antigravityAccounts.location}}.
   - {{ui:antigravityAccounts.method.key}} : la clé.
   - {{ui:antigravityAccounts.method.platform}} : une clé facultative ; sans clé, le projet et la région Google Cloud, avec les identifiants par défaut (Application Default Credentials) configurés sur la machine.
4. Clique sur {{ui:accounts.apiKey.action}}.
5. Pour un compte Google, clique sur {{ui:antigravityAccounts.oauth.open}} et connecte-toi dans les quinze minutes. Sur un serveur distant, ton navigateur peut afficher une page inaccessible après l’accord de Google : copie son adresse complète dans {{ui:antigravityAccounts.callback.label}} et clique sur {{ui:antigravityAccounts.callback.action}}. Sur Desktop, la connexion se termine normalement toute seule.

Supprimer un compte Antigravity arrête ses sessions en cours et retire sa connexion. Les historiques et les artefacts restent : choisis un autre compte connecté pour continuer ces conversations.

## Connecter un fournisseur OpenCode

OpenCode fonctionne avec des fournisseurs plutôt qu’avec des comptes, et un fournisseur sert toutes les conversations de la machine. Seul un administrateur les gère : les autres comptes voient un avis à la place, dans l’onglet. Les connecter depuis Sillage demande OpenCode 2 : avec OpenCode 1, lance `opencode auth login` dans un terminal.

1. Ouvre {{ui:settings.title > "OpenCode" > cliSettings.tab.providers}} et clique sur {{ui:opencodeProviders.connect.open}}.
2. Cherche le {{ui:opencodeProviders.provider.label}}. La liste est le catalogue d’OpenCode, plus de 300 fournisseurs : Anthropic, OpenAI, OpenRouter, NanoGPT, GitHub Copilot, Amazon Bedrock, Google Vertex et ainsi de suite.
3. Quand le fournisseur en propose plusieurs, choisis la {{ui:opencodeProviders.method.label}} :
   - {{ui:opencodeProviders.method.key}} : colle la clé. Quelques fournisseurs demandent un détail en plus, comme le nom d’une ressource Azure.
   - {{ui:opencodeProviders.method.oauth}} : clique sur {{ui:opencodeProviders.connect.continue}}, puis sur {{ui:opencodeProviders.attempt.open}}. Avec un code d’appareil (GitHub Copilot, ChatGPT, xAI), saisis sur la page du fournisseur le code affiché dans la fenêtre : elle se ferme toute seule après ton accord. Avec une connexion par le navigateur sur un serveur distant, la connexion se termine sur une page que ton navigateur ne peut pas joindre : copie son adresse complète dans {{ui:opencodeProviders.attempt.redirect}} et clique sur {{ui:opencodeProviders.attempt.submit}}. Sur Desktop, elle se termine normalement toute seule.
   - {{ui:opencodeProviders.method.external}} : des identifiants déjà configurés sur la machine, comme un profil AWS ou les identifiants par défaut de Google Cloud (Application Default Credentials).
4. Saisis si tu veux un {{ui:opencodeProviders.name.label}} pour distinguer plusieurs comptes, puis valide.

Un fournisseur peut avoir plusieurs comptes. Dès qu’il y en a plus d’un, celui qu’OpenCode utilise porte la mention {{ui:opencodeProviders.active}} : {{ui:opencodeProviders.activate.action}} passe à un autre, pour toutes les conversations. {{ui:opencodeProviders.rename.action}} change le nom d’un compte, et {{ui:opencodeProviders.needsAuth}} signale une connexion expirée : {{ui:opencodeProviders.reconnect}} sur sa ligne la refait. Ces actions sont dans le menu au bout de la ligne. Un fournisseur qu’OpenCode lit dans une variable d’environnement a un cadenas à la place et nomme la variable : change-la là où elle est définie.

OpenCode garde chaque identifiant sur la machine, pour toutes les conversations et pour sa propre interface de terminal ; Sillage transmet une clé une fois et ne la conserve pas. {{ui:opencodeProviders.disconnect.action}} fait oublier un compte à OpenCode : s’il n’en reste pas d’autre, les modèles du fournisseur disparaissent de toutes les conversations. Sans aucun fournisseur, OpenCode ne propose que ses modèles gratuits.

## Ajouter ta propre adresse à OpenCode

L’onglet {{ui:cliSettings.tab.endpoints}} de la page d’OpenCode déclare des serveurs de modèles absents du catalogue d’OpenCode : une passerelle que tu héberges, un fournisseur dont l’API est compatible avec celle d’OpenAI ou d’Anthropic, ou bien Ollama, LM Studio ou vLLM sur une autre machine. Lancés sur la machine de Sillage à leur port habituel, ces trois-là n’ont besoin d’aucune entrée : OpenCode les trouve tout seul.

1. Ouvre l’onglet et clique sur {{ui:opencodeProviders.custom.add.open}}.
2. Choisis le {{ui:opencodeProviders.custom.kind.label}} : une API compatible, ou l’un des trois moteurs locaux.
3. Pour une API compatible, saisis un {{ui:opencodeProviders.custom.name.label}} : ses modèles porteront ce nom, `acme/modèle`. Saisis ensuite l’{{ui:opencodeProviders.custom.address.label}}, qui finit le plus souvent par `/v1`, et la {{ui:opencodeProviders.custom.key.label}} si le serveur en demande une.
4. Clique sur {{ui:opencodeProviders.custom.models.detect}} pour lire les modèles sur le serveur, ou saisis un identifiant de modèle par ligne. Un moteur local n’a pas besoin de liste : OpenCode lit ses modèles lui-même.
5. Clique sur {{ui:opencodeProviders.custom.add.action}}.

L’adresse apparaît alors dans l’onglet {{ui:cliSettings.tab.providers}} comme n’importe quel fournisseur, et ses modèles dans le choix de modèle des conversations OpenCode. Une conversation déjà lancée voit un changement à son prochain démarrage. Sillage garde l’adresse et la liste des modèles et les donne à OpenCode chaque fois qu’il en démarre un : rien n’est écrit dans le fichier de configuration d’OpenCode, donc son interface de terminal ne voit pas ces adresses. La clé va à OpenCode, qui la garde comme les autres. {{ui:opencodeProviders.custom.remove.action}} retire les modèles de l’adresse et fait oublier sa clé à OpenCode.

## Choisir les modèles proposés d’un fournisseur OpenCode

Certains fournisseurs apportent des centaines de modèles d’un coup (OpenRouter, NanoGPT) : ils arriveraient tous dans le choix de modèle des conversations OpenCode. L’onglet {{ui:cliSettings.tab.models}} de la page d’OpenCode liste chaque fournisseur qui apporte des modèles, connecté ou non (les modèles gratuits d’OpenCode, un runtime sur cette machine), avec le nombre de modèles proposés.

1. Ouvre l’onglet et clique sur {{ui:opencodeProviders.models.choose.short}} sur la ligne du fournisseur.
2. Pour n’en garder que quelques-uns, décoche {{ui:opencodeProviders.models.everyModel}}, puis cherche chaque modèle voulu et coche-le. La case au-dessus de la liste agit sur ce que la recherche affiche. Pour vérifier la sélection, bascule la liste de tous les modèles aux seuls modèles cochés.
3. Clique sur {{ui:common.save}}.

Le changement s’applique tout de suite, pour tous les comptes : le choix de modèle, et les agents qui lancent une session avec `start_session`, ne proposent plus que les modèles cochés. Une conversation déjà sur un modèle que tu masques le garde. Quand tous les modèles d’un fournisseur sont cochés, ceux qu’il ajoute plus tard sont proposés aussi ; avec une sélection, ils restent masqués tant que tu ne les coches pas. Si le modèle par défaut d’OpenCode est masqué, le premier modèle proposé prend sa place pour les nouvelles conversations. OpenCode lui-même n’est pas modifié : son interface de terminal liste toujours tout.

## Choisir le compte d’une conversation

Sur la page d’une nouvelle conversation, les comptes de l’agent sont toujours affichés sous le champ, avec tout ce qui est consommé de leurs quotas : rien à ouvrir ni à survoler (sur téléphone, le compte choisi est au milieu de la page, et le toucher montre les autres). La connexion propre du CLI vient en premier, puis tes comptes ; clique sur un compte pour démarrer avec lui. Sans compte supplémentaire, la connexion du CLI est seule, dès que son quota peut être lu. Chacun montre un anneau pour sa fenêtre la plus chargée, puis le pourcentage utilisé de chaque fenêtre, et une note quand il n’y a pas de jauge : {{ui:draft.account.apiKey}}, {{ui:draft.account.noGauge}} ou {{ui:draft.account.copilotUnread}}. Quand le compte sélectionné dépasse 75 % et qu’un autre est plus libre d’au moins 20 points, ce dernier porte la mention {{ui:draft.account.moreRoom}}.

Pour changer plus tard, ouvre {{ui:composer.settings.title}} et choisis un autre {{ui:composer.setting.account}}. Le changement s’applique au prochain redémarrage de la session, comme le mode de permission. Seuls les comptes connectés sont listés. Une conversation réglée sur un compte que tu as supprimé depuis retombe sur la connexion du CLI à son prochain lancement, avec un avis dans le fil.

OpenCode n’a pas de choix de compte : ses modèles viennent des fournisseurs connectés.

## Définir un compte par défaut

Ouvre l’onglet {{ui:cliSettings.tab.defaults}} de la page du CLI dans {{ui:settings.title}}, comme {{ui:settings.title > "Codex" > cliSettings.tab.defaults}}, et règle son {{ui:composer.setting.account}} : chaque nouvelle conversation que tu démarres avec cet agent commence dessus. Le réglage suit ton compte Sillage : deux personnes d’un même projet peuvent démarrer sur des comptes différents. Les conversations déjà ouvertes gardent leur propre choix.

## Comparer l’usage entre comptes

La barre d’état montre le quota du compte sur lequel tourne une conversation, et son panneau liste chaque fenêtre : voir [usage-limits](usage-limits.md) et [composer-and-status-line](composer-and-status-line.md). La page {{ui:consumption.title}} répartit les tokens et le coût par agent, modèle, projet et compte Sillage, pas par compte d’agent : voir [consumption](consumption.md).
