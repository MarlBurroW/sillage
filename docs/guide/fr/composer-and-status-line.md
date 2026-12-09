---
source: 568df202bd19
title: Régler le composeur et la barre d'état
nav: Composeur et barre d’état
summary: Choisis le modèle, l'effort et les permissions d'une conversation, épingle les contrôles que tu utilises le plus, décide de ce que montre la barre d'état et dicte un prompt.
who: Les réglages d'une conversation, son propriétaire. Les contrôles épinglés et la barre d'état suivent chaque compte. La dictée est configurée par un administrateur et utilisée par tout le monde.
editions: [desktop, server]
where: ["{{ui:composer.settings.title}}", "{{ui:statusBar.settings.title}}", "{{ui:settings.title > settings.section.stt}} | /settings/dictee"]
keywords: [modèle, effort, réflexion, permissions, sandbox, épingler, pastille, quota, contexte, jetons, coût, micro, voix, dictée, transcription, whisper, glossaire]
features: [composer, status-line, dictation]
related: [conversations, usage-limits, agent-accounts, consumption, secrets-and-git]
---

Le composeur est le champ où tu écris à l'agent. Sous le texte, il porte les réglages de cette conversation ; en dessous, une barre d'état montre le quota, le contexte et ce que fait l'agent. Chaque agent garde ses propres réglages, car chaque CLI en expose de différents.

## Choisir le modèle et l'effort

La pastille qui suit le trombone et le micro affiche le modèle et, quand le CLI en a un, l'effort de réflexion (par exemple « Sonnet 5 · Medium »).

1. Clique sur la pastille.
2. Choisis un modèle dans la liste. Dans le panneau complet des réglages, {{ui:composer.settings.searchModels}} filtre la liste.
3. Règle l'effort avec le curseur sous la liste. Il dépend du modèle.

{{ui:composer.settings.immediate}} Certains changements demandent un redémarrage de la session ; ils prennent effet à la fin du tour, et la ligne {{ui:signal.pending}} s'affiche d'ici là. Quand le CLI ne peut pas lister ses modèles, {{ui:composer.catalog.unavailable}}

Dans une nouvelle conversation, les valeurs par défaut viennent de {{ui:project.settings.title > project.section.agents}} quand le projet en fixe pour cet agent, sinon de tes {{ui:settings.title > settings.section.cli}}.

## Ouvrir tous les réglages de la conversation

Clique sur le bouton à curseurs à droite du composeur, avant le bouton d'envoi : {{ui:composer.settings.title}} liste tous les réglages du CLI. Un point sur le bouton signale le mode plan, ou, dans la couleur d'avertissement, un réglage qui retire une protection, quand il n'est pas déjà épinglé sous le texte. Ceux que tu croiseras le plus :

- **Permissions** ou approbations : à quelle fréquence l'agent demande avant d'agir. Les niveaux varient selon le CLI, de la demande pour chaque outil à l'autorisation de tout. Les valeurs qui retirent une protection sont marquées d'une couleur d'avertissement.
- **Compte** : le compte sur lequel la session est facturée.
- **Réglages propres à un CLI** : vitesse, sandbox et réseau pour Codex, confinement de bash, budget, style de réponse ou conseiller pour Claude Code, recherche web pour Grok Build, etc.
- **Serveurs MCP et skills** : les serveurs de l'instance et la bibliothèque de skills que la session reçoit. Vois les [serveurs MCP](mcp-servers.md) et les [skills](skills.md).

Sur téléphone, la pastille du modèle ouvre tout le panneau. Quand une liste d'options dépend d'une connexion que tu viens de changer, un bouton de rechargement interroge de nouveau le CLI.

## Épingler les contrôles les plus utiles

Quand le composeur est assez large (pas sur téléphone), tout réglage sauf le modèle, l'effort et les serveurs MCP peut se placer directement sous le texte.

1. Ouvre {{ui:composer.settings.title}}.
2. Clique sur l'épingle à côté d'un réglage. Il passe sous {{ui:composer.settings.pinnedSection}} ; un nouveau clic sur l'épingle le détache.
3. Fais glisser les réglages épinglés pour les réordonner, ou appuie sur <kbd>Espace</kbd> sur l'un d'eux, déplace-le avec les flèches et rappuie sur <kbd>Espace</kbd>.

Un réglage à deux états (par exemple la recherche web) devient un interrupteur sur lequel tu cliques. Les autres ouvrent un court menu. Les épingles appartiennent à ton compte et sont gardées par agent : Claude Code et Codex peuvent en montrer de différentes. Rien n'est épinglé par défaut.

## Choisir ce que montre la barre d'état

La barre d'état est la bande sous le composeur. Elle ne montre que ce que le CLI rapporte : un élément que le CLI ne rapporte pas se masque seul. Survole un chiffre pour son détail, ou clique dessus pour ouvrir sa source (consommation, détails, onglet des agents du panneau). Quand la barre est trop étroite, un badge +N liste le reste ; sur écran tactile, toucher la barre ouvre la liste complète.

1. Clique sur l'icône à curseurs au bout de la barre ({{ui:statusBar.configure}}), ou sur {{ui:statusBar.sheet.customize}} sur téléphone.
2. Active ou désactive les éléments, et fais-les glisser pour les réordonner.
3. Pour le quota du compte et le contexte, choisis le format ({{ui:statusBar.format.bar}}, {{ui:statusBar.format.ring}} ou {{ui:statusBar.format.text}}). Pour le quota, choisis d'afficher la fenêtre {{ui:statusBar.windows.busiest}} ou {{ui:statusBar.windows.all}}.
4. Utilise le sélecteur d'agent de l'aperçu pour voir ce que chaque CLI rapporterait. Une ligne indique quels éléments choisis un agent ne rapporte pas.
5. {{ui:statusBar.settings.reset}} rétablit la barre par défaut.

Les changements s'appliquent aussitôt, à ton compte et à toutes tes sessions. Les éléments :

| Élément | Montre |
| --- | --- |
| {{ui:statusBar.item.cli.name}} | Logo du CLI, session chargée ou inactive |
| {{ui:statusBar.item.quota.name}} | Fenêtres d'usage rapportées par le CLI (pas pour OpenCode) |
| {{ui:statusBar.item.context.name}} | Le remplissage de la fenêtre de contexte |
| {{ui:statusBar.item.tokens.name}} | Entrée, sortie et cache |
| {{ui:statusBar.item.lastTurn.name}} | Ce qu'a coûté le dernier message |
| {{ui:statusBar.item.cost.name}} | Coût aux prix publics ; rien n'est facturé sur un abonnement |
| {{ui:statusBar.item.agents.name}} | Masqué quand rien ne tourne |
| {{ui:statusBar.item.clock.name}} | Pendant qu'un tour s'exécute |
| {{ui:statusBar.item.model.name}} | Le modèle résolu, pas l'alias |
| {{ui:statusBar.item.version.name}} | Claude Code seulement |
| {{ui:statusBar.item.worktree.name}} | État, commits d'avance et pull request |
| {{ui:statusBar.item.files.name}} | Par cette session |
| {{ui:statusBar.item.tools.name}} | Avec les erreurs |
| {{ui:statusBar.item.previews.name}} | Serveurs de dev lancés par la session |
| {{ui:statusBar.item.shortcuts.name}} | Sur ordinateur seulement ; le premier à disparaître quand la place manque |

Par défaut, la barre montre le CLI, le quota, les tokens, les agents en cours et le rappel des raccourcis. Pour les quotas et les limites, vois les [limites d'usage](usage-limits.md) et la [consommation](consumption.md).

## Dicter un prompt

Clique sur {{ui:composer.dictate.start}} (le micro), parle, puis clique sur {{ui:composer.dictate.stop}}. Une bande montre la durée de l'enregistrement et le niveau sonore ; si aucun son n'arrive, elle te dit de vérifier le micro. Le texte transcrit est inséré au curseur : tu peux le corriger avant d'envoyer. Sur téléphone, le micro remplace le bouton d'envoi tant que le champ est vide.

Ton navigateur demande l'accès au micro la première fois ; si tu refuses, la dictée le signale.

Les enregistrements vont du navigateur au serveur Sillage, qui les transmet à un fournisseur de transcription. Dans un projet, Sillage envoie aussi la branche courante et, quand un modèle de nettoyage est réglé, un court glossaire du projet (noms et termes techniques lus dans des fichiers comme `README.md`, `CLAUDE.md` ou `package.json`) pour que le vocabulaire de ton code soit bien écrit.

### Configurer la dictée

La dictée est désactivée tant qu'un administrateur n'a pas relié un fournisseur de transcription. D'ici là, le micro ouvre {{ui:stt.setup.title}} ; les autres comptes sont invités à demander à un administrateur.

1. Clique sur le micro et choisis Groq, Mistral, OpenAI ou ElevenLabs.
2. Suis le lien vers la page des clés du fournisseur, crée une clé d'API et colle-la sous {{ui:stt.secret.label}}. Si tu restreins une clé ElevenLabs, donne-lui l'accès à Speech to Text.
3. Clique sur {{ui:stt.setup.submit}}. Sillage essaie d'abord la clé et ne la garde, chiffrée, que si elle fonctionne ; {{ui:stt.setup.dictate}} démarre ensuite aussitôt.

{{ui:stt.setup.other}} accepte toute API de transcription compatible OpenAI : donne son {{ui:stt.baseUrl.label}} et son {{ui:stt.model.label}}.

Pour changer de fournisseur ou vérifier la connexion plus tard, ouvre {{ui:settings.title > settings.section.stt}}. {{ui:stt.advanced}} y contient l'adresse, les modèles et la clé enregistrée. Le {{ui:stt.cleanupModel.label}} est un modèle de chat du même fournisseur qui corrige les termes et la ponctuation et construit le glossaire du projet ; vide, cette passe est désactivée. ElevenLabs n'a pas de modèle de ce type : il retire lui-même les hésitations, sans le glossaire. Une adresse vide coupe la dictée.

Sur un serveur, ouvre Sillage en HTTPS : les navigateurs ne donnent pas le micro aux adresses HTTP simples.

Ces réglages s'appliquent à tous les comptes de l'instance. Vois [secrets et accès Git](secrets-and-git.md).
