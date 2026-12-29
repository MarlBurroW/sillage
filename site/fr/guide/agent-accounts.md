# Utiliser plusieurs comptes par agent

> Ajoute des abonnements ou des clés d’API supplémentaires pour un agent, puis choisis le compte sur lequel chaque conversation tourne.

- Où : **Réglages › Claude Code › Comptes** (adresse dans Sillage `/settings/claude?section=accounts`)
- Où : **Réglages › Codex › Comptes** (adresse dans Sillage `/settings/codex?section=accounts`)
- Où : **Réglages › Grok Build › Comptes** (adresse dans Sillage `/settings/grok?section=accounts`)
- Où : **Réglages › GitHub Copilot › Comptes** (adresse dans Sillage `/settings/copilot?section=accounts`)
- Où : **Réglages › Google Antigravity › Comptes** (adresse dans Sillage `/settings/antigravity?section=accounts`)
- Où : **Réglages › OpenCode › Fournisseurs** (adresse dans Sillage `/settings/opencode?section=accounts`)
- Où : **Réglages de la conversation › Compte**
- Qui : Chaque compte ajoute, renomme et supprime ses propres comptes d’agents, administrateurs compris. Les fournisseurs OpenCode sont globaux : un administrateur les connecte.
- Éditions : Desktop et Server

Un CLI se connecte à un seul compte par machine. Sillage te laisse en enregistrer d’autres : un abonnement pro et un perso, une deuxième place quand la première n’a plus de quota, ou une clé d’API facturée à l’usage. Tu choisis ensuite le compte en démarrant une conversation, ou tu le changes plus tard depuis les réglages de la conversation.

Les comptes appartiennent au compte Sillage qui les a enregistrés. Personne d’autre ne les voit ni ne peut les choisir, administrateurs compris, parce qu’un jeton ou une clé fait payer un abonnement ou une facture. C’est vrai sur Server comme sur Desktop, où il n’y a qu’un compte.

## Ce que propose chaque agent

Chaque CLI a sa page dans **Réglages**, sous **Agents**. Ses comptes sont dans l’un de ses onglets :

| Agent | Comptes supplémentaires | Connexion |
| --- | --- | --- |
| Claude Code | **Claude Code › Comptes** | Un abonnement par connexion guidée, ou un jeton ou une clé d’API collé |
| Codex | **Codex › Comptes** | Un abonnement ChatGPT par code d’appareil, ou une clé d’API OpenAI |
| Grok Build | **Grok Build › Comptes** | Un abonnement Grok par code d’appareil, ou une clé d’API xAI |
| GitHub Copilot CLI | **GitHub Copilot › Comptes** | Un compte GitHub par code d’appareil |
| Google Antigravity | **Google Antigravity › Comptes** | Un compte Google, une clé d’API Gemini ou des identifiants Google Cloud |
| OpenCode | **OpenCode › Fournisseurs** | Par fournisseur, une clé d’API, une connexion ou des identifiants déjà sur la machine, et tes propres adresses ; connectés par un administrateur |

Les conversations qui ne choisissent pas de compte utilisent la connexion propre du CLI sur la machine : voir [connect-agents](connect-agents.md).

## Ajouter un compte Claude

1. Ouvre **Réglages › Claude Code › Comptes** et clique sur **Ajouter un compte**, à côté de **Comptes enregistrés**.
2. Donne-lui un **Nom**, comme Travail ou Perso. C’est le nom affiché dans le composeur.
3. Sous **Comment l'ajouter**, choisis :
   - **Se connecter avec un abonnement** : clique sur **Lancer la connexion**, ouvre la page d’autorisation connecté au compte Claude voulu, autorise Claude Code, colle le code que la page affiche et clique sur **Valider le code**. Le compte arrive avec sa jauge d’usage.
   - **Coller un jeton ou une clé API** : colle un jeton d’abonnement ou une clé d’API de la console dans **Jeton ou clé API**, puis clique sur **Enregistrer le compte**. Une clé d’API est facturée à l’usage et n’a aucune limite de forfait à lire.

Les secrets sont stockés chiffrés et ne sont plus jamais affichés. Un jeton d’abonnement expire au bout d’un an : utilise **Modifier** pour le remplacer par un nouveau. Laisse le champ vide pour garder le jeton actuel.

## Ajouter un compte Codex, Grok ou Copilot

1. Ouvre l’onglet **Comptes** de la page du CLI dans **Réglages** et clique sur **Ajouter un compte**, à côté de **Comptes enregistrés** (le bouton porte le même nom pour chaque CLI).
2. Saisis un nom et clique sur **Créer et connecter** (**Créer le compte** sur un téléphone). La connexion s’ouvre aussitôt : un compte non connecté ne sert encore à rien.
3. Connecte-toi :
   - Avec un code d’appareil : Sillage en demande un au CLI aussitôt (sur un téléphone, clique sur **Se connecter par code d'appareil**). Ouvre la page affichée, connecté au compte voulu, saisis le code et attends : la fenêtre se ferme toute seule. Le code reste valable quinze minutes.
   - Avec une clé (Codex et Grok) : clique sur **Utiliser plutôt une clé API** (**Utiliser une clé API** sur un téléphone) et colle-la. Sillage la transmet au CLI, qui la range dans le dossier propre au compte. Elle n’est plus jamais affichée.

Copilot n’a que le code d’appareil. Codex refuse les codes d’appareil tant que le compte ChatGPT ne les autorise pas dans ses réglages de sécurité. Un compte supplémentaire a un dossier à lui où seule la connexion diffère : réglages, skills et historique des conversations restent partagés avec ceux du CLI, donc une conversation peut reprendre quel que soit le compte qui l’a ouverte.

Chaque ligne de compte indique **Connecté** ou **Non connecté**. Utilise **Se connecter** sur un compte en attente. Le menu au bout de sa ligne a le reste : **Renommer**, **Déconnecter ce compte** et **Supprimer**.

## Ajouter un compte Antigravity

1. Ouvre **Réglages › Google Antigravity › Comptes** et clique sur **Ajouter un compte**.
2. Saisis un nom et crée le compte. La connexion s’ouvre aussitôt ; plus tard, **Se connecter** sur sa ligne la rouvre.
3. Choisis le **Mode de connexion** et remplis ce qu’il demande :
   - **Compte Google (Free, Pro, Ultra)** : rien de plus.
   - **Gemini Enterprise** : le **Projet Google Cloud** et la **Région Google Cloud**.
   - **Clé API Gemini** : la clé.
   - **Gemini Enterprise Agent Platform** : une clé facultative ; sans clé, le projet et la région Google Cloud, avec les identifiants par défaut (Application Default Credentials) configurés sur la machine.
4. Clique sur **Se connecter**.
5. Pour un compte Google, clique sur **Ouvrir la connexion Google** et connecte-toi dans les quinze minutes. Sur un serveur distant, ton navigateur peut afficher une page inaccessible après l’accord de Google : copie son adresse complète dans **Adresse de retour après la connexion Google** et clique sur **Terminer la connexion**. Sur Desktop, la connexion se termine normalement toute seule.

Supprimer un compte Antigravity arrête ses sessions en cours et retire sa connexion. Les historiques et les artefacts restent : choisis un autre compte connecté pour continuer ces conversations.

## Connecter un fournisseur OpenCode

OpenCode fonctionne avec des fournisseurs plutôt qu’avec des comptes, et un fournisseur sert toutes les conversations de la machine. Seul un administrateur les gère : les autres comptes voient un avis à la place, dans l’onglet. Les connecter depuis Sillage demande OpenCode 2 : avec OpenCode 1, lance `opencode auth login` dans un terminal.

1. Ouvre **Réglages › OpenCode › Fournisseurs** et clique sur **Connecter un fournisseur**.
2. Cherche le **Fournisseur**. La liste est le catalogue d’OpenCode, plus de 300 fournisseurs : Anthropic, OpenAI, OpenRouter, NanoGPT, GitHub Copilot, Amazon Bedrock, Google Vertex et ainsi de suite.
3. Quand le fournisseur en propose plusieurs, choisis la **Méthode** :
   - **Clé API** : colle la clé. Quelques fournisseurs demandent un détail en plus, comme le nom d’une ressource Azure.
   - **Connexion** : clique sur **Continuer**, puis sur **Ouvrir la page**. Avec un code d’appareil (GitHub Copilot, ChatGPT, xAI), saisis sur la page du fournisseur le code affiché dans la fenêtre : elle se ferme toute seule après ton accord. Avec une connexion par le navigateur sur un serveur distant, la connexion se termine sur une page que ton navigateur ne peut pas joindre : copie son adresse complète dans **Adresse de la dernière page** et clique sur **Valider**. Sur Desktop, elle se termine normalement toute seule.
   - **Externe** : des identifiants déjà configurés sur la machine, comme un profil AWS ou les identifiants par défaut de Google Cloud (Application Default Credentials).
4. Saisis si tu veux un **Nom** pour distinguer plusieurs comptes, puis valide.

Un fournisseur peut avoir plusieurs comptes. Dès qu’il y en a plus d’un, celui qu’OpenCode utilise porte la mention **Utilisé** : **Utiliser ce compte** passe à un autre, pour toutes les conversations. **Renommer** change le nom d’un compte, et **À reconnecter** signale une connexion expirée : **Reconnecter** sur sa ligne la refait. Ces actions sont dans le menu au bout de la ligne. Un fournisseur qu’OpenCode lit dans une variable d’environnement a un cadenas à la place et nomme la variable : change-la là où elle est définie.

OpenCode garde chaque identifiant sur la machine, pour toutes les conversations et pour sa propre interface de terminal ; Sillage transmet une clé une fois et ne la conserve pas. **Déconnecter** fait oublier un compte à OpenCode : s’il n’en reste pas d’autre, les modèles du fournisseur disparaissent de toutes les conversations. Sans aucun fournisseur, OpenCode ne propose que ses modèles gratuits.

## Ajouter ta propre adresse à OpenCode

L’onglet **Adresses** de la page d’OpenCode déclare des serveurs de modèles absents du catalogue d’OpenCode : une passerelle que tu héberges, un fournisseur dont l’API est compatible avec celle d’OpenAI ou d’Anthropic, ou bien Ollama, LM Studio ou vLLM sur une autre machine. Lancés sur la machine de Sillage à leur port habituel, ces trois-là n’ont besoin d’aucune entrée : OpenCode les trouve tout seul.

1. Ouvre l’onglet et clique sur **Ajouter une adresse**.
2. Choisis le **Type** : une API compatible, ou l’un des trois moteurs locaux.
3. Pour une API compatible, saisis un **Nom** : ses modèles porteront ce nom, `acme/modèle`. Saisis ensuite l’**Adresse de l’API**, qui finit le plus souvent par `/v1`, et la **Clé API** si le serveur en demande une.
4. Clique sur **Détecter** pour lire les modèles sur le serveur, ou saisis un identifiant de modèle par ligne. Un moteur local n’a pas besoin de liste : OpenCode lit ses modèles lui-même.
5. Clique sur **Ajouter**.

L’adresse apparaît alors dans l’onglet **Fournisseurs** comme n’importe quel fournisseur, et ses modèles dans le choix de modèle des conversations OpenCode. Une conversation déjà lancée voit un changement à son prochain démarrage. Sillage garde l’adresse et la liste des modèles et les donne à OpenCode chaque fois qu’il en démarre un : rien n’est écrit dans le fichier de configuration d’OpenCode, donc son interface de terminal ne voit pas ces adresses. La clé va à OpenCode, qui la garde comme les autres. **Supprimer** retire les modèles de l’adresse et fait oublier sa clé à OpenCode.

## Choisir les modèles proposés d’un fournisseur OpenCode

Certains fournisseurs apportent des centaines de modèles d’un coup (OpenRouter, NanoGPT) : ils arriveraient tous dans le choix de modèle des conversations OpenCode. L’onglet **Modèles** de la page d’OpenCode liste chaque fournisseur qui apporte des modèles, connecté ou non (les modèles gratuits d’OpenCode, un runtime sur cette machine), avec le nombre de modèles proposés.

1. Ouvre l’onglet et clique sur **Choisir** sur la ligne du fournisseur.
2. Pour n’en garder que quelques-uns, décoche **Tous les modèles**, puis cherche chaque modèle voulu et coche-le. La case au-dessus de la liste agit sur ce que la recherche affiche. Pour vérifier la sélection, bascule la liste de tous les modèles aux seuls modèles cochés.
3. Clique sur **Enregistrer**.

Le changement s’applique tout de suite, pour tous les comptes : le choix de modèle, et les agents qui lancent une session avec `start_session`, ne proposent plus que les modèles cochés. Une conversation déjà sur un modèle que tu masques le garde. Quand tous les modèles d’un fournisseur sont cochés, ceux qu’il ajoute plus tard sont proposés aussi ; avec une sélection, ils restent masqués tant que tu ne les coches pas. Si le modèle par défaut d’OpenCode est masqué, le premier modèle proposé prend sa place pour les nouvelles conversations. OpenCode lui-même n’est pas modifié : son interface de terminal liste toujours tout.

## Choisir le compte d’une conversation

Sur la page d’une nouvelle conversation, les comptes de l’agent sont toujours affichés sous le champ, avec tout ce qui est consommé de leurs quotas : rien à ouvrir ni à survoler (sur téléphone, le compte choisi est au milieu de la page, et le toucher montre les autres). La connexion propre du CLI vient en premier, puis tes comptes ; clique sur un compte pour démarrer avec lui. Sans compte supplémentaire, la connexion du CLI est seule, dès que son quota peut être lu. Chacun montre un anneau pour sa fenêtre la plus chargée, puis le pourcentage utilisé de chaque fenêtre, et une note quand il n’y a pas de jauge : **Clé API · facturée à l'usage**, **Pas de limite de forfait** ou **Budget affiché après son premier tour**. Quand le compte sélectionné dépasse 75 % et qu’un autre est plus libre d’au moins 20 points, ce dernier porte la mention **Plus de marge**.

Pour changer plus tard, ouvre **Réglages de la conversation** et choisis un autre **Compte**. Le changement s’applique au prochain redémarrage de la session, comme le mode de permission. Seuls les comptes connectés sont listés. Une conversation réglée sur un compte que tu as supprimé depuis retombe sur la connexion du CLI à son prochain lancement, avec un avis dans le fil.

OpenCode n’a pas de choix de compte : ses modèles viennent des fournisseurs connectés.

## Définir un compte par défaut

Ouvre l’onglet **Par défaut** de la page du CLI dans **Réglages**, comme **Réglages › Codex › Par défaut**, et règle son **Compte** : chaque nouvelle conversation que tu démarres avec cet agent commence dessus. Le réglage suit ton compte Sillage : deux personnes d’un même projet peuvent démarrer sur des comptes différents. Les conversations déjà ouvertes gardent leur propre choix.

## Comparer l’usage entre comptes

La barre d’état montre le quota du compte sur lequel tourne une conversation, et son panneau liste chaque fenêtre : voir [usage-limits](usage-limits.md) et [composer-and-status-line](composer-and-status-line.md). La page **Consommation** répartit les tokens et le coût par agent, modèle, projet et compte Sillage, pas par compte d’agent : voir [consumption](consumption.md).
