# Démarrer du travail depuis des événements extérieurs

> Démarre une session quand un service appelle un webhook ou quand une issue GitHub arrive, et laisse les agents sans surveillance te poser une question à laquelle répondre plus tard.

- Où : **Vues du projet › Automatisations** (adresse dans Sillage `/p/:project/schedules`)
- Où : **Board › Relier à GitHub** (adresse dans Sillage `/p/:project/board`)
- Où : **Décisions** (adresse dans Sillage `/decisions`)
- Qui : Toute personne qui travaille dans le projet (propriétaire ou membre) crée une automatisation par webhook ; elle est ensuite configurée, mise en pause ou supprimée par son créateur ou par le propriétaire du projet, et les autres membres la voient. Relier un board à GitHub et ses règles de maintenance reviennent au propriétaire du projet. Les décisions vont au compte qui possède la tâche ou le lien du board.
- Éditions : Desktop et Server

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

1. Ouvre les **Automatisations** du projet et clique sur **Nouvelle automatisation**. Depuis
   **Automatisations** dans le rail, tu peux aussi choisir **Personnelle** :
   l’automatisation n’appartient alors à aucun projet et toi seul la vois (voir
   [automatisations personnelles](scheduled-tasks.md#automatisations-personnelles)).
2. Sous **Démarre**, choisis **Par un webhook**.
3. Choisis un **Modèle** : **Webhook générique**, ou un
   préréglage pour GitHub (une issue étiquetée « sillage », un commentaire « /sillage », une
   nouvelle pull request, un CI en échec) ou GitLab. Donne-lui un **Nom**, puis clique
   sur **Créer et configurer**.
4. Sur la page de l’automatisation, sous **Configuration**, ouvre
   **Connexion**. Donne au service l’**URL** et le
   **Secret** (**Afficher le secret**). Pour GitHub : Settings du
   dépôt, Webhooks, Add webhook, avec le type de contenu `application/json` et les événements que
   tes conditions attendent.
5. Choisis comment les appels sont contrôlés sous **Vérification** :
   **Signature HMAC** (GitHub et la plupart des services),
   **Jeton dans un en-tête** (GitLab) ou **Aucune**. Sans
   contrôle, quiconque obtient l’adresse peut démarrer des sessions sur le projet : réserve cela
   aux tests.

Tu peux remplacer l’adresse et le secret à tout moment au même endroit ; l’ancienne adresse cesse de
fonctionner aussitôt, pense à mettre à jour le service appelant.

## Décider quels appels démarrent une session

Sous **Configuration**, la page de l’automatisation a cinq sections :
**Connexion**, **Conditions**,
**Prompt**, **Agent** et **Garde-fous**.

- **Conditions.** Des règles sur les champs de l’appel, combinées avec
  **Toutes** ou **Au moins une** : « est égal à », « contient »,
  « correspond à la regex », « existe » et d’autres. Un appel qui ne les remplit pas est ignoré.
  Pour ce que les règles ne savent pas dire, **Ajouter un script** ajoute un script en bac à
  sable (sans réseau, sans fichiers, 100 ms au plus) qui renvoie `null` pour ignorer l’appel,
  `{ skip: "raison" }` pour dire pourquoi, ou `{ subject, vars }` pour lancer.
- **Prompt.** Ce que chaque session reçoit. Cite l’appel avec `{{payload.…}}` et les valeurs du
  script avec `{{vars.nom}}`. Clique sur un champ dans le banc d’essai pour l’insérer.
- **Agent.** Le CLI, le modèle, l’effort et les permissions de la session que chaque appel ouvre.
- **Garde-fous.** Combien de temps une session peut durer, ce qui se passe quand une autre tourne encore
  (l’appel est ignoré, ou attend son tour, et les appels en attente sur le même sujet sont fusionnés), si l’agent peut te demander une décision (voir plus bas), le champ
  **Sujet**, l’en-tête **En-tête d’identifiant de livraison** (pour ignorer un
  appel qu’un service envoie deux fois), et **Lancements par heure avant la pause** (10 par défaut). Au-delà, l’automatisation se met en pause et te
  prévient dans Notifications, comme une tâche en échec (l’interrupteur
  **Tâche planifiée en échec** règle les deux) : vérifie qu’elle ne se déclenche pas elle-même,
  puis **Reprendre**.
  Les sessions qui marquent leurs propres publications GitHub ou GitLab sont reconnues et comptées
  dans une limite de chaîne de lancements, pour empêcher les boucles.

## Tester avant de t’y fier

Le **Banc d’essai** est à côté des réglages sur un écran large, et sous l’onglet
****Tester**** partout. Il prend un appel d’exemple ou un appel reçu, et montre en direct ce que
tes réglages en feraient : le verdict, le premier message que la session recevrait, et le résultat
du script. Rien n’est lancé. **Copier en curl** donne la commande qui envoie l’appel pour
de vrai, signature comprise, ce qui peut démarrer une session.

L’onglet ****Passages**** (**Historique** sur un téléphone) garde les
100 derniers appels reçus, chacun avec son verdict (**Lancé**,
**Filtré**, **Doublon**,
**Refusé**, **Disjoncteur** et d’autres) et un
lien vers la session qu’il a ouverte. **Relancer cet appel pour de vrai** renvoie un appel reçu, et
**Essayer sur le banc** le charge dans le banc d’essai.

Les modifications s’enregistrent ensemble, avec **Enregistrer** en haut de la page ou
<kbd>Ctrl</kbd>+<kbd>S</kbd>.

## Entretenir les issues d’un dépôt GitHub

Relie le board du projet à un dépôt GitHub, et ses issues apparaissent comme des cartes. La
maintenance va plus loin : une nouvelle issue ouvre une session sur sa carte, et les commentaires
suivants arrivent dans cette session, qui garde ainsi l’historique. Une session par issue.

1. Ouvre le board du projet et clique sur **Relier à GitHub** (réservé au propriétaire du
   projet). Il te faut un jeton GitHub sur ton compte sous
   **Réglages › Accès git** ; voir [secrets et Git](secrets-and-git.md).
2. Dans la boîte de dialogue, renseigne le **Dépôt** et les options de
   synchronisation, puis ouvre l’onglet **Maintenance**.
3. Active **Nouvelle issue** et écris **Que faire d’une nouvelle issue** : ce que la
   session fait d’une issue (la reproduire, la corriger et ouvrir une pull request, ou répondre
   qu’elle est notée).
4. Active **Nouveau commentaire** pour relayer les commentaires suivants, avec
   **Que faire d’un nouveau commentaire**. Sous **Si la session travaille**, un commentaire
   attend la fin du tour ou infléchit le tour en cours.
5. Choisis **Manière de répondre**, **Qui parle** (comme toi, ou avec une
   signature qui dit qu’une IA a écrit), l’agent de la session et **Où elle travaille** :
   un worktree par issue, ou l’arbre principal.
6. Garde **Sessions et commentaires par heure, au plus** raisonnable (10 par défaut) et enregistre.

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

1. Active-le : **Peut te demander une décision** (**L'agent peut te demander de trancher** sur un téléphone), dans
   la section **Garde-fous** d’une tâche planifiée ou d’une automatisation par
   webhook, ou **L'agent peut te demander de trancher** dans l’onglet **Maintenance** du
   board. Les automatisations personnelles ne le proposent pas : les questions attendent dans
   l’Activité d’un projet.
2. Règle combien de temps une réponse est attendue (de 1 à 168 heures). Passé ce délai, le choix par défaut de la
   question s’applique, ou l’agent apprend que personne n’a répondu.

La question parvient au compte qui possède la tâche ou le lien du board, sous forme de toast
(**Décision à prendre**), de notification push sur Server, et de ligne sous
**À décider** dans l’Activité. Clique sur **Répondre**, choisis
l’une des **Réponses proposées** ou écris **Ta réponse**, ajoute une note pour
l’agent si tu veux, puis clique sur **Envoyer**. **Plus tard** la
laisse en attente, et **Ouvrir la session** affiche la session.

La page **Décisions** liste ce qui est **En attente** et, sous
**Toutes**, les décisions répondues, expirées et retirées. Voir aussi
[activité et notifications](activity-and-notifications.md).
