# Comprendre la consommation de tokens et le coût

> Vois les tokens et le coût équivalent API de tes agents par période, CLI, modèle, projet, compte Sillage et session, et ce qu’une session a utilisé.

- Où : **Supervision › Consommation** (adresse dans Sillage `/consumption`)
- Où : **Personnaliser la barre d’état**
- Qui : Chacun voit la page de consommation, qui couvre toute l’instance. Seul un administrateur actualise la liste des prix.
- Éditions : Desktop et Server

Les agents tournent sur des abonnements ou des clés d’API, et ni les uns ni les autres ne disent grand-chose de ce qu’un travail a consommé. Sillage enregistre les tokens de chaque tour terminé et les valorise aux prix publics de l’API, pour que tu voies où part l’usage : quel agent, quel modèle, quel projet, quel compte Sillage ou quelle session.

> [!NOTE]
> Le coût est un équivalent, pas une facture. Il applique le prix public standard de chaque modèle aux tokens qu’il a traités, que tu paies par abonnement ou par clé. Sur un abonnement, rien de tout cela n’est facturé : c’est ce que le même travail coûterait par l’API.

## Ouvrir la page de consommation

Ouvre **Supervision** dans le rail (dans son menu **Plus** sauf si tu la gardes visible) et choisis l’onglet **Consommation**, ou passe par la palette de commandes. La page montre toute l’instance, pour tous les comptes : elle répond à « que consomme cette machine », et elle nomme les projets sans les ouvrir. Desktop n’a qu’un compte : elle ne montre alors que ta propre consommation.

Choisis la **Période** en haut : **7 jours**, **30 jours** (par défaut), **90 jours**, **12 mois** ou **Tout**. Le choix est gardé dans l’adresse : tu peux la mettre en favori ou la partager.

## Lire les chiffres

Quatre tuiles ouvrent la page :

- **Coût équivalent API** : le total aux prix publics.
- **Tokens traités** : tout ce qui a été traité, avec la part lue depuis le cache.
- **Tokens générés** : ce que les modèles ont écrit, face à l’entrée fraîche.
- **Sessions** : le nombre de sessions, avec le coût moyen.

Un graphique en dessous montre la période **Par jour**, ou **Par mois** quand elle dépasse environ trois mois, une couleur par CLI. Fais basculer sa **Mesure** entre **Coût** et **Tokens**. Les flèches du clavier passent d’une barre à l’autre, et les tableaux dessous reprennent les mêmes chiffres.

Si Copilot a signalé des crédits IA sur la période, choisis **Crédits IA**. Le premier chiffre, le graphique et la dernière colonne indiquent alors les crédits signalés pour les appels aux modèles et aux sous-agents. Les sessions sont aussi classées par crédits. Un tiret indique un montant inconnu et zéro un appel que Copilot déclare gratuit. Les autres chiffres couvrent toujours tous les agents. Cette vue ne modifie aucun plafond de dépense.

Sous le graphique, un tableau à la fois, choisi avec les onglets **Répartition** :

| Onglet | Lignes |
| --- | --- |
| **CLI** | Une par CLI d’agent |
| **Modèle** | Une par modèle, avec son prix par million de tokens en entrée et en sortie |
| **Projet** | Une par projet, avec un lien vers lui, plus le travail hors de tout projet |
| **Compte** | Une par compte Sillage (pas par compte d’agent), affiché seulement quand plus d’un compte a consommé sur la période |
| **Session** | Les sessions les plus coûteuses de la période, avec un lien vers leur conversation |

Chaque ligne donne **Entrée**, **Sortie**, **Lecture cache**, **Écriture cache** et le coût, avec une barre qui montre sa part de la ligne la plus coûteuse. Les chiffres incluent les modèles auxiliaires et les sous-agents que les CLI rapportent.

À savoir :

- Les lectures et écritures de cache sont facturées à leurs propres tarifs, et le prix d’aujourd’hui s’applique aux tokens passés : une correction de prix corrige aussi le passé.
- Le calcul laisse de côté les paliers de long contexte, le traitement prioritaire et les outils facturés à la requête, comme la recherche web. **Comment c’est calculé**, au bas de la page, le détaille.
- Un modèle sans prix public voit ses tokens comptés mais n’affiche pas de coût, et un avis le nomme (**Pas de prix public**).
- Les [agents ajoutés par un administrateur](added-agents.md) ne communiquent pas leurs tokens. L’onglet **CLI** nomme ceux qui ont travaillé, avec **Tokens non communiqués**, et aucun chiffre ne les compte.
- Juste après une mise à jour, les sessions passées peuvent être encore en cours de lecture, et les chiffres grossissent un moment.
- Les prix viennent de listes publiques (LiteLLM et models.dev) et d’une copie livrée avec Sillage en secours. La page indique laquelle est utilisée et la date de la dernière vérification. Un administrateur peut cliquer sur **Mettre à jour les prix**.

## Voir ce qu’une session a coûté

Survole une session dans la colonne de navigation pour ouvrir ses détails. Sur un écran tactile, garde le doigt posé sur la session et choisis **Détails**. Les détails montrent :

- ****Coût**** : le coût équivalent API aux prix publics. Survole le chiffre pour voir les tokens d’entrée, de sortie et en cache.
- ****Outils**** : le nombre d’appels d’outils, avec combien ont échoué, et ****Outils les plus utilisés**** classés en dessous.
- ****Tours**** : le nombre de tours de la session.
- La jauge de la fenêtre de contexte, l’état du worktree et la carte liée, s’il y en a une.
- Le modèle, le compte sur lequel la session tourne et la taille de son historique.

Le coût est calculé exactement comme sur la page de consommation. La liste des sessions peut aussi afficher coût, tokens, contexte et tours sur chaque ligne : choisis le préréglage **Usage** ou **Complète** dans **Réglages › Apparence**, voir [appearance-and-preferences](appearance-and-preferences.md).

## Afficher le coût dans la barre d’état

Dans une conversation, la barre d’état peut montrer le coût de la session. Clique sur **Personnaliser la barre d’état**, active **Coût équivalent API** et fais-le glisser où tu veux. **Tokens de la session** (actif par défaut) et **Tokens du dernier tour** se placent à côté. L’élément de coût se masque quand il vaut zéro. Voir [composer-and-status-line](composer-and-status-line.md).

Pour les quotas d’abonnement plutôt que le coût, voir [usage-limits](usage-limits.md).
