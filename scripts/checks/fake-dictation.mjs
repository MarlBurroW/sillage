// Chromium exposes recognition in headless mode, without a service behind it.
// The final result can replace an interim hypothesis as the microphone closes.
export async function fakeDictation(page, enabled = false) {
  await page.context().addInitScript((enabled) => {
    if (enabled) localStorage.setItem('sillage.dictation', 'browser')
    if (sessionStorage.getItem('without')) {
      delete window.webkitSpeechRecognition
      delete window.SpeechRecognition
      return
    }
    window.SpeechRecognition = window.webkitSpeechRecognition = class {
      start() {
        window.recognition = this
        setTimeout(() => {
          if (window.refused) { this.onerror({ error: window.refused }); this.onend() } else this.onstart()
        }, 50)
      }
      stop() {
        setTimeout(async () => {
          await this.hold
          if (this.finalWords) this.hears(this.finalWords)
          if (this.failure) this.onerror({ error: this.failure })
          this.onend?.()
        }, 50)
      }
      abort() {}
      hears(...texts) { this.onresult({ results: texts.map((transcript) => [{ transcript }]) }) }
    }
  }, enabled)
}
