---
source: 686918776b4b
title: Exporter et partager une conversation
nav: Exporter et partager
summary: Construis une copie autonome d'une conversation, vérifie qu'elle ne contient ni identifiants ni données personnelles, puis télécharge-la ou publie un lien public.
who: Le propriétaire de la conversation exporte et publie. Les liens publics n'existent que sur Server et demandent une adresse publique, définie par un administrateur.
editions: [desktop, server]
where: ["{{ui:toolbar.more > export.title}}", "{{ui:toolbar.more > export.title > export.tab.links}}"]
keywords: [partager, exporter, html, télécharger, hors ligne, masquer, confidentialité, secrets, lien public, publier, révoquer, pseudonyme]
features: [conversation-export, export-review, public-links]
related: [conversations, secrets-and-git, remote-access, find-your-work]
---

Un export est une page HTML unique qui contient la conversation que tu as sélectionnée, avec ses styles et les images que tu as choisies. Elle fonctionne hors ligne, n'exécute aucun JavaScript et ne change pas quand la conversation continue : c'est une copie figée. Avant qu'elle ne sorte, Sillage cherche des identifiants et des informations personnelles et te laisse les masquer. Tu peux envoyer le fichier toi-même ou, sur Server, le publier à une adresse pour des personnes sans compte.

![L'aperçu final d'un export, avec le bouton qui crée un lien public](screenshot:sharing)

## Préparer un export

1. Ouvre la conversation et clique sur {{ui:export.title}} dans le menu {{ui:toolbar.more}} de l'en-tête (dans l'en-tête même si tu le gardes visible ; aussi dans la palette). La fenêtre s'ouvre sur {{ui:export.tab.prepare}}, en trois étapes : {{ui:export.step.content}}, {{ui:export.step.privacy}} et {{ui:export.step.preview}}.
2. Dans {{ui:export.step.content}}, remplis {{ui:export.document.title}} (obligatoire), puis si tu veux une {{ui:export.document.introduction}} et un {{ui:export.document.author}} pour signer tes messages (sans pseudonyme, ils sont signés « Auteur » ; le nom de ton compte n'apparaît jamais). Choisis la {{ui:export.document.language}}.
3. Choisis la plage. Décoche tout message à laisser de côté, et utilise {{ui:export.range.beginHere}} et {{ui:export.range.endHere}} pour partager un passage plus court ; {{ui:export.range.reset}} rétablit toute la conversation. {{ui:export.search}} ne fait que filtrer la liste : cela ne change pas ce qui est partagé.
4. Sous {{ui:export.tools}}, choisis {{ui:export.tools.summary}} (le type d'action, sans commandes, chemins, entrées ni sorties), {{ui:export.tools.hidden}} ou {{ui:export.tools.details}} avec {{ui:export.tools.input}} et {{ui:export.tools.output}}. {{ui:export.tools.override}} règle un appel isolé.
5. Les images sont facultatives : coche {{ui:export.images.select}} sur celles que tu veux. Elles sont incluses telles quelles, et les autres pièces jointes sont exclues. Une [maquette](previews.md#voir-une-maquette-dans-le-fil) n'y laisse que son nom, car un export n'exécute aucun JavaScript.
6. Clique sur {{ui:export.analyze}}.

La fenêtre compte ce qui est inclus. Il faut un titre et au moins un message ou un appel d'outil. Tu peux avoir deux exports en préparation en même temps (huit sur toute l'instance), et une préparation expire au bout d'une heure. Une page est limitée à 50 Mo.

## Vérifier les informations privées

{{ui:export.privacy.hint}} La vérification repère quatre sortes de texte : {{ui:export.kind.secret}}, {{ui:export.kind.email}}, {{ui:export.kind.ip}} et {{ui:export.kind.path}}, avec des règles locales et un scanner de secrets. La détection n'est pas exhaustive : relis ce que tu partages.

1. Sous l'onglet « Détections » (avec le nombre de trouvailles), chaque trouvaille montre son contexte. Laisse {{ui:export.privacy.mask}} coché pour la cacher, ou décoche-le pour garder un faux positif ; {{ui:export.privacy.reveal}} montre l'original. Quand le même texte apparaît plusieurs fois, {{ui:export.privacy.maskAll}} ou {{ui:export.privacy.keepAll}} décide pour toutes les occurrences.
2. Pour cacher ce que l'analyse a manqué, ouvre {{ui:export.privacy.showText}} sur un message, sélectionne le texte et clique sur {{ui:export.privacy.add}}. Ou clique sur {{ui:export.privacy.addPhrase}} pour masquer chaque occurrence exacte (sensible à la casse) d'un nom ou d'un code.
3. {{ui:export.privacy.textTab}} te laisse lire tous les champs de texte.
4. Dans l'onglet des images, ouvre chaque image et coche {{ui:export.images.reviewed}}. La détection n'inspecte ni les pixels ni les métadonnées, et tu ne peux pas continuer tant que chaque image sélectionnée n'est pas vérifiée.
5. Clique sur {{ui:export.preview.create}}.

Si tu reviens en arrière et changes la sélection, Sillage revérifie le contenu et garde tes choix partout où le texte n'a pas changé.

## Prévisualiser, puis télécharger ou publier

L'étape {{ui:export.step.preview}} montre la page exacte que tu vas télécharger ou publier ; {{ui:export.preview.expand}} l'agrandit.

- Clique sur {{ui:export.download}} pour enregistrer le fichier HTML. Cela marche sur Desktop et sur Server.
- Sur Server avec une adresse publique, clique sur {{ui:export.publish}}, choisis {{ui:export.expiry}} ({{ui:export.expiry.30}}, {{ui:export.expiry.custom}} ou {{ui:export.expiry.never}}) et confirme. Copie le lien avec {{ui:export.copy}}. Toute personne qui a le lien lit la copie sans se connecter.

Sur Desktop, la fenêtre indique de télécharger le fichier pour le partager : il n'y a pas de lien public.

> [!WARNING]
> Un lien publié sert une copie figée. Les changements ultérieurs de la conversation restent privés, et supprimer la conversation invalide ses liens, mais les copies déjà téléchargées ne peuvent pas être rappelées.

### Définir l'adresse publique

Sans adresse publique, la fenêtre affiche {{ui:export.publish.requiresUrl}}. Un administrateur la définit dans une discussion de bienvenue, sur sa carte d'adresse : ouvres-en une depuis {{ui:settings.title > settings.section.about > about.tour.welcome}} et demande l'adresse à l'agent. Utilise une adresse que tes lecteurs peuvent atteindre : une adresse localhost ne compte pas. Vois l'[accès à distance](remote-access.md).

### Gérer et révoquer les liens

Ouvre l'onglet {{ui:export.tab.links}} de la même fenêtre. Chaque lien de cette conversation est listé avec son statut ({{ui:export.links.active}}, {{ui:export.links.expired}} ou {{ui:export.links.revoked}}), son expiration et un bouton de copie. {{ui:export.revoke}} rend la page indisponible aussitôt.
