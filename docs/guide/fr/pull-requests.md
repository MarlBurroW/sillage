---
source: 9a0c04ddc9cf
title: Suivre les pull requests GitHub
nav: Pull requests
summary: Laisse la session qui a ouvert une PR corriger un échec de CI, résoudre un conflit ou traiter une demande de changements, et choisis qui fusionne.
who: Tu pilotes les suivis de tes sessions. Le propriétaire du projet règle les réactions pour tout le projet. Les membres peuvent les consulter.
editions: [desktop, server]
where: ["{{ui:project.settings.title > project.section.pullRequests}} | /p/:project?section=pullRequests", "{{ui:schedule.title > pr.watches}} | /automations?tab=pulls", "{{ui:settings.title > settings.section.git}} | /settings/git"]
keywords: [github, pull request, PR, CI, contrôles, revue, branche, push, fusion automatique, file, gh pr create, watch_pull_request]
features: [pull-request-watch]
related: [review-pull-requests, worktrees, secrets-and-git, files-editor-git, activity-and-notifications, webhooks-and-issues, features]
---

Demande à un agent d’ouvrir une pull request. Par défaut, si la CI échoue, qu’un conflit apparaît ou qu’une revue demande des changements, Sillage réveille cette même session pour corriger, tester et pousser sur la branche de la PR. Tu gardes la fusion.

Sillage interroge GitHub environ toutes les deux minutes. Server continue quand tu fermes ton navigateur. Desktop surveille tant que l’application tourne et que l’ordinateur reste éveillé. Les deux reprennent les suivis après un redémarrage. Tu n’as besoin ni d’un webhook, ni d’une adresse publique, ni d’un lien avec le board.

## Démarrer un suivi

1. Ouvre {{ui:settings.title > settings.section.git}} et ajoute un jeton GitHub sur ton compte. Il doit pouvoir lire les PR, les commentaires, les contrôles et les statuts des commits du dépôt. Le push et la fusion demandent des droits d’écriture.
2. Ouvre un projet dont le dépôt distant `origin` pointe vers GitHub.com. Garde la branche de la PR ouverte dans le projet ou dans un [worktree](worktrees.md) lié à la session.
3. Demande à l’agent de créer une PR. Sillage repère une création réussie, par exemple `gh pr create` qui affiche son URL ou un outil GitHub, puis vérifie l’auteur et le dépôt sur GitHub. Citer un lien dans la conversation ne lance aucun suivi.

Les six CLI sont compatibles. Si l’outil masque l’URL, ou pour une ancienne PR, ouvre le panneau {{ui:panel.tab.git}} de la session, choisis {{ui:pr.watch}}, colle l’URL GitHub et clique sur {{ui:pr.start}}. Une seule session du projet peut suivre une PR, même en pause. Utilise une branche du même dépôt. Si elle vient d’un fork ou que la copie locale ne correspond pas à la PR, le suivi se met en pause.

## Choisir une réaction par événement

1. Ouvre {{ui:project.settings.title > project.section.pullRequests}}.
2. Garde {{ui:pr.automatic}} activé pour suivre les nouvelles PR des agents. Si tu le coupes, les suivis en cours continuent et tu peux toujours rattacher une PR toi-même.
3. Sous {{ui:pr.reactions}}, choisis {{ui:pr.reaction.ignore}}, {{ui:pr.reaction.notify}} ou {{ui:pr.reaction.wake}} sur chaque ligne. Seul un réveil consomme du quota d’agent.

| Événement | Réaction initiale |
| --- | --- |
| CI en échec, conflit de fusion, changements demandés | {{ui:pr.reaction.wake}} |
| Commentaire général ou sur le code, approbation, CI réussie, retrait de la file de fusion, fusion, fermeture | {{ui:pr.reaction.notify}} |

Tes modifications s’appliquent au contrôle suivant, y compris aux suivis manuels. Les événements déjà traités restent dans l’historique. Sillage regroupe les motifs simultanés dans un message et attend si la session travaille ou a besoin de ta réponse. Un réveil à la fermeture ou à la fusion demande uniquement un bilan.

## Choisir jusqu’où laisser agir l’agent

Règle {{ui:pr.autonomy}} sur la même page. Ce choix vaut pour toutes les PR suivies du projet. Le CLI garde les permissions de la session.

| Niveau | Consignes au réveil |
| --- | --- |
| {{ui:pr.autonomy.analyze}} | Diagnostiquer et proposer une correction sans modifier les fichiers. |
| {{ui:pr.autonomy.edit}} | Corriger et tester en local. Te laisser valider les changements. |
| {{ui:pr.autonomy.push}} | Tester, commiter et pousser les corrections sur la branche de la PR. C’est le réglage par défaut. |
| {{ui:pr.autonomy.merge}} | Autoriser les mêmes corrections et laisser Sillage soumettre les PR éligibles à GitHub pour fusion. |

La fusion automatique exige une PR ouverte hors brouillon, une branche fusionnable, toutes les approbations requises, au moins un contrôle CI réussi, aucun contrôle en échec ou en attente et aucune demande de changements active. Sillage vérifie le commit courant et demande à GitHub d’appliquer ses règles et sa méthode par défaut. Cette étape ne consomme aucun tour d’agent. Les PR empilées demandent une fusion manuelle.

{{ui:pr.merge.queued}} signifie que GitHub n’a pas encore tranché. Si la PR quitte la file sans fusion, Sillage attend un nouveau commit avant de réessayer.

## Consulter ou suspendre un suivi

- Clique sur le numéro de PR au-dessus de la conversation pour voir {{ui:pr.lastCheck}}, la branche, les contrôles et {{ui:pr.history}}. Chaque réveil indique sa cause et le lien dans le fil.
- Ouvre {{ui:schedule.title > pr.watches}} pour retrouver tes suivis dans tous les projets, ou le même onglet dans les automatisations d’un projet. Filtre par état ou par projet puis choisis {{ui:pr.detail}} : la raison d’une pause y est, avec le moyen d’en sortir. Les alertes arrivent dans les [notifications](activity-and-notifications.md).
- Utilise {{ui:pr.pause}} ou {{ui:pr.stop}} pour suspendre ou arrêter les interventions futures. Un tour déjà lancé ou une fusion déjà demandée à GitHub peut se terminer. La fermeture ou la fusion de la PR met fin au suivi.
- Si Sillage suspend le suivi faute d’accès, après un changement de branche, des modifications locales ou des tentatives infructueuses, lis la raison, corrige le problème puis clique sur {{ui:pr.resume}}. Sillage s’arrête avant une quatrième correction automatique consécutive.
- Pour mettre en pause tous tes suivis et empêcher les nouveaux, désactive {{ui:features.pullRequestWatch}} dans {{ui:settings.title > features.title}}. Réactive la fonction puis reprends les suivis de ton choix.
