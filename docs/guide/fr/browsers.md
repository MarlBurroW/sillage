---
source: 0e6a35335717
title: Donner un navigateur aux agents
nav: Navigateurs
summary: Laisse les agents naviguer sur le web dans un navigateur sans interface que tu suis en direct, connecté à tes sites par des profils de navigateur, ou dans ton propre Chrome grâce à l’extension Sillage.
who: La famille d’outils navigateur est activée par un administrateur pour l’instance, et par le propriétaire d’un projet pour ce projet. Les profils personnels et les navigateurs liés appartiennent à chaque compte. Les profils d’un projet sont créés par son propriétaire et utilisés par ses membres.
editions: [desktop, server]
where: ["{{ui:settings.title > settings.section.agentTools}} | /settings/outils-agents", "{{ui:project.settings.title > project.section.agents > agentTools.project.title}} | /p/:project?section=agents", "{{ui:tour.step.panel.title > panel.tab.browser}}", "{{ui:settings.title > browserProfiles.settings.title}} | /settings/navigateurs-sillage", "{{ui:project.settings.title > project.section.browsers}} | /p/:project?section=browsers", "{{ui:settings.title > userBrowser.settings.title}} | /settings/navigateur"]
keywords: [utiliser un navigateur, chromium, playwright, headless, web, connexion, cookies, identifiants, linkedin, github, extension chrome, onglets, prendre la main]
features: [agent-browser, user-browser]
related: [agent-tools, secrets-and-git, previews, projects, activity-and-notifications]
---

Les agents peuvent piloter un navigateur web : ouvrir des pages, cliquer, remplir des formulaires,
lire la console, prendre des captures. Sillage propose trois façons de le faire, à choisir par
conversation :

| Navigateur | Connecté à | Tourne |
| --- | --- | --- |
| Le navigateur propre à la conversation | Rien : il est effacé à sa fermeture | Sur l’hôte de Sillage, un par conversation |
| Un profil de navigateur Sillage | Les sites où tu t’es connecté dans ce profil | Sur l’hôte de Sillage, même ordinateur éteint |
| Ton propre Chrome, via l’extension | Tes comptes, comme dans ton navigateur de tous les jours | Sur ton ordinateur, tant que l’extension l’autorise |

Les deux premiers sont le même navigateur sans interface, que tu suis depuis la conversation. Le
troisième utilise le Chrome que tu as déjà.

## Activer les outils navigateur

Le navigateur est une famille d’outils d’agent, éteinte par défaut : les sessions ne portent pas
d’outils navigateur dont elles n’ont pas besoin.

1. Un administrateur ouvre {{ui:settings.title > settings.section.agentTools}} et active
   {{ui:agentTools.family.browser}} pour toute l’instance. Pour l’extension, la famille s’appelle
   {{ui:agentTools.family.userBrowser}}.
2. Sillage installe tout seul Playwright MCP (quelques Mo) et réutilise un Chrome, un Chromium ou
   un Edge trouvé sur la machine. S’il n’y en a aucun, un administrateur télécharge un Chromium
   (environ 170 Mo) : en bas de la même page, sous {{ui:agentTools.browser.own}}, il clique sur
   {{ui:agentTools.browser.install}}, ou sur {{ui:browser.access.noEngine.action}} dans l’onglet
   {{ui:panel.tab.browser}} d’une conversation. {{ui:agentTools.browser.readyShort}} s’affiche quand
   les deux éléments sont là. Dans un conteneur Docker, le navigateur demande aussi
   [une option du conteneur](install-server.md#des-navigateurs-pour-les-agents-dans-un-conteneur).
3. Le propriétaire d’un projet peut choisir autrement pour ce projet, sous
   {{ui:project.settings.title > project.section.agents > agentTools.project.title}} : chaque
   famille suit le réglage de l’instance, ou est forcée sur {{ui:agentTools.project.on}} ou
   {{ui:agentTools.project.off}}.

Une session reçoit les outils au démarrage de son CLI. Une session qui tournait déjà quand ils sont
devenus prêts le signale dans son onglet {{ui:panel.tab.browser}} : son propriétaire clique sur
{{ui:browser.access.apply.action}}. Claude les reçoit tout de suite ; les autres agents redémarrent
à la fin de leur tour, sans perdre la conversation.

L’onglet {{ui:panel.tab.browser}} dit toujours quand l’agent ne peut pas agir dans le navigateur
qu’il montre, et pourquoi : outils en cours d’installation, aucun moteur, MCP strict dans cette
conversation, ou famille désactivée pour le projet. {{ui:browser.access.why}} à côté du message dit
qui peut y remédier.

## Suivre le navigateur en direct

Quand la famille est active pour le projet, le panneau d’une conversation a un onglet
{{ui:panel.tab.browser}}. Il montre le navigateur de la conversation, avec ses onglets et sa barre
d’adresse. Toi et l’agent voyez les mêmes onglets : ceux qu’il ouvre et ceux que tu ouvres depuis ce
panneau. L’onglet où travaille l’agent porte sa marque.

1. Ouvre {{ui:tour.step.panel.title > panel.tab.browser}}. Tant qu’aucun navigateur n’est ouvert,
   clique sur {{ui:browser.open}}. L’agent l’ouvre lui-même à sa première navigation.
2. Suis l’agent. Un appel d’outil dans le fil propose {{ui:toolcall.browser.view}}. Pendant que
   l’agent agit, une ligne sous la page (au-dessus, sur téléphone) l’indique, et la page ignore
   tes clics.
3. Pour te connecter, passer un contrôle anti-robot ou remplir quelque chose, agis sur la page, ou
   clique sur {{ui:browser.takeOver}} si l’agent est en train d’agir. Tu as la main : les actions de
   l’agent attendent, et il sait pourquoi. Il peut toujours lire la page.
4. La main revient à l’agent quand tu cliques sur {{ui:browser.release}}, ou avec ton prochain
   message.
5. {{ui:browser.close}} arrête le navigateur. Si l’agent s’en sert, une confirmation t’est
   demandée d’abord : ses onglets et ses connexions partent avec lui.

Un navigateur que personne ne regarde et qu’aucun agent n’utilise se ferme tout seul après dix
minutes. Tu peux aussi ouvrir une page toi-même avant que l’agent ne commence, pour la préparer :
te connecter, ouvrir un formulaire, puis demander à l’agent de continuer là. Il voit la page tout de
suite, et ton prochain message lui dit que tu l’as préparée ; il apprend aussi que tu as fermé son
navigateur. L’onglet
{{ui:services.tab.browsers}} de la vue {{ui:services.title}} liste les navigateurs d’agent qui
tournent sur l’hôte et que tu peux voir (ceux des conversations que tu peux lire et des profils que tu
peux utiliser), avec {{ui:browsers.watch}}.

L’hôte fait tourner six navigateurs d’agent au plus. Quand il en faut un de plus, celui qui n’a pas
servi depuis le plus longtemps se ferme pour faire de la place : jamais un navigateur que quelqu’un
regarde, ni un navigateur dont un agent s’est servi dans les dix dernières minutes, ni celui d’une
conversation où tu t’es connecté. Quand les six servent, le nouveau ne s’ouvre pas.

## Se connecter une fois avec un profil de navigateur

Un profil est un navigateur à part que Sillage fait tourner sur l’hôte : ce n’est pas un profil de
ton propre navigateur, et aucune extension n’est nécessaire. Tu t’y connectes toi-même, et ses
connexions survivent aux redémarrages : les agents atteignent ces sites déjà connectés, même
ordinateur éteint. Un profil contient plusieurs sites, un compte par site. Pour un second compte
sur le même site, crée un second profil.

Il en existe deux sortes :

- **Les profils personnels**, à toi seul, administrateurs compris. Crée-les dans
  {{ui:settings.title > browserProfiles.settings.title}}.
- **Les profils de projet**, pour les comptes qui appartiennent à un projet, comme un compte de
  test. Le propriétaire du projet les crée dans
  {{ui:project.settings.title > project.section.browsers}} ; les membres du projet les utilisent et
  s’y connectent, mais ne les modifient pas.

Pour créer un profil et t’y connecter :

1. Ouvre {{ui:settings.title > browserProfiles.settings.title}}, ou la section
   {{ui:project.section.browsers}} du projet, et clique sur {{ui:browserProfiles.add}}.
2. Donne-lui un {{ui:browserProfiles.name}} et, si tu veux, une description, puis clique sur
   {{ui:browserProfiles.create}}.
3. Clique sur {{ui:browserProfiles.open}}. La vue {{ui:browserProfiles.view.browser}} démarre le
   navigateur du profil et te donne la main. Connecte-toi aux sites que les agents doivent
   utiliser, en tapant ou en collant comme dans n’importe quel navigateur.
4. Quitte la page. Le navigateur se ferme tout seul quand personne ne s’en sert, et garde ses
   connexions.

> [!NOTE]
> Si la page dit qu’aucun moteur de navigateur n’est installé, un administrateur l’installe sous
> {{ui:settings.title > settings.section.agentTools}}.

Un profil peut aussi avoir une {{ui:browserProfiles.homeUrl}}, et la barre d’adresse suggère des
pages de son {{ui:browserProfiles.history}}, que tu peux effacer. {{ui:browserCookies.import}}
charge des cookies depuis un fichier JSON (Cookie-Editor, EditThisCookie ou un état de stockage
Playwright), et {{ui:browserCookies.export}} les enregistre. Une session ouverte ailleurs peut être
refusée : certains sites la lient à l’adresse ou à l’appareil qui s’est connecté.
{{ui:browserProfiles.delete}} efface les connexions d’un profil.

Ce que tu tapes dans la barre d’adresse va à la page quand c’est une adresse (`localhost:3000`
s’ouvre en HTTP simple, comme les autres hôtes locaux), et sinon à ton moteur de recherche. Choisis-le
dans {{ui:settings.title > browserProfiles.settings.title}}, sous {{ui:browserProfiles.searchEngine}} :
il vaut pour tous les navigateurs Sillage que tu pilotes, et les nouveaux profils prennent sa page
comme page d’accueil.

### Garder les connexions en vie

La vue {{ui:browserProfiles.view.sites}} d’un profil liste les sites que Sillage suit. Se connecter
à un site courant (GitHub, LinkedIn, Reddit, Google, X et d’autres) dans le profil suffit à le
suivre ; les autres apparaissent sous {{ui:browserSites.detected}} et tu cliques sur
{{ui:browserSites.follow}}. Tu peux aussi utiliser {{ui:browserSites.add}}.

Sillage visite chaque site suivi à la fréquence choisie, depuis un onglet que personne ne voit. Sur
la plupart des sites, la visite prolonge la session, et les cookies lus ensuite disent si tu es
toujours connecté et jusqu’à quand. Chaque site affiche {{ui:browserSites.status.signed_in}},
{{ui:browserSites.status.signed_out}}, {{ui:browserSites.status.challenge}} ou
{{ui:browserSites.status.error}}. {{ui:browserSites.test}} en vérifie un tout de suite. Une visite
qui échoue, parce que le site ou le navigateur n’a pas répondu, est retentée une heure plus tard,
jusqu’à cinq fois de suite. Quand un site te déconnecte ou qu’un contrôle anti-robot bloque la
visite, tu reçois une notification avec un lien pour te reconnecter (voir
[activité et notifications](activity-and-notifications.md)). Certains sites coupent les sessions
après un délai fixe quoi qu’il arrive : tu te reconnectes alors.

{{ui:browserSites.remove}} arrête de suivre un site. Choisis {{ui:browserSites.remove.signOut}}
pour supprimer aussi les cookies et les données stockées du profil pour ce site.

## Choisir le profil d’une conversation

1. Ouvre l’onglet {{ui:panel.tab.browser}} de la conversation.
2. Avant l’ouverture du navigateur, choisis un {{ui:browser.profile.label}} à côté de
   {{ui:browser.open}} : {{ui:browser.profile.none}}, un de tes profils personnels, ou un de ceux du
   projet.
3. Une fois ouvert, le badge de profil dans la barre de l’onglet ouvre un menu pour faire passer le
   navigateur, et celui de l’agent, sur un autre profil. Chaque profil y montre les sites où il est
   connecté ; {{ui:browser.profile.manage}} mène aux réglages.

### Garder une connexion faite dans le navigateur de la conversation

Tu peux te connecter directement dans le navigateur propre à la conversation, sans passer d’abord
par les réglages. Un badge apparaît alors à côté du profil, {{ui:browser.keep.chip.one}} :

1. Clique dessus, ou choisis {{ui:browser.keep.menu}} dans le menu du profil.
2. Coche les sites à garder et choisis le {{ui:browser.keep.target}} : un profil existant, ou
   {{ui:browser.keep.new}} avec son nom.
3. Clique sur {{ui:browser.keep.submit}}. La conversation travaille ensuite dans ce profil, sur la
   même page, et son agent y reste connecté une fois ce navigateur fermé.

Les connexions passent avec leurs cookies : un site qui garde sa session ailleurs te demandera de te
reconnecter une fois. Fermer le navigateur de la conversation alors que des connexions ne sont pas
gardées te demande d’abord une confirmation.

L’agent sait quels profils il peut utiliser, avec leurs descriptions et les sites où ils sont
connectés, et peut changer de profil lui-même. Il n’atteint que tes profils personnels et ceux du
projet de la conversation. Plusieurs conversations peuvent partager le navigateur d’un profil :
chaque panneau montre les onglets de sa conversation, et l’écran du profil les montre tous, chacun
avec sa conversation. L’onglet d’une conversation se pilote depuis le panneau de celle-ci. Fermer le
navigateur du profil ferme aussi leurs onglets, et une confirmation t’est demandée. Tes connexions
restent.

Une conversation qui travaille dans ton profil personnel garde ce navigateur pour toi : les autres
personnes qui lisent la conversation voient un message à la place de la page, et ne peuvent pas le
piloter.

### Quand l’agent a besoin que tu te connectes

Devant un formulaire de connexion, une authentification unique d’entreprise, un second facteur ou un
contrôle anti-robot, l’agent ne te demande pas ton mot de passe : il ouvre la page dans son
navigateur et pose une carte dans la conversation. Clique sur {{ui:browser.signin.open}},
connecte-toi dans le panneau, puis sur {{ui:browser.signin.done}} : l’agent reprend la main et
continue. {{ui:request.decline}} lui dit de s’en passer. Seul le propriétaire de la
conversation répond.

## Quand un navigateur ne s’ouvre pas

L’onglet {{ui:panel.tab.browser}}, ou l’écran du profil, dit pourquoi en une phrase. Quand il faut
réparer quelque chose sur le serveur, {{ui:browser.error.details}} à côté nomme la version, le fichier
ou la bibliothèque en cause. L’agent lit la même raison et peut te la dire. Un administrateur peut
régler ces cas :

- **Le profil a été ouvert avec un navigateur plus récent.** Un plus ancien pourrait effacer ses
  connexions, donc Sillage ne l’ouvre pas. Mets le navigateur à jour dans
  {{ui:agentTools.browser.own}}, sous {{ui:settings.title > settings.section.agentTools}}.
- **Un autre processus utilise les données du navigateur.** Un navigateur a été lancé dessus en dehors
  de Sillage : arrête ce processus sur le serveur.
- **Le serveur ne peut pas écrire les données du navigateur.** Son disque, ou son dossier temporaire,
  est plein : libère de la place. Ou bien le navigateur trouvé sur la machine n’a pas le droit
  d’écrire dans le dossier de Sillage, comme le Chromium d’Ubuntu : le même écran propose celui de
  Sillage à la place.
- **Le serveur bloque le bac à sable du navigateur**, qui tient les pages ouvertes à l’écart du
  serveur. Docker le fait par défaut, et les versions récentes d’Ubuntu aussi. Sur le même écran,
  {{ui:agentTools.browser.sandbox.show}} donne les lignes qui l’autorisent sur ce serveur, et
  {{ui:agentTools.browser.retry}} réessaie une fois qu’elles sont en place.
- **Il manque des bibliothèques au serveur.** Les détails nomment la première, et la commande qui les
  installe. L’image Docker de Sillage les contient toutes.

Quand un profil ne s’ouvre pas alors que personne ne regarde, pour le travail d’un agent ou la visite
d’un site, son propriétaire reçoit une notification, et pas d’autre tant qu’il ne s’est pas rouvert.

Une page peut aussi planter sans que son navigateur s’arrête, le plus souvent par manque de mémoire :
le panneau le dit, et {{ui:browser.reload}} la ramène.

Un serveur qui s’arrête, même brutalement, ne laisse aucun navigateur derrière lui : ils quittent avec
lui, et celui qui serait resté est fermé au démarrage suivant. Les profils gardent leurs connexions.

## Prêter ton propre Chrome aux agents

Avec l’extension Sillage pour Chrome, les agents ouvrent des onglets dans ton propre navigateur,
connecté à tes comptes, tant que tu l’autorises. Ils travaillent dans des onglets en arrière-plan,
encadrés aux couleurs de Sillage. Il faut que ton ordinateur soit allumé et Chrome ouvert ; pour
les sites que les agents doivent atteindre ordinateur éteint, utilise un profil.

1. Vérifie que {{ui:agentTools.family.userBrowser}} est active (voir plus haut).
2. Ouvre {{ui:settings.title > userBrowser.settings.title}} et clique sur
   {{ui:userBrowser.settings.add}}.
3. Clique sur {{ui:userBrowser.install.storeButton}} et ajoute l’extension à Chrome. Installée
   depuis le store, elle se met à jour toute seule.
4. Reviens sur l’onglet de Sillage : il trouve l’extension tout seul. Clique sur
   {{ui:userBrowser.install.linkHere}}, vérifie l’adresse dans l’onglet qui s’ouvre et choisis
   « Lier ».
5. Dans la fenêtre de l’extension Sillage, active l’interrupteur.
6. Remplis {{ui:userBrowser.install.name}} et clique sur {{ui:userBrowser.install.done}}.

Sur Desktop, la fenêtre de l’app n’est pas ton Chrome. Une fois l’extension installée, clique sur
{{ui:userBrowser.install.openInBrowser}} : la page de liaison de Sillage s’ouvre dans ton
navigateur avec un ticket valable 30 minutes, et la page de l’extension lie le navigateur une fois
que tu confirmes. {{ui:userBrowser.install.copyLink}} donne la même page pour un Chrome que tu
ouvres toi-même. Pour un navigateur sur un autre ordinateur, ouvre Sillage dedans par
l’[accès à distance](remote-access.md) et lie-le depuis là.

**Plusieurs Sillage dans le même Chrome.** Depuis la version 0.8.0 de l’extension, clique sur
« Ajouter un Sillage » ou recommence la liaison depuis l’autre instance, y compris Desktop.
Chaque adresse a son interrupteur, désactivé à la première liaison. Confirmer à nouveau la même
adresse remplace seulement son lien et remet son interrupteur sur arrêt.

Tu peux en activer plusieurs à la fois. Elles utilisent les mêmes comptes connectés dans Chrome.
Un onglet tenu par une instance disparaît de la liste des autres jusqu’à sa libération.
« Tout désactiver » rend tous les onglets. Clique sur une adresse pour voir ses demandes et ses
onglets ou pour l’oublier sur ce navigateur. Pour révoquer sa clé côté Sillage, utilise
{{ui:userBrowser.settings.remove}} dans les réglages de cette instance.

Chaque navigateur lié affiche son état : {{ui:userBrowser.state.available}},
{{ui:userBrowser.state.off}}, {{ui:userBrowser.state.offline}} ou des onglets en cours d’usage.
L’interrupteur de l’extension décide quand les agents peuvent agir. Sur un onglet ouvert par un
agent, « Reprendre » te le rend. Avec plusieurs navigateurs, les agents les distinguent par leur
nom ; {{ui:userBrowser.settings.rename}} le change et {{ui:userBrowser.settings.remove}} coupe le
lien. Une extension trop ancienne affiche {{ui:userBrowser.settings.update}}.

Quand un agent exécute son propre JavaScript dans une page, Chrome affiche son bandeau de débogage,
qui nomme Sillage, en haut de chaque fenêtre, jusqu’à une minute après le dernier appel de ce
genre. Tes pages perdent un peu de hauteur tant qu’il est là : un fil de vidéos comme YouTube
Shorts peut passer à une autre vidéo quand il apparaît et quand il disparaît. Son bouton
« Annuler » coupe l’accès de toutes les instances.

Un agent qui a besoin de ton navigateur peut proposer l’extension dans la conversation
({{ui:userBrowser.offer.title}}) : {{ui:userBrowser.offer.install}} ou
{{ui:request.decline}}. Seul le propriétaire de la conversation peut lier un navigateur
depuis cette carte.
