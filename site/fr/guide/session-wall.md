# Suivre plusieurs sessions côte à côte

> Regarde plusieurs sessions sur un seul mur avec les quotas de tes abonnements au-dessus, ouvre par-dessus celles qui ont besoin de toi, et garde tes vues habituelles comme des requêtes enregistrées.

- Où : **Le rail : tes espaces › Activité** (adresse dans Sillage `/wall`)
- Où : **Mur des sessions** (adresse dans Sillage `/wall`)
- Qui : Chaque compte voit ses propres sessions, et celles des projets partagés qu’il peut lire. Les vues enregistrées, le bandeau d’indicateurs et les infos des tuiles sont personnels et suivent le compte d’un appareil à l’autre.
- Éditions : Desktop et Server

Le mur de sessions est la page de l’Activité. Il affiche plusieurs conversations en tuiles, côte à
côte, chacune avec son fil en direct. Clique sur l’une d’elles et la session entière passe au premier
plan, composeur compris : tu suis des travaux parallèles et tu réponds à une permission ou à une
question sans quitter le mur.

![Le mur avec deux sessions côte à côte : l’une attend une permission, l’autre travaille](https://usesillage.dev/screenshots/wall-light.webp)

## Ouvrir le mur

Choisis **Activité** dans le rail. La page est le mur, et la colonne à côté liste
les mêmes sessions par section. Cliquer sur le titre d’une section dans la colonne remplit le mur
avec cette section ; cliquer sur une ligne ouvre sa session par-dessus le mur.

Sur téléphone, l’activité s’ouvre en liste : ce qui t’attend, avec la demande et ses réponses, puis ce
qui travaille et ce qui vient de finir. **Voir le mur de cartes**, en haut, affiche le mur à la place,
et **Voir la liste** fait revenir la liste. Le téléphone garde ton choix.

Les onglets du haut choisissent ce que le mur affiche :

- **En direct** : les sessions qui t’attendent ou qui travaillent.
- **À débloquer**, **En cours**, **Non lues** et
  **Favoris** : les listes correspondantes de la colonne.
- Tes vues enregistrées, à commencer par une vue **Récentes** fournie (les sessions
  actives dans les 30 dernières minutes).

Le mur affiche 16 tuiles au plus. Le bouton **Affichage**, au bout de la ligne des
onglets, propose sous **Colonnes** **Auto**, 2, 3 ou 4 colonnes. **Tout est calme** s’affiche quand
rien n’attend ni ne tourne.

Les sessions actives des [machines liées](remote-access.md) apparaissent sur le même mur. Repère le petit écran et le nom de l’ordinateur. Lire la tuile laisse la session en non-lu. Ouvre-la pour travailler sur cette machine. Avec le droit d’écriture, tu retrouves aussi les non-lus et les favoris du compte distant. Tu peux épingler une session distante dans une vue enregistrée.

Activité affiche les sessions sans attendre que Git vérifie chaque projet. Si tu filtres par état des worktrees, Sillage demande les états nécessaires. Pour un projet distant, la machine qui l’héberge fournit cet état.

## Garder un œil sur tes quotas

Un bandeau sous les onglets montre les quotas de tes abonnements pendant que les sessions
travaillent : une jauge par abonnement que tu peux utiliser, la connexion de chaque CLI
(**Connexion du CLI**) et tes comptes supplémentaires. Chaque jauge montre la fenêtre la plus chargée.
Survole-la pour voir toutes les fenêtres, quand chacune repart de zéro et d’où vient le chiffre ;
clique dessus pour ouvrir le panneau d’usage du compte. **Aujourd’hui** ajoute les
tokens consommés aujourd’hui sur l’instance et leur coût au prix de l’API, et mène à
**Consommation**.

Tenir ces chiffres à jour ne coûte rien. Les sessions Claude Code et Codex rapportent le quota de
leur compte en travaillant, et le mur lit de lui-même les connexions des CLI et les comptes Codex,
Grok, Copilot et Antigravity, au plus toutes les quelques minutes tant qu’il est ouvert. Un
abonnement Claude ajouté par jeton fait exception : le lire coûte un court tour de modèle sur ce
même quota, donc le mur ne le lit jamais sans qu’on le lui demande. Il affiche
**Pas encore lu** (un tiret sur un téléphone) jusqu’à ce qu’une session tourne dessus, ou
que tu cliques dessus.

**Affichage › Indicateurs** choisit ce que montre le bandeau et dans quel ordre :
**Quotas des abonnements**, **Aujourd’hui**, et la
**Mémoire** et le **Disque** de la machine, qui mènent à
**Ressources**. Les jauges prennent le format **Barre**,
**Anneau** ou **Texte**, et les quotas montrent la fenêtre
**La plus chargée** ou **Toutes**. Le bandeau montre ce qui tient sur
sa ligne : clique sur le nombre au bout (touche le bandeau sur un téléphone) pour voir le reste. Tout
éteint, le bandeau disparaît.

## Lire une tuile

Une tuile est une petite conversation : son projet avec son logo, son worktree, son CLI et son titre,
ta dernière demande, la fin de la réponse et, en bas, ce que fait la session et depuis quand. Une session qui t’attend
montre sa demande (**Attente de réponse**). Une décision qu’elle te soumet montre aussi ses réponses :
clique sur l’une d’elles, sa fenêtre s’ouvre avec cette réponse déjà choisie ; rien ne part avant
**Envoyer**. Sur un téléphone, **Répondre** l’ouvre.

Une ligne sous la tuile ajoute ce que tu veux savoir de chaque session : au départ
**Modèle**, **Compte**, **Coût** et
**Tokens**. **Affichage › Infos des cartes** choisit ce
qu’elle montre et dans quel ordre, avec entre autres **Effort**,
**Contexte utilisé**, **Tours**, **Commits et fichiers à fusionner**, **Pull request** et
**Carte du board**. Ce choix suit ton compte sur tous tes appareils. Ce qu’une session n’a
pas reste caché : le compte, par exemple, quand son CLI n’en a qu’un.

- Dans une vue enregistrée, **Épingler à cette vue** garde une tuile dans la vue même quand elle ne
  correspond plus. **Désépingler** la libère.
- **Retirer du mur jusqu’à sa prochaine activité** : la tuile part jusqu’à la prochaine activité de la session.
- Une tuile qui ne correspond plus garde sa place, marquée **Hors vue**, jusqu’à ce que tu
  l’aies lue puis que tu aies ouvert une autre session. **Ranger** efface celles qui sont
  hors de vue.

## Ouvrir une session par-dessus le mur

Clique sur une tuile, ou appuie sur son numéro, pour faire passer sa session au premier plan. C’est
la conversation entière, avec son composeur, ses boutons et son panneau latéral : autorise ou refuse
une demande, réponds à une question, écris, change de modèle.

- Pour revenir au mur, appuie sur <kbd>Échap</kbd>, clique à côté de la session, ou reviens en
  arrière dans ton navigateur. Un message en cours d’écriture reste dans le composeur.
- Une autre ligne de la colonne, ou les raccourcis vers la session précédente et la suivante,
  change la session au premier plan. Revenir en arrière ramène toujours au mur en une seule fois.
- **Ouvrir en pleine page** quitte le mur pour la page de la session.
- Sur téléphone, la session s’ouvre comme une page à part, et la flèche en haut à gauche ramène au mur.

Clavier : <kbd>1</kbd> à <kbd>9</kbd> ouvrent une session, <kbd>Échap</kbd> la referme, <kbd>Ctrl</kbd>
<kbd>J</kbd> (<kbd>Cmd</kbd> <kbd>J</kbd> sur Mac) passe à la prochaine qui t’attend, et dans une vue
enregistrée <kbd>/</kbd> va à la requête.

## Filtrer avec une requête

Dans une vue enregistrée, un champ de requête choisit les sessions que le mur affiche. Écris-la à la
main ou laisse les boutons **Filtres** l’écrire : **En cours**,
**À débloquer**, **En erreur**, **Non lues**,
**Projet**, **CLI**, **Worktree**,
**Actives depuis**, **Nombre** et **Ordre**. La requête est la
seule source de vérité, et **Syntaxe des requêtes** en liste la syntaxe :

| Jeton | Sens |
| --- | --- |
| `is:running`, `is:attention`, `is:error`, `is:idle`, `is:unread`, `is:favorite` | État de la session |
| `project:sillage` | Un projet, par son nom sans accents ni espaces |
| `cli:claude,codex` | Un ou plusieurs CLI |
| `worktree:dirty` | État du worktree (dirty, unmerged, leftovers, unpushed, merged, missing, any, none) |
| `active:30m` | Activité des 30 dernières minutes (m, h, d), une fenêtre qui glisse avec le temps |
| `limit:4` | Les quatre premières, dans l’ordre choisi |
| `sort:activity`, `sort:created`, `sort:title` | L’ordre d’arrivée des nouvelles tuiles |
| un mot seul | Cherche dans les titres |

Une virgule veut dire « ou », un tiret au début exclut. Un jeton invalide est souligné et ignoré.

## Enregistrer une vue

1. Clique sur le bouton plus au bout des onglets (**Nouvelle vue**). Depuis une section,
   la nouvelle vue part de la requête de cette section ; depuis une vue, de sa requête actuelle
   (**Nouvelle vue depuis cette requête**).
2. Donne un **Nom** à la vue et écris ou construis la requête que tu utilises
   souvent, par exemple `is:attention,running project:sillage`.
3. Clique sur **Créer la vue**.

Une vue est un onglet personnel, retrouvé sur tous tes appareils ; les sessions y entrent et en
sortent toutes seules selon qu’elles correspondent. Tu peux en avoir 30 au plus. Si tu changes la
requête d’une vue, **Enregistrer la vue** garde le changement et **Rétablir** l’abandonne.
Le menu de la vue propose **Renommer** et **Supprimer**, qui ne supprime que
la vue, pas ses sessions. Une vue enregistrée qui contient des sessions qui t’attendent est
signalée, et les vues sont accessibles par leur nom depuis la palette de commandes.
