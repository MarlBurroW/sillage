import type { SpokenLanguage } from '@sillage/protocol'

/**
 * What voice mode says and understands by itself, in each language one may speak to it. Apart from
 * the interface's catalogs: menus may be in English and the conversation in French. Everything else
 * heard comes from the agent, and everything else said goes to it.
 */
export interface Phrases {
  /** The language, as its speakers call it. */
  name: string
  /** Names for the references Sillage turns into links: « carte 12 ». */
  session: string
  card: string
  permission(tool: string): string
  /** What was read of a long command or address is not all of it. */
  cut: string
  /** An agent that asks without a word of what for. */
  unsaid: string
  yesNo: string
  screen: string
  unclear: string
  /** Read with a voice being tried. */
  sample: string
}

export const PHRASES: Record<SpokenLanguage, Phrases> = {
  en: {
    name: 'English',
    session: 'a session',
    card: 'card',
    permission: (tool) => `The agent wants to use ${tool}.`,
    cut: 'The rest is on the screen.',
    unsaid: 'It did not say anything more about this call.',
    yesNo: 'Shall I allow it? Yes or no.',
    screen: 'The agent needs an answer on the screen.',
    unclear: 'Sorry, yes or no?',
    sample: 'This is how I sound when I read you a reply.',
  },
  fr: {
    name: 'Français',
    session: 'une session',
    card: 'carte',
    permission: (tool) => `L'agent veut utiliser ${tool}.`,
    cut: "La suite est à l'écran.",
    unsaid: "Il n'a rien dit de plus sur cet appel.",
    yesNo: "Je l'autorise ? Oui ou non.",
    screen: "L'agent attend une réponse à l'écran.",
    unclear: 'Pardon, oui ou non ?',
    sample: 'Voilà à quoi je ressemble quand je te lis une réponse.',
  },
  de: {
    name: 'Deutsch',
    session: 'eine Sitzung',
    card: 'Karte',
    permission: (tool) => `Der Agent möchte ${tool} verwenden.`,
    cut: 'Der Rest steht auf dem Bildschirm.',
    unsaid: 'Mehr hat er zu diesem Aufruf nicht gesagt.',
    yesNo: 'Soll ich es erlauben? Ja oder nein.',
    screen: 'Der Agent braucht eine Antwort auf dem Bildschirm.',
    unclear: 'Wie bitte, ja oder nein?',
    sample: 'So klinge ich, wenn ich dir eine Antwort vorlese.',
  },
  es: {
    name: 'Español',
    session: 'una sesión',
    card: 'tarjeta',
    permission: (tool) => `El agente quiere usar ${tool}.`,
    cut: 'El resto está en la pantalla.',
    unsaid: 'No ha dicho nada más sobre esta llamada.',
    yesNo: '¿Lo autorizo? Sí o no.',
    screen: 'El agente espera una respuesta en la pantalla.',
    unclear: 'Perdona, ¿sí o no?',
    sample: 'Así sueno cuando te leo una respuesta.',
  },
  it: {
    name: 'Italiano',
    session: 'una sessione',
    card: 'scheda',
    permission: (tool) => `L'agente vuole usare ${tool}.`,
    cut: 'Il resto è sullo schermo.',
    unsaid: 'Non ha detto altro su questa chiamata.',
    yesNo: 'Lo autorizzo? Sì o no.',
    screen: "L'agente aspetta una risposta sullo schermo.",
    unclear: 'Scusa, sì o no?',
    sample: 'Ecco come suono quando ti leggo una risposta.',
  },
  nl: {
    name: 'Nederlands',
    session: 'een sessie',
    card: 'kaart',
    permission: (tool) => `De agent wil ${tool} gebruiken.`,
    cut: 'De rest staat op het scherm.',
    unsaid: 'Meer heeft hij over deze aanroep niet gezegd.',
    yesNo: 'Zal ik het toestaan? Ja of nee.',
    screen: 'De agent wacht op een antwoord op het scherm.',
    unclear: 'Sorry, ja of nee?',
    sample: 'Zo klink ik als ik je een antwoord voorlees.',
  },
  pt: {
    name: 'Português',
    session: 'uma sessão',
    card: 'cartão',
    permission: (tool) => `O agente quer usar ${tool}.`,
    cut: 'O resto está na tela.',
    unsaid: 'Ele não disse mais nada sobre esta chamada.',
    yesNo: 'Posso autorizar? Sim ou não.',
    screen: 'O agente espera uma resposta na tela.',
    unclear: 'Desculpe, sim ou não?',
    sample: 'É assim que eu soo quando leio uma resposta para você.',
  },
}

/** Words recognized at their plainest: lower case, no accents nor punctuation (`plain` in `answers.ts`). */
export interface Vocabulary {
  /** Stops the voice, not the work. */
  quiet: string
  /** Stops both. */
  stop: string
  /** Ends voice mode. */
  close: string
  please: string
  /** At the start of an answer to a yes or no. */
  yes: string
  no: string
  /** « Oui, mais pas sur main » grants something else than what was asked. */
  unless: string
  /** The first four choices of a list. */
  ordinals: [string, string, string, string]
}

/** Alternatives of regular expressions. English words are understood in every language. */
export const VOCABULARY: Record<SpokenLanguage, Vocabulary> = {
  en: {
    quiet: 'quiet|be quiet|hush|shush|silence|shut up',
    stop: 'stop|stop it|stop everything',
    close: '(?:exit|close|leave|end|stop|quit) (?:the )?(?:voice|hands free)(?: mode)?',
    please: 'please',
    yes: 'yes|yeah|yep|sure|ok|okay|go ahead|allow|approve|do it',
    no: 'no|nope|don t|do not|deny|cancel|never',
    unless: 'but|except|only|unless|instead|wait|not',
    ordinals: ['1|one|first', '2|two|second', '3|three|third', '4|four|fourth'],
  },
  fr: {
    quiet: 'chut|silence|tais toi',
    stop: 'stop|arrete|arrete toi|arrete tout',
    close: '(?:quitte|ferme|arrete|coupe|termine) (?:le )?(?:mode )?(?:vocal|voix|mains libres)',
    please: 's il te plait|s il vous plait',
    yes: 'oui|ouais|d accord|vas y|allez y|autorise|accepte|je (?:l )?autorise|je (?:l )?accepte|c est bon|bien sur',
    no: 'non|nan|refuse|je refuse|surtout pas|pas question|annule',
    unless: 'mais|sauf|seulement|uniquement|a condition|plutot|attends|pas',
    ordinals: ['un|une|premier|premiere', 'deux|deuxieme|second|seconde', 'trois|troisieme', 'quatre|quatrieme'],
  },
  de: {
    quiet: 'ruhe|still|sei still|pst|schweig',
    stop: 'stopp|halt|hor auf|anhalten|alles stoppen',
    close: '(?:beende|schlie(?:ss|ß)e?|verlasse|stoppe) (?:den )?(?:sprachmodus|voice mode)|(?:sprachmodus|voice mode) (?:beenden|schlie(?:ss|ß)en|verlassen)',
    please: 'bitte',
    yes: 'ja|jawohl|klar|sicher|genau|in ordnung|einverstanden|mach das|mach es|erlaube(?: es)?|genehmigt',
    no: 'nein|nee|nicht|niemals|auf keinen fall|abbrechen|ablehnen',
    unless: 'aber|ausser|außer|nur|sondern|warte|nicht|erst|stattdessen|wenn',
    ordinals: ['eins|ein|eine|erste[nrs]?', 'zwei|zweite[nrs]?', 'drei|dritte[nrs]?', 'vier|vierte[nrs]?'],
  },
  es: {
    quiet: 'silencio|callate|calla',
    stop: 'para|parate|detente|alto|para todo',
    close: '(?:cierra|sal|termina|desactiva|apaga) (?:del? |el )?modo (?:de )?voz',
    please: 'por favor',
    // Without its accent, « sí » is also « if »: alone, or before another word of consent.
    yes: 'si(?=$| (?:si|claro|vale|adelante|dale|hazlo|por|de acuerdo|autoriza|gracias))|claro|vale|adelante|dale|hazlo|de acuerdo|por supuesto|autoriza(?:lo)?|lo autorizo|permitelo',
    no: 'nunca|ni hablar|cancela|rechaza(?:lo)?|deniega(?:lo)?',
    unless: 'pero|excepto|salvo|solo|solamente|espera|no|menos|en cambio',
    ordinals: ['uno|una|primer[oa]?', 'dos|segund[oa]', 'tres|tercer[oa]?', 'cuatro|cuart[oa]'],
  },
  it: {
    quiet: 'silenzio|zitt[oa]|taci',
    stop: 'fermati|ferma|basta|ferma tutto',
    close: '(?:chiudi|esci dalla|termina|disattiva) (?:la )?modalita vocale',
    please: 'per favore|per piacere',
    yes: 'si(?=$| (?:si|certo|va|vai|d accordo|fallo|autorizza|procedi|per|grazie))|certo|va bene|d accordo|vai|fallo|autorizza(?:lo)?|lo autorizzo|procedi|consenti(?:lo)?',
    no: 'mai|annulla|rifiuta(?:lo)?|nega(?:lo)?',
    unless: 'ma|tranne|solo|soltanto|aspetta|non|invece|pero',
    ordinals: ['uno|una|prim[oa]', 'due|second[oa]', 'tre|terz[oa]', 'quattro|quart[oa]'],
  },
  nl: {
    quiet: 'stil|stilte|wees stil|sst',
    stop: 'hou op|stop ermee|stop alles|stop maar',
    close: '(?:sluit|verlaat|stop|beeindig) (?:de )?(?:spraakmodus|stemmodus)',
    please: 'alsjeblieft|alstublieft',
    yes: 'ja|jazeker|zeker|prima|goed|akkoord|oke|ga je gang|doe maar|doe het|sta (?:het )?toe|toestaan',
    no: 'nee|neen|nooit|niet|annuleer|weiger',
    unless: 'maar|behalve|alleen|wacht|niet|eerst|tenzij',
    ordinals: ['een|eerste', 'twee|tweede', 'drie|derde', 'vier|vierde'],
  },
  pt: {
    quiet: 'silencio|cala te|cala a boca|quieto',
    stop: 'para|pare|para tudo|pare tudo',
    close: '(?:fech[ae]|sa[ii]a? do|encerr[ae]|termin[ae]|desativ[ae]) (?:o )?modo (?:de )?voz',
    please: 'por favor',
    yes: 'sim|claro|pode|pode ser|de acordo|certo|ta bom|vai em frente|faz|faca|autoriz[aeo]|permit[ae]',
    no: 'nao|nunca|de jeito nenhum|cancel[ae]|recus[ae]|neg[au]e?',
    unless: 'mas|exceto|menos|so|somente|apenas|esper[ae]|nao',
    ordinals: ['um|uma|primeir[oa]', 'dois|duas|segund[oa]', 'tres|terceir[oa]', 'quatro|quart[oa]'],
  },
}
