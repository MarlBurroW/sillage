// Prints a script to paste in the console of a Chrome Web Store dashboard page, which fills it from
// `store/listing.md`: `--listing` for the Store listing page (description of the language being
// edited, category, links, images fetched from the website), `--privacy` for Privacy practices.
// The dashboard has no API for these pages, and Chrome lets no extension act on them. The scripts
// save nothing and print what they filled: the user checks the page, then saves the draft.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const listing = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../store/listing.md'), 'utf8')
const SITE = 'https://usesillage.dev/'

/** The ```text block after a heading or a bold line of listing.md. */
function block(after) {
  const start = listing.indexOf(after)
  if (start < 0) throw new Error(`listing.md has no “${after}”`)
  const from = listing.indexOf('```text\n', start) + '```text\n'.length
  return listing.slice(from, listing.indexOf('\n```', from))
}

/** Permission justifications, from the table under “Permission justifications”. */
function permissions() {
  const table = listing.slice(listing.indexOf('**Permission justifications**'), listing.indexOf('**Remote code:**'))
  const rows = table.split('\n').filter((line) => /^\| (`|Host)/.test(line))
  const entries = rows.map((line) => {
    const [name, text] = line.split('|').slice(1, 3).map((cell) => cell.trim())
    // Code spans are Markdown: the dashboard shows plain text.
    return [name.startsWith('Host') ? 'host' : name.replaceAll('`', ''), text.replaceAll('`', '')]
  })
  return Object.fromEntries(entries)
}

const literal = (text) => JSON.stringify(text)

const HELPERS = `  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const visible = (el) => el.offsetParent !== null
  const labelOf = (el) => [el.getAttribute('aria-label') || '', ...[...(el.labels || [])].map((l) => l.textContent),
    ...(el.getAttribute('aria-labelledby') || '').split(' ').map((id) => document.getElementById(id)?.textContent || '')].join(' ').trim()
  // The block of the question a radio button answers: the largest one holding its group alone.
  const questionOf = (radio) => {
    let block = radio
    for (let node = radio.parentElement; node && node !== document.body; node = node.parentElement) {
      const radios = [...node.querySelectorAll('input[type="radio"], [role="radio"]')]
      if (new Set(radios.map((el) => el.name || el.closest('[role="radiogroup"]'))).size > 1) break
      block = node
    }
    return block
  }
  // Native controls, then custom ones that do not wrap a native one: each control counted once.
  const controls = (type) => [...document.querySelectorAll('input[type="' + type + '"]'),
    ...[...document.querySelectorAll('[role="' + type + '"]')].filter((el) => !(el instanceof HTMLInputElement) && !el.querySelector('input[type="' + type + '"]'))]
  const textOf = (el) => (labelOf(el) || el.closest('label')?.textContent || el.textContent || el.parentElement?.textContent || '').replace(/\\s+/g, ' ').trim()
  const isOn = (el) => el.checked || el.getAttribute('aria-checked') === 'true'
  const TEXT_INPUT = 'input:not([type]), input[type="text"], input[type="url"]'
  const find = (selector, test) => [...document.querySelectorAll(selector)].filter(visible).find((el) => test.test(labelOf(el)))
  const fill = (el, value) => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    el.focus()
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
    el.blur()
  }
  const report = []`

function listingScript() {
  const description = { en: block('### Description (English)'), fr: block('### Description (French)') }
  return `(async () => {
  // Chrome Web Store dashboard, Store listing page. Generated from apps/browser-extension/store/listing.md.
  const DESCRIPTION = ${literal(description)}
  const IMAGES = ${literal(`${SITE}extension/`)}
${HELPERS}
  const lang = /fran|french/i.test(find('[role="combobox"]', /Langue|Language/)?.textContent || '') ? 'fr' : 'en'
  const description = find('textarea', /Description/)
  if (description) { fill(description, DESCRIPTION[lang]); report.push(['Description', lang]) } else report.push(['Description', 'not found'])
  const category = find('[role="combobox"]', /Catégorie|Category/)
  if (category) {
    category.click()
    // The list opens in an overlay, sometimes slowly; the developer tools category, however worded.
    let option = null
    for (let tries = 0; tries < 20 && !option; tries++) {
      await wait(150)
      option = [...document.querySelectorAll('[role="option"], mat-option')].find((el) => /d[ée]velopp|developer/i.test(el.textContent) && el.offsetParent !== null)
    }
    if (option) { option.click(); report.push(['Category', option.textContent.replace(/\\s+/g, ' ').trim()]) }
    else {
      const seen = [...document.querySelectorAll('[role="option"]')].map((el) => el.textContent.trim()).filter(Boolean).slice(0, 25).join(' | ')
      document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      report.push(['Category', 'option not found; options: ' + (seen || 'none')])
    }
  } else report.push(['Category', 'not found'])
  const homepage = find(TEXT_INPUT, /page d'accueil|Homepage/i)
  if (homepage) { fill(homepage, ${literal(SITE)}); report.push(['Homepage', ${literal(SITE)}]) }
  const support = find(TEXT_INPUT, /assistance|Support/i)
  if (support) { fill(support, 'https://github.com/MarlBurroW/sillage/issues'); report.push(['Support', 'GitHub issues']) }

  // Each image field names its size next to it: that tells which file goes where.
  const KINDS = [
    ['Icon', /\\b128\\s*[x×]\\s*128\\b/, ['icon-128.png']],
    ['Screenshots', /1\\s?280\\s*[x×]\\s*800|\\b640\\s*[x×]\\s*400\\b/, ['screenshot-1-agent-tab.png', 'screenshot-2-link.png', 'screenshot-3-settings.png']],
    ['Small promo tile', /\\b440\\s*[x×]\\s*280\\b/, ['promo-small-440x280.png']],
  ]
  const kindOf = (input) => {
    for (let node = input.parentElement, depth = 0; node && depth < 10; node = node.parentElement, depth++) {
      const matches = KINDS.filter(([, size]) => size.test(node.innerText || ''))
      if (matches.length === 1) return { kind: matches[0], box: node }
      if (matches.length > 1) return null
    }
    return null
  }
  const inputFor = (name) => [...document.querySelectorAll('input[type="file"]')].map((input) => ({ input, found: kindOf(input) })).find(({ found }) => found?.kind[0] === name)
  const load = async (name) => {
    const response = await fetch(IMAGES + name, { cache: 'no-store' })
    if (!response.ok) throw new Error(name + ' ' + response.status)
    return new File([await response.blob()], name, { type: 'image/png' })
  }
  const put = (input, files) => {
    const transfer = new DataTransfer()
    for (const file of files) transfer.items.add(file)
    input.files = transfer.files
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }
  for (const [name, , files] of KINDS) {
    const target = inputFor(name)
    if (!target) { report.push([name, 'field not found']); continue }
    // An image already uploaded is shown from Google's servers: running the script again adds no copy.
    if ([...target.found.box.querySelectorAll('img')].some((img) => /googleusercontent|^blob:/.test(img.src))) { report.push([name, 'already there']); continue }
    try {
      const loaded = await Promise.all(files.map(load))
      if (target.input.multiple || loaded.length === 1) put(target.input, loaded)
      else for (const file of loaded) { put(inputFor(name)?.input ?? target.input, [file]); await wait(3000) }
      report.push([name, files.join(', ')])
    } catch (err) {
      report.push([name, 'failed: ' + err.message])
    }
  }
  console.table(report)
  console.log('Check the page, then save the draft.')
})()`
}

function privacyScript() {
  const justification = permissions()
  const { host, ...perPermission } = justification
  return `(async () => {
  // Chrome Web Store dashboard, Privacy practices page. Generated from apps/browser-extension/store/listing.md.
  const SINGLE_PURPOSE = ${literal(block('**Single purpose**'))}
  const PERMISSIONS = ${literal(perPermission)}
  const HOST = ${literal(host)}
  const REMOTE_CODE = ${literal(block('**Remote code:**'))}
  const PRIVACY_POLICY = ${literal(`${SITE}extension-privacy.html`)}
${HELPERS}
  const filled = new Set()
  const fillArea = (test, value, name) => {
    const area = [...document.querySelectorAll('textarea')].filter(visible).find((el) => !filled.has(el) && test(labelOf(el)))
    if (!area) { report.push([name, 'not found']); return }
    fill(area, value)
    filled.add(area)
    report.push([name, 'filled'])
  }
  // Remote code first: its justification field appears once "Yes" is chosen.
  const radios = controls('radio')
  const yes = radios.find((el) => /^(Oui|Yes)\\b/i.test(textOf(el)) && /distan|remote/i.test(questionOf(el).innerText || ''))
  if (yes) {
    if (!isOn(yes)) yes.click()
    report.push(['Remote code', 'Yes'])
    await wait(800)
    const area = questionOf(yes).querySelector('textarea')
      ?? [...document.querySelectorAll('textarea')].filter(visible).find((el) => !el.value && /justif|distan|remote/i.test(labelOf(el)))
    if (area) { fill(area, REMOTE_CODE); filled.add(area); report.push(['Remote code justification', 'filled']) }
  } else report.push(['Remote code', 'choice not found'])
  fillArea((label) => /objectif unique|single purpose/i.test(label), SINGLE_PURPOSE, 'Single purpose')
  for (const [name, text] of Object.entries(PERMISSIONS)) fillArea((label) => new RegExp('\\\\b' + name + '\\\\b').test(label), text, name)
  fillArea((label) => /hôte|host/i.test(label), HOST, 'Host permissions')
  if (!report.some(([name]) => name === 'Remote code justification')) fillArea((label) => /distant|distance|remote/i.test(label), REMOTE_CODE, 'Remote code justification')
  // Data the extension handles, and the three certifications.
  const boxes = controls('checkbox')
  const check = (test, name) => {
    const matching = boxes.filter((el) => test.test(textOf(el)))
    for (const el of matching) if (!isOn(el)) el.click()
    report.push([name, matching.length ? matching.length + ' checked' : 'not found'])
  }
  check(/contenu.{0,12}sites? web|website content/i, 'Website content')
  check(/historique.{0,4}web|web history/i, 'Web history')
  check(/ne vends|ne transf[eè]re|n['’]utilise (pas|ni)|do not (sell|use|transfer)/i, 'Certifications')
  const policy = find(TEXT_INPUT, /confidentialité|privacy/i)
  if (policy) { fill(policy, PRIVACY_POLICY); report.push(['Privacy policy', PRIVACY_POLICY]) } else report.push(['Privacy policy', 'not found'])
  console.table(report)
  // What the script saw, to adjust it when the dashboard words things otherwise.
  console.log('Radios:\\n' + radios.map((el) => (isOn(el) ? '● ' : '○ ') + textOf(el).slice(0, 90) + '  ← ' + (questionOf(el).innerText || '').replace(/\\s+/g, ' ').slice(0, 90)).join('\\n'))
  console.log('Checkboxes:\\n' + boxes.map((el) => (isOn(el) ? '☑ ' : '☐ ') + textOf(el).slice(0, 120)).join('\\n'))
  console.log('Check the page, then save the draft.')
})()`
}

const which = process.argv[2]
if (which === '--listing') console.log(listingScript())
else if (which === '--privacy') console.log(privacyScript())
else throw new Error('usage: store-fill.mjs --listing | --privacy')
