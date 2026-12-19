# Exporter et partager une conversation

> Construis une copie autonome d'une conversation, vérifie qu'elle ne contient ni identifiants ni données personnelles, puis télécharge-la ou publie un lien public.

- Où : **Plus › Exporter et partager**
- Où : **Plus › Exporter et partager › Liens partagés**
- Qui : Le propriétaire de la conversation exporte et publie. Les liens publics n'existent que sur Server et demandent une adresse publique, définie par un administrateur.
- Éditions : Desktop et Server

Un export est une page HTML unique qui contient la conversation que tu as sélectionnée, avec ses styles et les images que tu as choisies. Elle fonctionne hors ligne, n'exécute aucun JavaScript et ne change pas quand la conversation continue : c'est une copie figée. Avant qu'elle ne sorte, Sillage cherche des identifiants et des informations personnelles et te laisse les masquer. Tu peux envoyer le fichier toi-même ou, sur Server, le publier à une adresse pour des personnes sans compte.

![L'aperçu final d'un export, avec le bouton qui crée un lien public](https://usesillage.dev/screenshots/sharing-light.webp)

## Préparer un export

1. Ouvre la conversation et clique sur **Exporter et partager** dans le menu **Plus** de l'en-tête (dans l'en-tête même si tu le gardes visible ; aussi dans la palette). La fenêtre s'ouvre sur **Préparer un export**, en trois étapes : **Contenu**, **Confidentialité** et **Aperçu**.
2. Dans **Contenu**, remplis **Titre** (obligatoire), puis si tu veux une **Introduction (facultative)** et un **Pseudonyme (facultatif)** pour signer tes messages (sans pseudonyme, ils sont signés « Auteur » ; le nom de ton compte n'apparaît jamais). Choisis la **Langue de la page**.
3. Choisis la plage. Décoche tout message à laisser de côté, et utilise **Commencer ici** et **Terminer ici** pour partager un passage plus court ; **Réinitialiser la plage** rétablit toute la conversation. **Retrouver un échange** ne fait que filtrer la liste : cela ne change pas ce qui est partagé.
4. Sous **Activité des outils**, choisis **Activité résumée** (le type d'action, sans commandes, chemins, entrées ni sorties), **Aucun outil** ou **Détails choisis** avec **Inclure les entrées** et **Inclure les sorties**. **Personnaliser cet appel** règle un appel isolé.
5. Les images sont facultatives : coche **Inclure cette image** sur celles que tu veux. Elles sont incluses telles quelles, et les autres pièces jointes sont exclues. Une [maquette](previews.md#voir-une-maquette-dans-le-fil) n'y laisse que son nom, car un export n'exécute aucun JavaScript.
6. Clique sur **Vérifier le contenu**.

La fenêtre compte ce qui est inclus. Il faut un titre et au moins un message ou un appel d'outil. Tu peux avoir deux exports en préparation en même temps (huit sur toute l'instance), et une préparation expire au bout d'une heure. Une page est limitée à 50 Mo.

## Vérifier les informations privées

**Les secrets et informations personnelles détectés sont masqués par défaut. Vérifie le contexte, conserve les faux positifs ou sélectionne du texte à masquer. La détection peut manquer des informations sensibles.** La vérification repère quatre sortes de texte : **Secret**, **Adresse e-mail**, **Adresse IP** et **Chemin personnel**, avec des règles locales et un scanner de secrets. La détection n'est pas exhaustive : relis ce que tu partages.

1. Sous l'onglet « Détections » (avec le nombre de trouvailles), chaque trouvaille montre son contexte. Laisse **Masquer** coché pour la cacher, ou décoche-le pour garder un faux positif ; **Voir l’original** montre l'original. Quand le même texte apparaît plusieurs fois, **Masquer toutes les occurrences identiques** ou **Conserver toutes les occurrences identiques** décide pour toutes les occurrences.
2. Pour cacher ce que l'analyse a manqué, ouvre **Relire et masquer du texte** sur un message, sélectionne le texte et clique sur **Masquer la sélection**. Ou clique sur **Masquer un mot ou une expression** pour masquer chaque occurrence exacte (sensible à la casse) d'un nom ou d'un code.
3. **Tout le texte** te laisse lire tous les champs de texte.
4. Dans l'onglet des images, ouvre chaque image et coche **J’ai vérifié les informations privées dans cette image**. La détection n'inspecte ni les pixels ni les métadonnées, et tu ne peux pas continuer tant que chaque image sélectionnée n'est pas vérifiée.
5. Clique sur **Ouvrir l’aperçu final**.

Si tu reviens en arrière et changes la sélection, Sillage revérifie le contenu et garde tes choix partout où le texte n'a pas changé.

## Prévisualiser, puis télécharger ou publier

L'étape **Aperçu** montre la page exacte que tu vas télécharger ou publier ; **Agrandir l’aperçu** l'agrandit.

- Clique sur **Télécharger le HTML** pour enregistrer le fichier HTML. Cela marche sur Desktop et sur Server.
- Sur Server avec une adresse publique, clique sur **Créer un lien public**, choisis **Expiration du lien** (**Dans 30 jours**, **Choisir une date** ou **Sans expiration**) et confirme. Copie le lien avec **Copier le lien**. Toute personne qui a le lien lit la copie sans se connecter.

Sur Desktop, la fenêtre indique de télécharger le fichier pour le partager : il n'y a pas de lien public.

> [!WARNING]
> Un lien publié sert une copie figée. Les changements ultérieurs de la conversation restent privés, et supprimer la conversation invalide ses liens, mais les copies déjà téléchargées ne peuvent pas être rappelées.

### Définir l'adresse publique

Sans adresse publique, la fenêtre affiche **Une URL publique est nécessaire pour partager un lien**. Un administrateur la définit dans une discussion de bienvenue, sur sa carte d'adresse : ouvres-en une depuis **Réglages › À propos › Ouvrir la discussion de bienvenue** et demande l'adresse à l'agent. Utilise une adresse que tes lecteurs peuvent atteindre : une adresse localhost ne compte pas. Vois l'[accès à distance](remote-access.md).

### Gérer et révoquer les liens

Ouvre l'onglet **Liens partagés** de la même fenêtre. Chaque lien de cette conversation est listé avec son statut (**Actif**, **Expiré** ou **Révoqué**), son expiration et un bouton de copie. **Révoquer le lien** rend la page indisponible aussitôt.
