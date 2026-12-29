# Suivre les pull requests GitHub

> Laisse la session qui a ouvert une PR corriger un échec de CI, résoudre un conflit ou traiter une demande de changements, et choisis qui fusionne.

- Où : **Réglages du projet › Pull requests** (adresse dans Sillage `/p/:project?section=pullRequests`)
- Où : **Automatisations › PR suivies** (adresse dans Sillage `/automations?tab=pulls`)
- Où : **Réglages › Accès git** (adresse dans Sillage `/settings/git`)
- Qui : Tu pilotes les suivis de tes sessions. Le propriétaire du projet règle les réactions pour tout le projet. Les membres peuvent les consulter.
- Éditions : Desktop et Server

Demande à un agent d’ouvrir une pull request. Par défaut, si la CI échoue, qu’un conflit apparaît ou qu’une revue demande des changements, Sillage réveille cette même session pour corriger, tester et pousser sur la branche de la PR. Tu gardes la fusion.

Sillage interroge GitHub environ toutes les deux minutes. Server continue quand tu fermes ton navigateur. Desktop surveille tant que l’application tourne et que l’ordinateur reste éveillé. Les deux reprennent les suivis après un redémarrage. Tu n’as besoin ni d’un webhook, ni d’une adresse publique, ni d’un lien avec le board.

## Démarrer un suivi

1. Ouvre **Réglages › Accès git** et ajoute un jeton GitHub sur ton compte. Il doit pouvoir lire les PR, les commentaires, les contrôles et les statuts des commits du dépôt. Le push et la fusion demandent des droits d’écriture.
2. Ouvre un projet dont le dépôt distant `origin` pointe vers GitHub.com. Garde la branche de la PR ouverte dans le projet ou dans un [worktree](worktrees.md) lié à la session.
3. Demande à l’agent de créer une PR. Sillage repère une création réussie, par exemple `gh pr create` qui affiche son URL ou un outil GitHub, puis vérifie l’auteur et le dépôt sur GitHub. Citer un lien dans la conversation ne lance aucun suivi.

Les six CLI sont compatibles. Si l’outil masque l’URL, ou pour une ancienne PR, ouvre le panneau **Git** de la session, choisis **Suivre une PR**, colle l’URL GitHub et clique sur **Démarrer le suivi**. Une seule session du projet peut suivre une PR, même en pause. Utilise une branche du même dépôt. Si elle vient d’un fork ou que la copie locale ne correspond pas à la PR, le suivi se met en pause.

## Choisir une réaction par événement

1. Ouvre **Réglages du projet › Pull requests**.
2. Garde **Suivre les nouvelles PR des agents** activé pour suivre les nouvelles PR des agents. Si tu le coupes, les suivis en cours continuent et tu peux toujours rattacher une PR toi-même.
3. Sous **Réactions aux événements**, choisis **Ignorer**, **Me notifier** ou **Réveiller l’agent** sur chaque ligne. Seul un réveil consomme du quota d’agent.

| Événement | Réaction initiale |
| --- | --- |
| CI en échec, conflit de fusion, changements demandés | **Réveiller l’agent** |
| Commentaire général ou sur le code, approbation, CI réussie, retrait de la file de fusion, fusion, fermeture | **Me notifier** |

Tes modifications s’appliquent au contrôle suivant, y compris aux suivis manuels. Les événements déjà traités restent dans l’historique. Sillage regroupe les motifs simultanés dans un message et attend si la session travaille ou a besoin de ta réponse. Un réveil à la fermeture ou à la fusion demande uniquement un bilan.

## Choisir jusqu’où laisser agir l’agent

Règle **Autonomie de l’agent** sur la même page. Ce choix vaut pour toutes les PR suivies du projet. Le CLI garde les permissions de la session.

| Niveau | Consignes au réveil |
| --- | --- |
| **Analyse seule** | Diagnostiquer et proposer une correction sans modifier les fichiers. |
| **Correction locale** | Corriger et tester en local. Te laisser valider les changements. |
| **Correction et push** | Tester, commiter et pousser les corrections sur la branche de la PR. C’est le réglage par défaut. |
| **Push et fusion automatique** | Autoriser les mêmes corrections et laisser Sillage soumettre les PR éligibles à GitHub pour fusion. |

La fusion automatique exige une PR ouverte hors brouillon, une branche fusionnable, toutes les approbations requises, au moins un contrôle CI réussi, aucun contrôle en échec ou en attente et aucune demande de changements active. Sillage vérifie le commit courant et demande à GitHub d’appliquer ses règles et sa méthode par défaut. Cette étape ne consomme aucun tour d’agent. Les PR empilées demandent une fusion manuelle.

**En file de fusion** signifie que GitHub n’a pas encore tranché. Si la PR quitte la file sans fusion, Sillage attend un nouveau commit avant de réessayer.

## Consulter ou suspendre un suivi

- Clique sur le numéro de PR au-dessus de la conversation pour voir **Dernier contrôle**, la branche, les contrôles et **Historique du suivi**. Chaque réveil indique sa cause et le lien dans le fil.
- Ouvre **Automatisations › PR suivies** pour retrouver tes suivis dans tous les projets, ou le même onglet dans les automatisations d’un projet. Filtre par état ou par projet puis choisis **Détails du suivi** : la raison d’une pause y est, avec le moyen d’en sortir. Les alertes arrivent dans les [notifications](activity-and-notifications.md).
- Utilise **Mettre en pause** ou **Arrêter le suivi** pour suspendre ou arrêter les interventions futures. Un tour déjà lancé ou une fusion déjà demandée à GitHub peut se terminer. La fermeture ou la fusion de la PR met fin au suivi.
- Si Sillage suspend le suivi faute d’accès, après un changement de branche, des modifications locales ou des tentatives infructueuses, lis la raison, corrige le problème puis clique sur **Reprendre**. Sillage s’arrête avant une quatrième correction automatique consécutive.
- Pour mettre en pause tous tes suivis et empêcher les nouveaux, désactive **Suivi des pull requests** dans **Réglages › Fonctionnalités**. Réactive la fonction puis reprends les suivis de ton choix.
