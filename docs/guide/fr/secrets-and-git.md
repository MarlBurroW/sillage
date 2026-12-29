---
source: 62641278999e
title: Stocker des secrets et donner un accès Git aux agents
nav: Secrets et accès Git
summary: Garde les jetons dans le coffre chiffré de Sillage, référence-les depuis des serveurs MCP, et laisse les commandes git et gh de tes agents utiliser ton jeton GitHub.
who: Secrets, un administrateur, car déclarer un secret donne accès à ce qu’il ouvre. Accès Git, chaque compte pour ses propres jetons.
editions: [desktop, server]
where: ["{{ui:settings.title > settings.section.secrets}} | /settings/secrets", "{{ui:settings.title > settings.section.git}} | /settings/git"]
keywords: [jeton, clé d’API, identifiants, chiffrement, github, gitlab, clone, push, gh, dépôt privé, jeton d’accès personnel]
features: [github-access]
related: [mcp-servers, board, projects, skills]
---

Sillage garde deux sortes d’identifiants, à deux endroits. Les **secrets** sont des valeurs dont un
serveur MCP a besoin, comme une clé d’API ou un jeton, stockées une fois pour l’instance. L’**accès
Git** est ton propre jeton pour une forge comme GitHub, utilisé pour cloner des dépôts privés, pousser
et joindre l’API GitHub. Aucun des deux n’est réaffiché après l’enregistrement, et aucun n’est envoyé à
l’agent.

## Stocker un secret

Les secrets sont globaux : seuls les administrateurs voient cette section dans les réglages ; ouverte
par son adresse depuis un autre compte, elle indique qu’elle est réservée aux administrateurs. Sur
Desktop, le compte unique est administrateur.

1. Ouvre {{ui:settings.title > settings.section.secrets}}.
2. Clique sur {{ui:secrets.create.open}}.
3. Donne-lui un {{ui:secrets.name.label}} : lettres, chiffres et tirets bas.
4. Colle la {{ui:secrets.value.label}} et clique sur {{ui:secrets.create.action}}.

Chaque secret stocké liste les serveurs MCP qui l’utilisent ({{ui:secrets.usedBy.none}} quand aucun ne
le fait) et sa date de mise à jour. Un secret est en écriture seule : pour corriger une faute, écris
toute la valeur de nouveau avec {{ui:secrets.action.replace}} (sur un téléphone, ajoute un secret du
même nom). {{ui:secrets.action.copy}} donne ce qu’il faut coller dans un serveur. En supprimer un fait refuser de démarrer les serveurs qui
le référencent, en nommant le secret manquant.

Les valeurs sont chiffrées au repos avec une clé stockée à côté de la base, donc une copie volée de la
base ou d’une sauvegarde ne les expose pas à elle seule. Quiconque peut lire le disque du serveur lit
aussi la clé : c’est du chiffrement au repos, pas un coffre-fort.

## Utiliser un secret dans un serveur MCP

Dans un en-tête ou une variable d’environnement d’un serveur MCP, écris `{{secret.NAME}}` au lieu de la
valeur. Sillage substitue la vraie valeur au démarrage du CLI. La valeur n’atteint jamais l’agent, la
conversation ni le journal. Voir [serveurs MCP](mcp-servers.md).

Un jeton tapé directement dans un champ est stocké en clair. Quand un agent propose un serveur MCP qui
a besoin d’un jeton, tu le tapes dans le formulaire de confirmation : Sillage le stocke comme secret et
le modèle ne le voit jamais.

## Ajouter un accès Git

L’accès Git appartient à ton compte : chacun ne voit et ne modifie que le sien, administrateurs compris.
Tu ajoutes un accès par hôte de forge.

1. Ouvre {{ui:settings.title > settings.section.git}}.
2. Clique sur {{ui:gitCredentials.create.open}}.
3. Saisis l’{{ui:gitCredentials.host.label}} sous forme de nom d’hôte seul, comme `github.com`.
4. Laisse le {{ui:gitCredentials.username.label}} tel quel dans le doute : GitHub l’ignore pour un jeton
   personnel et GitLab attend `oauth2`.
5. Colle le {{ui:gitCredentials.token.label}}, un jeton d’accès personnel avec la portée `repo`, et
   clique sur {{ui:gitCredentials.create.action}}.

Le jeton est chiffré au repos. Quand il expire, {{ui:gitCredentials.action.replace}} en met un nouveau à
sa place ; sur un téléphone, ajoute un accès pour le même hôte. Sans lui, seuls les dépôts publics se clonent et aucun push ne passe.
Supprimer un accès ({{ui:gitCredentials.action.delete}}) laisse en place les dépôts déjà clonés, mais
leurs fetch et leurs push cessent de s’authentifier.

> [!WARNING]
> Les agents tournent sous le même compte que le serveur : un agent peut atteindre tout ce que git
> atteint. Préfère un jeton limité aux dépôts dont tu as besoin à un jeton qui ouvre tout le compte.

## Ce que tes jetons apportent aux agents

Pour chaque hôte que tu as ajouté :

- **Dépôts privés.** Sillage se sert du jeton pour cloner quand tu crées un projet depuis un dépôt, et
  pour fetch et push dans les dépôts qu’il a clonés.
- **Le git de l’agent.** `git push` et `git fetch` dans une session demandent le jeton à Sillage au
  moment où ils en ont besoin, après les assistants d’identifiants du dépôt et les tiens. Une session
  ouverte avant que tu ajoutes le jeton peut pousser tout de suite. Si tu as configuré git toi-même
  (un trousseau, `gh auth setup-git`), tes assistants répondent d’abord.
- **Sources de skills.** Un administrateur qui ajoute ou actualise une source privée la récupère avec
  ses propres jetons ([skills](skills.md)).

Le jeton de `github.com` sert en plus à :

- **Le `gh` de l’agent.** Le jeton est donné à `gh` sous la forme `GH_TOKEN` au démarrage de la session,
  sauf si la machine en fournit déjà un (`GH_TOKEN`, `GITHUB_TOKEN` ou un `gh auth login`) : ceux-là
  restent prioritaires. Une session démarrée avant ta connexion à GitHub le reçoit à son prochain
  démarrage.
- **Les sessions GitHub Copilot ne le reçoivent jamais comme accès `gh`**, car Copilot le prendrait pour
  sa propre connexion et changerait quel abonnement paie.
- **Le board.** Un board relié à un dépôt lit et écrit ses issues avec le jeton du propriétaire qui
  l’a relié, voir [le board](board.md).

Le jeton suit le propriétaire de la session : une session agit avec l’accès Git du compte qui l’a
lancée.

## Quand un agent n’arrive pas à pousser

Quand un `git push`, un `fetch` ou un `clone` en https échoue faute de jeton, ou parce que le jeton n’a
pas la bonne portée (pousser une modification de `.github/workflows` demande `workflow` sur GitHub),
l’agent te le demande dans la conversation au lieu de t’envoyer dans les réglages. Une carte nomme
l’hôte et ce qui a échoué :

1. S’il te faut un nouveau jeton, suis le lien de la carte pour en créer un : pour GitHub et GitLab,
   la page de la forge s’ouvre avec les portées nécessaires au push déjà cochées.
2. Colle le jeton dans la carte et clique sur {{ui:gitAccess.save}}. Pour une forge que Sillage ne
   connaît pas, indique aussi le nom d’utilisateur qu’elle attend.

Le jeton va dans ton {{ui:settings.section.git}}, exactement comme si tu l’y avais ajouté : chiffré,
jamais transmis à l’agent ni écrit dans le fil. L’agent réessaie ensuite. Quand l’hôte a déjà un jeton, la carte propose de le remplacer. {{ui:request.decline}}
dit à l’agent de continuer sans. Seul le propriétaire de la conversation peut répondre, puisque la
session utilise son accès Git. Un remote en SSH s’authentifie avec une clé : l’agent te le dit au lieu
de demander un jeton.
