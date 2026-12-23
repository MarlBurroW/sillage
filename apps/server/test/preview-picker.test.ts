import assert from 'node:assert/strict'
import { test } from 'node:test'
import { injectPicker, PICKER_PATH } from '../src/previews/picker.js'

const TAG = `<script src="${PICKER_PATH}"></script>`

/** `|` marks where the picker is expected. */
function expectAt(marked: string) {
  assert.equal(injectPicker(marked.replace('|', '')), marked.replace('|', TAG))
}

test('the picker comes first in the head, else after <html>, the doctype, or at the start', () => {
  expectAt('<!doctype html><html><head>|<title>A</title></head></html>')
  expectAt('\uFEFF<!DOCTYPE html>\n<!-- built -->\n<html lang="fr" data-a="x>y">\n<HEAD\n lang="fr">|<title>A</title></HEAD></html>')
  expectAt('<head>|<title>A</title></head>')
  expectAt('<!doctype html><html lang="fr">|<title>A</title></html>')
  expectAt('<!doctype html>|<title>A</title>')
  expectAt('|<p>A</p>')
})

test('a <header>, or a <head> in a script or a comment, is not the head', () => {
  const script = '<script>app.innerHTML=`<header>A</header>`</script>'
  expectAt(`<!doctype html><html>|<div id="app"></div>${script}</html>`)
  expectAt(`<!doctype html>|${script}`)
  expectAt(`|${script}`)
  expectAt('<!doctype html><html>|<body><header>A</header></body></html>')
  expectAt('<!doctype html><html>|<script>frame.srcdoc="<html><head></head></html>"</script></html>')
  expectAt('<!doctype html><!-- <head> goes here --><html><head>|<title>A</title></head></html>')
})
