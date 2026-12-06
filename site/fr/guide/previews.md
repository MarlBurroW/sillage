# Prévisualiser ce qu’un agent construit

> Ouvre le serveur de dev d’un agent dans le panneau avec rechargement à chaud, désigne un élément de la page pour l’envoyer à l’agent, et sur Server donne un lien de démo à des personnes sans compte.

- Où : **Le panneau › Aperçu**
- Où : **Réglages › Aperçus** (adresse dans Sillage `/settings/apercus`)
- Qui : Chacun voit et ouvre les serveurs de dev des projets qu’il peut ouvrir. Les liens de démo sont propres à chaque compte. Le domaine des aperçus est fixé par un administrateur.
- Éditions : Desktop et Server

Quand un agent démarre un serveur de dev (Vite, Next, Django et autres), tu peux regarder l’application qui tourne sans quitter la conversation. L’onglet **Aperçu** du panneau l’affiche en direct, le recharge quand le code change, et te laisse désigner un élément pour le décrire à l’agent.

Le fonctionnement dépend de l’édition :

| | Desktop | Server, domaine défini | Server, sans domaine |
| --- | --- | --- | --- |
| Onglet **Aperçu** | Marche tout de suite, sur l’adresse de bouclage | Marche | Explique que les aperçus ne sont pas configurés |
| Sélection d’un élément | Non | Oui | Non |
| Liens de démo | Non | Oui | Non |

## Regarder l’application qui tourne

Quand l’agent présente son serveur de dev, le fil reçoit en bas une carte avec le titre donné par l’agent et l’adresse de l’application. Sur la carte :

- Clique sur l’adresse pour ouvrir l’application dans un onglet du navigateur (tu es connecté au passage).
- Clique sur **Ouvrir l'aperçu** pour l’afficher dans l’onglet **Aperçu**.
- Copie l’adresse (**Copier l'adresse**), crée un lien de démo (**Lien de démo**, Server) ou arrête le serveur (**Arrêter le serveur**).

L’agent peut viser une page, comme `/settings/profile` : la carte, l’onglet et l’adresse y mènent. Les serveurs que l’agent n’a pas présentés n’ont pas de carte, car les agents en lancent beaucoup qui ne te sont pas destinés (tests, jeux de données, API) ; ils restent dans la liste de l’onglet. Quand un serveur présenté s’arrête, sa carte devient une ligne qui le dit, que tu peux fermer.

L’onglet **Aperçu** apparaît dans le panneau tant qu’un serveur de dev du projet écoute (toujours, sur Desktop). Sa barre d’outils offre :

- la liste des ports : les serveurs de ce projet, ceux de la conversation en cours d’abord ;
- **Recharger** ;
- **Ouvrir dans un nouvel onglet** et **Copier l'adresse** ;
- **Choisir un élément pour le message** et **Lien de démo**, sur Server ;
- **Arrêter le serveur** : l’onglet passe alors au serveur suivant, ce qui permet de vider les démos oubliées l’une après l’autre.

L’application reçoit des requêtes adressées à `localhost` : Vite, Next ou Django n’ont besoin d’aucun réglage d’hôtes autorisés, et le rechargement à chaud passe. Sur Server, les aperçus se chargent par un hôte à eux, jamais l’adresse de Sillage, si bien que le code de l’application ne peut pas agir avec ta session Sillage. Les applications qui refusent d’être affichées dans un cadre (Django, Rails, Sillage lui-même) s’affichent quand même dans l’onglet : Sillage s’ajoute aux sites que leur politique accepte, et les liens de démo gardent la politique de l’application telle quelle. Desktop charge le port directement : une telle application y reste blanche, ouvre-la dans un onglet. Seuls les ports visibles dans les [services](services-and-resources.md) peuvent être prévisualisés.

Sur Desktop hors Linux, Sillage ne peut pas lister les ports en écoute : saisis le port dans **Port** et clique sur **Ouvrir**.

### Arrêter un serveur

**Arrêter le serveur** arrête le serveur de dev comme le ferait **Services** : une app permanente (`sillage-app-*`) par systemd, une commande d’arrière-plan de Claude Code par Claude Code lui-même, tout le reste par SIGTERM. Une app permanente activée au démarrage revient après un redémarrage tant que tu ne la désactives pas avec `systemctl --user disable`. Il te faut les mêmes droits que sur la page Services : toute personne qui peut ouvrir le projet arrête ses serveurs.

## Désigner un élément et le dire à l’agent

1. Dans l’onglet **Aperçu**, clique sur **Choisir un élément pour le message**. Le bouton apparaît une fois la page chargée.
2. Clique sur l’élément dans la page. **Arrêter la sélection** ou <kbd>Échap</kbd> annule.
3. Sillage écrit dans ton message le sélecteur de l’élément, son texte, sa taille et sa position, et son HTML. Ajoute ce que tu veux changer et envoie.

La sélection passe par un petit script que Sillage ajoute aux pages des aperçus ouverts depuis Sillage, jamais aux liens de démo.

## Donner un lien de démo à quelqu’un sans compte

Server seulement, une fois un domaine d’aperçu défini.

1. Clique sur **Lien de démo** sur la carte ou dans la barre d’outils de l’onglet.
2. Choisis **Valable** : 1 heure, 1 jour, 1 semaine ou 30 jours.
3. Clique sur **Créer un lien**, puis sur **Copier le lien** et envoie le lien.

Toute personne qui a le lien voit l’application telle quelle, avec ses données, sans se connecter. Le lien ne sert l’application que tant que son serveur de dev tourne pour toi, demande aux moteurs de recherche de ne pas l’indexer, et expire à sa date. **Révoquer** y met fin plus tôt. **Liens actifs** et **Liens terminés** (gardés une semaine) listent tes liens ; chaque compte voit et révoque les siens.

> [!WARNING]
> Un lien de démo expose l’application et les données qu’elle contient à qui l’a. Révoque-le quand la démo est finie.

## Configurer les aperçus sur Server

Les aperçus ont besoin d’un domaine à eux, car une application servie sous l’adresse de Sillage pourrait appeler l’API de Sillage avec ta session. Chaque aperçu reçoit un hôte comme `pv-3f9a1c2b7d4e.preview.example.com`.

Un administrateur le configure une fois :

1. Crée un enregistrement DNS générique `*.<domaine d’aperçu>` qui pointe vers le serveur.
2. Obtiens un certificat TLS générique pour le même nom (Let’s Encrypt en délivre avec un défi DNS).
3. Ajoute une règle de reverse proxy qui envoie les hôtes `pv-*` vers le port d’aperçu de Sillage : le port principal plus un (7318 par défaut), ou `SILLAGE_PREVIEW_PORT`. Garde l’en-tête `Host` d’origine et envoie `X-Forwarded-Proto` ; les WebSockets doivent passer pour le rechargement à chaud.
4. Ouvre **Réglages › Aperçus** (administrateurs seulement, sur Server), saisis le **Domaine** et enregistre. Sillage le vérifie alors, puis de nouveau à chaque ouverture de la page ou quand tu cliques sur **Vérifier à nouveau** : il demande un hôte d’aperçu par ton adresse publique et nomme le maillon qui échoue : nom introuvable, certificat refusé, injoignable, le proxy ne joint pas Sillage, non routé vers Sillage, ou écouteur arrêté.

Laisse le domaine vide pour couper les aperçus. Tant qu’il n’est pas défini, les membres voient un message indiquant qu’un administrateur doit le définir, et les administrateurs reçoivent un lien vers les réglages. Des exemples pour Caddy, nginx, Docker Compose et Kubernetes se trouvent dans le [guide d’installation](https://github.com/MarlBurroW/sillage/blob/main/docs/previews.md).

> [!NOTE]
> La vérification part du serveur lui-même. Un serveur qui ne joint pas sa propre adresse publique peut signaler un échec alors que les navigateurs y arrivent : ouvre un aperçu pour confirmer.
