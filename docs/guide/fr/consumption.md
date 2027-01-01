---
source: 84ec38592e13
title: Comprendre la consommation de tokens et le coût
nav: Consommation
summary: Vois les tokens et le coût équivalent API de tes agents par période, CLI, modèle, projet, compte Sillage et session, et ce qu’une session a utilisé.
who: Chacun voit la page de consommation, qui couvre toute l’instance. Seul un administrateur actualise la liste des prix.
editions: [desktop, server]
where: ["{{ui:supervision.title > consumption.title}} | /consumption", "{{ui:statusBar.configure}}"]
keywords: [dépensé, dépenses, tokens, coût, prix, dépense, usage, cache, dollars, budget, prix api, cher, survol, détails, entrée, sortie]
features: [consumption, session-details]
related: [usage-limits, agent-accounts, composer-and-status-line, find-your-work, appearance-and-preferences]
---

Les agents tournent sur des abonnements ou des clés d’API, et ni les uns ni les autres ne disent grand-chose de ce qu’un travail a consommé. Sillage enregistre les tokens de chaque tour terminé et les valorise aux prix publics de l’API, pour que tu voies où part l’usage : quel agent, quel modèle, quel projet, quel compte Sillage ou quelle session.

> [!NOTE]
> Le coût est un équivalent, pas une facture. Il applique le prix public standard de chaque modèle aux tokens qu’il a traités, que tu paies par abonnement ou par clé. Sur un abonnement, rien de tout cela n’est facturé : c’est ce que le même travail coûterait par l’API.

## Ouvrir la page de consommation

Ouvre {{ui:supervision.title}} dans le rail (dans son menu {{ui:toolbar.more}} sauf si tu la gardes visible) et choisis l’onglet {{ui:consumption.title}}, ou passe par la palette de commandes. La page montre toute l’instance, pour tous les comptes : elle répond à « que consomme cette machine », et elle nomme les projets sans les ouvrir. Desktop n’a qu’un compte : elle ne montre alors que ta propre consommation.

Choisis la {{ui:consumption.period.label}} en haut : {{ui:consumption.period.7d}}, {{ui:consumption.period.30d}} (par défaut), {{ui:consumption.period.90d}}, {{ui:consumption.period.12m}} ou {{ui:consumption.period.all}}. Le choix est gardé dans l’adresse : tu peux la mettre en favori ou la partager.

## Lire les chiffres

Quatre tuiles ouvrent la page :

- {{ui:consumption.tile.cost}} : le total aux prix publics.
- {{ui:consumption.tile.tokens}} : tout ce qui a été traité, avec la part lue depuis le cache.
- {{ui:consumption.tile.output}} : ce que les modèles ont écrit, face à l’entrée fraîche.
- {{ui:consumption.tile.sessions}} : le nombre de sessions, avec le coût moyen.

Un graphique en dessous montre la période {{ui:consumption.chart.byDay}}, ou {{ui:consumption.chart.byMonth}} quand elle dépasse environ trois mois, une couleur par CLI. Fais basculer sa {{ui:consumption.metric.label}} entre {{ui:consumption.metric.cost}} et {{ui:consumption.metric.tokens}}. Les flèches du clavier passent d’une barre à l’autre, et les tableaux dessous reprennent les mêmes chiffres.

Si Copilot a signalé des crédits IA sur la période, choisis {{ui:consumption.metric.credits}}. Le premier chiffre, le graphique et la dernière colonne indiquent alors les crédits signalés pour les appels aux modèles et aux sous-agents. Les sessions sont aussi classées par crédits. Un tiret indique un montant inconnu et zéro un appel que Copilot déclare gratuit. Les autres chiffres couvrent toujours tous les agents. Cette vue ne modifie aucun plafond de dépense.

Sous le graphique, un tableau à la fois, choisi avec les onglets {{ui:consumption.by.label}} :

| Onglet | Lignes |
| --- | --- |
| {{ui:consumption.by.agents}} | Une par CLI d’agent |
| {{ui:consumption.by.models}} | Une par modèle, avec son prix par million de tokens en entrée et en sortie |
| {{ui:consumption.by.projects}} | Une par projet, avec un lien vers lui, plus le travail hors de tout projet |
| {{ui:consumption.by.accounts}} | Une par compte Sillage (pas par compte d’agent), affiché seulement quand plus d’un compte a consommé sur la période |
| {{ui:consumption.by.conversations}} | Les sessions les plus coûteuses de la période, avec un lien vers leur conversation |

Chaque ligne donne {{ui:consumption.col.input}}, {{ui:consumption.col.output}}, {{ui:consumption.col.cacheRead}}, {{ui:consumption.col.cacheWrite}} et le coût, avec une barre qui montre sa part de la ligne la plus coûteuse. Les chiffres incluent les modèles auxiliaires et les sous-agents que les CLI rapportent.

À savoir :

- Les lectures et écritures de cache sont facturées à leurs propres tarifs, et le prix d’aujourd’hui s’applique aux tokens passés : une correction de prix corrige aussi le passé.
- Le calcul laisse de côté les paliers de long contexte, le traitement prioritaire et les outils facturés à la requête, comme la recherche web. {{ui:consumption.method.title}}, au bas de la page, le détaille.
- Un modèle sans prix public voit ses tokens comptés mais n’affiche pas de coût, et un avis le nomme ({{ui:consumption.model.unpriced}}).
- Les [agents ajoutés par un administrateur](added-agents.md) ne communiquent pas leurs tokens. L’onglet {{ui:consumption.by.agents}} nomme ceux qui ont travaillé, avec {{ui:acp.consumption.notReported}}, et aucun chiffre ne les compte.
- Juste après une mise à jour, les sessions passées peuvent être encore en cours de lecture, et les chiffres grossissent un moment.
- Les prix viennent de listes publiques (LiteLLM et models.dev) et d’une copie livrée avec Sillage en secours. La page indique laquelle est utilisée et la date de la dernière vérification. Un administrateur peut cliquer sur {{ui:consumption.prices.refresh}}.

## Voir ce qu’une session a coûté

Survole une session dans la colonne de navigation pour ouvrir ses détails. Sur un écran tactile, garde le doigt posé sur la session et choisis {{ui:shell.conversation.details}}. Les détails montrent :

- **{{ui:shell.preview.cost}}** : le coût équivalent API aux prix publics. Survole le chiffre pour voir les tokens d’entrée, de sortie et en cache.
- **{{ui:shell.preview.tools}}** : le nombre d’appels d’outils, avec combien ont échoué, et **{{ui:shell.preview.toolsUsed}}** classés en dessous.
- **{{ui:shell.preview.turns}}** : le nombre de tours de la session.
- La jauge de la fenêtre de contexte, l’état du worktree et la carte liée, s’il y en a une.
- Le modèle, le compte sur lequel la session tourne et la taille de son historique.

Le coût est calculé exactement comme sur la page de consommation. La liste des sessions peut aussi afficher coût, tokens, contexte et tours sur chaque ligne : choisis le préréglage {{ui:sessionRows.usage}} ou {{ui:sessionRows.complete}} dans {{ui:settings.title > settings.section.appearance}}, voir [appearance-and-preferences](appearance-and-preferences.md).

## Afficher le coût dans la barre d’état

Dans une conversation, la barre d’état peut montrer le coût de la session. Clique sur {{ui:statusBar.configure}}, active {{ui:statusBar.item.cost.name}} et fais-le glisser où tu veux. {{ui:statusBar.item.tokens.name}} (actif par défaut) et {{ui:statusBar.item.lastTurn.name}} se placent à côté. L’élément de coût se masque quand il vaut zéro. Voir [composer-and-status-line](composer-and-status-line.md).

Pour les quotas d’abonnement plutôt que le coût, voir [usage-limits](usage-limits.md).
