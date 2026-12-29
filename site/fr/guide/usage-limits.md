# Gérer les limites d’abonnement et reprendre après elles

> Vois quelle part de ton quota d’abonnement est utilisée, sache ce qui se passe quand une limite arrête un tour, et laisse Sillage reprendre la session quand la limite saute.

- Où : **Réglages › Limites d'usage** (adresse dans Sillage `/settings/limites`)
- Où : **Réglages › Notifications** (adresse dans Sillage `/settings/notifications`)
- Qui : Tout ici est personnel : les quotas suivent le compte sur lequel tourne une conversation, et le réglage de reprise automatique suit ton compte Sillage. Dépenser une remise à zéro gratuite sur la connexion propre du CLI revient aux administrateurs.
- Éditions : Desktop et Server

Les abonnements ont des limites : une fenêtre de quelques heures, une autre hebdomadaire, parfois une par modèle. Quand l’une est épuisée, le CLI arrête le tour jusqu’à la remise à zéro de la fenêtre. Sillage te montre à quel point tes comptes sont chargés avant d’en arriver là, te dit quand une session est arrêtée et quand elle pourra continuer, et peut la reprendre tout seul.

## Voir où tu en es

Les quotas s’affichent à trois endroits :

- **La barre d’état d’une conversation.** L’élément de quota montre les fenêtres d’usage que le CLI rapporte, en barre, en anneau ou en texte. Il est actif par défaut. Clique dessus pour ouvrir le panneau d’usage : chaque fenêtre avec son pourcentage et son heure de remise à zéro, le forfait, et le moment où les chiffres ont été lus. Le bouton d’actualisation les relit. Clique sur **Personnaliser la barre d’état** pour choisir les fenêtres affichées (**La plus chargée** ou **Toutes**) et leur format : **Barre**, **Anneau** ou **Texte**. Voir [composer-and-status-line](composer-and-status-line.md).
- **Le mur Activité.** Un bandeau au-dessus des sessions montre d’un coup tous les abonnements que tu peux utiliser, les connexions des CLI et tes propres comptes : voir [session-wall](session-wall.md).
- **La page de nouvelle conversation.** Sous le champ, chaque compte de l’agent montre ce qui est utilisé de chacune de ses fenêtres, avec un anneau pour la plus chargée, pour que tu démarres sur le plus libre : voir [agent-accounts](agent-accounts.md). Survole un compte pour lire ses heures de remise à zéro. Avec la seule connexion propre du CLI, elle s’affiche dès que son quota est lisible. Sur téléphone, le compte choisi et ses fenêtres s’affichent au milieu de la page ; touche-les pour voir les autres comptes et en changer.

Ce qui est rapporté dépend du CLI et du compte. Un compte sans limite de forfait, comme une clé d’API facturée à l’usage, n’affiche pas de jauge (**Pas de limite de forfait**). Copilot ne rapporte son budget qu’après son premier tour.

Sur certains comptes, une remise à zéro gratuite apparaît dans le panneau d’usage (**Réinitialisations offertes**, Codex). **Utiliser une réinitialisation** remet toutes les fenêtres à zéro d’un coup, après confirmation, et c’est irréversible. Les sessions arrêtées par la limite reprennent dans la minute si la reprise automatique est active. La remise à zéro de la connexion propre du CLI revient aux administrateurs ; celle d’un compte supplémentaire, à son propriétaire.

## Quand une limite arrête un tour

Le tour s’arrête et le fil affiche un avis **Limite d'usage atteinte**. Il dit quand la limite saute et si Sillage reprendra la session. Quand il ne la reprendra pas, il en donne la raison :

| Raison | Sens |
| --- | --- |
| **la reprise automatique est désactivée dans tes réglages** | La reprise automatique est désactivée. |
| **la limite est levée au-delà de ton seuil** | La limite saute après l’attente maximale que tu as fixée. |
| **les exécutions planifiées repartent de zéro à la suivante** | La session est une exécution planifiée. |
| **le CLI n'a pas dit quand elle serait levée** | Le CLI n’a pas donné d’heure de remise à zéro. |
| **déjà reprise une fois pour cette limite** | Elle a déjà été reprise une fois pour cette limite. |
| **la session a changé avant la levée de la limite** | Quelqu’un a écrit dans la session, l’a interrompue ou archivée avant que la limite saute. |

Tu es aussi prévenu : un message dans l’application, et sur Server une notification push (l’option **Limite d'usage atteinte** sous **Réglages › Notifications** ; le push n’existe pas sur Desktop). Quel que soit le réglage de reprise, la notification dit quand la limite saute et si la session reprend. Voir [activity-and-notifications](activity-and-notifications.md).

Tu peux aussi écrire toi-même dans la session une fois la limite levée, ou passer la conversation sur un autre compte ou un autre agent : voir [switch-agents](switch-agents.md).

## Reprendre automatiquement

La reprise automatique est désactivée par défaut : une reprise que personne n’a demandée dépense du quota dans ton dos. Quand une limite arrête une de tes sessions alors qu’elle est désactivée, l’avis dans le fil propose **Reprendre tout seul la prochaine fois** : un clic l’active avec les réglages par défaut, pour la prochaine limite.

1. Ouvre **Réglages › Limites d'usage**.
2. Active **Reprendre une fois la limite levée**.
3. Sous **Abandonner après**, règle l’attente au-delà de laquelle ne plus reprendre. La valeur par défaut est de 12 heures ; elle va de 0,25 à 168. Une limite hebdomadaire levée plusieurs jours plus tard relancerait un travail que personne ne veut plus : au-delà de cette attente, la session reste arrêtée.
4. Si tu veux, écris un **Message de reprise**. Il est envoyé à l’agent comme nouveau message quand la limite saute. Laisse-le vide pour le texte par défaut, qui demande à l’agent de reprendre exactement là où il s’est arrêté.
5. Enregistre.

Une fois la limite levée, Sillage attend environ une minute, puis envoie le message et le fil affiche **Sillage a repris la session après la levée de la limite d'usage**. Une reprise survit à un redémarrage de Sillage.

Sillage ne reprend qu’une session que la limite a arrêtée en plein tour. Il ne reprend pas une session que tu as interrompue ou dans laquelle tu as écrit depuis, et il reprend une fois par limite : si la session s’arrête de nouveau sans que personne n’ait écrit entre-temps, elle reste arrêtée. Les exécutions planifiées sont seulement signalées, puisque la suivante repart de zéro.

Le réglage est le tien : le travail repris dépense le quota du compte sur lequel tourne la session, et chacun choisit pour ses propres sessions.
