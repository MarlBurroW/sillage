# Garder la base légère et sauvegarder ton espace de travail

> Lis le poids de la base de données, allège ou supprime les conversations archivées, archive automatiquement les inactives, et sauvegarde et restaure tout l’espace de travail.

- Où : **Réglages › Stockage** (adresse dans Sillage `/settings/stockage`)
- Où : **Réglages › Archivage** (adresse dans Sillage `/settings/archivage`)
- Qui : Stockage, archivage et sauvegardes, un administrateur (sur Desktop, le compte unique en est un). Chacun archive à la main ses propres conversations.
- Éditions : Desktop et Server

Sillage garde toutes les conversations dans une seule base SQLite, qui grossit avec l’usage : les longues sorties d’outils et les données brutes des CLI pèsent le plus. Deux réglages la tiennent en bride : **Stockage**, qui montre ce qui remplit la base et propose des moyens de l’alléger, et **Archivage**, qui range les conversations que personne n’utilise. La sauvegarde est à part : tu copies les fichiers toi-même.

Ces deux pages de réglages valent pour toute l’instance : seuls les administrateurs les voient. Sur Desktop, le compte unique est administrateur.

## Voir la place utilisée

Ouvre **Réglages › Stockage**.

- **Base** montre la taille du fichier de la base, à côté de l’espace libre du disque qui la contient et du poids des **Archives** une fois mesuré. Un signe d’alerte s’ajoute à l’espace libre quand il tombe sous la marge que Sillage garde.
- Clique sur **Mesurer le contenu** pour voir ce qui remplit la base : **Images**, **Données brutes des CLI**, **Résultats d'outils** et **Messages**. Survole un libellé pour savoir ce qu’il contient. La mesure peut prendre un moment sur une grosse base.
- **Sessions les plus lourdes** liste les cinq sessions les plus lourdes, chacune avec un lien vers la conversation.

## Alléger la base

La page tient une ligne par action, avec la place qu’elle libérerait.

- ****Images hors de la base**.** Automatique. Chaque image devient un fichier, gardé une seule fois même si plusieurs sessions l’affichent, et les fils ne changent pas d’aspect. L’opération attend quand le disque manque de place et reprend dès qu’il en reste assez.
- ****Alléger les archives**.** Choisis un délai : **Jamais**, **Dès l'archivage**, ou après 30 ou 90 jours. Les sessions archivées gardent leurs messages et le début de chaque résultat d’outil ; les résultats complets et les données brutes du CLI sont retirés. Les diffs exacts et les forks de ces sessions sont perdus. La ligne dit combien de sessions le prochain passage de nuit touchera ; **Appliquer maintenant** le fait tout de suite, après t’avoir demandé. Désactivé par défaut.
- ****Supprimer les archives**.** Choisis **Jamais**, ou après 90 jours, 180 jours ou un an. Les sessions archivées sont effacées définitivement. Quand certaines ont déjà cet âge, Sillage te dit combien et demande avant d’activer la règle. Les cartes, les worktrees et les fichiers des projets sont conservés. Désactivé par défaut.
- ****Compacter la base**.** SQLite garde l’espace libéré à l’intérieur de son fichier. Compacter une fois réduit le fichier et passe la base en mode automatique : ensuite, l’espace libéré retourne au disque chaque nuit (les nouvelles installations démarrent dans ce mode). Dans la fenêtre, choisis où Sillage écrit une copie temporaire de la base, qui demande la place de la copie, et quand lancer l’opération : **Au calme** ou **Maintenant**. Sillage redémarre, copie la base et ne remplace l’original qu’une fois la copie vérifiée. Là où Sillage ne peut pas redémarrer tout seul, comme sur Desktop, le compactage se fait plutôt au prochain lancement. Garde quand même une sauvegarde si tu choisis un emplacement marqué **mémoire** : un arrêt de la machine pendant la copie en aurait besoin.

Sous **Alertes**, choisis quand les administrateurs sont prévenus, une fois par jour au plus : quand la base dépasse une taille, et quand le disque approche de la saturation.

## Archiver des conversations

Les conversations archivées quittent les listes principales et gardent leurs liens. Chacun peut archiver une conversation à la main avec **Archiver** dans son menu de la navigation, et **Désarchiver** la ramène. Écrire dans une conversation archivée la ramène aussi.

Sillage peut aussi archiver les conversations inactives pour toute l’instance. Ouvre **Réglages › Archivage** :

1. **Ranger les conversations inactives** active ou désactive l’archivage automatique (l’archivage à la main fonctionne dans les deux cas). **Après** règle le nombre de jours d’inactivité à attendre : 14 par défaut.
2. Choisis **Heure de passage** : un préréglage (**Toutes les heures**, **Au petit matin**, **À midi**, **Le lundi matin**) ou une expression cron. Par défaut, tous les jours à 04 h 45. Le prochain passage s’affiche dessous, à l’heure de ton appareil. Enregistre tes changements.
3. **Ranger maintenant** lance un passage tout de suite, avec les mêmes règles.

Une conversation n’est rangée qu’une fois lue jusqu’au bout par son propriétaire, et jamais tant qu’elle est en cours, en attente d’une réponse ou chargée de travail en arrière-plan. Les favorites sont archivées comme les autres conversations et restent listées parmi les favorites dans **Activité**.

## Sauvegarder et restaurer

Les sauvegardes sont à ta charge. Tout vit dans le dossier de données : `~/.local/share/sillage` pour les installations par script et macOS, le volume de données pour Docker et Helm (monté sur `/home/node/.local/share/sillage` dans le conteneur). L’application Desktop garde le sien, dans le dossier `data` de `~/Library/Application Support/Sillage` sur macOS, `%LOCALAPPDATA%\Sillage` sur Windows et `~/.config/Sillage` sur Linux.

Sauvegarde ensemble la base (`sillage.db`), la clé de chiffrement des secrets et des identifiants git (`secret.key` : sans elle, les secrets sont illisibles même avec la base), les clés de push (`vapid.json`), les dossiers auxquels la base renvoie (pièces jointes, médias de conversation, mémoire, bibliothèque de skills et worktrees) et les connexions des comptes Codex, Grok, Antigravity et Copilot supplémentaires.

> [!WARNING]
> Ne copie pas `sillage.db` pendant que le serveur y écrit : la copie peut être corrompue. Arrête d’abord Sillage, ou fais une copie à chaud avec SQLite.

Pour restaurer, arrête Sillage, remets les fichiers en place (supprime les éventuels `sillage.db-wal` et `sillage.db-shm` à côté de la base restaurée), puis démarre-le. Restaure sur la version qui a fait la sauvegarde ou une plus récente : une version plus ancienne signale la base comme migrée par une version plus récente.

Les chemins exacts, la commande de copie à chaud et les étapes de restauration sont dans le [guide d’installation](https://github.com/MarlBurroW/sillage/blob/main/docs/install.md#back-up-and-restore).
