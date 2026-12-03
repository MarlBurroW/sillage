// Release notes shown by the mockup, in French as the app would bundle them from
// `scripts/site-changelog/fr/<tag>.md`. 0.50.0 and 0.51.0 are the published notes; 0.52.0 is a
// draft from the commits since v0.51.0, and 0.52.1 is invented to show a patch release.

export const NOTES = {
  '0.52.1': {
    date: '6 déc.',
    body: `Corrige la reprise des sessions Codex après un redémarrage et deux soucis d'affichage au téléphone.

**Correctifs**
- Une session Codex interrompue par un redémarrage reprend son dernier tour au lieu d'en ouvrir un nouveau.
- Au téléphone, le menu d'un topic ne passe plus sous le composeur.
- La palette retrouve les cartes citées \`card:12\` dans les messages.`,
  },
  '0.52.0': {
    date: '4 déc.',
    body: `Laisse tes agents travailler dans ton propre navigateur avec l'extension Sillage, et range les sessions et les cartes d'un projet par topics.

**Navigateur**
- L'extension Sillage pour Chrome et les navigateurs Chromium permet à tes agents d'ouvrir et de prendre des onglets dans ton navigateur, connecté à tes comptes. Elle se relie depuis Réglages › Navigateur, sans rien taper.
- Chaque navigateur relié porte un nom (« MacBook Pro », « PC fixe ») pour que l'agent choisisse le bon.
- L'extension suit le thème de ton compte et te prévient quand une version plus récente est disponible. Sur Desktop, l'app l'écrit dans un dossier qu'elle t'ouvre.

**Projets**
- Les topics regroupent les sessions et les cartes d'un projet par sujet : crée-les depuis la liste des sessions, déplace une session par son menu ou en la glissant, et filtre le board par topic.
- Les cartes se citent \`card:12\` ; \`#12\` reste aux pull requests.

**Agents**
- Choisis comment s'affiche la réflexion de l'agent : masquée, repliée ou en direct.
- Reconnecte le CLI Claude de l'hôte depuis Sillage quand sa connexion expire.
- Les agents répondent dans la langue dans laquelle tu leur écris.
- Cibles : Claude Code 2.1.335, OpenCode 2.4.4, Grok Build 1.0.100 et GitHub Copilot CLI 1.0.119.`,
  },
  '0.51.0': {
    date: '2 déc.',
    body: `Retrouve-toi plus vite avec la nouvelle colonne projet et les raccourcis clavier, vois quel compte Claude utilise chaque session, et garde tes messages à l'abri d'un redémarrage.

**Navigation**
- L'en-tête de la colonne projet devient une bannière, teintée de la couleur du logo du projet, au-dessus d'une barre de vues : board, worktrees, automatisations et réglages, chacune avec le seul chiffre utile d'un coup d'œil et le détail en infobulle.
- Raccourcis clavier : ⌘⇧O nouvelle conversation, ⌥↑/↓ session précédente et suivante, ⌘. panneau, ⌘B colonne, / composeur. Appuie sur ? ou cherche « Raccourcis clavier » dans la palette pour les voir tous.
- La vue des worktrees devient un tableau avec les onglets En cours et Terminés, et l'interface française les appelle aussi Worktrees.
- Un lien mort affiche une vraie page introuvable au lieu d'un chargement sans fin.

**Agents**
- Les sessions d'agent reçoivent le jeton GitHub connecté dans Sillage pour \`git\` et \`gh\`, sans écraser une connexion que tu as déjà.
- Avec plusieurs comptes Claude, l'agent apprend sous quel compte Sillage il tourne (Claude Code lui montre l'e-mail de l'hôte). Pour un admin, la connexion de l'hôte porte l'adresse de son compte au lieu de « Connexion du CLI », et l'aperçu de session indique le compte utilisé.
- Un compte ajouté dont les réponses ne donnent aucune limite de forfait affiche « limites non communiquées » au lieu d'être décrit comme facturé à l'usage.
- La ligne d'Activité sur l'expiration de la connexion de l'hôte peut être masquée jusqu'à l'approche de l'échéance.
- Les cartes de shell en arrière-plan affichent leur durée, et les refus de démarrage de Claude (conversation à reprendre disparue, nouvelles conditions à accepter) ont un titre clair.
- Cibles : Claude Code 2.1.334, Codex 0.173.0 et GitHub Copilot CLI 1.0.118.

**Fiabilité**
- Les messages envoyés pendant qu'un agent travaille sont conservés avec leurs pièces jointes et remis une seule fois, même après un redémarrage.
- Une restauration de checkpoint attend la fin des écritures en cours et épargne les sessions actives dans le même dossier.
- Les agents Codex et ACP s'arrêtent plus proprement, et des événements Codex mal formés ne corrompent plus un tour.
- \`list_cards\` pagine sur les grands boards.
- L'interface française dit partout « tu » et « carte ».`,
  },
  '0.50.0': {
    date: '1er déc.',
    body: `Connecte-toi depuis Sillage, pour tous les agents, aux serveurs MCP hébergés qui utilisent OAuth, comme Linear, Notion, Sentry, Cloudflare ou Atlassian.

**Serveurs MCP**
- Un serveur distant peut désormais utiliser la **connexion OAuth** : choisis-la dans Authentification en déclarant un serveur HTTP. La plupart des fournisseurs n'ont besoin de rien d'autre, car Sillage s'enregistre tout seul. Un identifiant client et une portée restent disponibles pour les fournisseurs qui le refusent.
- Chaque compte se connecte avec son propre compte chez le fournisseur, même sur un serveur global ou de projet : le jeton d'une personne ne sert jamais aux sessions d'une autre.
- Les jetons restent dans Sillage, chiffrés. Les agents passent par un relais local qui ajoute un jeton à jour et le renouvelle quand il expire.
- Les agents peuvent proposer des serveurs OAuth avec \`install_mcp_server\`.

**Correctifs**
- La connexion à Claude depuis l'interface fonctionne de nouveau avec Claude Code 2.1.330 et suivants.
- Au téléphone, la carte d'un serveur MCP ne coince plus son nom derrière le bouton Modifier.`,
  },
}
