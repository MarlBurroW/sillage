# Travailler dans une conversation

> Démarre une conversation avec un agent, infléchis son travail ou pose-lui une question en aparté en cours de route, réponds à ses demandes, puis garde, renomme, archive ou supprime la conversation.

- Où : **Sessions** (adresse dans Sillage `/p/:project/c/new`)
- Où : **Discussions** (adresse dans Sillage `/discussions/new`)
- Où : **Réglages de la conversation**
- Où : **Réglages › Fichiers › Fichiers hors des projets** (adresse dans Sillage `/settings/fichiers`)
- Qui : Toute personne qui peut ouvrir le projet y démarre des conversations. Seul le propriétaire d'une conversation y écrit ; les autres membres d'un projet partagé la lisent.
- Éditions : Desktop et Server

Une conversation est une session d'un agent : Claude Code, Codex, OpenCode, Grok Build, Google Antigravity ou GitHub Copilot CLI. Sillage lance le CLI de l'agent avec ton compte et tes outils, et garde tout le fil dans un journal sur l'hôte. Tu peux fermer le navigateur, revenir plus tard ou ouvrir le fil depuis un autre appareil : les réponses et l'activité des outils sont toujours là. Le travail continue tant que l'hôte est allumé et que Sillage tourne.

Si une session que tu viens de lire termine son travail pendant que tu es ailleurs dans Sillage, la liste récupère les nouvelles réponses sans les marquer comme lues. Si tu l’ouvres pendant la mise à jour, le fil attend les nouveaux messages. Une session inchangée s’ouvre à partir de la copie gardée sur ton appareil. Cette copie reste aussi accessible hors ligne.

![Un agent qui demande une autorisation dans une conversation](https://usesillage.dev/screenshots/permission-light.webp)

## Démarrer une conversation

1. Ouvre un projet, puis clique sur **Nouvelle conversation** dans sa colonne (ou appuie sur <kbd>Ctrl</kbd> <kbd>Maj</kbd> <kbd>O</kbd>, <kbd>Cmd</kbd> <kbd>Maj</kbd> <kbd>O</kbd> sur Mac). Pour une conversation hors de tout projet, vois les [discussions personnelles](personal-discussions.md). Le logo de Sillage, en haut du rail, ouvre **Accueil** : la même page pour n'importe lequel de tes projets, choisi au-dessus du champ.
2. Au-dessus du champ, choisis l'agent, à la souris ou avec les flèches. Survole-le (sur un écran tactile, laisse le doigt dessus) pour lire sa version et quand tu l'as utilisé pour la dernière fois dans ce projet. Un agent dont le CLI manque porte une icône de téléchargement : un administrateur le choisit pour l'installer, ou pour ne plus le voir avec **Ne plus proposer**. Sur téléphone, le bouton au-dessus du champ, qui porte le nom de l'agent, ouvre la même liste.
3. Sous le champ, lis ce qui est déjà consommé de chaque compte, et choisis celui avec lequel la session démarre si tu en as plusieurs. Vois les [comptes des agents](agent-accounts.md).
4. Avec **Répertoire de travail**, le premier bouton sous le champ, choisis où l'agent travaille (voir plus bas). Il n'apparaît que si le projet est un dépôt Git.
5. Facultatif : choisis un topic à côté, ou détache la carte affichée dans le champ quand tu viens du board.
6. Règle le modèle, l'effort et les permissions depuis la pastille et les réglages du composeur, puis écris ta demande et envoie-la.

Rien n'existe tant que tu n'as pas envoyé le premier message : quitter la page ne laisse aucune conversation vide, et ton texte, l'agent, le compte et les options choisis t'attendent à ton retour. Le premier tour donne son titre à la conversation, ou le titre de la carte quand elle part d'une carte. La nouvelle conversation reprend le modèle et les permissions des valeurs par défaut du projet (**Réglages du projet › Agents**) quand il en a pour cet agent, sinon des tiennes (l'onglet **Par défaut** de la page du CLI dans **Réglages**).

### Choisir où l'agent travaille

**Répertoire de travail** propose :

- **Dossier du projet** : le dossier du projet lui-même, sur sa branche courante.
- Un worktree existant, listé par son nom. Il est marqué **Modifications non commitées** quand il contient des changements.
- **Nouveau worktree...** : saisis un **Nom de branche** (une branche existante est reprise telle quelle), éventuellement la branche de départ **Depuis**, puis clique sur **Créer**.

Partir d'une carte du board écrit dans le champ la phrase qui la confie à l'agent, que tu peux changer avant d'envoyer, et propose le worktree de la carte quand elle en a un. Sinon, la session démarre dans le dossier du projet, et **Nouveau worktree...** reprend le nom de la carte. Vois les [worktrees](worktrees.md).

### Reprendre une session lancée dans un terminal

Pour Claude Code, OpenCode (2.x), Antigravity, Copilot et les [agents ajoutés](added-agents.md) qui savent lister et rouvrir leurs sessions, une nouvelle conversation dans le dossier du projet propose **Reprendre une session** sous le champ. Cherche la session par son titre, son premier message ou sa branche, puis clique dessus pour l'adopter (sur téléphone, la liste est dans le panneau de l'agent) : Sillage ne copie rien et la conversation continue la même session. Évite de l'utiliser des deux côtés en même temps. Le bouton disparaît quand un worktree est choisi, ou quand l'agent n'a aucune session dans ce dossier.

## Envoyer, mettre en file et infléchir

Appuie sur <kbd>Entrée</kbd> pour envoyer, <kbd>Maj</kbd> <kbd>Entrée</kbd> pour un retour à la ligne. Avec le clavier à l'écran d'un téléphone ou d'une tablette, <kbd>Entrée</kbd> ajoute une ligne et c'est le bouton qui envoie ; tire le fil vers le bas ou touche à côté d'un message pour ranger le clavier. Pendant que l'agent travaille, tu peux continuer à écrire :

- **Mettre en file** : clique sur **Après le tour** ou appuie sur <kbd>Entrée</kbd>. Le message est gardé sur le serveur avec ses pièces jointes et livré à la fin du tour, même après un redémarrage. Il apparaît sous **File d’envoi**.
- **Infléchir** : clique sur **Maintenant** pour envoyer ton message pendant le tour en cours. Ta consigne apparaît tout de suite dans le fil, au-dessus de l’activité de l’agent. Quand ce bouton est disponible, tu peux aussi utiliser <kbd>⌘</kbd> <kbd>Entrée</kbd> sur Mac ou <kbd>Ctrl</kbd> <kbd>Entrée</kbd> ailleurs. Pour un message déjà en file, clique sur **Infléchir maintenant, sans attendre la fin du tour**.
- **Reprendre ou retirer** : sur un message en file, **Modifier : le reprendre dans le composeur** le remet dans le composeur, et **Retirer ce message de la file** l'enlève.
- **Interrompre** : sous le champ de saisie, clique sur **Arrêter** (le carré à gauche des boutons d’envoi), ou appuie deux fois sur <kbd>Échap</kbd> ; entre les deux, la ligne sous le champ dit ce que fera la seconde. Tu gardes ton brouillon.

Tu peux infléchir un tour avec Claude Code, Codex, OpenCode et Grok Build. GitHub Copilot CLI le permet à partir de la version 1.0.125. Les versions antérieures gardent le message en file d'attente. Avec Google Antigravity, tu peux mettre un message en file ou interrompre le tour.

Après un redémarrage, un message dont la livraison n'a pas pu être confirmée affiche **Réception non confirmée** (ou **Envoi suspendu**). Utilise **Reprendre l’envoi** ou **Renvoyer le message** pour le livrer ; le renvoyer peut faire agir l'agent deux fois sur la même demande.

Il en va de même quand le CLI ne répond plus. S'il n'a pas pris un message au bout de 5 minutes, démarrage compris, Sillage l'arrête, le signale dans le fil et garde le message dans la file ; le message suivant démarre un nouveau CLI. Un message envoyé en cours de tour sans accusé de réception sous 90 secondes reste lui aussi dans la file, et le tour continue.

Ton message s'affiche tout de suite, même pendant la création de la conversation ou le chargement de son historique. Si l'envoi prend un peu de temps, **Envoi…** apparaît sous le message. Si la création échoue, tu retrouves ton premier message et ses pièces jointes dans le composeur.

Dans une conversation existante, si le serveur est injoignable, ton message porte **Partira dès que Sillage répondra** et part tout seul si Sillage revient dans les dix minutes ; au-delà, ou s'il est refusé, il porte **Non envoyé**, avec **Renvoyer** et **Abandonner ce message**. Si tu es ailleurs à ce moment-là, une notification te prévient et ouvre la conversation. Ce que tu n'as pas encore envoyé reste dans le composeur quand tu fermes Sillage, sur cet appareil.

Appuie sur <kbd>↑</kbd> dans un composeur vide pour rappeler tes messages précédents, <kbd>↓</kbd> pour avancer. Écrire dans une conversation archivée la désarchive.

## Poser une question en aparté

Pour demander « tu en es où ? » ou « pourquoi ce choix ? » sans interrompre l'agent ni rien ajouter à sa conversation, clique sur **Poser une question en aparté** dans l'en-tête. Un petit panneau s'ouvre au-dessus du composeur : écris la question et appuie sur <kbd>Entrée</kbd>. Le CLI de l'agent répond à partir de ce que la session sait déjà, pendant un tour comme entre deux tours, et la réponse reste dans le panneau : elle n'entre jamais dans le fil, ni dans l'historique du CLI, ni dans le contexte du tour suivant. Pose tes questions de suivi dans le même panneau. Chaque relance transmet les 20 derniers échanges ayant reçu une réponse. Au-delà de 20 000 caractères, elle reprend le début et la fin de la réponse. Tu peux toujours lire et citer chaque réponse en entier. **Citer dans le message** place une question et sa réponse dans le composeur, en citation que tu complètes avant d'envoyer. Fermer le panneau efface les échanges.

- La question utilise le modèle et le quota de la session, avec tout le contexte en entrée. Codex et OpenCode comptent ses jetons dans la consommation de la conversation ; Claude Code les compte avec le tour suivant ; Grok Build ne les rapporte pas.
- Une session dont le CLI est arrêté est relancée pour répondre. Une session qui n'a encore jamais fait de tour n'a rien sur quoi répondre.
- Claude Code, Codex, OpenCode (2.x) et Grok Build répondent en aparté. OpenCode 1.x, Google Antigravity et GitHub Copilot CLI n'offrent aucun moyen de le faire hors du fil : le bouton n'apparaît pas pour eux.
- Seul le propriétaire de la conversation peut poser la question : elle consomme son quota.

## Définir un objectif Codex

Dans ta propre conversation Codex, envoie un premier message puis ouvre **Plus** et choisis **Objectif Codex**. Tu le retrouves aussi dans la palette de commandes. Il faut Codex 0.172.0 ou plus récent et l’interrupteur **Objectifs Codex**, activé au départ pour les profils développeur et technique.

1. Décris le résultat voulu et indique un budget total en tokens si tu le souhaites. **Créer en pause** enregistre l’objectif sans démarrer le travail.
2. Choisis **Démarrer**. Si tu n’as pas fixé de budget, confirme ce choix. Codex peut maintenant enchaîner des tours sans nouveau message, même si tu quittes la conversation. L’effort choisi reste le même.
3. Suis l’objectif et sa consommation dans le fil. **Mettre en pause** empêche les prochains tours autonomes. Tu peux aussi le suspendre dans [l’onglet Agents](tool-activity.md).
4. Rouvre **Objectif Codex** pour reprendre le travail, ajuster le budget à la reprise ou effacer un objectif inactif. La conversation et l’historique de consommation sont conservés.

Codex vérifie le budget **après** chaque tour. Le dernier tour peut donc le dépasser. Pour continuer, indique un total supérieur au nombre de tokens déjà utilisés ou laisse le champ vide pour retirer la limite.

## Répondre à l'agent

Quand l'agent a besoin de toi, la conversation affiche **Attente de réponse** et la même demande apparaît dans Activité. Vois [activité et notifications](activity-and-notifications.md).

- **Permission** : une carte intitulée « … demande une autorisation » montre la commande ou le chemin. Clique sur **Autoriser**, **Autoriser pour la session** ou **Refuser**. **Autoriser pour la session** n’apparaît que si le CLI sait garder cette autorisation pour le reste de la session. Quand le CLI donne une raison, la carte l’affiche sous le titre : Codex dit pourquoi il redemande à relancer une commande hors de son bac à sable, et GitHub Copilot CLI (1.0.128 ou plus récent, en mode **Assisté**) résume ce que fera une commande shell longue ou enchaînée. Pour la modification d’un fichier, Claude Code propose plutôt d’accepter toutes les modifications, ce que cette carte n’applique pas : pour ne plus être sollicité, règle **Permissions** sur **Éditions acceptées** dans **Réglages de la conversation**.
- **Question** : choisis une option ou écris ta propre réponse, puis envoie. Certaines questions ne suspendent pas le tour : tu réponds pendant que l'agent continue, et rien n'est choisi à ta place. Une réponse commencée t'attend pendant que tu regardes une autre session, tant que tu ne recharges pas Sillage. **Ne pas répondre** refuse de répondre.
- **Plan** : pour les CLI qui soumettent un plan (Claude Code et Grok Build), lis le plan, puis valide-le en choisissant la liberté laissée à l'agent (**Valider et laisser écrire** ou **Valider et demander**), ou **Continuer à planifier**.
- **Saisie d'un service** : un serveur MCP peut demander une information ; réponds ou **Refuser**.

Avec la **Vérification automatique** de Codex (voir [le composeur](composer-and-status-line.md)), son vérificateur décide à ta place. Une action qu'il refuse apparaît dans le fil avec la commande et la raison donnée. **Autoriser une fois** autorise cette action précise, une fois : Codex enregistre ton autorisation et l'agent la retente, tout de suite si le tour est fini. Ce n'est pas une demande, le tour ne l'attend pas ; une fois utilisé, le bouton laisse place à **Autorisée** ; il est désactivé quand la session est passée sur un autre fil Codex.

Chaque demande est une carte construite de la même façon : ce qui est demandé et pourquoi, la réponse principale en premier, la sortie en dernier, les explications derrière l'icône d'information. Un liseré coloré autour d'une carte veut dire que ta réponse est attendue ; il disparaît dès que tu as répondu, et ce qui a été décidé reste dans le fil, sur une ligne que tu peux ouvrir.

Sans la souris : depuis un champ de message vide, <kbd>↑</kbd> va à la demande qui attend, <kbd>1</kbd>, <kbd>2</kbd> ou <kbd>3</kbd> choisit une réponse, et <kbd>Ctrl</kbd> <kbd>J</kbd> (<kbd>⌘</kbd> <kbd>J</kbd> sur Mac) ouvre la prochaine session qui t'attend.

Seul le propriétaire d'une conversation peut décider. Les autres membres voient la demande sans le liseré, et **Seul le propriétaire de la conversation peut répondre.**.

## Joindre des fichiers, des images et des médias

Choisis **Ajouter au message › Joindre un fichier** avec le bouton **+** (le trombone dans le composeur simplifié), dépose des fichiers sur la conversation (**Déposer pour joindre au message**), ou colle des images. Un message accepte jusqu'à 5 pièces jointes de 20 Mo chacune. Un long collage (40 lignes ou 4 000 caractères) devient une pièce jointe texte ; **Remettre ce collage dans le message, en texte** le remet en texte.

Les images du fil s'ouvrent dans une visionneuse avec zoom, rotation, **Copier l’image** et **Télécharger l’original**. Les pièces jointes audio et vidéo se lisent directement dans le fil.

### Les fichiers que l'agent produit pour toi

Chaque conversation a un dossier de sorties en dehors de tout dépôt, où l'agent range ce qu'il produit pour toi et qui n'a pas sa place dans le projet : captures, rendus, exports, fichiers générés, rapports. Il vit aussi longtemps que la conversation. Une maquette HTML que l'agent y crée peut s'afficher en direct dans sa réponse : vois [les maquettes dans le fil](previews.md#voir-une-maquette-dans-le-fil).

Quand l’agent affiche une image locale dans sa réponse, tu peux comparer les versions même s’il réutilise le même nom de fichier. Ouvre l’une ou l’autre des images pour revoir cette version, même après avoir rouvert la conversation. Un lien vers le fichier ouvre toujours la version actuelle.

À la fin de chaque message de l’agent, Sillage conserve une copie des images du dossier de sorties, du dossier de travail et des worktrees liés (jusqu’à 20 Mio par image et 40 Mio au total par message). Sans copie, notamment pour les anciennes réponses et les fichiers situés ailleurs, le fil charge le fichier actuel s’il est disponible.

Un chemin de fichier cité par l'agent devient un lien : clique dessus pour ouvrir le fichier dans le panneau, où tu peux le lire, le copier, le modifier ou le télécharger. Quand le chemin porte une ligne (`src/app.ts:42`) ou une plage (`src/app.ts:42-60`), l'éditeur s'ouvre à cet endroit avec ces lignes sélectionnées. Survole un tel lien pour voir ces lignes sans ouvrir le panneau ; au téléphone, un appui affiche l'aperçu et son bouton ouvre l'éditeur. Une plage écrite seule sur sa ligne affiche ces lignes dans le fil, telles qu'à la fin du tour ; **Modifié depuis** signale que le fichier a changé depuis, et **Version actuelle** que le tour n'avait pas de capture (dossier hors Git) : les lignes viennent alors du fichier tel qu'il est maintenant. Les chemins du projet, de ses dossiers et du dossier de sorties s'ouvrent toujours. Les fichiers ailleurs sur la machine s'ouvrent aussi, sauf si un admin a désactivé **Fichiers hors des projets** dans **Réglages** › **Fichiers** ; l'agent connaît ce réglage et te le signale quand un fichier ne peut pas s'ouvrir.

En local, clique sur un lien vers un PDF ou un document Word, PowerPoint ou Excel pour afficher **Ouvrir avec**. Appuie sur Entrée pour l’ouvrir dans **Sillage (panneau latéral)** ou choisis une application. Sur macOS, l’application par défaut arrive en tête de liste et tu peux aussi choisir **Afficher dans le Finder**. Windows propose **Application par défaut** et **Afficher dans l’Explorateur**. Sous Linux, **Application par défaut** est disponible avec une session graphique et `xdg-open`. À distance, le lien ouvre directement le panneau.

Dans l’application Desktop, un lien vers un plugin Stream Deck ou une archive ZIP affiche le vrai nom du fichier. Choisis **Ouvrir avec l’application par défaut** pour le confier à l’application associée à ce format ou [retrouve le fichier sur disque](files-editor-git.md#retrouver-un-fichier-sur-ton-ordinateur). Un lien vers un exécutable comme un `.exe` montre son emplacement sans le lancer. Un lien vers un dossier ouvre ce dossier.

## Garder ses conversations en ordre

Dans la colonne d'un projet, survole une conversation et clique sur le bouton `…` (**Actions de la conversation**), ou fais un clic droit. Sur un écran tactile, garde le doigt posé dessus :

- **Renommer**, ou double-clique sur le titre. Un nom que tu as choisi n'est jamais remplacé par la suggestion de l'agent.
- **Mettre en favori**, pour la retrouver sous **Favoris** dans Activité.
- **Copier la référence** : copie une référence `session:` à coller dans un message ou une carte. Elle reste valable après un renommage ou un archivage.
- **Déplacer vers**, pour la classer dans un topic. Vois les [topics](topics.md).
- **Archiver** : la conversation quitte la liste et passe sous le pli « Archivées » au bas de la colonne. Archiver supprime aussi ses points de retour en arrière.
- **Supprimer** : supprime la conversation après confirmation. Pour une discussion personnelle, son dossier et ta mémoire personnelle sont conservés.

Seul le propriétaire peut renommer, archiver ou supprimer. Les autres membres d'un projet partagé ouvrent la conversation en lecture seule (**Conversation en lecture seule**).

Un administrateur peut aussi faire archiver les conversations inactives selon un horaire, dans **Réglages › Archivage** : une conversation n'est classée qu'une fois lue jusqu'au bout par son propriétaire, et jamais tant qu'elle tourne, attend une réponse ou porte encore du travail en arrière-plan. Vois [stockage et sauvegarde](storage-and-backup.md#archiver-des-conversations).

## Ce que propose l'en-tête

La barre en haut d'une conversation nomme son projet, sa branche et sa carte ; un clic sur l'un d'eux l'ouvre. Quand la session travaille dans un worktree, elle porte aussi **Lancer une revue guidée**, **Changements** avec leur nombre, la pull request et, une fois la branche fusionnée, **Nettoyer**. Sur un écran large, l'état du worktree est écrit à côté de la branche : vois [les worktrees](worktrees.md). Elle garde visibles **Rechercher dans la conversation**, **Poser une question en aparté** (vois [plus haut](#poser-une-question-en-aparte)), le lien vers une carte, le lanceur d'actions et le bouton du mode concentration. Une discussion personnelle propose **Créer un projet** à la place des boutons du projet. Son menu **Plus** contient **Détails de la session**, **Consommation du compte**, les consignes, **Compacter le contexte** pour les CLI qui le gèrent (seulement entre deux tours), **Exporter et partager** pour le propriétaire (vois [exporter et partager](export-and-share.md)), **Continuer dans un autre CLI...** et **Déplacer vers un autre projet** (vois [changer d'agent](switch-agents.md)). C'est toi qui choisis les boutons qui restent visibles : vois [l'interface](interface-tour.md#choisir-ce-qui-reste-visible). Le bouton du panneau ouvre le panneau latéral à côté du fil.

> [!NOTE]
> Un réglage modifié pendant un tour et qui exige un redémarrage s'applique à la fin du tour ; la ligne **Réglage en attente** l'indique.
