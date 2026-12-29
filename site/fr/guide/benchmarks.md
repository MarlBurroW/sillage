# Comparer des agents et des modèles sur le même prompt

> Lance un même prompt sur plusieurs agents, modèles et niveaux d’effort, compare mesures et productions côte à côte, relance et commente les exécutions, puis partage le résultat ou présente-le en diaporama.

- Où : **Le rail : tes espaces › Plus › Benchmarks** (adresse dans Sillage `/benchmarks`)
- Où : **Nouveau benchmark** (adresse dans Sillage `/benchmarks/new`)
- Qui : Chaque compte lance et voit ses propres benchmarks et ses propres préréglages. Les liens publics demandent une adresse publique : ils n’existent que sur Server ; le téléchargement de l’archive et le diaporama fonctionnent dans les deux éditions.
- Éditions : Desktop et Server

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

1. Choisis **Benchmarks** dans le rail (dans son menu **Plus** sauf si tu le gardes
   visible). La page liste tes benchmarks et les retrouve par nom, prompt ou variante. Clique sur
   **Nouveau benchmark**.
2. Donne-lui un **Nom** et écris le **Prompt** : la même demande
   que reçoit chaque variante. Dis quoi produire et où.
3. Ajoute si tu veux des **Fichiers de départ** : des fichiers que chaque exécution reçoit
   avec le prompt, comme pièces jointes de son premier message. Les images, comme une image de
   référence, s’affichent sous le prompt sur la page du benchmark.
4. Sous **Variantes**, ajoute une variante par configuration à comparer : le CLI, le
   modèle et l’effort. Clique sur une variante pour la régler ou la nommer. Ne fais varier qu’une
   chose à la fois pour lire le résultat.
   **Ajouter des modèles** ajoute plusieurs modèles d’un coup, et
   **Presets** charge ou enregistre une composition. Glisse les variantes pour les
   ordonner, ou trie-les par prix, effort ou CLI. Un lancement prend 12 variantes au plus, un
   benchmark en contient 24 au plus.
5. Règle **Runs par variante** (jusqu’à 5 : plusieurs exécutions révèlent la dispersion,
   le tableau affiche leur médiane), **Exécutions simultanées** et la
   **Durée maximale (min)**, au-delà de laquelle une exécution encore active est arrêtée et
   mesurée telle quelle.
6. Ajoute si tu veux un **Script de vérification**. Quand une exécution se termine, le script
   tourne dans son dossier : le code de sortie 0 veut dire réussi, tout autre code échoué. La
   réponse finale se trouve dans le fichier nommé par `SILLAGE_RESPONSE_FILE`.
7. Clique sur **Lancer le benchmark**.

Tu peux quitter le formulaire pour lire une session ou un autre benchmark : ce que tu as écrit est là
à ton retour, tant que tu ne recharges pas Sillage. Sur un ordinateur, **Repartir de zéro**
le vide.

> [!NOTE]
> Les exécutions se font sans surveillance. Un mode de permission qui demande bloque l’exécution
> jusqu’à ce que tu répondes dans sa conversation, et l’Activité l’affiche en attendant. Le
> chronomètre s’arrête pendant cette attente : elle a sa propre colonne
> (**Attente humaine**) et ne compte ni dans la durée ni dans la durée maximale.
> Certaines vérifications de sécurité demandent une personne même dans un mode qui ne demande jamais,
> comme Claude avant une suppression qu’il juge risquée : l’icône d’information de la demande donne
> la raison du CLI.
>
> Une exécution se termine quand son agent a fini. Un serveur qu’il a laissé tourner en arrière-plan
> la garde ouverte : sous Linux, Sillage arrête après une minute les serveurs inactifs d’une
> exécution Claude. Sinon l’exécution s’arrête à la durée maximale, et garde le résultat de son tour
> terminé.

**Arrêter** arrête un benchmark en cours. **Supprimer le benchmark** le supprime avec ses
exécutions, ses conversations et ses mesures ; les dossiers des exécutions restent dans les dossiers
de discussion. Une composition peut être enregistrée comme préréglage, qui garde les variantes,
leurs noms, les réglages d’exécution et les comparaisons, et si tu veux le prompt et le script de
vérification.

## Lire les résultats

Sur ordinateur, la flèche au début de la barre ramène en arrière : d’un benchmark à la liste, et de la
session d’une exécution à son benchmark.

Sur un ordinateur, la page du benchmark s’ouvre sur **Comparer** dès qu’un run est
terminé. Ses onglets :

- **Mesures** : un tableau avec, pour chaque variante, la médiane de ses
  exécutions réussies pour **Durée**, **Premier texte**, les
  jetons en entrée et en sortie, les lectures et écritures de cache, **Coût**,
  les appels d’outils, les erreurs d’outils et les caractères, ainsi que le taux de réussite de la
  vérification. Un tiret veut dire que le CLI n’a rien rapporté, pas zéro. Le coût est
  l’équivalent API selon les prix publics : sur un abonnement, ce n’est pas une facture. Trie par
  n’importe quelle mesure.
- **Graphique** : un graphique par mesure, avec toutes les variantes : des barres pour
  la médiane, des points pour les exécutions individuelles. Sur un téléphone, une mesure à la fois.
- **Historique**, qui apparaît après **Relancer** : les exécutions précédentes du même
  benchmark. **Relancer** relance le benchmark tel qu’il était, mêmes prompt, fichiers,
  script et variantes, pour voir comment une nouvelle version d’un CLI change le résultat.
- **Comparer**, dès qu’il y a deux variantes ou plus : choisis deux à quatre
  variantes et compare-les mesure par mesure face à une référence, avec le gagnant de chaque mesure.
  Les touches au-dessus des colonnes ajoutent ou retirent une variante, et le menu d’une colonne la
  prend comme référence. **Enregistrer la comparaison** garde une comparaison avec le benchmark : la
  page partagée la met en avant et le diaporama lui donne une diapositive. Un benchmark en garde 8 au
  plus.

Dans **Plus**, **Mesures en CSV** et **Tout en JSON** téléchargent
les résultats. **Ajouter une variante, pour un modèle sorti depuis** ajoute une variante à un benchmark
existant, pour un modèle sorti depuis : ses exécutions portent la date d’ajout, car elles ont pu
tourner sur une autre version du CLI. **Nouveau benchmark à partir de celui-ci** démarre un nouveau benchmark à
partir de celui-ci.

**Prompt et réglages** rappelle ce qui a été demandé et comment le benchmark s’exécute (sur un
téléphone, en haut de **Mesures**). De là, **Variantes** réordonne, renomme ou retire des variantes, et
**Réglages** change les runs par variante, les exécutions simultanées et la durée
maximale : augmenter les runs par variante en met de nouveaux en file, même sur un benchmark terminé.

## Comparer les productions

Sous **Productions**, les fichiers produits par chaque exécution, et sa réponse finale,
sont côte à côte même quand les agents choisissent des noms de fichier différents. Les pages web
s’ouvrent en direct, et les images, vidéos, sons, PDF et textes s’affichent selon leur type. Tu
choisis la disposition (**Côte à côte** ou **Une à la fois**),
ce que chaque carte montre (**Productions** ou
**Réponses**), la largeur de rendu des pages, le nombre de cartes par
ligne et leur hauteur. **Plein écran** en ouvre une en plein écran.

## Noter, commenter et relancer

- Sur la carte d’une exécution, dans **Productions**, donne-lui une note en étoiles et
  écris **Ton commentaire sur ce résultat**. Un commentaire n’exige pas de note et reste privé, sauf si tu
  l’inclus au partage.
- **Évaluer à l’aveugle** mélange les variantes, les nomme par une lettre et cache les mesures
  jusqu’à **Révéler les variantes**, pour que tes notes ne soient pas biaisées par le nom du
  modèle.
- **Faire un retour sur ce run** envoie la correction que tu donnerais à l’agent (« le bouton ne
  fait rien : corrige-le ») aux exécutions terminées que tu coches. Elle prolonge la même session.
  Son temps, ses jetons, son coût et ses outils s’ajoutent à ceux du premier essai, la vérification
  repasse, et le résultat est marqué comme ayant demandé une relance, avec ton texte, dans l’app et
  sur les pages partagées. Les notes en étoiles de ces exécutions sont effacées, car elles jugeaient
  le résultat avant la correction ; tes commentaires restent.

## Partager un benchmark

1. Ouvre **Partager** sur le benchmark.
2. Donne un **Titre de la page** à la page, une **Introduction**, et choisis ce
   que voient les lecteurs : le prompt avec ses fichiers (les images sous le prompt et sur la
   diapositive de la tâche), les réponses finales, les mesures, tes notes, tes
   commentaires, le graphique, les comparaisons mises en avant.
   **Masquer les modèles au départ** mélange les variantes derrière des lettres et ajoute un
   bouton de révélation : un jeu, pas un secret, les noms sont dans la page.
3. Vérifie ce que montrera chaque exécution. Une production devient une page vivante quand elle est
   faite de fichiers simples : HTML, CSS, scripts, images. Celle qui demande une étape de build ou
   un serveur en marche ne peut pas fonctionner hors de la machine : seuls ses fichiers ou sa
   réponse sont montrés.
4. Clique sur **Télécharger l’archive**, une archive portable : ouvre `index.html`, ou pose le
   dossier sur n’importe quel hébergeur statique. Elle fonctionne sans adresse publique.
5. Sur Server, avec une adresse publique définie pour l’instance, **Créer un lien public**
   crée un lien que n’importe qui peut ouvrir sans compte, avec l’expiration de ton choix.
   L’onglet des liens publics les liste : **Mettre à jour** réécrit une page avec
   les résultats du jour à la même adresse, et la révocation supprime la copie. Les archives déjà
   téléchargées ne peuvent pas être reprises.

**Ajouter un diaporama** ajoute le diaporama à côté de la page.

## Le présenter en diaporama

**Présenter** ouvre le diaporama dans sa propre fenêtre, pour le partage d’écran ou
l’enregistrement. Il comporte une diapositive par modèle, avec sa production et un bandeau de
mesures, puis les comparaisons mises en avant et un graphique par mesure, et se termine sur un
podium. Pilote-le avec les flèches, <kbd>Espace</kbd> ou une télécommande. <kbd>F</kbd> passe en
plein écran, <kbd>C</kbd> bascule le mode épuré (sans contrôles, pour enregistrer), <kbd>G</kbd>
affiche une vue d’ensemble et <kbd>?</kbd> l’aide. Un diaporama fait avec les noms de modèles
masqués les révèle après chaque modèle ou à la fin, selon ton choix au partage.
