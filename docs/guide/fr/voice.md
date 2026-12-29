---
source: 008454dfd2a6
title: Parler à un agent en mode vocal
nav: Mode vocal
summary: Parle à une conversation et écoute ses réponses lues à voix haute, les mains libres, sur ton téléphone dans la rue comme à ton bureau.
who: Tout le monde, dans ses propres conversations. Chaque compte règle la langue qu'il parle, la voix qu'il entend et sa façon de parler. Les fournisseurs, leurs clés et les modèles sont globaux, donc choisis par un administrateur.
editions: [desktop, server]
where: ["{{ui:voice.open}}", "{{ui:settings.title > settings.section.voice}} | /settings/voix"]
keywords: [mains libres, voix, vocal, parler, langue parlée, tts, synthèse vocale, reconnaissance vocale, lecture à voix haute, marcher, poche, casque, écouteurs, interrompre, accent, clone, stabilité, mistral, voxtral, elevenlabs, scribe, google, gemini, ton, quota, kokoro, whisper, groq, parakeet, gratuit, hors ligne]
features: [dictation]
related: [composer-and-status-line, conversations, remote-access, secrets-and-git]
---

En mode vocal, le micro reste ouvert. Sillage transcrit tes paroles et envoie le message quand tu as fini de parler. Tu entends la réponse de l’agent au fil de son arrivée. L’agent sait que tu écoutes et répond en quelques phrases. Tout arrive aussi dans le fil, où tu peux le relire plus tard.

## Commencer à parler

1. Ouvre une conversation, ou une nouvelle, et clique sur {{ui:voice.open}} (les ondes à côté du micro). Sur téléphone, les ondes apparaissent quand le champ est vide entre deux tours. Pendant la saisie ou quand l’agent travaille, passe par **+** ({{ui:composer.insert.trigger}}) dans le composeur complet.
2. Attends {{ui:voice.state.listening}} et parle. Selon le fournisseur, le texte apparaît pendant que tu parles ou à la fin de ta phrase.
3. Fais une pause. Le message part et l'agent se met au travail ; un petit son de temps en temps te dit qu'il y est encore.
4. Écoute la réponse, puis reprends la parole quand {{ui:voice.state.listening}} revient.

Dans une nouvelle conversation, ta première phrase la crée.

Le logo bouge avec les deux voix : vers l'extérieur quand l'agent parle, vers l'intérieur quand c'est toi. Le toucher fait ce qui est utile sur le moment : {{ui:voice.tap.hush}} pendant que l'agent parle, {{ui:voice.tap.answer}} pendant que tu parles.

## Couper, arrêter, répondre

- **Couper la voix** : parle par-dessus. Elle se tait et ce que tu dis est envoyé, dans le tour en cours quand le CLI peut le recevoir, sinon juste après.
- **La faire taire** : dis « chut ». L'agent continue de travailler.
- **Arrêter le travail** : dis « stop », ou touche le bouton d'arrêt.
- **Quitter** : dis « arrête le mode vocal », ou touche {{ui:voice.close}}.
- **Les autorisations et les questions** sont lues à voix haute. Réponds oui ou non, ou donne le nom d'une option ou son numéro. Un oui ne vaut que pour cette action ; « oui, mais… » n'est pas pris pour un oui, et la question est reposée.
- Les plans, les formulaires et les secrets demandent l'écran : la voix te le dit, et le fil réapparaît.

Sillage comprend ces phrases dans la langue que tu parles, et en anglais.

## En marchant

{{ui:voice.pocket}} rend l'écran noir et ignore les touches jusqu'à ce que tu restes appuyé. Sillage garde l'écran allumé pendant que tu parles, car un téléphone qui se verrouille coupe le micro : prends ce mode plutôt que le bouton de verrouillage.

Quand le réseau tombe, ce que tu as dit est gardé et part dès qu'il revient.

Sur haut-parleur, si l'agent se coupe lui-même la parole, désactive {{ui:voice.option.interrupt}}. Avec un casque, la question ne se pose pas.

## Garder le fil sous les yeux

{{ui:voice.collapse}} replie la conversation en un bandeau au-dessus du composeur. Tu peux lire, faire défiler et écrire pendant qu'elle continue. {{ui:voice.expand}} la ramène. Quitter la page la termine et ferme le micro.

## Régler la voix en parlant

{{ui:voice.options}}, en haut à droite, ouvre les réglages dont tu as le plus de chances d'avoir besoin pendant une conversation. Ce que tu changes s'entend dès la phrase suivante.

- {{ui:voice.option.voice}} : cherche par nom, langue, accent ou style, et écoute une voix avant de la prendre. Tes propres clones viennent d'abord, puis les voix qui parlent ta langue.
- {{ui:voice.option.speed}}.
- Ce que le modèle de voix permet de régler : {{ui:voice.tuning.stability}}, {{ui:voice.tuning.similarity}}, {{ui:voice.tuning.style}} ou {{ui:voice.tuning.cloneStrength}} avec ElevenLabs, {{ui:voice.tuning.expressiveness}} avec Mistral. {{ui:voice.tuning.auto}} garde le réglage propre à la voix.
- {{ui:voice.option.tone}}, avec Google : comment parler, en quelques mots à toi, par exemple « chaleureux et posé ».
- {{ui:voice.option.model.speaking}}, pour les administrateurs.
- {{ui:voice.option.language}}, {{ui:voice.option.pause}} et {{ui:voice.option.interrupt}}. {{ui:voice.option.pause.long}} laisse le temps de réfléchir à voix haute.

{{ui:voice.option.listen}} lit une phrase avec tes réglages actuels. Tu peux aussi essayer les voix dans {{ui:settings.title > settings.section.voice}} dès qu’un service de synthèse vocale est connecté, même si tu n’as pas encore configuré la transcription.

{{ui:voice.options.all}} mène à {{ui:settings.title > settings.section.voice}}, onglet {{ui:voice.tab.mode}}. Cette page ajoute les {{ui:voice.option.cues}}, le modèle de transcription et les fournisseurs. Tes choix suivent ton compte sur tous tes appareils.

## Parler une autre langue que celle de l'interface

Tu peux lire Sillage dans une langue et lui parler dans une autre. {{ui:voice.option.language}} règle celle dans laquelle tu parles et dictes : anglais, français, allemand, espagnol, italien, néerlandais ou portugais. Tant que tu ne choisis pas, c'est celle de l'interface.

Elle décide aussi de la voix prise quand tu n'en as choisi aucune : une voix faite dans cette langue, quand le fournisseur en a une.

## Le configurer

Le mode vocal a besoin de quelqu'un pour écouter et de quelqu'un pour parler. ElevenLabs, Mistral, Google, Deepgram, Cartesia et xAI font chacun les deux, ainsi que la [dictée](composer-and-status-line.md#dicter-un-prompt), avec une seule clé. Celle de Google lit peu de réponses par jour tant que tu ne la paies pas : vois [ses limites](#ce-que-permet-une-cle-google).

1. Clique sur {{ui:voice.open}}. Tant que rien n'est connecté, il ouvre {{ui:voice.connect.title.mode}} pour un administrateur ; les autres comptes sont invités à lui demander.
2. Garde le [choix gratuit](#parler-sans-abonnement), ou choisis un fournisseur. S’il demande une clé, suis le lien pour la créer et colle-la sous {{ui:voice.connect.key}}. Si tu restreins une clé ElevenLabs, donne-lui l'accès à Text to Speech, à Voices et à Speech to Text.
3. Clique sur {{ui:voice.connect.submit}}. Sillage essaie la connexion avant de la garder et chiffre la clé éventuelle. Si le fournisseur ne fait qu’une des deux tâches, complète l’autre dans la même fenêtre.

Sur un serveur, ouvre Sillage en HTTPS : les navigateurs ne donnent pas le micro aux adresses HTTP simples. Vois [l'accès à distance](remote-access.md).

### Choisir qui fait quoi

Ouvre {{ui:settings.title > settings.section.voice}}, puis {{ui:voice.tab.providers}}. {{ui:voice.jobs.title}} montre le fournisseur chargé de chaque tâche : {{ui:voice.job.listening}}, qui écrit ce que tu dis en mode vocal et ce que tu dictes, et {{ui:voice.job.speaking}}, qui lit les réponses. L'un peut écouter pendant que l'autre parle. Choisis un fournisseur pas encore connecté : Sillage vérifie la connexion avant de lui confier cette tâche.

La mention {{ui:voice.provider.live}} indique que le texte s’écrit pendant que tu parles. C’est le cas des six fournisseurs qui font les deux tâches et d’OpenAI, qui écoute seulement. Parakeet, Groq et whisper.cpp transcrivent chaque prise de parole une fois terminée, ou toute la dictée quand tu arrêtes.

{{ui:voice.option.cleanup}} fait corriger par un modèle de chat les termes techniques et la ponctuation d'un texte dicté, une fois que tu as fini. Elle s'affiche quand Mistral ou Google est connecté, ou quand le serveur qui écoute a un modèle de chat.

{{ui:voice.keys.title}} sert à connecter un fournisseur, à changer sa clé ou à le déconnecter : sur un ordinateur, par le menu au bout de sa ligne. Ce que faisait un fournisseur déconnecté passe à un autre, s'il y en a un de connecté.

### Choisir le modèle de voix

Chaque fournisseur parle avec le modèle que Sillage recommande, un compromis entre prix, délai et qualité ; tant que tu le gardes, les mises à jour de Sillage suivent ses successeurs. ElevenLabs et Google en ont plusieurs : prends-en un autre avec {{ui:voice.option.model.speaking}} dans {{ui:voice.tab.mode}}. Le modèle d’écoute s’affiche au même endroit.

### Ce que permet une clé Google

Google compte les requêtes que chacun de ses modèles de voix reçoit dans la journée. Il ne publie les chiffres que dans AI Studio, sous Rate Limit ; fin 2026, ses utilisateurs en rapportent une dizaine par jour avec une clé gratuite, et cent avec une clé payante, tant que tu n'as pas versé cent dollars en tout. Ce que tu dis n'est pas limité ainsi : l'écoute marche bien avec une clé gratuite.

Sillage économise ces requêtes en lisant plusieurs phrases dans chacune. Essayer une clé en prend une, et écouter une voix aussi, car celles de Google n'ont pas d'enregistrement. Une fois la limite atteinte, Sillage affiche ce que Google en dit, et les réponses arrivent toujours dans le fil. L'autre {{ui:voice.option.model.speaking}} a son propre compte.

Avec une clé gratuite, Google peut se servir de ce qui est dit et lu pour améliorer ses produits, et des personnes peuvent le consulter. Cela ne vaut pas dans l'Espace économique européen, en Suisse et au Royaume-Uni, où ses conditions demandent une clé payante quand tu ouvres Sillage à d'autres personnes.

### Parler sans abonnement

À la première configuration, Sillage propose **Parakeet** pour {{ui:voice.job.listening}} et **Edge TTS** pour {{ui:voice.job.speaking}} : gratuits, sans clé ni compte. Clique sur {{ui:voice.parakeet.install}}. Sillage télécharge environ 650 Mo une seule fois, essaie le modèle, puis le connecte. Tu peux fermer la fenêtre pendant ce temps. Si le téléchargement est coupé ou si Sillage redémarre, clique de nouveau sur {{ui:voice.parakeet.install}} : il reprend où il s'est arrêté.

Parakeet tourne sur la machine qui exécute Sillage : le serveur en édition Server, ton ordinateur en édition Desktop. Le son ne part chez aucun service de transcription. Il comprend 25 langues européennes, reconnaît seul celle que tu parles et se passe de carte graphique. Le texte arrive quand tu as fini de parler. Il prend environ 1,2 Go de mémoire, rendus après dix minutes sans parole : Sillage ne le propose donc que sur les machines Linux, macOS et Windows d'au moins 3 Go. {{ui:voice.parakeet.remove}}, sous {{ui:voice.keys.title}}, libère le disque.

Edge TTS transmet le texte des réponses à Microsoft. Ce service non officiel peut changer ou s'arrêter.

Si ta machine est trop petite, **Groq** écoute avec un [quota gratuit](https://console.groq.com/docs/rate-limits) et une clé à créer. Pour garder aussi les réponses chez toi, démarre **Piper** (serveur HTTP avec une voix française) ou **Kokoro** (Kokoro FastAPI), choisis-le dans {{ui:voice.jobs.title}} et vérifie son {{ui:voice.server.baseUrl}}. **whisper.cpp** (whisper-server avec un modèle multilingue) peut écouter de la même façon. Sillage n'installe pas ces trois-là. Pour garder la dictée en local, désactive {{ui:voice.option.cleanup}}.

### Utiliser un autre serveur

Tout serveur qui parle le format audio d'OpenAI peut prendre une tâche. Ajoute-le avec {{ui:voice.servers.add}}, sous {{ui:voice.servers.title}} (sur un téléphone, choisis {{ui:voice.provider.custom.title}} dans {{ui:voice.jobs.title}}). Donne l'{{ui:voice.server.baseUrl}}, le modèle et, pour la voix, son nom. Un tel serveur n'écrit tes mots qu'une fois que tu as fini, chaque phrase en mode vocal et tout le texte en dictée, et ses voix ne se règlent pas.

## Ce qui sort de ton serveur

Ta voix part chez le fournisseur qui écoute, sauf avec Parakeet, qui tourne sur la même machine, et les réponses de l'agent chez celui qui parle, toutes deux par le serveur Sillage, qui détient les clés. Le fournisseur d’écoute peut aussi recevoir le nom de la branche et des termes du projet. Si la correction est activée, son modèle reçoit le texte et du contexte tiré des fichiers du projet. Sillage n'enregistre aucun son. Un petit détecteur dans ton navigateur décide quand quelqu'un parle : le silence y reste, comme la plupart des bruits de la rue.
