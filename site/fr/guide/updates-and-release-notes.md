# Garder Sillage à jour et lire ce qui change

> Comment Server et Desktop apprennent qu’une mise à jour existe et l’appliquent, et où lire ce qu’apporte chaque version.

- Où : **Réglages › À propos** (adresse dans Sillage `/settings/a-propos`)
- Où : **Réglages › Notes de version** (adresse dans Sillage `/settings/notes-de-version`)
- Qui : Mettre Server à jour revient aux administrateurs. Chacun lit les notes de version.
- Éditions : Desktop et Server

Sillage te dit quand une nouvelle version sort, se met à jour tout seul là où c’est possible, et montre ce qu’apporte chaque version. Les versions des CLI d’agents sont un autre sujet : voir [connect-agents](connect-agents.md).

## Voir ta version et chercher une mise à jour

Ouvre **Réglages › À propos**. Le haut de la page donne ta version, s’il en existe une plus récente, et la date de build. Les administrateurs peuvent cliquer sur **Vérifier maintenant**. Quand une version plus récente existe, la page la nomme avec le bouton qui l’apporte, un point marque **À propos** dans la liste des réglages et, pour les administrateurs, **Réglages** dans le rail. Sur Desktop, le point du rail attend que la nouvelle version soit téléchargée et prête.

Sur Server, Sillage vérifie toutes les heures. Les administrateurs reçoivent une notification par nouvelle version ; pour une installation par script ou macOS, elle a un bouton qui mène à la mise à jour.

## Mettre Server à jour

La façon de faire dépend de la manière dont Sillage a été installé. **Réglages › À propos** sait laquelle, et montre la bonne action.

- **Script ou installation macOS** : un administrateur clique sur **Mettre à jour** (le bouton « Mettre à jour vers <version> » sur un téléphone) et confirme. Sillage télécharge et passe à la nouvelle version, puis redémarre ; la page se recharge toute seule quand la nouvelle version répond. La boîte de dialogue indique combien de sessions travaillent à cet instant. Les conversations en cours sont interrompues, puis [reprennent toutes seules](#apres-un-redemarrage-ou-un-crash), et le service est indisponible quelques secondes. En cas d’échec, la page montre le journal et **Réessayer**. Relancer le script d’installation fonctionne aussi.
- **Docker** : la page affiche la commande de récupération, `docker pull ghcr.io/marlburrow/sillage:<version>` ; récupère la nouvelle image, puis recrée le conteneur.
- **Kubernetes** : le chart fait tourner la même image, donc la page affiche les consignes Docker. Mets plutôt le chart à jour, avec `helm upgrade sillage ./deploy/helm/sillage --reuse-values --set image.tag=<version>`. Les migrations s’exécutent au démarrage.
- **Autres installations** (un dépôt cloné, une disposition manuelle) : récupère la nouvelle version sur GitHub. La page le dit.

Les comptes qui ne sont pas administrateurs voient **Demande à un administrateur d'effectuer la mise à jour.**.

> [!TIP]
> Sauvegarde le dossier de données avant un grand saut, et restaure sur la même version ou une plus récente : une version plus ancienne ouvre une base migrée par une plus récente, mais peut ne pas tout y lire. Voir [storage-and-backup](storage-and-backup.md).

Sur Server géré par l’installateur, la personne qui déploie Sillage peut activer [la mise à niveau des CLI déjà installés](https://github.com/MarlBurroW/sillage/blob/main/docs/install.md#align-installed-clis-on-deployment). Sillage attend que chaque CLI soit au repos. Seuls les CLI intégrés, activés et installés de façon standard passent à une version plus récente de la même série majeure. Par exemple, OpenCode 2.6 peut passer en 2.7. OpenCode 1 reste en version 1.

## Mettre Desktop à jour

L’app cherche des mises à jour au démarrage puis toutes les quatre heures, et télécharge une nouvelle version en arrière-plan. **Réglages › À propos** montre le téléchargement, puis la version prête. Si une version plus récente sort pendant qu’une autre attend, l’app la télécharge à sa place : elle continue de vérifier toutes les quatre heures, et tout de suite quand **Réglages › À propos** affiche une version plus récente. Clique sur **Redémarrer et mettre à jour** et confirme : Sillage se ferme, installe et se rouvre. Les conversations en cours sont interrompues, et Sillage [propose de les reprendre](#apres-un-redemarrage-ou-un-crash) ; tes données restent où elles sont.

- **Windows** : la version ne s’installe que depuis ce bouton, pas à la fermeture, avec une fenêtre d’installation visible.
- **macOS** : Sillage se remplace lui-même dans le dossier Applications. Lancé depuis l’image disque ou un autre dossier, il ne peut pas, et la page le dit. Si macOS refuse, autorise Sillage dans Réglages Système, Confidentialité et sécurité, Gestion des apps.
- **Linux** : l’AppImage est remplacée sur place. Le `.deb` ne s’installe que quand tu cliques sur **Redémarrer et mettre à jour**, car il demande ton mot de passe d’administrateur.

Sur macOS et avec l’AppImage, une version téléchargée s’installe aussi quand tu quittes Sillage.

Si l’app ne peut pas se mettre à jour elle-même, la page renvoie vers la nouvelle version sur GitHub : télécharge-la et installe-la par-dessus l’actuelle. Si une version est publiée mais que son paquet n’est pas encore sur GitHub, la page le dit ; réessaie quelques minutes plus tard.

## Après un redémarrage ou un crash

Un redémarrage arrête les agents avec Sillage. La suite, pour une session coupée en plein travail, dépend de l’édition :

- **Server** la reprend tout seul, à partir d’une quinzaine de secondes après le redémarrage, quelques sessions à la fois. L’agent est prévenu de ce qui s’est passé et vérifie d’abord où en est son travail, pour ne pas relancer une commande déjà terminée. S’il attendait ta réponse, il repose sa question. Le fil affiche **Sillage a repris la session après un redémarrage**.
- **Desktop** demande d’abord, pour qu’ouvrir l’app ne dépense pas ton quota : **Activité** montre les sessions à reprendre. Choisis-les une par une, ou clique sur **Tout reprendre**. **Laisser arrêtées** les retire de la liste.

Server demande de la même façon, au lieu de reprendre, quand :

- tu as éteint **Reprise après un redémarrage** dans **Réglages › Fonctionnalités** ;
- Sillage a planté au moins deux fois en une demi-heure ;
- Sillage avait déjà repris la session après un crash, a replanté, et personne n’y a écrit entre-temps.

Dès que Sillage reçoit ta demande d’arrêt avec **Arrêter**, il ne reprend plus ce tour et ne te propose pas de le reprendre, même s’il redémarre avant que l’agent confirme l’arrêt. Tu peux toujours envoyer un nouveau message dans la même conversation.

Les exécutions planifiées, celles des benchmarks et les tâches lancées par l’API ne sont pas reprises : elles sont signalées en échec. Un message que l’agent n’avait pas encore reçu reste dans la file jusqu’à ce que tu l’envoies.

## Recharger une page ouverte

Sur Server, après une mise à jour, une page laissée ouverte fait encore tourner la version précédente. Une carte affiche **Sillage a été mis à jour** avec **Recharger** ; **Plus tard** la réduit à une ligne. Un message non envoyé survit au rechargement. Sur un téléphone ou une tablette, la page passe toute seule à la nouvelle version quand Sillage est à l’arrière-plan et que rien n’est en cours ; la carte ne s’affiche que si ce moment ne vient pas.

## Lire ce qu’apporte une version

**Réglages › Notes de version** liste les versions récentes, la plus récente d’abord. Les versions plus récentes que la tienne et celle installée s’ouvrent en entier ; les plus anciennes se replient sur leur première phrase. Quand une version plus récente existe, un avis en haut propose **Aller à la mise à jour**, qui mène à **Réglages › À propos**. **Versions plus anciennes sur GitHub** mène à GitHub. Les notes elles-mêmes sont publiées en anglais.

Après une mise à jour, la première fois que tu ouvres la nouvelle version, Sillage affiche une fenêtre **Nouveautés** avec ses temps forts, dans ta langue. Passe à la suite avec **Suivant** ou balaie l’écran sur téléphone. Quand il y a beaucoup de nouveautés, ouvre la liste depuis le numéro de page pour choisir un titre ou aller directement aux notes. Une version corrective sans temps forts n’affiche qu’une notification, **Mise à jour installée**, avec **Voir les notes**. Sur la page des notes de version, tu peux rouvrir la fenêtre avec le bouton « Revoir les nouveautés de la <version> » et la désactiver avec **Montrer les nouveautés après une mise à jour**.
