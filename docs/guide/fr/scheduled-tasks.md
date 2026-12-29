---
source: 87291f2452b4
title: Lancer des tâches d’agent à heure fixe
nav: Tâches planifiées
summary: Démarre un agent à intervalle régulier, dans des plages horaires à des heures variables, selon un motif cron ou à une date, laisse un script de vérification décider s’il vaut la peine de le réveiller, et suis chaque exécution.
who: Toute personne qui travaille dans le projet (propriétaire ou membre) crée des tâches. Une tâche est modifiée, lancée, mise en pause ou supprimée par son créateur ou par le propriétaire du projet ; les autres membres la voient, avec son historique. Une tâche personnelle, hors de tout projet, n’appartient qu’à son créateur, administrateurs compris. Les agents peuvent créer eux-mêmes des tâches quand la famille d’outils des planifications est active.
editions: [desktop, server]
where: ["{{ui:shell.project.views > schedule.sidebar.heading}} | /p/:project/schedules", "{{ui:tour.step.rail.title > toolbar.more > schedule.title}} | /automations"]
keywords: [programmer une tâche, chaque matin, automatiser, planifier une tâche, cron, récurrent, intervalle, plage horaire, au hasard, n’importe quand, fois par jour, variation, sans surveillance, veille, routine, minuteur, une fois, script de vérification, économie de jetons, personnelle, sans projet, hors projet]
features: [schedules, check-scripts, automations-space, personal-automations]
related: [webhooks-and-issues, agent-tools, activity-and-notifications, usage-limits, projects]
---

Une tâche planifiée lance un prompt aux moments que tu choisis, sans personne au clavier : un coup
d’œil quotidien aux nouvelles versions des CLI, un rapport hebdomadaire, un rappel unique pour
vendredi. Chaque exécution ouvre une session neuve avec le CLI, le modèle, l’effort et les
permissions que tu as réglés, et Sillage ajoute le contexte de l’exécution précédente. Un script
de vérification peut décider avant tout si l’exécution est nécessaire.

L’hôte doit être éveillé et Sillage lancé au moment où une tâche est due. Sur Desktop, quitter
l’app ou mettre l’ordinateur en veille supprime les exécutions.

![La vue des automatisations d’un projet, avec le moment de chaque tâche, ses dernières exécutions et la prochaine](screenshot:schedule)

## Trouver une automatisation

Ouvre le projet et choisis {{ui:schedule.sidebar.heading}} dans sa barre de vues. La page liste
les tâches du projet, avec le moment de chaque exécution, les cinq dernières, la dernière et la
prochaine. Les sessions ouvertes par les exécutions restent hors de la liste des sessions du
projet : elles sont regroupées sous leur tâche, dans son historique.

Pour voir d’un coup toutes tes automatisations, ouvre {{ui:schedule.title}} dans le rail :
l’entrée attend dans {{ui:toolbar.more}} jusqu’à ce que tu l’épingles
([interface-tour](interface-tour.md#choisir-ce-qui-reste-visible)), et {{ui:schedule.all}}, sur la
page d’un projet, y mène aussi. La page liste tes
[automatisations personnelles](#automatisations-personnelles) sous {{ui:schedule.personal}}, puis
les tâches de chaque projet sous leur projet. Cherches-en une par son nom, garde celles d’un projet,
ou seulement celles qui échouent ou sont en pause.

Chaque tâche a sa propre page, avec ses réglages, son prompt et ses exécutions : clique sur sa ligne,
ou cherche son nom dans la palette de commandes. Les notifications d’une tâche y mènent aussi.

## Créer une tâche

1. Dans {{ui:schedule.sidebar.heading}}, clique sur {{ui:schedule.new}}. Depuis la page de toutes
   tes automatisations, choisis d’abord où elle va : un projet, ou
   {{ui:schedule.new.personal}} pour une tâche hors de tout projet. Le formulaire rappelle ce choix.
2. Sous {{ui:automation.form.trigger}}, choisis {{ui:automation.form.trigger.schedule}}. L’autre
   choix, un webhook, est traité dans [webhooks et issues](webhooks-and-issues.md).
3. Dans la section {{ui:schedule.form.section.request}}, donne-lui un {{ui:schedule.form.name}} et
   un {{ui:schedule.form.prompt}}. Chaque exécution repart de zéro : dis quoi vérifier, où, et que
   faire d’une trouvaille (ouvrir une carte, écrire un rapport).
4. Dans {{ui:schedule.form.section.calendar}}, choisis {{ui:schedule.form.cadence}} :
   - {{ui:schedule.form.kind.interval}} : toutes les N minutes, heures ou jours, jusqu’à un an.
   - {{ui:schedule.form.kind.windows}} : des exécutions à des heures variables dans les plages que
     tu fixes, par exemple trois fois par jour n’importe quand, ou cinq fois entre 9 h et 12 h. Voir
     [exécuter dans des plages horaires](#executer-dans-des-plages-horaires).
   - {{ui:schedule.form.kind.cron}} : une expression cron, ou un préréglage comme
     {{ui:schedule.form.preset.weekdays}}. Elle est lue sur l’horloge du serveur.
   - {{ui:schedule.form.kind.once}} : une seule date et heure, forcément dans le futur.

   Les prochaines exécutions s’affichent dessous, pour que tu les vérifies.
5. Dans {{ui:schedule.form.section.agent}}, choisis le CLI, le modèle, l’effort et le mode de
   permission de la session.
6. Dans {{ui:schedule.form.section.safeguards}}, règle combien de temps une exécution peut
   durer (30 minutes par défaut, 24 heures au plus) et ce qui se passe quand la précédente tourne
   encore : celle-ci est sautée, ou démarre quand la précédente est finie.
7. Clique sur {{ui:automations.form.create}} ({{ui:schedule.form.create}} sur un téléphone). Tant qu’il
   manque quelque chose, le pied du formulaire dit quoi, et y mène.

> [!WARNING]
> Personne n’est là pour répondre à une demande de permission : une exécution qui en demande une
> attend jusqu’à sa durée maximale. Choisis un mode de permission adapté à ce que la tâche doit
> faire seule. Une tâche sans surveillance peut aussi te laisser une question à trancher plus
> tard, si tu l’y autorises dans {{ui:schedule.form.section.safeguards}} :
> voir [webhooks et issues](webhooks-and-issues.md#laisser-un-agent-sans-surveillance-te-poser-une-question).

Sillage ajoute à chaque exécution la date, ainsi que la date, le lien et la dernière réponse de
l’exécution précédente, sous {{ui:schedule.form.promptContext}}. Écris `{{date}}`,
`{{previous_run_date}}`, `{{previous_run_url}}` ou `{{previous_run_summary}}` dans le prompt pour
les placer où tu veux.

Un agent peut aussi créer une tâche, par la famille d’outils des planifications (voir
[outils d’agent](agent-tools.md)), lister les tâches du projet, en modifier une quand tu le
demandes, et lancer un essai une fois que tu es d’accord : c’est la même exécution que
{{ui:schedule.action.runNow}}, et l’agent te donne le lien vers sa session. Une exécution peut aussi changer la cadence de sa propre tâche, et rien d’autre, si son
prompt lui demande de régler son rythme : revenir plus tôt quand ça bouge, plus tard quand rien ne
se passe. Le changement apparaît dans la session de l’exécution, et tu peux voir la nouvelle
cadence en cliquant sur le nom de la tâche.

## Automatisations personnelles

Certaines tâches n’appartiennent à aucun projet : un résumé de tes notes chaque matin, la veille
d’un site, un rappel. Crée-les depuis {{ui:schedule.title}} dans le rail, avec {{ui:schedule.new}},
puis {{ui:schedule.new.personal}}. Une tâche personnelle fonctionne comme
les autres, à ces différences près :

- Elle n’est qu’à toi. Personne d’autre ne la voit, administrateurs compris, alors que les tâches
  d’un projet sont visibles de ses membres.
- Elle s’exécute dans son propre dossier, créé avec la tâche et gardé d’une exécution à l’autre :
  une exécution retrouve ce que la précédente y a laissé. Le dossier figure dans
  {{ui:discussions.files}}, et y reste si tu supprimes la tâche.
- Ses exécutions sont des sessions personnelles. Elles partent des réglages par défaut de ton compte
  pour le CLI, restent hors de {{ui:discussions.title}} et se rangent dans l’historique de la
  tâche ; l’en-tête d’une exécution ramène à sa tâche.
- Une exécution peut te notifier, et son script de vérification tourne dans le dossier de la tâche,
  mais elle ne peut pas te laisser de question : les questions attendent dans l’Activité d’un
  projet.

Depuis une discussion personnelle, un agent crée et gère tes tâches personnelles avec les mêmes
outils quand tu le demandes, sans nommer de projet.

## Exécuter dans des plages horaires

{{ui:schedule.form.kind.windows}} place les exécutions dans des plages plutôt qu’à heure fixe.
Chaque plage choisit ses jours, ses heures (ou {{ui:schedule.windows.allDay}}) et la façon de
répartir ses exécutions :

- {{ui:schedule.windows.mode.random}} : un nombre d’exécutions par jour, ou par semaine sur les
  jours choisis, tirées au hasard dans la plage et séparées par un écart minimal. Laissé vide,
  l’écart vaut la moitié de l’espacement moyen.
- {{ui:schedule.windows.mode.every}} : une exécution toutes les N minutes depuis le début de la
  plage, chacune décalée au hasard d’au plus la variation que tu fixes.

{{ui:schedule.windows.add}} ajoute une autre plage, et les exécutions de toutes les plages
s’additionnent : toutes les 30 minutes aux heures de bureau plus deux fois la nuit, ce sont deux
plages, et la fréquence change avec l’heure de la journée. Une plage dont la fin vient avant le
début passe minuit, comme de 22:00 à 06:00.

Les heures tirées au hasard le sont une fois pour toutes : le formulaire liste les prochaines
exécutions, celles que Sillage utilisera, et {{ui:schedule.windows.redraw}} en tire d’autres. Les
heures sont lues dans ton [fuseau horaire](appearance-and-preferences.md#langue-fuseau-horaire-et-format-de-l-heure)
au moment de créer la tâche, affiché à côté de la liste ; si le tien a changé quand tu la modifies
plus tard, le formulaire propose d’en changer.

## Vérifier d’abord, réveiller l’agent si besoin

Une vérification est un script que Sillage lance avant chaque exécution d’une tâche planifiée (les
automatisations par webhook n’en ont pas). L’exécution ne coûte une
session que s’il y a quelque chose à faire : une nouvelle version, un fichier modifié, un test qui
échoue. Une veille récurrente ne consomme alors des jetons que lorsqu’elle trouve quelque chose.

1. Ouvre la section {{ui:schedule.form.section.safeguards}} de la tâche et clique sur
   {{ui:schedule.check.add}}.
2. Écris le script. C’est un script shell par défaut, ou n’importe quel langage avec un shebang,
   lancé à la racine du projet. Ce qu’il affiche parvient à l’agent, ajouté au prompt, ou là où tu
   écris `{{check_output}}`. Le dossier de `SILLAGE_STATE_DIR` est conservé d’une exécution à l’autre,
   pour comparer avec la fois précédente. `SILLAGE_FIRED_AT`, `SILLAGE_TRIGGER`,
   `SILLAGE_PREVIOUS_RUN_AT` et `SILLAGE_PROJECT_DIR` sont aussi définies.
3. Son code de sortie décide :

   | Code de sortie | Résultat |
   | --- | --- |
   | 0 | Réveille l’agent, avec la sortie du script |
   | 10 | Rien à faire : pas de session, la première ligne affichée est la raison |
   | 11 | Te notifie avec ce que le script affiche (une ligne de titre, ou du JSON), sans session |
   | Tout autre code | Une erreur : rien ne tourne |

4. Règle son délai (de 5 à 1800 secondes, 120 par défaut).
5. Clique sur {{ui:schedule.check.test}}. Le script tourne sur le serveur, tel qu’il est écrit,
   sans rien lancer, sur une copie de l’état enregistré. Le verdict est
   {{ui:schedule.check.verdict.launch}}, {{ui:schedule.check.verdict.skip}},
   {{ui:schedule.check.verdict.notify}} ou {{ui:schedule.check.verdict.error}}, avec la sortie et
   les erreurs.

L’historique d’une tâche dit pourquoi la vérification a écarté une exécution, et
{{ui:schedule.action.runWithoutCheck}} en lance une à la main quel que
soit le script.

> [!NOTE]
> Un script proposé par un agent ne tourne pas tant que tu ne l’as pas approuvé. La tâche le dit
> dans la liste et sur sa page : clique sur {{ui:schedule.check.review}}, lis le script, teste-le,
> puis clique sur {{ui:schedule.check.approve}}. D’ici là, les exécutions sont ignorées, et si
> l’agent modifie ensuite le script, il faut l’approuver de nouveau. Le script tourne sur le
> serveur avec les droits de ton compte, hors de toute session.

## Suivre une tâche et ses exécutions

Dans la liste, les barres montrent les dernières exécutions d’une tâche, la plus récente à droite.
Survole une barre pour voir son résultat et sa date ; un échec est aussi écrit en toutes lettres, avec
sa date. Clique sur la tâche pour ouvrir sa page : ses réglages, son prompt et toutes ses exécutions.
Sur ordinateur, la flèche au début de la barre ramène à la liste d’où tu viens.

Le bouton de lecture ({{ui:schedule.action.runNow}}) lance la tâche à la main si aucune exécution
n’est en cours. L’interrupteur permet de la mettre en pause ou de la reprendre. Le menu
{{ui:actions.more}} regroupe les autres actions.

- {{ui:schedule.action.edit}}, qui rouvre le formulaire.
- {{ui:schedule.action.delete}}. La tâche s’arrête, une exécution en cours est interrompue, et ses
  sessions passées rejoignent les conversations archivées du projet, ou pour une tâche personnelle
  tes discussions archivées.
- Pour le créateur de la tâche, {{ui:notifications.mute.silence}}, qui laisse ses exécutions
  continuer mais coupe ce qu’elles t’envoient (voir [activité et notifications](activity-and-notifications.md)).

Chaque exécution de l’historique donne sa date, son issue, et la raison quand elle a été sautée,
coupée ou a échoué. Clique dessus pour ouvrir sa session, où se trouve le résultat. Les exécutions
lancées à la main sont marquées. Les vingt dernières s’affichent d’abord ;
{{ui:automations.task.runs.more}} amène les autres.

Si un alias de modèle, comme celui par défaut d’un CLI, passe à un modèle plus récent entre deux
exécutions, la tâche le signale, car la taille du contexte, les niveaux d’effort et les prix
peuvent différer, et propose de garder l’ancien modèle.

> [!NOTE]
> Quand une limite d’abonnement interrompt une exécution, les exécutions planifiées sont signalées
> mais pas reprises automatiquement. Voir [limites d’usage](usage-limits.md).
