# Gérer la bibliothèque de skills

> Garde des skills pour tes agents, globaux ou par projet, installe-les et mets-les à jour depuis des sources git et skills.sh, et laisse les agents proposer ceux dont ils ont besoin.

- Où : **Réglages › Skills** (adresse dans Sillage `/settings/skills`)
- Où : **Réglages du projet › Skills** (adresse dans Sillage `/p/:project?section=skills`)
- Où : **Réglages de la conversation › Bibliothèque de skills**
- Qui : Skills et sources globaux, un administrateur. Skills d’un projet, son propriétaire. Les membres et les autres comptes les lisent et s’en servent. Chacun répond à la proposition d’un agent dans sa propre conversation, si ses droits couvrent la portée.
- Éditions : Desktop et Server

Un skill est un ensemble d’instructions, parfois avec des scripts et des fichiers de référence, qu’un
agent charge quand une tâche s’y prête. Sillage garde une seule bibliothèque et la livre aux CLI comme
des skills natifs, sans rien écrire dans `~/.claude`, `~/.codex` ou `~/.config/opencode`. Tu écris ou
installes un skill une fois, et chaque agent qui gère les skills le reçoit : Claude Code, Codex,
OpenCode, Grok Build, Google Antigravity et GitHub Copilot CLI.

Un skill s’invoque avec sa commande, `/nom` dans Claude Code et OpenCode et `$nom` dans Codex, ou par
l’agent lui-même quand la description du skill correspond à la demande. La description est toujours
dans le contexte de l’agent, le reste du skill seulement quand il sert : écris-la comme un « quand
l’utiliser ».

La bibliothèque a deux niveaux :

| Niveau | Géré dans | Atteint |
| --- | --- | --- |
| Global | **Réglages › Skills** | Toutes les conversations de l’instance |
| Projet | **Réglages du projet › Skills** | Toutes les conversations de ce projet, en plus des skills globaux |

Le nom d’un skill doit être unique là où il est visible. Une conversation reprise directement dans un
CLI, hors de Sillage, n’a pas la bibliothèque.

## Installer un skill

1. Ouvre la page des skills du niveau voulu (la page des réglages pour un skill global, la section du
   projet pour un skill de projet) et va dans l’onglet **Découvrir**.
2. Tape ce que tu cherches dans **Rechercher un skill** et choisis où chercher
   (**Rechercher dans**) : **Mes sources** (les sources déjà ajoutées) ou,
   pour un administrateur, **Annuaire public · skills.sh** (l’annuaire public, y compris des dépôts
   pas encore ajoutés ; deux caractères au moins).
3. Lis la description d’un résultat, puis clique sur **Installer**. La boîte de
   dialogue donne la description entière, et les instructions du skill s’il vient d’une de tes
   sources ; choisis la **Destination** et clique sur **Installer le skill**.

Installer depuis un dépôt l’ajoute comme source, pour que le skill puisse être mis à jour plus tard.
Seul un administrateur peut ajouter une source, donc seul un administrateur installe depuis l’annuaire
public.

Tu peux aussi utiliser **Ajouter un skill** pour partir d’un **Nouveau skill** vierge, importer
une archive (**Importer une archive (.zip, .skill)…**) ou un dossier (**Importer un dossier…**), en prendre un ou
plusieurs dans une source (**Depuis un catalogue…**, où l’on coche des skills pour les installer
ensemble), ou rapatrier un skill déjà présent sur la machine (**Depuis cette machine…**) : le rapatrier
le copie dans la bibliothèque, donc chaque CLI le reçoit, et l’original reste où il est.

## Modifier et gérer un skill

Ouvre un skill depuis l’onglet **Installés**. Tu modifies son **Nom**
(aussi le nom de son dossier et sa commande), sa **Description** et ses instructions,
puis **Enregistrer** (<kbd>Ctrl</kbd>+<kbd>S</kbd> marche aussi, <kbd>⌘</kbd>+<kbd>S</kbd> sur Mac). Les
fichiers d’appui, scripts, références et ressources, sont listés à côté des instructions (sous
**Fichiers** sur un téléphone) : crée-les, envoie-les ou supprime-les. Sur ordinateur, tu
en modifies plusieurs et tu enregistres une fois, pour tous. Les agents ne les lisent que quand ils en
ont besoin.

Si le `SKILL.md` d’un skill est abîmé, ou si son nom ne correspond plus à son dossier, la liste et la
page du skill le disent et proposent de le réparer.

Le menu d’actions du skill propose **Désactiver** (le skill reste dans la bibliothèque
mais n’est pas livré ; sur ordinateur, l’interrupteur de sa ligne dans la liste le fait aussi), **Exporter (.zip)**, **Dupliquer…**,
**Déplacer…** (par exemple d’un projet vers la bibliothèque globale) et
**Supprimer**. Les sessions ouvertes suivent d’elles-mêmes les changements de la
bibliothèque, sans que tu les redémarres : Antigravity et Copilot relancent leur processus avant le
tour suivant, en gardant la conversation. Une note sur la page prévient quand un skill embarque des
scripts : l’agent les exécute avec ses propres droits sur l’hôte, dans chaque conversation qui charge
le skill. Lis un skill installé avant de lui faire confiance.

Tu peux lire tout skill que tu vois. Les skills globaux ne s’écrivent que par les administrateurs,
ceux d’un projet par son propriétaire.

## Garder les skills à jour

Un skill installé depuis une source se souvient d’où il vient. Dans l’onglet **Mises à jour**,
un administrateur clique sur **Rechercher les mises à jour** : Sillage liste les skills dont la source a une version plus
récente, et une étiquette les marque dans la liste. Clique sur **Voir les changements**
pour comparer, puis **Appliquer la mise à jour**, ou coche-en plusieurs et mets à jour la sélection. Un
skill que tu as modifié ici (**Modifié localement**) est exclu des mises à jour groupées :
relis-le seul, car appliquer la mise à jour écrase tes changements. Les fichiers importés n’ont pas de
source et se mettent à jour à la main.

L’onglet **Sources** (réglages globaux) liste les dépôts où puise la bibliothèque.
Tout le monde le voit ; les administrateurs en ajoutent un avec **Ajouter une source** (`owner/repo`
ou n’importe quelle URL git, avec une branche et un dossier facultatifs), et l’actualisent ou le
suppriment. Supprimer une source garde les skills qui en
viennent, sans mises à jour. Les dépôts privés utilisent tes [identifiants Git](secrets-and-git.md).

## Les skills du dépôt

L’onglet **Dépôt** d’un projet liste les skills trouvés dans le dossier du projet
(comme `.claude/skills` ou `.agents/skills`). Certains CLI lisent ces dossiers directement, pas tous.
Rapatrie-les dans la bibliothèque avec **Depuis cette machine…** pour donner les mêmes skills à chaque CLI.

## Laisser un agent trouver un skill

Quand tu demandes un skill, ou qu’une tâche en demande clairement un, un agent peut chercher parmi les
skills déjà dans la bibliothèque, tes sources et skills.sh, puis en proposer un. La proposition
apparaît dans la conversation avec le dépôt, le commit et le SKILL.md et les fichiers complets, pour que
tu lises ce que l’agent va suivre. Choisis la **Portée**
(**Projet** ou **Global**), puis clique sur
**Installer** ou **Refuser**. Rien n’est installé avant ta confirmation,
et le skill installé atteint la session sans que tu la redémarres.

Seul le propriétaire de la conversation répond. Les droits habituels s’appliquent : installer dans un
projet demande son propriétaire, en global un administrateur, et un dépôt qui n’est pas encore une
source demande aussi un administrateur. Sans les droits, tu peux quand même refuser.

## Couper la bibliothèque

Pour une seule conversation, ouvre **Réglages de la conversation** et mets **Bibliothèque de skills**
sur **Coupée** : le CLI ne voit alors que les skills qu’il trouve seul. Un
administrateur peut aussi désactiver la bibliothèque pour toute l’instance dans `config.toml`
(`[skills] library`) ; la page des skills l’indique alors.

Les outils de recherche et d’installation de skills font partie de la famille
**Configuration du projet**, voir [outils des agents](agent-tools.md).
