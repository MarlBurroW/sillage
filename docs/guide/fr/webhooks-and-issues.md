---
source: 46609ad11b12
title: Démarrer du travail depuis des événements extérieurs
nav: Webhooks et issues
summary: Démarre une session quand un service appelle un webhook ou quand une issue GitHub arrive, et laisse les agents sans surveillance te poser une question à laquelle répondre plus tard.
who: Toute personne qui travaille dans le projet (propriétaire ou membre) crée une automatisation par webhook ; elle est ensuite configurée, mise en pause ou supprimée par son créateur ou par le propriétaire du projet, et les autres membres la voient. Relier un board à GitHub et ses règles de maintenance reviennent au propriétaire du projet. Les décisions vont au compte qui possède la tâche ou le lien du board.
editions: [desktop, server]
where: ["{{ui:shell.project.views > schedule.sidebar.heading}} | /p/:project/schedules", "{{ui:shell.project.board > board.github.connect}} | /p/:project/board", "{{ui:decision.page.title}} | /decisions"]
keywords: [webhook, github, gitlab, ci, issues, pull request, déclencheur, événement, crochet, coupe-circuit, sans surveillance, validation humaine]
features: [webhooks, issue-maintenance, decisions]
related: [scheduled-tasks, board, activity-and-notifications, secrets-and-git, api-and-external-mcp, remote-access]
---

Une session n’a pas besoin de partir de toi. Une automatisation par webhook ouvre une session à
chaque événement qu’un service lui envoie : une issue étiquetée, un CI en échec, une nouvelle pull
request. La maintenance GitHub fait de même pour les issues d’un dépôt relié au board d’un projet,
et transmet les commentaires suivants à la session de cette issue. Quand un agent sans
surveillance a besoin d’un choix humain, il peut te laisser une décision et continuer dès que tu
réponds.

Les webhooks reçoivent des appels venus d’internet : ils relèvent de Server, avec une adresse
publique définie pour l’instance (voir [accès à distance](remote-access.md)). Desktop n’écoute que
sur `127.0.0.1` et n’a aucune adresse qu’un service puisse appeler. La maintenance GitHub et les
décisions fonctionnent dans les deux éditions, puisque Sillage interroge GitHub lui-même.

## Créer une automatisation par webhook

1. Ouvre les {{ui:schedule.sidebar.heading}} du projet et clique sur {{ui:schedule.new}}. Depuis
   {{ui:schedule.title}} dans le rail, tu peux aussi choisir {{ui:schedule.new.personal}} :
   l’automatisation n’appartient alors à aucun projet et toi seul la vois (voir
   [automatisations personnelles](scheduled-tasks.md#automatisations-personnelles)).
2. Sous {{ui:automation.form.trigger}}, choisis {{ui:automation.form.trigger.webhook}}.
3. Choisis un {{ui:automation.form.template}} : {{ui:automation.template.generic}}, ou un
   préréglage pour GitHub (une issue étiquetée « sillage », un commentaire « /sillage », une
   nouvelle pull request, un CI en échec) ou GitLab. Donne-lui un {{ui:schedule.form.name}}, puis clique
   sur {{ui:automation.form.createAndConfigure}}.
4. Sur la page de l’automatisation, sous {{ui:automation.navigation.configuration}}, ouvre
   {{ui:automation.navigation.connection}}. Donne au service l’{{ui:automation.address.url}} et le
   {{ui:automation.address.secret}} ({{ui:automation.address.reveal}}). Pour GitHub : Settings du
   dépôt, Webhooks, Add webhook, avec le type de contenu `application/json` et les événements que
   tes conditions attendent.
5. Choisis comment les appels sont contrôlés sous {{ui:automation.address.verification}} :
   {{ui:automation.verification.hmac}} (GitHub et la plupart des services),
   {{ui:automation.verification.token}} (GitLab) ou {{ui:automation.verification.none}}. Sans
   contrôle, quiconque obtient l’adresse peut démarrer des sessions sur le projet : réserve cela
   aux tests.

Tu peux remplacer l’adresse et le secret à tout moment au même endroit ; l’ancienne adresse cesse de
fonctionner aussitôt, pense à mettre à jour le service appelant.

## Décider quels appels démarrent une session

Sous {{ui:automation.navigation.configuration}}, la page de l’automatisation a cinq sections :
{{ui:automation.navigation.connection}}, {{ui:automation.navigation.trigger}},
{{ui:automation.prompt.title}}, {{ui:draft.cli.legend}} et {{ui:automation.step.guards}}.

- **Conditions.** Des règles sur les champs de l’appel, combinées avec
  {{ui:automation.conditions.all}} ou {{ui:automation.conditions.any}} : « est égal à », « contient »,
  « correspond à la regex », « existe » et d’autres. Un appel qui ne les remplit pas est ignoré.
  Pour ce que les règles ne savent pas dire, {{ui:automation.script.add}} ajoute un script en bac à
  sable (sans réseau, sans fichiers, 100 ms au plus) qui renvoie `null` pour ignorer l’appel,
  `{ skip: "raison" }` pour dire pourquoi, ou `{ subject, vars }` pour lancer.
- **Prompt.** Ce que chaque session reçoit. Cite l’appel avec `{{payload.…}}` et les valeurs du
  script avec `{{vars.nom}}`. Clique sur un champ dans le banc d’essai pour l’insérer.
- **Agent.** Le CLI, le modèle, l’effort et les permissions de la session que chaque appel ouvre.
- **Garde-fous.** Combien de temps une session peut durer, ce qui se passe quand une autre tourne encore
  (l’appel est ignoré, ou attend son tour, et les appels en attente sur le même sujet sont fusionnés), si l’agent peut te demander une décision (voir plus bas), le champ
  {{ui:automation.guards.subject}}, l’en-tête {{ui:automation.guards.delivery}} (pour ignorer un
  appel qu’un service envoie deux fois), et {{ui:automation.guards.rate}} (10 par défaut). Au-delà, l’automatisation se met en pause et te
  prévient dans Notifications, comme une tâche en échec (l’interrupteur
  {{ui:push.prefs.scheduleFailed}} règle les deux) : vérifie qu’elle ne se déclenche pas elle-même,
  puis {{ui:schedule.action.resume}}.
  Les sessions qui marquent leurs propres publications GitHub ou GitLab sont reconnues et comptées
  dans une limite de chaîne de lancements, pour empêcher les boucles.

## Tester avant de t’y fier

Le {{ui:automation.bench.title}} est à côté des réglages sur un écran large, et sous l’onglet
**{{ui:automation.navigation.test}}** partout. Il prend un appel d’exemple ou un appel reçu, et montre en direct ce que
tes réglages en feraient : le verdict, le premier message que la session recevrait, et le résultat
du script. Rien n’est lancé. {{ui:automation.bench.curl}} donne la commande qui envoie l’appel pour
de vrai, signature comprise, ce qui peut démarrer une session.

L’onglet **{{ui:automations.task.runs}}** ({{ui:automation.navigation.history}} sur un téléphone) garde les
100 derniers appels reçus, chacun avec son verdict ({{ui:automation.verdict.launched}},
{{ui:automation.verdict.filtered}}, {{ui:automation.verdict.duplicate}},
{{ui:automation.verdict.unauthorized}}, {{ui:automation.verdict.circuitOpen}} et d’autres) et un
lien vers la session qu’il a ouverte. {{ui:automation.deliveries.replay}} renvoie un appel reçu, et
{{ui:automations.hook.calls.try}} le charge dans le banc d’essai.

Les modifications s’enregistrent ensemble, avec {{ui:automation.save}} en haut de la page ou
<kbd>Ctrl</kbd>+<kbd>S</kbd>.

## Entretenir les issues d’un dépôt GitHub

Relie le board du projet à un dépôt GitHub, et ses issues apparaissent comme des cartes. La
maintenance va plus loin : une nouvelle issue ouvre une session sur sa carte, et les commentaires
suivants arrivent dans cette session, qui garde ainsi l’historique. Une session par issue.

1. Ouvre le board du projet et clique sur {{ui:board.github.connect}} (réservé au propriétaire du
   projet). Il te faut un jeton GitHub sur ton compte sous
   {{ui:settings.title > settings.section.git}} ; voir [secrets et Git](secrets-and-git.md).
2. Dans la boîte de dialogue, renseigne le {{ui:board.github.repo}} et les options de
   synchronisation, puis ouvre l’onglet {{ui:board.github.tab.maintenance}}.
3. Active {{ui:board.github.onIssue}} et écris {{ui:board.github.issueInstructions}} : ce que la
   session fait d’une issue (la reproduire, la corriger et ouvrir une pull request, ou répondre
   qu’elle est notée).
4. Active {{ui:board.github.onComment}} pour relayer les commentaires suivants, avec
   {{ui:board.github.commentInstructions}}. Sous {{ui:board.github.commentDelivery}}, un commentaire
   attend la fin du tour ou infléchit le tour en cours.
5. Choisis {{ui:board.github.replyStyle}}, {{ui:board.github.identity}} (comme toi, ou avec une
   signature qui dit qu’une IA a écrit), l’agent de la session et {{ui:board.github.workspace}} :
   un worktree par issue, ou l’arbre principal.
6. Garde {{ui:board.github.maxSessions}} raisonnable (10 par défaut) et enregistre.

Tout ce que les agents de Sillage publient sur GitHub porte un marqueur invisible : cela ne démarre
donc jamais de session. La limite ci-dessus est le filet de sécurité si un agent oublie le
marqueur. La maintenance est désactivée par défaut. Sillage interroge GitHub toutes les deux
minutes environ : une nouvelle issue ne démarre pas une session instantanément. Voir
[le board](board.md) pour les options de synchronisation.

## Laisser un agent sans surveillance te poser une question

Une tâche planifiée, une automatisation par webhook ou la maintenance GitHub tourne sans que
personne regarde. Si tu l’autorises, l’agent peut demander une décision : il pose sa question sans
bloquer, puis reprend dans sa session dès que tu réponds. Cela n’a rien à voir avec les demandes de
permission d’un CLI.

1. Active-le : {{ui:automations.form.decide}} ({{ui:decision.settings.enable}} sur un téléphone), dans
   la section {{ui:schedule.form.section.safeguards}} d’une tâche planifiée ou d’une automatisation par
   webhook, ou {{ui:decision.settings.enable}} dans l’onglet {{ui:board.github.tab.maintenance}} du
   board. Les automatisations personnelles ne le proposent pas : les questions attendent dans
   l’Activité d’un projet.
2. Règle combien de temps une réponse est attendue (de 1 à 168 heures). Passé ce délai, le choix par défaut de la
   question s’applique, ou l’agent apprend que personne n’a répondu.

La question parvient au compte qui possède la tâche ou le lien du board, sous forme de toast
({{ui:toast.decision.title}}), de notification push sur Server, et de ligne sous
{{ui:decision.sidebar.heading}} dans l’Activité. Clique sur {{ui:toast.decision.answer}}, choisis
l’une des {{ui:decision.dialog.options}} ou écris {{ui:decision.dialog.free}}, ajoute une note pour
l’agent si tu veux, puis clique sur {{ui:decision.dialog.send}}. {{ui:decision.dialog.later}} la
laisse en attente, et {{ui:decision.dialog.openSession}} affiche la session.

La page {{ui:decision.page.title}} liste ce qui est {{ui:decision.page.pending}} et, sous
{{ui:decision.page.all}}, les décisions répondues, expirées et retirées. Voir aussi
[activité et notifications](activity-and-notifications.md).
