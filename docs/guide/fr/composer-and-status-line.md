---
source: aac513859394
title: Régler le composeur et la barre d'état
nav: Composeur et barre d’état
summary: Choisis le modèle, l'effort et les permissions d'une conversation, épingle les contrôles que tu utilises le plus, décide de ce que montre la barre d'état et dicte un prompt.
who: Les réglages d'une conversation, son propriétaire. Les contrôles épinglés et la barre d'état suivent chaque compte. La dictée est configurée par un administrateur et utilisée par tout le monde.
editions: [desktop, server]
where: ["{{ui:composer.settings.title}}", "{{ui:statusBar.settings.title}}", "{{ui:settings.title > settings.section.voice}} | /settings/voix?section=providers"]
keywords: [modèle, effort, réflexion, permissions, sandbox, épingler, pastille, quota, contexte, jetons, coût, micro, voix, dictée, transcription, whisper, glossaire]
features: [composer, status-line, dictation]
related: [voice, conversations, usage-limits, agent-accounts, consumption, secrets-and-git]
---

Le composeur est le champ où tu écris à l'agent. Sous le texte, il porte les réglages de cette conversation ; en dessous, une barre d'état montre le quota, le contexte et ce que fait l'agent. Chaque agent garde ses propres réglages, car chaque CLI en expose de différents.

Si tu as dit à la discussion de bienvenue que tu n'es pas technique, le composeur ne garde que le champ, les pièces jointes et la voix : les conversations partent de tes réglages par défaut, dans l'onglet {{ui:cliSettings.tab.defaults}} de la page de chaque CLI dans {{ui:settings.title}}. Pour retrouver le composeur complet, change de profil dans {{ui:settings.title > features.title}}.

## Choisir le modèle et l'effort

La pastille sous le texte affiche le modèle et, quand le CLI en a un, l'effort de réflexion (par exemple « Sonnet 5 · Medium »).

1. Clique sur la pastille.
2. Choisis un modèle dans la liste. Une longue liste commence par {{ui:composer.settings.searchModels}} : tape des mots du nom, de l'identifiant ou du fournisseur, dans n'importe quel ordre (« opus nano »), ou commence simplement à taper sur la liste ; <kbd>Entrée</kbd> prend le premier résultat. Le chiffre à droite d'un modèle est sa fenêtre de contexte (« 200k », « 1M »), telle que la donne le CLI ou les listes publiques de modèles. La même recherche apparaît partout où l'on choisit un modèle : tâches planifiées, automatisations, réglages par défaut du projet et du compte, sessions du board, passage de relais et benchmarks.
3. Règle l'effort avec le curseur sous la liste. Il dépend du modèle.

{{ui:composer.settings.immediate}} Certains changements demandent un redémarrage de la session ; ils prennent effet à la fin du tour, et la ligne {{ui:signal.pending}} s'affiche d'ici là. Quand le CLI ne peut pas lister ses modèles, {{ui:composer.catalog.unavailable}}

Quand les protections d'un fournisseur bloquent un message, Claude Code continue avec un autre modèle. La pastille nomme alors le modèle qui répond vraiment, avec une flèche dans la couleur d'avertissement, et sa liste dit pourquoi et propose deux issues :

- **Rester sur** ce modèle : l'enregistre pour cette conversation.
- **Revenir à** ton modèle : il peut bloquer de nouveau le même sujet.

Sans choix de ta part, la conversation revient à ton modèle au redémarrage de sa session. Changer un autre réglage, comme l'effort, garde le remplaçant. Codex ne remplace le modèle que pour un tour : il n'y a donc rien à choisir.

Dans une nouvelle conversation, les valeurs par défaut viennent de {{ui:project.settings.title > project.section.agents}} quand le projet en fixe pour cet agent, sinon des tiennes, dans l'onglet {{ui:cliSettings.tab.defaults}} de la page du CLI dans {{ui:settings.title}}.

## Ouvrir tous les réglages de la conversation

Clique sur le bouton à curseurs à côté du modèle et des réglages épinglés pour ouvrir {{ui:composer.settings.title}}. Tu y retrouves tous les réglages du CLI. Un point sur le bouton signale le mode plan, ou, dans la couleur d'avertissement, un réglage qui retire une protection, quand il n'est pas déjà épinglé sous le texte. Ceux que tu croiseras le plus :

- **Permissions** ou approbations : à quelle fréquence l'agent demande avant d'agir. Les niveaux varient selon le CLI, de la demande pour chaque outil à l'autorisation de tout. Les valeurs qui retirent une protection sont marquées d'une couleur d'avertissement.
- **Compte** : le compte sur lequel la session est facturée.
- **Réglages propres à un CLI** : vitesse, sandbox, réseau et vérification des approbations pour Codex, confinement de bash, budget, style de réponse, conseiller ou modèle qui lance les recherches web pour Claude Code, recherche web pour Grok Build, etc. Le modèle des recherches web (Claude Code 2.1.349 ou plus, ignoré par les versions plus anciennes) peut être **Modèle de la session**, pour que le modèle de la conversation lise lui-même les résultats, ou un modèle moins cher pour les longues sessions ; le changer redémarre la session.
- **{{ui:composer.setting.reviewer}}** (Codex) : qui répond à ses demandes d'approbation. {{ui:composer.reviewer.user}}, en cartes d'autorisation ; ou {{ui:composer.reviewer.autoReview}}, un modèle vérificateur de Codex qui autorise ou refuse chacune selon le risque, sur ton quota. Voir [les actions refusées](conversations.md#repondre-a-l-agent).
- **Serveurs MCP et skills** : les serveurs de l'instance et la bibliothèque de skills que la session reçoit. Vois les [serveurs MCP](mcp-servers.md) et les [skills](skills.md).

Sur téléphone, la pastille du modèle ouvre tout le panneau. Quand une liste d'options dépend d'une connexion que tu viens de changer, un bouton de rechargement interroge de nouveau le CLI.

## Garder ces réglages pour les prochaines sessions

Le pied de {{ui:composer.settings.title}} enregistre ce que montre le composeur comme tes défauts pour cet agent : clique sur le bouton qui le nomme (pour Claude Code, « Définir par défaut pour Claude Code »). Les nouvelles sessions avec cet agent démarrent alors avec ces réglages ; les autres agents gardent les leurs. Quand les réglages sont déjà tes défauts, le pied l'indique à la place. Les dossiers supplémentaires et les serveurs MCP propres au projet sont laissés de côté, car ils appartiennent à un seul projet. Si le projet a ses propres défauts pour cet agent ({{ui:project.settings.title > project.section.agents}}), ce sont eux qui s'appliquent dans ce projet.

La première fois que tu envoies un message avec un agent après avoir changé ses réglages, la nouvelle conversation demande au-dessus du composeur s'il faut les garder : {{ui:composer.defaults.offer.accept}} les enregistre, la croix écarte la question. Elle n'est posée qu'une fois par agent. Tes défauts restent modifiables dans l'onglet {{ui:cliSettings.tab.defaults}} de la page du CLI dans {{ui:settings.title}}, comme {{ui:settings.title > "Claude Code" > cliSettings.tab.defaults}}.

## Épingler les contrôles les plus utiles

Quand le composeur est assez large (pas sur téléphone), tout réglage sauf le modèle, l'effort et les serveurs MCP peut se placer directement sous le texte.

1. Ouvre {{ui:composer.settings.title}}.
2. Clique sur l'épingle à côté d'un réglage. Il passe sous {{ui:composer.settings.pinnedSection}} ; un nouveau clic sur l'épingle le détache.
3. Fais glisser les réglages épinglés pour les réordonner, ou appuie sur <kbd>Espace</kbd> sur l'un d'eux, déplace-le avec les flèches et rappuie sur <kbd>Espace</kbd>.

Un réglage à deux états (par exemple la recherche web) devient un interrupteur sur lequel tu cliques. Les autres ouvrent un court menu. Les épingles appartiennent à ton compte et sont gardées par agent : Claude Code et Codex peuvent en montrer de différentes. Rien n'est épinglé par défaut.

## Choisir ce que montre la barre d'état

Pendant que l’agent travaille, un indicateur animé sous son dernier message montre l’étape en cours. Sur ordinateur, la barre d’état garde cette étape visible quand tu remontes le fil. Quand l’agent attend ta réponse, sa demande remplace l’indicateur.

Sur ordinateur, survole un compteur au-dessus du composeur ou atteins-le avec <kbd>Tab</kbd> pour voir le détail.
Le compteur de boucles indique par exemple le rythme de chaque réveil et la consigne envoyée à l’agent.
Appuie sur <kbd>Échap</kbd> pour fermer l’infobulle.

La barre d'état est la bande sous le composeur. Sur ordinateur, elle commence par les serveurs MCP et les skills de la session, puis dit en une phrase ce que fait la session : au repos, l'étape en cours et depuis quand, ou qu'elle attend ta réponse, et un clic mène alors à la demande. Ce qui peut avancer à côté d'un tour s'affiche au-dessus du champ : sous-agents, travaux en arrière-plan, réveils programmés, messages en file. Les éléments que tu choisis sont à l'autre bout de la barre. Elle ne montre que ce que le CLI rapporte : un élément que le CLI ne rapporte pas se masque seul. Survole un chiffre pour son détail, ou clique dessus pour ouvrir sa source (consommation, détails, onglet des agents du panneau). Quand la barre est trop étroite, un badge +N liste le reste ; sur écran tactile, toucher la barre ouvre la liste complète.

1. Clique sur l'icône à curseurs au bout de la barre ({{ui:statusBar.configure}}), ou sur {{ui:statusBar.sheet.customize}} sur téléphone.
2. Active ou désactive les éléments, et fais-les glisser pour les réordonner.
3. Pour le quota du compte et le contexte, choisis le format ({{ui:statusBar.format.bar}}, {{ui:statusBar.format.ring}} ou {{ui:statusBar.format.text}}). Pour le quota, choisis d'afficher la fenêtre {{ui:statusBar.windows.busiest}} ou {{ui:statusBar.windows.all}}.
4. Sur ordinateur, c'est la barre elle-même qui change à mesure que tu choisis. Sur téléphone, le sélecteur d'agent de l'aperçu montre ce que chaque CLI rapporterait. Une note indique quels éléments choisis un agent ne rapporte pas.
5. {{ui:statusBar.settings.reset}} rétablit la barre par défaut.

Les changements s'appliquent aussitôt, à ton compte et à toutes tes sessions. Les éléments :

| Élément | Montre |
| --- | --- |
| {{ui:statusBar.item.cli.name}} | Logo du CLI, session chargée ou inactive. Toujours là, au début de la barre, sur ordinateur |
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
| {{ui:statusBar.item.shortcuts.name}} | Sur ordinateur seulement, éteint tant que tu ne l'allumes pas ; le premier à disparaître quand la place manque |

Quand le CLI dit où il compacte de lui-même (c'est le cas de Claude Code et d'OpenCode 2 ; pour OpenCode, dès sa première réponse sur un modèle), la jauge de contexte marque ce point d'un trait et son pourcentage compte jusqu'à lui : 100 % veut dire compaction auto. Survole la jauge pour voir les tokens utilisés, le seuil et la fenêtre. L'anneau à côté du composeur, les lignes de session et les aperçus de session donnent le même pourcentage.

Par défaut, la barre montre le CLI, le quota, les tokens et les agents en cours. Pour les quotas et les limites, vois les [limites d'usage](usage-limits.md) et la [consommation](consumption.md).

## Dicter un prompt

Clique sur {{ui:composer.dictate.start}} (le micro) et parle. Sur téléphone, le micro reste à côté du bouton d’ajout pendant que tu écris. Tes mots s’affichent au curseur, soulignés tant qu’ils peuvent changer. Certains fournisseurs, dont Parakeet, renvoient le texte quand tu arrêtes la dictée. Clique sur {{ui:composer.dictate.stop}}, ou appuie sur <kbd>Échap</kbd>, quand tu as fini.

- **Envoyer sans arrêter d'abord** : appuie sur <kbd>Entrée</kbd>. Le message attend tes derniers mots, puis part.
- **Continuer à la main** : tape. Le micro se ferme, et ce que tu as dit reste à sa place.
- La barre sous le champ montre la durée et, sauf quand c’est ton navigateur qui écoute, le niveau sonore. Si aucun son n'arrive, elle te dit de vérifier le micro.
- Si la connexion tombe, continue à parler : Sillage garde le son, et écrit ce qui manque dès qu'elle revient.

Les fournisseurs marqués {{ui:voice.provider.live}} écrivent pendant que tu parles. Les autres écrivent tout quand tu arrêtes.

Les ondes à côté du micro, {{ui:voice.open}}, lancent à la place une conversation parlée : vois [mode vocal](voice.md).

Ton navigateur demande l'accès au micro la première fois ; si tu refuses, la dictée le signale.

Ta voix va du navigateur au serveur Sillage, qui la transmet au fournisseur qui écoute. Quand {{ui:voice.option.cleanup}} est activée, un modèle de chat corrige ensuite les termes techniques et la ponctuation, une fois que tu as fini. Dans un projet, il reçoit la branche courante et un court glossaire (noms et termes techniques lus dans des fichiers comme `README.md`, `CLAUDE.md` ou `package.json`), pour que le vocabulaire de ton code soit bien écrit. Appuie une seconde fois sur <kbd>Entrée</kbd> pour envoyer sans l'attendre.

### Configurer la dictée

Pour dicter, seul un {{ui:voice.connect.provider.listening}} est nécessaire. Un administrateur le configure pour toute l’instance. Les autres comptes voient à qui demander son activation. Dans un navigateur capable d’écouter lui-même, tout compte peut aussi [dicter avec lui](#dicter-avec-ton-navigateur), sans rien configurer.

1. Clique sur le micro du composeur. Sur une instance vierge, tu peux aussi ouvrir {{ui:settings.title > settings.section.voice}} et choisir {{ui:voice.connect.title.dictation}}.
2. Sillage propose Parakeet : gratuit et sans compte, il tourne sur la machine de Sillage et affiche le texte quand tu arrêtes le micro. Clique sur {{ui:voice.parakeet.install}} et attends la fin du téléchargement. Pour voir tes mots pendant que tu parles, choisis un service marqué {{ui:voice.provider.live}}.
3. Pour un autre fournisseur, renseigne la clé ou l’adresse demandée et clique sur {{ui:voice.connect.submit}}. Si tu es passé par le micro, clique sur {{ui:voice.connect.dictate}} pour commencer.

La dictée fonctionne dès que la transcription est prête. Tu peux ajouter la lecture des réponses plus tard pour utiliser le [mode vocal](voice.md#le-configurer).

{{ui:settings.title > settings.section.voice}} contient le reste :

- {{ui:voice.option.language}} : celle dans laquelle tu dictes, qui peut différer de celle de l'interface. Chaque compte règle la sienne.
- {{ui:voice.job.listening}}, sous {{ui:voice.tab.providers}} : le fournisseur qui écrit ce que tu dis, le même pour la dictée et le mode vocal. Les administrateurs le choisissent.
- {{ui:voice.option.cleanup}}, au même endroit. Il faut Mistral, Google, ou un serveur à toi doté d'un modèle de chat, et la fin de chaque dictée prend un instant de plus.

### Dicter avec ton navigateur

Chrome, Edge et Safari savent écrire eux-mêmes ce que tu dis, gratuitement et pendant que tu parles. Dans la fenêtre de configuration, choisis {{ui:voice.browser.title}}, vérifie la {{ui:voice.option.language}}, puis clique sur {{ui:voice.browser.use}}. Tu peux aussi activer {{ui:voice.browser.row}} dans {{ui:settings.title > settings.section.voice}} à tout moment, même quand ce Sillage a un fournisseur.

- Le choix ne vaut que pour cet appareil et ce navigateur. Un autre continue avec le fournisseur de ce Sillage.
- Le son ne passe pas par Sillage : il va à l’éditeur du navigateur, nommé à côté de l’interrupteur (Google pour Chrome, Microsoft pour Edge, Apple pour Safari). Parakeet, lui, le garde sur la machine de Sillage.
- Le navigateur écoute dans une seule langue : la {{ui:voice.option.language}}, affichée sous le champ pendant que tu dictes. Tant que tu n’as rien choisi, c’est celle de l’interface. S’il écrit n’importe quoi, règle-la dans {{ui:settings.title > settings.section.voice}}.
- La ponctuation et les termes techniques sont souvent moins bien écrits qu’avec un fournisseur.
- Le [mode vocal](voice.md) garde le fournisseur de ce Sillage.
- Si ce choix n’apparaît pas, le navigateur n’a pas de reconnaissance vocale : c’est le cas de Firefox par défaut et de la fenêtre de l’app Desktop. Certains navigateurs basés sur Chrome l’affichent sans avoir de service derrière : la dictée dit alors que le navigateur ne peut pas transcrire.

Sur un serveur, ouvre Sillage en HTTPS : les navigateurs ne donnent pas le micro aux adresses HTTP simples.
