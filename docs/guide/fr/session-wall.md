---
source: 69e2af1ff82f
title: Suivre plusieurs sessions côte à côte
nav: Mur de sessions
summary: Regarde plusieurs sessions sur un seul mur, ouvre par-dessus celles qui ont besoin de toi, et garde tes vues habituelles comme des requêtes enregistrées.
who: Chaque compte voit ses propres sessions, et celles des projets partagés qu’il peut lire. Les vues enregistrées sont personnelles et suivent le compte d’un appareil à l’autre.
editions: [desktop, server]
where: ["{{ui:tour.step.rail.title > shell.overview.heading}} | /wall", "{{ui:wall.title}} | /wall"]
keywords: [activité, mur, tuiles, parallèle, surveiller, tableau de bord, requête, filtre, vues, onglets, épingler, multitâche]
features: [activity]
related: [activity-and-notifications, conversations, projects, interface-tour, find-your-work]
---

Le mur de sessions est la page de l’Activité. Il affiche plusieurs conversations en tuiles, côte à
côte, chacune avec son fil en direct. Clique sur l’une d’elles et la session entière passe au premier
plan, composeur compris : tu suis des travaux parallèles et tu réponds à une permission ou à une
question sans quitter le mur.

![Le mur avec deux sessions côte à côte : l’une attend une permission, l’autre travaille](screenshot:wall)

## Ouvrir le mur

Choisis {{ui:shell.overview.heading}} dans le rail. La page est le mur, et la colonne à côté liste
les mêmes sessions par section. Cliquer sur le titre d’une section dans la colonne remplit le mur
avec cette section ; cliquer sur une ligne ouvre sa session par-dessus le mur. Sur téléphone, le mur
ne peut pas tenir à côté de la liste : utilise {{ui:shell.activity.wall}}, ou ouvre une ligne pour
lire la conversation.

Les onglets du haut choisissent ce que le mur affiche :

- {{ui:wall.section.live}} : les sessions qui t’attendent ou qui travaillent.
- {{ui:shell.activity.awaiting}}, {{ui:shell.activity.running}}, {{ui:shell.activity.unread}} et
  {{ui:shell.favorites.heading}} : les listes correspondantes de la colonne.
- Tes vues enregistrées, à commencer par une vue {{ui:wall.preset.recent}} fournie (les sessions
  actives dans les 30 dernières minutes).

Le mur affiche 16 tuiles au plus. Le bouton {{ui:wall.layout.label}}, au bout de la ligne des
onglets, propose {{ui:wall.layout.auto}}, 2, 3 ou 4 colonnes. {{ui:wall.empty.live}} s’affiche quand
rien n’attend ni ne tourne.

## Lire une tuile

Une tuile est une petite conversation : son projet, son worktree et son titre, ta dernière demande,
la fin de la réponse et, en bas, ce que fait la session et depuis quand. Une session qui t’attend
montre sa demande ({{ui:signal.awaiting}}) ; {{ui:wall.tile.decide}} ouvre une décision qu’elle te
soumet.

- Dans une vue enregistrée, {{ui:wall.tile.pin}} garde une tuile dans la vue même quand elle ne
  correspond plus. {{ui:wall.tile.unpin}} la libère.
- {{ui:wall.tile.dismiss}} : la tuile part jusqu’à la prochaine activité de la session.
- Une tuile qui ne correspond plus garde sa place, marquée {{ui:wall.tile.away}}, jusqu’à ce que tu
  l’aies lue puis que tu aies ouvert une autre session. {{ui:wall.bar.tidy}} efface celles qui sont
  hors de vue.

## Ouvrir une session par-dessus le mur

Clique sur une tuile, ou appuie sur son numéro, pour faire passer sa session au premier plan. C’est
la conversation entière, avec son composeur, ses boutons et son panneau latéral : autorise ou refuse
une demande, réponds à une question, écris, change de modèle.

- Pour revenir au mur, appuie sur <kbd>Échap</kbd>, clique à côté de la session, ou reviens en
  arrière dans ton navigateur. Un message en cours d’écriture reste dans le composeur.
- Une autre ligne de la colonne, ou les raccourcis vers la session précédente et la suivante,
  change la session au premier plan. Revenir en arrière ramène toujours au mur en une seule fois.
- {{ui:wall.session.page}} quitte le mur pour la page de la session.
- Sur téléphone, la session remplit l’écran, et {{ui:wall.session.back}} ramène au mur.

Clavier : <kbd>1</kbd> à <kbd>9</kbd> ouvrent une session, <kbd>Échap</kbd> la referme, et dans une
vue enregistrée <kbd>/</kbd> va à la requête.

## Filtrer avec une requête

Dans une vue enregistrée, un champ de requête choisit les sessions que le mur affiche. Écris-la à la
main ou laisse les boutons {{ui:wall.filter.label}} l’écrire : {{ui:wall.filter.running}},
{{ui:wall.filter.attention}}, {{ui:wall.filter.error}}, {{ui:wall.filter.unread}},
{{ui:wall.filter.project}}, {{ui:wall.filter.cli}}, {{ui:wall.filter.worktree}},
{{ui:wall.filter.active}}, {{ui:wall.filter.limit}} et {{ui:wall.filter.sort}}. La requête est la
seule source de vérité, et {{ui:wall.query.help}} en liste la syntaxe :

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

1. Clique sur le bouton plus au bout des onglets ({{ui:wall.views.newTitle}}). Depuis une section,
   la nouvelle vue part de la requête de cette section ; depuis une vue, de sa requête actuelle
   ({{ui:wall.views.new}}).
2. Donne un {{ui:wall.views.name}} à la vue et écris ou construis la requête que tu utilises
   souvent, par exemple `is:attention,running project:sillage`.
3. Clique sur {{ui:wall.views.create}}.

Une vue est un onglet personnel, retrouvé sur tous tes appareils ; les sessions y entrent et en
sortent toutes seules selon qu’elles correspondent. Tu peux en avoir 30 au plus. Si tu changes la
requête d’une vue, {{ui:wall.views.save}} garde le changement et {{ui:wall.views.revert}} l’abandonne.
Le menu de la vue propose {{ui:wall.views.rename}} et {{ui:wall.views.delete}}, qui ne supprime que
la vue, pas ses sessions. Une vue enregistrée qui contient des sessions qui t’attendent est
signalée, et les vues sont accessibles par leur nom depuis la palette de commandes.
