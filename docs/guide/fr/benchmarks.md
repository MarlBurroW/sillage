---
source: 8b8fb2d558fa
title: Comparer des agents et des modèles sur le même prompt
nav: Benchmarks
summary: Lance un même prompt sur plusieurs agents, modèles et niveaux d’effort, compare mesures et productions côte à côte, relance et commente les exécutions, puis partage le résultat ou présente-le en diaporama.
who: Chaque compte lance et voit ses propres benchmarks et ses propres préréglages. Les liens publics demandent une adresse publique : ils n’existent que sur Server ; le téléchargement de l’archive et le diaporama fonctionnent dans les deux éditions.
editions: [desktop, server]
where: ["{{ui:tour.step.rail.title > toolbar.more > benchmark.title}} | /benchmarks", "{{ui:benchmark.new}} | /benchmarks/new"]
keywords: [évaluation, comparaison, modèles, effort, expérience, composition, préréglage, médiane, note, à l’aveugle, diaporama, podium, csv, json, relancer, variantes]
features: [benchmarks, benchmark-outputs, benchmark-follow-ups, benchmark-sharing, benchmark-slideshow]
related: [switch-agents, consumption, connect-agents, agent-accounts, export-and-share]
---

Un benchmark donne le même prompt à plusieurs configurations, un CLI avec un modèle et un niveau
d’effort, et mesure chacune de la même façon : durée, jetons, coût, appels d’outils, et un succès
ou un échec par un script de vérification si tu en fournis un. Il répond à « quel modèle fait le
mieux ce travail, à quelle vitesse, pour quel coût » avec ta propre tâche plutôt qu’avec un
classement public.

Chaque exécution ouvre une session neuve dans son propre dossier vide avec le prompt et une courte
note qui dit que ce dossier est ce qui sera recueilli : pas de mémoire personnelle, pas de consignes,
pas d’outils Sillage, donc aucune variante n’apprend d’une autre. Les coûts se multiplient :
variantes fois exécutions par variante.

## Lancer un benchmark

1. Choisis {{ui:benchmark.title}} dans le rail (dans son menu {{ui:toolbar.more}} sauf si tu le gardes
   visible). La page liste tes benchmarks et les retrouve par nom, prompt ou variante. Clique sur
   {{ui:benchmark.new}}.
2. Donne-lui un {{ui:benchmark.form.name}} et écris le {{ui:benchmark.form.prompt}} : la même demande
   que reçoit chaque variante. Dis quoi produire et où.
3. Ajoute si tu veux des {{ui:benchmark.form.inputs}} : des fichiers que chaque exécution reçoit
   avec le prompt, comme pièces jointes de son premier message. Les images, comme une image de
   référence, s’affichent sous le prompt sur la page du benchmark.
4. Sous {{ui:benchmark.form.variants}}, ajoute une variante par configuration à comparer : le CLI, le
   modèle et l’effort. Clique sur une variante pour la régler ou la nommer. Ne fais varier qu’une
   chose à la fois pour lire le résultat.
   {{ui:benchmark.lineup.addModels}} ajoute plusieurs modèles d’un coup, et
   {{ui:benchmark.preset.menu}} charge ou enregistre une composition. Glisse les variantes pour les
   ordonner, ou trie-les par prix, effort ou CLI. Un lancement prend 12 variantes au plus, un
   benchmark en contient 24 au plus.
5. Règle {{ui:benchmark.form.repetitions}} (jusqu’à 5 : plusieurs exécutions révèlent la dispersion,
   le tableau affiche leur médiane), {{ui:benchmark.form.concurrency}} et la
   {{ui:schedule.form.maxDuration}}, au-delà de laquelle une exécution encore active est arrêtée et
   mesurée telle quelle.
6. Ajoute si tu veux un {{ui:benchmark.form.check}}. Quand une exécution se termine, le script
   tourne dans son dossier : le code de sortie 0 veut dire réussi, tout autre code échoué. La
   réponse finale se trouve dans le fichier nommé par `SILLAGE_RESPONSE_FILE`.
7. Clique sur {{ui:benchmark.form.launch}}.

Tu peux quitter le formulaire pour lire une session ou un autre benchmark : ce que tu as écrit est là
à ton retour, tant que tu ne recharges pas Sillage. Sur un ordinateur, {{ui:benchmark.form.startOver}}
le vide.

> [!NOTE]
> Les exécutions se font sans surveillance. Un mode de permission qui demande bloque l’exécution
> jusqu’à ce que tu répondes dans sa conversation, et l’Activité l’affiche en attendant. Le
> chronomètre s’arrête pendant cette attente : elle a sa propre colonne
> ({{ui:benchmark.metric.waiting}}) et ne compte ni dans la durée ni dans la durée maximale.
> Certaines vérifications de sécurité demandent une personne même dans un mode qui ne demande jamais,
> comme Claude avant une suppression qu’il juge risquée : l’icône d’information de la demande donne
> la raison du CLI.
>
> Une exécution se termine quand son agent a fini. Un serveur qu’il a laissé tourner en arrière-plan
> la garde ouverte : sous Linux, Sillage arrête après une minute les serveurs inactifs d’une
> exécution Claude. Sinon l’exécution s’arrête à la durée maximale, et garde le résultat de son tour
> terminé.

{{ui:benchmark.cancel}} arrête un benchmark en cours. {{ui:benchmark.delete}} le supprime avec ses
exécutions, ses conversations et ses mesures ; les dossiers des exécutions restent dans les dossiers
de discussion. Une composition peut être enregistrée comme préréglage, qui garde les variantes,
leurs noms, les réglages d’exécution et les comparaisons, et si tu veux le prompt et le script de
vérification.

## Lire les résultats

Sur ordinateur, la flèche au début de la barre ramène en arrière : d’un benchmark à la liste, et de la
session d’une exécution à son benchmark.

Sur un ordinateur, la page du benchmark s’ouvre sur {{ui:benchmark.tab.compare}} dès qu’un run est
terminé. Ses onglets :

- {{ui:benchmark.tab.measures}} : un tableau avec, pour chaque variante, la médiane de ses
  exécutions réussies pour {{ui:benchmark.metric.duration}}, {{ui:benchmark.metric.firstText}}, les
  jetons en entrée et en sortie, les lectures et écritures de cache, {{ui:benchmark.metric.cost}},
  les appels d’outils, les erreurs d’outils et les caractères, ainsi que le taux de réussite de la
  vérification. Un tiret veut dire que le CLI n’a rien rapporté, pas zéro. Le coût est
  l’équivalent API selon les prix publics : sur un abonnement, ce n’est pas une facture. Trie par
  n’importe quelle mesure.
- {{ui:benchmark.tab.chart}} : un graphique par mesure, avec toutes les variantes : des barres pour
  la médiane, des points pour les exécutions individuelles. Sur un téléphone, une mesure à la fois.
- {{ui:benchmark.tab.past}}, qui apparaît après {{ui:benchmark.rerun}} : les exécutions précédentes du même
  benchmark. {{ui:benchmark.rerun}} relance le benchmark tel qu’il était, mêmes prompt, fichiers,
  script et variantes, pour voir comment une nouvelle version d’un CLI change le résultat.
- {{ui:benchmark.tab.compare}}, dès qu’il y a deux variantes ou plus : choisis deux à quatre
  variantes et compare-les mesure par mesure face à une référence, avec le gagnant de chaque mesure.
  Les touches au-dessus des colonnes ajoutent ou retirent une variante, et le menu d’une colonne la
  prend comme référence. {{ui:benchmark.compare.save}} garde une comparaison avec le benchmark : la
  page partagée la met en avant et le diaporama lui donne une diapositive. Un benchmark en garde 8 au
  plus.

Dans {{ui:toolbar.more}}, {{ui:benchmark.export.csv}} et {{ui:benchmark.export.json}} téléchargent
les résultats. {{ui:benchmark.page.addVariant}} ajoute une variante à un benchmark
existant, pour un modèle sorti depuis : ses exécutions portent la date d’ajout, car elles ont pu
tourner sur une autre version du CLI. {{ui:benchmark.page.newFrom}} démarre un nouveau benchmark à
partir de celui-ci.

{{ui:benchmark.brief}} rappelle ce qui a été demandé et comment le benchmark s’exécute (sur un
téléphone, en haut de {{ui:benchmark.tab.measures}}). De là, {{ui:benchmark.page.variants}} réordonne, renomme ou retire des variantes, et
{{ui:benchmark.settings.action}} change les runs par variante, les exécutions simultanées et la durée
maximale : augmenter les runs par variante en met de nouveaux en file, même sur un benchmark terminé.

## Comparer les productions

Sous {{ui:benchmark.tab.outputs}}, les fichiers produits par chaque exécution, et sa réponse finale,
sont côte à côte même quand les agents choisissent des noms de fichier différents. Les pages web
s’ouvrent en direct, et les images, vidéos, sons, PDF et textes s’affichent selon leur type. Tu
choisis la disposition ({{ui:benchmark.outputs.mode.grid}} ou {{ui:benchmark.outputs.mode.focus}}),
ce que chaque carte montre ({{ui:benchmark.outputs.show.outputs}} ou
{{ui:benchmark.outputs.show.responses}}), la largeur de rendu des pages, le nombre de cartes par
ligne et leur hauteur. {{ui:benchmark.outputs.expand}} en ouvre une en plein écran.

## Noter, commenter et relancer

- Sur la carte d’une exécution, dans {{ui:benchmark.tab.outputs}}, donne-lui une note en étoiles et
  écris {{ui:benchmark.rating.note}}. Un commentaire n’exige pas de note et reste privé, sauf si tu
  l’inclus au partage.
- {{ui:benchmark.blind.start}} mélange les variantes, les nomme par une lettre et cache les mesures
  jusqu’à {{ui:benchmark.blind.reveal}}, pour que tes notes ne soient pas biaisées par le nom du
  modèle.
- {{ui:benchmark.followUp.action}} envoie la correction que tu donnerais à l’agent (« le bouton ne
  fait rien : corrige-le ») aux exécutions terminées que tu coches. Elle prolonge la même session.
  Son temps, ses jetons, son coût et ses outils s’ajoutent à ceux du premier essai, la vérification
  repasse, et le résultat est marqué comme ayant demandé une relance, avec ton texte, dans l’app et
  sur les pages partagées. Les notes en étoiles de ces exécutions sont effacées, car elles jugeaient
  le résultat avant la correction ; tes commentaires restent.

## Partager un benchmark

1. Ouvre {{ui:benchmark.share.action}} sur le benchmark.
2. Donne un {{ui:benchmark.share.title}} à la page, une {{ui:benchmark.share.note}}, et choisis ce
   que voient les lecteurs : le prompt avec ses fichiers (les images sous le prompt et sur la
   diapositive de la tâche), les réponses finales, les mesures, tes notes, tes
   commentaires, le graphique, les comparaisons mises en avant.
   {{ui:benchmark.share.option.blind}} mélange les variantes derrière des lettres et ajoute un
   bouton de révélation : un jeu, pas un secret, les noms sont dans la page.
3. Vérifie ce que montrera chaque exécution. Une production devient une page vivante quand elle est
   faite de fichiers simples : HTML, CSS, scripts, images. Celle qui demande une étape de build ou
   un serveur en marche ne peut pas fonctionner hors de la machine : seuls ses fichiers ou sa
   réponse sont montrés.
4. Clique sur {{ui:benchmark.share.archive}}, une archive portable : ouvre `index.html`, ou pose le
   dossier sur n’importe quel hébergeur statique. Elle fonctionne sans adresse publique.
5. Sur Server, avec une adresse publique définie pour l’instance, {{ui:benchmark.share.publish}}
   crée un lien que n’importe qui peut ouvrir sans compte, avec l’expiration de ton choix.
   L’onglet des liens publics les liste : {{ui:benchmark.share.links.refresh}} réécrit une page avec
   les résultats du jour à la même adresse, et la révocation supprime la copie. Les archives déjà
   téléchargées ne peuvent pas être reprises.

{{ui:benchmark.share.option.slides}} ajoute le diaporama à côté de la page.

## Le présenter en diaporama

{{ui:benchmark.page.present}} ouvre le diaporama dans sa propre fenêtre, pour le partage d’écran ou
l’enregistrement. Il comporte une diapositive par modèle, avec sa production et un bandeau de
mesures, puis les comparaisons mises en avant et un graphique par mesure, et se termine sur un
podium. Pilote-le avec les flèches, <kbd>Espace</kbd> ou une télécommande. <kbd>F</kbd> passe en
plein écran, <kbd>C</kbd> bascule le mode épuré (sans contrôles, pour enregistrer), <kbd>G</kbd>
affiche une vue d’ensemble et <kbd>?</kbd> l’aide. Un diaporama fait avec les noms de modèles
masqués les révèle après chaque modèle ou à la fin, selon ton choix au partage.
