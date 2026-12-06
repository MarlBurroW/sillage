# Utiliser plusieurs comptes par agent

> Ajoute des abonnements ou des clés d’API supplémentaires pour un agent, puis choisis le compte sur lequel chaque conversation tourne.

- Où : **Réglages › Comptes Claude** (adresse dans Sillage `/settings/comptes-claude`)
- Où : **Réglages › Comptes Codex** (adresse dans Sillage `/settings/comptes-codex`)
- Où : **Réglages › Comptes Grok** (adresse dans Sillage `/settings/comptes-grok`)
- Où : **Réglages › Comptes Copilot** (adresse dans Sillage `/settings/comptes-copilot`)
- Où : **Réglages › Comptes Antigravity** (adresse dans Sillage `/settings/comptes-antigravity`)
- Où : **Réglages › Fournisseurs OpenCode** (adresse dans Sillage `/settings/fournisseurs-opencode`)
- Où : **Réglages de la conversation › Compte**
- Qui : Chaque compte ajoute, renomme et supprime ses propres comptes d’agents, administrateurs compris. Les fournisseurs OpenCode sont globaux : un administrateur les connecte.
- Éditions : Desktop et Server

Un CLI se connecte à un seul compte par machine. Sillage te laisse en enregistrer d’autres : un abonnement pro et un perso, une deuxième place quand la première n’a plus de quota, ou une clé d’API facturée à l’usage. Tu choisis ensuite le compte en démarrant une conversation, ou tu le changes plus tard depuis les réglages de la conversation.

Les comptes appartiennent au compte Sillage qui les a enregistrés. Personne d’autre ne les voit ni ne peut les choisir, administrateurs compris, parce qu’un jeton ou une clé fait payer un abonnement ou une facture. C’est vrai sur Server comme sur Desktop, où il n’y a qu’un compte.

## Ce que propose chaque agent

| Agent | Comptes supplémentaires | Connexion |
| --- | --- | --- |
| Claude Code | **Comptes Claude** | Un abonnement par connexion guidée, ou un jeton ou une clé d’API collé |
| Codex | **Comptes Codex** | Un abonnement ChatGPT par code d’appareil, ou une clé d’API OpenAI |
| Grok Build | **Comptes Grok** | Un abonnement Grok par code d’appareil, ou une clé d’API xAI |
| GitHub Copilot CLI | **Comptes Copilot** | Un compte GitHub par code d’appareil |
| Google Antigravity | **Comptes Antigravity** | Un compte Google, une clé d’API Gemini ou des identifiants Google Cloud |
| OpenCode | **Fournisseurs OpenCode** | Une clé d’API par fournisseur, connectée par un administrateur |

Les conversations qui ne choisissent pas de compte utilisent la connexion propre du CLI sur la machine : voir [connect-agents](connect-agents.md).

## Ajouter un compte Claude

1. Ouvre **Réglages › Comptes Claude** et clique sur **Ajouter un compte**.
2. Donne-lui un **Nom**, comme Travail ou Perso. C’est le nom affiché dans le composeur.
3. Sous **Comment l'ajouter**, choisis :
   - **Se connecter avec un abonnement** : clique sur **Lancer la connexion**, ouvre la page d’autorisation connecté au compte Claude voulu, autorise Claude Code, colle le code que la page affiche et clique sur **Valider le code**. Le compte arrive avec sa jauge d’usage.
   - **Coller un jeton ou une clé API** : colle un jeton d’abonnement ou une clé d’API de la console dans **Jeton ou clé API**, puis clique sur **Enregistrer le compte**. Une clé d’API est facturée à l’usage et n’a aucune limite de forfait à lire.

Les secrets sont stockés chiffrés et ne sont plus jamais affichés. Un jeton d’abonnement expire au bout d’un an : utilise **Modifier** pour le remplacer par un nouveau. Laisse le champ vide pour garder le jeton actuel.

## Ajouter un compte Codex, Grok ou Copilot

1. Ouvre la section de l’agent dans **Réglages** et clique sur **Ajouter un compte** (le bouton porte le même nom partout).
2. Saisis un nom et clique sur **Créer le compte**. La connexion s’ouvre aussitôt : un compte non connecté ne sert encore à rien.
3. Choisis comment te connecter :
   - **Se connecter par code d'appareil** : ouvre la page affichée, connecté au compte voulu, saisis le code et attends. Le code reste valable quinze minutes.
   - **Utiliser une clé API** (Codex et Grok) : colle la clé. Sillage la transmet au CLI, qui la range dans le dossier propre au compte. Elle n’est plus jamais affichée.

Copilot n’a que le code d’appareil. Codex refuse les codes d’appareil tant que le compte ChatGPT ne les autorise pas dans ses réglages de sécurité. Un compte supplémentaire a un dossier à lui où seule la connexion diffère : réglages, skills et historique des conversations restent partagés avec ceux du CLI, donc une conversation peut reprendre quel que soit le compte qui l’a ouverte.

Chaque ligne de compte indique **Connecté** ou **Non connecté**. Utilise **Se connecter** sur un compte en attente, **Déconnecter ce compte** pour le déconnecter, **Renommer** pour le renommer et **Supprimer** pour le retirer.

## Ajouter un compte Antigravity

1. Ouvre **Réglages › Comptes Antigravity** et clique sur **Ajouter un compte**.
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

OpenCode fonctionne avec des fournisseurs plutôt qu’avec des comptes, et un fournisseur sert toutes les conversations de la machine. Seul un administrateur voit cette page.

1. Ouvre **Réglages › Fournisseurs OpenCode** et clique sur **Connecter un fournisseur**.
2. Cherche le **Fournisseur**, colle la **Clé API** et, si tu veux, un **Nom** pour distinguer plusieurs clés. Clique sur **Connecter**.

OpenCode garde la clé sur la machine, pour toutes les conversations et pour sa propre interface de terminal ; Sillage la transmet une fois et ne la conserve pas. Les connexions autres qu’une clé d’API (ChatGPT, GitHub Copilot, un compte OpenCode) passent par `opencode auth login` dans un terminal. **Déconnecter** fait oublier une clé à OpenCode : ses modèles disparaissent de toutes les conversations. Sans aucun fournisseur, OpenCode ne propose que ses modèles gratuits.

## Choisir le compte d’une conversation

Quand tu démarres une conversation, le choix **Compte** apparaît juste sous le choix de l’agent dès que tu as un compte supplémentaire pour cet agent ; sans compte supplémentaire, une seule carte montre le quota de la connexion propre du CLI dès qu’il peut être lu. La connexion propre du CLI est listée en premier, puis tes comptes. Chacun montre un anneau pour sa fenêtre de quota la plus chargée, et une note quand il n’y a pas de jauge : **Clé API · facturée à l'usage**, **Pas de limite de forfait** ou **Budget affiché après son premier tour**. Quand le compte sélectionné dépasse 75 % et qu’un autre est plus libre d’au moins 20 points, ce dernier porte la mention **Plus de marge**.

Pour changer plus tard, ouvre **Réglages de la conversation** et choisis un autre **Compte**. Le changement s’applique au prochain redémarrage de la session, comme le mode de permission. Seuls les comptes connectés sont listés. Une conversation réglée sur un compte que tu as supprimé depuis retombe sur la connexion du CLI à son prochain lancement, avec un avis dans le fil.

OpenCode n’a pas de choix de compte : ses modèles viennent des fournisseurs connectés.

## Définir un compte par défaut

Choisis l’agent dans **Réglages › Défauts des CLI** et règle son **Compte** : chaque nouvelle conversation que tu démarres avec cet agent commence dessus. Le réglage suit ton compte Sillage : deux personnes d’un même projet peuvent démarrer sur des comptes différents. Les conversations déjà ouvertes gardent leur propre choix.

## Comparer l’usage entre comptes

La barre d’état montre le quota du compte sur lequel tourne une conversation, et son panneau liste chaque fenêtre : voir [usage-limits](usage-limits.md) et [composer-and-status-line](composer-and-status-line.md). La page **Consommation** répartit les tokens et le coût par agent, modèle, projet et compte Sillage, pas par compte d’agent : voir [consumption](consumption.md).
