---
source: 9fd2e7c21af8
title: Donner aux agents des consignes partagées et une mémoire de projet
nav: Consignes et mémoire
summary: Écris les règles que suivent tous les agents, pour toi, pour tout le monde et par projet, et relis ce que les agents ont appris sur un projet.
who: Consignes globales, un administrateur. Consignes et mémoire d’un projet, son propriétaire ; les membres les lisent. Consignes et mémoire personnelles, chaque compte.
editions: [desktop, server]
where: ["{{ui:settings.title > settings.section.instructions}} | /settings/consignes", "{{ui:project.settings.title > project.section.instructions}} | /p/:project?section=instructions", "{{ui:project.settings.title > project.section.memory}} | /p/:project?section=memory", "{{ui:conversation.instructions}}", "{{ui:discussions.memory}} | /discussions/memory"]
keywords: [garder la mémoire entre les sessions, règles, conventions, SILLAGE.md, AGENTS.md, CLAUDE.md, prompt système, notes, MEMORY.md, retenir, contexte, préférences, profil]
features: [instructions, memory, personal-instructions]
related: [agent-tools, skills, projects, personal-discussions, mcp-servers]
---

Deux choses déterminent ce que chaque agent sait avant de se mettre au travail. Les **consignes** sont
les règles que tu fixes : conventions, commandes à lancer, choses à ne jamais faire. La **mémoire**,
c’est ce que les agents notent eux-mêmes en travaillant : une préférence, une décision et sa raison, un
piège. Sillage garde les deux et les remet au CLI de chaque conversation : Claude Code, Codex,
OpenCode, Grok Build, Antigravity et Copilot reçoivent le même texte.

Les agents voient les consignes comme un fichier nommé SILLAGE.md, ce qui leur donne le poids d’un
CLAUDE.md ou d’un AGENTS.md. Ce fichier n’existe ni dans ton dépôt ni ailleurs sur le disque : le texte
vit dans la base de données de Sillage, et rien n’est ajouté à ton dépôt.

Il existe trois sortes de consignes, que les agents reçoivent dans cet ordre :
{{ui:instructions.tab.global}}, {{ui:instructions.tab.personal}} et celles du projet. Dans les réglages,
chacune a son onglet (une carte avec son icône sur un téléphone et dans une conversation).

## Écrire tes consignes personnelles

Tes consignes personnelles suivent ton compte dans toutes les conversations que tu ouvres, sur tous
les projets et avec tous les CLI : comment les agents doivent te parler, comment tu aimes travailler.
Chaque compte a les siennes, et personne d’autre ne modifie les tiennes.

1. Ouvre {{ui:settings.title > settings.section.instructions}} et choisis {{ui:instructions.tab.personal}}.
2. Écris dans l’éditeur (Markdown, jusqu’à 40 000 caractères), avec l’aperçu pour vérifier le résultat.
3. Clique sur {{ui:instructions.save}}.

Les agents les reçoivent après les consignes globales et avant celles du projet. Dans un projet
partagé, les sessions de chaque membre reçoivent les siennes.

## Écrire les consignes globales

Les consignes globales atteignent toutes les sessions de tous les projets de l’instance, quel que soit
le compte qui les ouvre.

1. Ouvre {{ui:settings.title > settings.section.instructions}} et choisis {{ui:instructions.tab.global}}.
2. Écris dans l’éditeur et clique sur {{ui:instructions.save}}.

Seuls les administrateurs peuvent les modifier ; tous les autres les lisent
({{ui:instructions.global.readonly}}). Sous l’éditeur, Sillage indique qui a modifié en dernier, une
personne ou une session.

## Écrire les consignes d’un projet

Les consignes d’un projet s’ajoutent aux globales, pour ce projet seulement.

1. Ouvre {{ui:project.settings.title > project.section.instructions}}, ou choisis
   {{ui:conversation.instructions}} dans le menu {{ui:toolbar.more}} de l’en-tête d’une conversation,
   qui ouvre le même texte dans une boîte de dialogue avec les trois cartes :
   {{ui:instructions.tab.global}}, {{ui:instructions.tab.personal}} et {{ui:instructions.tab.project}}.
   Dans les réglages, l’onglet {{ui:instructions.tab.projects}} liste tes projets, avec l’endroit où
   chacun garde son texte : un clic sur l’un d’eux mène ici.
2. Écris les consignes et clique sur {{ui:instructions.save}}. Un texte pas encore enregistré t’attend
   pendant que tu regardes une autre page, tant que tu ne recharges pas Sillage.

Seul le propriétaire du projet peut les modifier. Les membres les lisent.

### Les garder dans Sillage ou dans le dépôt

Chaque projet choisit où vivent ses consignes ({{ui:instructions.mode}}) :

- {{ui:instructions.mode.sillage}} : le texte est gardé dans Sillage et injecté dans chaque CLI. Les
  `CLAUDE.md` et `AGENTS.md` du dépôt sont ignorés par les agents, sans être modifiés, pour que rien
  n’arrive en double.
- {{ui:instructions.mode.repo}} : la partie du projet est l’`AGENTS.md` (ou le `CLAUDE.md`) du dépôt,
  que tu versionnes avec le code et que les CLI lisent eux-mêmes. L’éditeur modifie ce fichier
  directement, et le crée au premier enregistrement. Sillage n’ajoute alors que les consignes
  globales et personnelles.

À la création d’un projet, le choix par défaut {{ui:instructions.mode.auto}} prend le dépôt s’il a
déjà un de ces fichiers, Sillage sinon. Pour changer ensuite, le propriétaire clique sur
{{ui:instructions.place.change}} sur la carte {{ui:instructions.tab.project}} en haut de la section,
choisit l’emplacement et clique sur {{ui:instructions.place.apply}}.

Pour faire passer dans Sillage un projet qui lit les fichiers de son dépôt, utilise
{{ui:instructions.migrate.action}} : Sillage copie le texte des fichiers dans les consignes du projet
et les agents arrêtent de lire les fichiers. Les fichiers restent dans le dépôt, intacts, et tu peux
revenir au mode dépôt à tout moment.

> [!NOTE]
> Certains CLI lisent les fichiers du dépôt quoi que fasse Sillage. Antigravity et Copilot chargent
> eux-mêmes l’`AGENTS.md` du dépôt (et `GEMINI.md` ou `CLAUDE.md`), sans que Sillage puisse les
> masquer : si tu gardes les consignes dans Sillage et que le dépôt contient un tel fichier, les deux
> atteignent le modèle.

## Laisser un agent modifier les consignes

Demande à un agent de revoir les consignes (« ajoute qu’on utilise pnpm ») : il les lit et les réécrit
avec ses outils de consignes. La partie d’un projet peut être écrite ainsi quand le projet garde ses
consignes dans Sillage ; ta partie personnelle depuis n’importe laquelle de tes conversations
(« dans toutes mes conversations, explique le jargon ») ; la partie globale seulement depuis la
conversation d’un administrateur. En
mode dépôt, l’agent modifie le fichier du dépôt avec ses propres outils. Ces outils se coupent avec la
famille {{ui:agentTools.family.instructions}}, voir [outils des agents](agent-tools.md).

## Quand un changement atteint les agents

Un changement s’applique aux sessions qui démarrent ensuite. Une session déjà ouverte garde la version
reçue : Claude Code jusqu’à son prochain compactage, Grok Build pour toute la vie de la session. Codex
et Copilot reçoivent le nouveau texte quand leur session redémarre son CLI, et OpenCode à chaque
message, donc il voit une modification dès le suivant.

## Relire et corriger la mémoire d’un projet

Les agents écrivent dans la mémoire du projet quand ils apprennent quelque chose dont les sessions
suivantes auront besoin. C’est un dossier de notes par projet, partagé par tous les CLI et tous les
worktrees du projet : ce que l’un apprend, les autres le savent. Un index, `MEMORY.md`, est chargé au
début de chaque session.

1. Ouvre {{ui:project.settings.title > project.section.memory}}.
2. Parcours les notes, ou cherche dans leurs noms et leur contenu avec {{ui:memory.search}}.
3. Ouvre une note pour la lire ou la modifier, puis clique sur {{ui:instructions.save}}. Supprime-en
   une avec son bouton de suppression ({{ui:memory.delete.confirm}}) : elle quitte la mémoire avec sa ligne de l’index, et les
   sessions suivantes ne la voient plus.

Corrige ou supprime une note devenue fausse : sinon elle continue d’orienter les sessions suivantes avec
l’autorité d’un fait. Seul le propriétaire du projet peut modifier ou supprimer des notes ; les membres
les lisent.

La première fois, la mémoire que Claude Code tenait déjà pour le dossier du projet est copiée une
seule fois ; l’original reste où il était.

### Choisir où vit la mémoire

Pour le propriétaire du projet, le bouton {{ui:memory.options}}, en haut de la section mémoire,
propose {{ui:memory.mode}} :

- {{ui:memory.mode.sillage}} : une mémoire pour le projet, partagée par chaque CLI et chaque worktree,
  lisible ici.
- {{ui:memory.mode.native}} : Sillage ne gère rien pour ce projet. Chaque CLI garde sa propre mémoire à
  sa façon, et la section n’affiche aucune note.

Comment chaque CLI utilise la mémoire partagée : Claude Code traite le dossier comme sa mémoire
habituelle et écrit les notes sans demander. Les autres CLI reçoivent l’index et lisent les notes dans
le dossier, et ils écrivent avec les outils mémoire de Sillage. Ces outils restent disponibles quel que
soit ton choix dans [outils des agents](agent-tools.md).

## Mémoire personnelle

Les conversations hors projet ([discussions personnelles](personal-discussions.md)) ont une mémoire à
elles, partagée entre elles et privée à ton compte. Ouvre {{ui:discussions.memory}} dans l’espace
Discussions, relis ou modifie les notes, crées-en une avec {{ui:discussions.memory.add}}, et consulte les
{{ui:discussions.memory.history}}, celles des agents comprises.

La mémoire personnelle n’atteint que les discussions personnelles. Une règle que tu veux dans toutes
tes conversations, projets compris, va dans tes consignes personnelles.

> [!TIP]
> Consignes ou mémoire ? Les consignes sont des règles que tu fixes et veux voir suivies. La mémoire,
> c’est ce que les agents apprennent en chemin. Une règle que tout agent doit suivre va dans les
> consignes, pas dans la mémoire.
