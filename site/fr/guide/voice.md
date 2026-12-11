# Parler à un agent en mode vocal

> Parle à une conversation et écoute ses réponses lues à voix haute, les mains libres, sur ton téléphone dans la rue comme à ton bureau.

- Où : **Passer en mode vocal**
- Où : **Réglages › Voix** (adresse dans Sillage `/settings/voix`)
- Qui : Tout le monde, dans ses propres conversations. Chaque compte règle la langue qu'il parle, la voix qu'il entend et sa façon de parler. Les fournisseurs, leurs clés et les modèles sont globaux, donc choisis par un administrateur.
- Éditions : Desktop et Server

En mode vocal, le micro reste ouvert : tu parles, Sillage écrit tes mots au fur et à mesure et les envoie quand tu as fini, puis la réponse de l'agent est lue à voix haute au fil de son arrivée. L'agent sait que tu écoutes au lieu de lire, et répond donc en quelques phrases parlées. Tout arrive aussi dans le fil, où tu peux le relire plus tard.

## Commencer à parler

1. Ouvre une conversation, ou une nouvelle, et clique sur **Passer en mode vocal** (les ondes à côté du micro). Sur téléphone, le bouton est là tant que le champ est vide.
2. Attends **À toi** et parle. Tes mots s'affichent sous le logo.
3. Fais une pause. Le message part et l'agent se met au travail ; un petit son de temps en temps te dit qu'il y est encore.
4. Écoute la réponse, puis reprends la parole quand **À toi** revient.

Dans une nouvelle conversation, ta première phrase la crée.

Le logo bouge avec les deux voix : vers l'extérieur quand l'agent parle, vers l'intérieur quand c'est toi. Le toucher fait ce qui est utile sur le moment : **Passer la suite de la réponse** pendant que l'agent parle, **Envoyer sans attendre la pause** pendant que tu parles.

## Couper, arrêter, répondre

- **Couper la voix** : parle par-dessus. Elle se tait et ce que tu dis est envoyé, dans le tour en cours quand le CLI peut le recevoir, sinon juste après.
- **La faire taire** : dis « chut ». L'agent continue de travailler.
- **Arrêter le travail** : dis « stop », ou touche le bouton d'arrêt.
- **Quitter** : dis « arrête le mode vocal », ou touche **Quitter le mode vocal**.
- **Les autorisations et les questions** sont lues à voix haute. Réponds oui ou non, ou donne le nom d'une option ou son numéro. Un oui ne vaut que pour cette action ; « oui, mais… » n'est pas pris pour un oui, et la question est reposée.
- Les plans, les formulaires et les secrets demandent l'écran : la voix te le dit, et le fil réapparaît.

Sillage comprend ces phrases dans la langue que tu parles, et en anglais.

## En marchant

**Mode poche : écran noir, touches ignorées** rend l'écran noir et ignore les touches jusqu'à ce que tu restes appuyé. Sillage garde l'écran allumé pendant que tu parles, car un téléphone qui se verrouille coupe le micro : prends ce mode plutôt que le bouton de verrouillage.

Quand le réseau tombe, ce que tu as dit est gardé et part dès qu'il revient.

Sur haut-parleur, si l'agent se coupe lui-même la parole, désactive **Couper en parlant**. Avec un casque, la question ne se pose pas.

## Garder le fil sous les yeux

**Voir le fil** replie la conversation en un bandeau au-dessus du composeur. Tu peux lire, faire défiler et écrire pendant qu'elle continue. **Revenir en plein écran** la ramène. Quitter la page la termine et ferme le micro.

## Régler la voix en parlant

**Réglages de la voix**, en haut à droite, ouvre les réglages dont tu as le plus de chances d'avoir besoin pendant une conversation. Ce que tu changes s'entend dès la phrase suivante.

- **Voix** : cherche par nom, langue, accent ou style, et écoute une voix avant de la prendre. Tes propres clones viennent d'abord, puis les voix qui parlent ta langue.
- **Vitesse**.
- Ce que le modèle de voix permet de régler : **Stabilité**, **Ressemblance**, **Style** ou **Force du clone** avec ElevenLabs, **Expressivité** avec Mistral. **Auto** garde le réglage propre à la voix.
- **Ton**, avec Google : comment parler, en quelques mots à toi, par exemple « chaleureux et posé ».
- **Modèle de voix**, pour les administrateurs.
- **Langue parlée**, **Pause avant la réponse** et **Couper en parlant**. **Longue** laisse le temps de réfléchir à voix haute.

**Écouter avec ces réglages** lit une phrase avec tout ce qui est réglé à cet instant.

**Tous les réglages de la voix** mène à **Réglages › Voix**, qui ajoute les **Signaux sonores**, le modèle d'écoute et les fournisseurs. Tes choix suivent ton compte sur tous tes appareils.

## Parler une autre langue que celle de l'interface

Tu peux lire Sillage dans une langue et lui parler dans une autre. **Langue parlée** règle celle dans laquelle tu parles et dictes : anglais, français, allemand, espagnol, italien, néerlandais ou portugais. Tant que tu ne choisis pas, c'est celle de l'interface.

Elle décide aussi de la voix prise quand tu n'en as choisi aucune : une voix faite dans cette langue, quand le fournisseur en a une.

## Le configurer

Le mode vocal a besoin de quelqu'un pour écouter et de quelqu'un pour parler. ElevenLabs, Mistral et Google font chacun les deux, ainsi que la [dictée](composer-and-status-line.md#dicter-un-prompt), avec une seule clé. Celle de Google lit peu de réponses par jour tant que tu ne la paies pas : vois [ses limites](#ce-que-permet-une-cle-google).

1. Clique sur **Passer en mode vocal**. Tant que rien n'est connecté, il ouvre **Configurer le mode vocal** pour un administrateur ; les autres comptes sont invités à lui demander.
2. Choisis un fournisseur, suis le lien vers sa page de clés, crée une clé d'API et colle-la sous **Clé d'API**. Si tu restreins une clé ElevenLabs, donne-lui l'accès à Text to Speech, à Voices et à Speech to Text.
3. Clique sur **Connecter**. Sillage essaie d'abord la clé et ne la garde, chiffrée, que si elle fonctionne.

Sur un serveur, ouvre Sillage en HTTPS : les navigateurs ne donnent pas le micro aux adresses HTTP simples. Vois [l'accès à distance](remote-access.md).

### Choisir qui fait quoi

Ouvre **Réglages › Voix**, puis **Fournisseurs**. **Qui fait quoi** montre le fournisseur chargé de chaque tâche : **Écoute**, qui écrit ce que tu dis en mode vocal et ce que tu dictes, et **Voix**, qui lit les réponses. L'un peut écouter pendant que l'autre parle. Choisis un fournisseur pas encore connecté : Sillage demande sa clé, puis lui confie cette tâche et aucune autre.

La liste marque **En direct** ceux qui écrivent tes mots pendant que tu parles : ElevenLabs, Mistral et Google.

**Correction** fait corriger par un modèle de chat les termes techniques et la ponctuation d'un texte dicté, une fois que tu as fini. Elle s'affiche quand Mistral ou Google est connecté, ou quand le serveur qui écoute a un modèle de chat.

**Clés API** sert à changer une clé ou à déconnecter un fournisseur. Ce que faisait un fournisseur déconnecté passe à un autre, s'il y en a un de connecté.

### Choisir le modèle de voix

Chaque fournisseur parle avec le modèle que Sillage recommande, un compromis entre prix, délai et qualité ; tant que tu le gardes, les mises à jour de Sillage suivent ses successeurs. ElevenLabs et Google en ont plusieurs : prends-en un autre avec **Modèle de voix** dans **Mode vocal**. Chaque fournisseur n'a qu'un modèle qui écrit pendant que tu parles, il n'y a donc rien à choisir : son nom s'affiche au même endroit.

### Ce que permet une clé Google

Google compte les requêtes que chacun de ses modèles de voix reçoit dans la journée. Il ne publie les chiffres que dans AI Studio, sous Rate Limit ; fin 2026, ses utilisateurs en rapportent une dizaine par jour avec une clé gratuite, et cent avec une clé payante, tant que tu n'as pas versé cent dollars en tout. Ce que tu dis n'est pas limité ainsi : l'écoute marche bien avec une clé gratuite.

Sillage économise ces requêtes en lisant plusieurs phrases dans chacune. Essayer une clé en prend une, et écouter une voix aussi, car celles de Google n'ont pas d'enregistrement. Une fois la limite atteinte, Sillage affiche ce que Google en dit, et les réponses arrivent toujours dans le fil. L'autre **Modèle de voix** a son propre compte.

Avec une clé gratuite, Google peut se servir de ce qui est dit et lu pour améliorer ses produits, et des personnes peuvent le consulter. Cela ne vaut pas dans l'Espace économique européen, en Suisse et au Royaume-Uni, où ses conditions demandent une clé payante quand tu ouvres Sillage à d'autres personnes.

### Utiliser un autre serveur

Dans **Qui fait quoi**, choisis **Autre serveur** pour confier une tâche à tout serveur qui parle le format audio d'OpenAI : Groq, ou Whisper et Kokoro sur ta propre machine. Donne l'**Adresse de l'API**, le modèle et, pour la voix, son nom. Un tel serveur n'écrit tes mots qu'une fois que tu as fini, chaque phrase en mode vocal et tout le texte en dictée, et ses voix ne se règlent pas.

## Ce qui sort de ton serveur

Ta voix part chez le fournisseur qui écoute et les réponses de l'agent chez celui qui parle, toutes deux par le serveur Sillage, qui détient les clés. Dans un projet, Mistral et Google reçoivent aussi quelques dizaines de ses noms et termes techniques, pour bien les écrire. Sillage n'enregistre aucun son. Un petit détecteur dans ton navigateur décide quand quelqu'un parle : le silence y reste, comme la plupart des bruits de la rue.
