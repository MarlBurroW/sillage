/**
 * Push notifications. Loaded with `importScripts` into the Workbox-generated service worker, adding
 * listeners while retaining generated precaching rather than maintaining the entire worker
 * manually. This script has no session and cannot refetch: every displayed value comes from the
 * server push payload.
 */

/**
 * Notification titles by kind in the device language: the server does not know UI language and this
 * script cannot access its catalog. Keep server-provided titles as fallback.
 */
const TITLES = {
  fr: {
    permission: 'Une autorisation est demandée',
    question: "L'agent te demande de choisir",
    elicitation: 'Un service demande une saisie',
    plan: 'Un plan attend ta validation',
    turnCompleted: "L'agent a terminé",
    decision: 'Décision à prendre',
    usageLimit: "Limite d'usage atteinte",
    credentialExpiry: 'Connexion Claude à renouveler',
    browserSite: 'Un site de profil demande ton attention',
    browserProfile: "Un profil de navigateur ne s'ouvre pas",
    terminal: 'Un terminal sonne',
    pullRequest: 'Pull request GitHub',
    scheduleFailed: 'Une tâche planifiée échoue',
    storage: 'Stockage',
    serverMemory: 'Sillage a manqué de mémoire',
    sessionMemory: 'Un processus a manqué de mémoire',
    sessionMemoryNear: 'Session proche de sa limite mémoire',
    update: 'Mise à jour disponible',
    test: 'Notification de test',
  },
  en: {
    permission: 'Approval requested',
    question: 'The agent is asking you to choose',
    elicitation: 'A service is asking for input',
    plan: 'A plan is waiting for approval',
    turnCompleted: 'The agent has finished',
    decision: 'Decision to make',
    usageLimit: 'Usage limit reached',
    credentialExpiry: 'Claude sign-in needs attention',
    browserSite: 'A profile site needs you',
    browserProfile: 'A browser profile does not open',
    terminal: 'A terminal rang',
    pullRequest: 'GitHub pull request',
    scheduleFailed: 'A scheduled task is failing',
    storage: 'Storage',
    serverMemory: 'Sillage ran out of memory',
    sessionMemory: 'A process ran out of memory',
    sessionMemoryNear: 'Session close to its memory limit',
    update: 'Update available',
    test: 'Test notification',
  },
}

/** Sillage's own button labels by name; a decision's options arrive as text. */
const ACTION_LABELS = {
  fr: { update: 'Mettre à jour', retry: 'Relancer', reconnect: 'Se reconnecter' },
  en: { update: 'Update', retry: 'Run again', reconnect: 'Sign in again' },
}

function language() {
  return (self.navigator.language || 'en').toLowerCase().startsWith('fr') ? 'fr' : 'en'
}

function titleOf(payload) {
  const kind = payload.siteState === 'unopened' ? 'browserProfile' : payload.memoryReason === 'near' ? 'sessionMemoryNear' : payload.kind
  return (kind && TITLES[language()][kind]) || payload.title
}

/** Buttons where the platform shows them (not Safari or iOS); pressing one opens Sillage, which confirms. */
function actionsOf(payload) {
  if (!payload.notificationId || !Array.isArray(payload.actions)) return []
  return payload.actions
    .map((action) => ({ action: action.id, title: (action.label && ACTION_LABELS[language()][action.label]) || action.text || '' }))
    .filter((action) => action.title)
}

function clock(ms) {
  return new Date(ms).toLocaleTimeString(self.navigator.language || 'en', { hour: '2-digit', minute: '2-digit' })
}

function bodyOf(payload) {
  const french = (self.navigator.language || 'en').toLowerCase().startsWith('fr')
  if (payload.kind === 'pullRequest' && Array.isArray(payload.pullEvents)) {
    const labels = french ? {
      failed: 'CI en échec', passed: 'CI réussie', changesRequested: 'Changements demandés', approved: 'Approbation',
      conflict: 'Conflit de fusion', comment: 'Commentaire', inline: 'Commentaire sur le code',
      dequeued: 'Sortie de la file de fusion', merged: 'PR fusionnée', closed: 'PR fermée',
    } : {
      failed: 'CI failed', passed: 'CI passed', changesRequested: 'Changes requested', approved: 'Review approved',
      conflict: 'Merge conflict', comment: 'Comment', inline: 'Line comment',
      dequeued: 'Left the merge queue', merged: 'PR merged', closed: 'PR closed',
    }
    const details = payload.pullEvents.map((key) => labels[key]).filter(Boolean)
    if (payload.pullPaused || !details.length) details.push(french ? 'Suivi en pause' : 'Monitoring paused')
    return [payload.body, details.join(' · ')].filter(Boolean).join('\n')
  }
  if (payload.kind === 'test') {
    return french ? 'Les notifications de Sillage arrivent bien sur cet appareil.' : 'Sillage notifications reach this device.'
  }
  if (payload.kind === 'usageLimit') {
    // Body is the conversation title; the times come separately so this device can format them.
    const lifted = typeof payload.resetsAt === 'number' ? (french ? `levée à ${clock(payload.resetsAt)}` : `lifts at ${clock(payload.resetsAt)}`) : null
    const resume =
      typeof payload.resumeAt === 'number'
        ? french ? `reprise à ${clock(payload.resumeAt)}` : `resumes at ${clock(payload.resumeAt)}`
        : french ? 'pas de reprise automatique' : 'no automatic resume'
    return [payload.body, [lifted, resume].filter(Boolean).join(' · ')].join('\n')
  }
  if (payload.kind === 'update' && typeof payload.version === 'string') {
    return french ? `Sillage ${payload.version} est disponible. Les nouveautés sont dans Réglages › À propos.` : `Sillage ${payload.version} is out. See what changed in Settings › About.`
  }
  if (payload.kind === 'serverMemory' && typeof payload.limitMb === 'number') {
    return french
      ? `Le serveur a atteint sa limite de ${payload.limitMb} Mo et a redémarré. Ressources montre comment l'augmenter.`
      : `The server reached its ${payload.limitMb} MB limit and restarted. Resources shows how to raise it.`
  }
  if (payload.kind === 'sessionMemory' && payload.memoryReason) {
    const limit = typeof payload.limitMb === 'number' ? (french ? `${Math.round(payload.limitMb / 1024)} Go` : `${Math.round(payload.limitMb / 1024)} GB`) : ''
    // The session's name leads: its title gave way to what happened.
    const why = french ? {
      near: `À ${limit}, le système arrêtera le processus le plus gourmand.`,
      session: `Limite de ${limit} atteinte : le système a arrêté un de ses processus.`,
      total: `L'ensemble des sessions a atteint ${limit} : le système a arrêté un de ses processus.`,
      machine: "La machine n'avait plus de mémoire : le système a arrêté un de ses processus.",
    } : {
      near: `At ${limit}, the system will end the process using the most memory.`,
      session: `${limit} limit reached: the system ended one of its processes.`,
      total: `All the sessions together reached ${limit}: the system ended one of its processes.`,
      machine: 'The machine had no memory left: the system ended one of its processes.',
    }
    return [payload.title, why[payload.memoryReason]].filter(Boolean).join('\n')
  }
  if (payload.siteState === 'unopened' && typeof payload.profileName === 'string') {
    return french ? `Ouvre le profil « ${payload.profileName} » dans Sillage pour voir pourquoi.` : `Open the profile “${payload.profileName}” in Sillage to see why.`
  }
  if (payload.kind === 'browserSite' && typeof payload.domain === 'string') {
    if (payload.siteState === 'challenge') {
      return french ? `${payload.domain} : une vérification anti-robot bloque la visite. Ouvre le profil dans Sillage pour la passer.` : `${payload.domain}: a bot check stopped the visit. Open the profile in Sillage to pass it.`
    }
    return french ? `${payload.domain} t'a déconnecté. Ouvre le profil dans Sillage pour te reconnecter.` : `${payload.domain} signed you out. Open the profile in Sillage to sign in again.`
  }
  if (payload.kind === 'credentialExpiry' && typeof payload.loginExpiresAt === 'string') {
    const date = new Date(payload.loginExpiresAt).toLocaleDateString(self.navigator.language || 'en')
    return french
      ? `La connexion de l'hôte expire vers le ${date}, parfois jusqu'à trois jours avant. Ouvre les comptes Claude dans Sillage.`
      : `The host sign-in expires around ${date}, sometimes up to three days earlier. Open Claude accounts in Sillage.`
  }
  return payload.body
}

self.addEventListener('push', (event) => {
  if (!event.data) return

  let payload
  try {
    payload = event.data.json()
  } catch {
    // Unreadable payload: show nothing instead of an empty notification, but swallow errors or the
    // browser disables the subscription.
    return
  }

  // Everything that waits for the person, on the installed app icon; no effect where the API is
  // unavailable. The open app counts the same things and corrects it.
  if (typeof payload.badge === 'number' && self.navigator.setAppBadge) {
    const shown = payload.badge > 0 ? self.navigator.setAppBadge(payload.badge) : self.navigator.clearAppBadge()
    shown.catch(() => {})
  }

  event.waitUntil(
    self.registration.showNotification(titleOf(payload), {
      body: bodyOf(payload),
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      // Keep one displayed notification per conversation using the server-supplied tag.
      tag: payload.tag,
      renotify: true,
      actions: actionsOf(payload),
      data: { url: payload.url, notificationId: payload.notificationId },
    }),
  )
})

/**
 * How long the app has to say it opened the page itself. A suspended one only reads its messages
 * once the system has brought it back, which on a phone takes well over a second.
 */
const OPEN_TIMEOUT_MS = 2_500

/** Asks a running app to go to `url` through its own router (`lib/open-outside.ts`). */
function openInside(client, url) {
  return new Promise((resolve) => {
    const channel = new MessageChannel()
    const timer = setTimeout(() => resolve(false), OPEN_TIMEOUT_MS)
    channel.port1.onmessage = () => {
      clearTimeout(timer)
      resolve(true)
    }
    client.postMessage({ type: 'sillage:open', url }, [channel.port2])
  })
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const data = event.notification.data || {}
  // A button opens the history on that notification, where Sillage confirms before acting.
  const url = event.action && data.notificationId
    ? `/notifications?act=${encodeURIComponent(`${data.notificationId}:${event.action}`)}`
    : data.url
  if (!url) return

  event.waitUntil(
    (async () => {
      // An open app takes it, the one in front first, rather than a second view of the same
      // conversation: loading the page again would lose what it shows and holds.
      const clients = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true }))
        .filter((client) => new URL(client.url).origin === self.location.origin)
      const client = clients.find((entry) => entry.focused) ?? clients.find((entry) => entry.visibilityState === 'visible') ?? clients[0]
      if (!client) return void (await self.clients.openWindow(url))

      // Refused where the system already brings the app forward by itself.
      const front = await client.focus().catch(() => client)
      if (await openInside(front, url)) return
      // Signed out, crashed, or an older build: the page is loaded, as a link would.
      await front.navigate(url).catch(() => self.clients.openWindow(url))
    })(),
  )
})
