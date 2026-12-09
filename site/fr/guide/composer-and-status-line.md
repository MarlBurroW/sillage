# Régler le composeur et la barre d'état

> Choisis le modèle, l'effort et les permissions d'une conversation, épingle les contrôles que tu utilises le plus, décide de ce que montre la barre d'état et dicte un prompt.

- Où : **Réglages de la conversation**
- Où : **Barre d’état**
- Où : **Réglages › Dictée** (adresse dans Sillage `/settings/dictee`)
- Qui : Les réglages d'une conversation, son propriétaire. Les contrôles épinglés et la barre d'état suivent chaque compte. La dictée est configurée par un administrateur et utilisée par tout le monde.
- Éditions : Desktop et Server

Le composeur est le champ où tu écris à l'agent. Sous le texte, il porte les réglages de cette conversation ; en dessous, une barre d'état montre le quota, le contexte et ce que fait l'agent. Chaque agent garde ses propres réglages, car chaque CLI en expose de différents.

## Choisir le modèle et l'effort

La pastille qui suit le trombone et le micro affiche le modèle et, quand le CLI en a un, l'effort de réflexion (par exemple « Sonnet 5 · Medium »).

1. Clique sur la pastille.
2. Choisis un modèle dans la liste. Dans le panneau complet des réglages, **Rechercher un modèle** filtre la liste.
3. Règle l'effort avec le curseur sous la liste. Il dépend du modèle.

**Les choix s’appliquent au fur et à mesure.** Certains changements demandent un redémarrage de la session ; ils prennent effet à la fin du tour, et la ligne **Réglage en attente** s'affiche d'ici là. Quand le CLI ne peut pas lister ses modèles, **Liste des modèles indisponible, le réglage enregistré est conservé.**

Dans une nouvelle conversation, les valeurs par défaut viennent de **Réglages du projet › Agents** quand le projet en fixe pour cet agent, sinon de tes **Réglages › Défauts des CLI**.

## Ouvrir tous les réglages de la conversation

Clique sur le bouton à curseurs à droite du composeur, avant le bouton d'envoi : **Réglages de la conversation** liste tous les réglages du CLI. Un point sur le bouton signale le mode plan, ou, dans la couleur d'avertissement, un réglage qui retire une protection, quand il n'est pas déjà épinglé sous le texte. Ceux que tu croiseras le plus :

- **Permissions** ou approbations : à quelle fréquence l'agent demande avant d'agir. Les niveaux varient selon le CLI, de la demande pour chaque outil à l'autorisation de tout. Les valeurs qui retirent une protection sont marquées d'une couleur d'avertissement.
- **Compte** : le compte sur lequel la session est facturée.
- **Réglages propres à un CLI** : vitesse, sandbox et réseau pour Codex, confinement de bash, budget, style de réponse ou conseiller pour Claude Code, recherche web pour Grok Build, etc.
- **Serveurs MCP et skills** : les serveurs de l'instance et la bibliothèque de skills que la session reçoit. Vois les [serveurs MCP](mcp-servers.md) et les [skills](skills.md).

Sur téléphone, la pastille du modèle ouvre tout le panneau. Quand une liste d'options dépend d'une connexion que tu viens de changer, un bouton de rechargement interroge de nouveau le CLI.

## Épingler les contrôles les plus utiles

Quand le composeur est assez large (pas sur téléphone), tout réglage sauf le modèle, l'effort et les serveurs MCP peut se placer directement sous le texte.

1. Ouvre **Réglages de la conversation**.
2. Clique sur l'épingle à côté d'un réglage. Il passe sous **Sous le composeur** ; un nouveau clic sur l'épingle le détache.
3. Fais glisser les réglages épinglés pour les réordonner, ou appuie sur <kbd>Espace</kbd> sur l'un d'eux, déplace-le avec les flèches et rappuie sur <kbd>Espace</kbd>.

Un réglage à deux états (par exemple la recherche web) devient un interrupteur sur lequel tu cliques. Les autres ouvrent un court menu. Les épingles appartiennent à ton compte et sont gardées par agent : Claude Code et Codex peuvent en montrer de différentes. Rien n'est épinglé par défaut.

## Choisir ce que montre la barre d'état

La barre d'état est la bande sous le composeur. Elle ne montre que ce que le CLI rapporte : un élément que le CLI ne rapporte pas se masque seul. Survole un chiffre pour son détail, ou clique dessus pour ouvrir sa source (consommation, détails, onglet des agents du panneau). Quand la barre est trop étroite, un badge +N liste le reste ; sur écran tactile, toucher la barre ouvre la liste complète.

1. Clique sur l'icône à curseurs au bout de la barre (**Personnaliser la barre d’état**), ou sur **Personnaliser la barre** sur téléphone.
2. Active ou désactive les éléments, et fais-les glisser pour les réordonner.
3. Pour le quota du compte et le contexte, choisis le format (**Barre**, **Anneau** ou **Texte**). Pour le quota, choisis d'afficher la fenêtre **La plus chargée** ou **Toutes**.
4. Utilise le sélecteur d'agent de l'aperçu pour voir ce que chaque CLI rapporterait. Une ligne indique quels éléments choisis un agent ne rapporte pas.
5. **Rétablir les défauts** rétablit la barre par défaut.

Les changements s'appliquent aussitôt, à ton compte et à toutes tes sessions. Les éléments :

| Élément | Montre |
| --- | --- |
| **CLI et état de la session** | Logo du CLI, session chargée ou inactive |
| **Quota du compte** | Fenêtres d'usage rapportées par le CLI (pas pour OpenCode) |
| **Contexte** | Le remplissage de la fenêtre de contexte |
| **Tokens de la session** | Entrée, sortie et cache |
| **Tokens du dernier tour** | Ce qu'a coûté le dernier message |
| **Coût équivalent API** | Coût aux prix publics ; rien n'est facturé sur un abonnement |
| **Sous-agents et tâches de fond** | Masqué quand rien ne tourne |
| **Durée du tour** | Pendant qu'un tour s'exécute |
| **Modèle réel** | Le modèle résolu, pas l'alias |
| **Version du CLI** | Claude Code seulement |
| **Worktree** | État, commits d'avance et pull request |
| **Fichiers modifiés** | Par cette session |
| **Appels d’outils** | Avec les erreurs |
| **Aperçus actifs** | Serveurs de dev lancés par la session |
| **Rappel des raccourcis** | Sur ordinateur seulement ; le premier à disparaître quand la place manque |

Par défaut, la barre montre le CLI, le quota, les tokens, les agents en cours et le rappel des raccourcis. Pour les quotas et les limites, vois les [limites d'usage](usage-limits.md) et la [consommation](consumption.md).

## Dicter un prompt

Clique sur **Dicter un message** (le micro), parle, puis clique sur **Arrêter la dictée**. Une bande montre la durée de l'enregistrement et le niveau sonore ; si aucun son n'arrive, elle te dit de vérifier le micro. Le texte transcrit est inséré au curseur : tu peux le corriger avant d'envoyer. Sur téléphone, le micro remplace le bouton d'envoi tant que le champ est vide.

Ton navigateur demande l'accès au micro la première fois ; si tu refuses, la dictée le signale.

Les enregistrements vont du navigateur au serveur Sillage, qui les transmet à un fournisseur de transcription. Dans un projet, Sillage envoie aussi la branche courante et, quand un modèle de nettoyage est réglé, un court glossaire du projet (noms et termes techniques lus dans des fichiers comme `README.md`, `CLAUDE.md` ou `package.json`) pour que le vocabulaire de ton code soit bien écrit.

### Configurer la dictée

La dictée est désactivée tant qu'un administrateur n'a pas relié un fournisseur de transcription. D'ici là, le micro ouvre **Configurer la dictée** ; les autres comptes sont invités à demander à un administrateur.

1. Clique sur le micro et choisis Groq, Mistral, OpenAI ou ElevenLabs.
2. Suis le lien vers la page des clés du fournisseur, crée une clé d'API et colle-la sous **Clé d'API**. Si tu restreins une clé ElevenLabs, donne-lui l'accès à Speech to Text.
3. Clique sur **Activer**. Sillage essaie d'abord la clé et ne la garde, chiffrée, que si elle fonctionne ; **Dicter maintenant** démarre ensuite aussitôt.

**Autre** accepte toute API de transcription compatible OpenAI : donne son **URL de base de l'API** et son **Modèle de transcription**.

Pour changer de fournisseur ou vérifier la connexion plus tard, ouvre **Réglages › Dictée**. **Avancé** y contient l'adresse, les modèles et la clé enregistrée. Le **Modèle de nettoyage** est un modèle de chat du même fournisseur qui corrige les termes et la ponctuation et construit le glossaire du projet ; vide, cette passe est désactivée. ElevenLabs n'a pas de modèle de ce type : il retire lui-même les hésitations, sans le glossaire. Une adresse vide coupe la dictée.

Sur un serveur, ouvre Sillage en HTTPS : les navigateurs ne donnent pas le micro aux adresses HTTP simples.

Ces réglages s'appliquent à tous les comptes de l'instance. Vois [secrets et accès Git](secrets-and-git.md).
