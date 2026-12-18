import { DEFAULT_TOOL_STYLE, applyToolStyle, chosenToolStyle, knownToolStyle, setToolStyleFallback, subscribeToolStyle } from './tool-style'
import { DEFAULT_THINKING_DISPLAY, applyThinkingDisplay, chosenThinkingDisplay, knownThinkingDisplay, setThinkingDisplayFallback, subscribeThinkingDisplay } from './thinking-display'
import { applySessionRows, currentSessionRows, resolveSessionRows, subscribeSessionRows } from './session-rows'
import { useEffect, useLayoutEffect } from 'react'
import type { AppearancePrefs, WelcomeProfile } from '@sillage/protocol'
import {
  APPEARANCE_SETTINGS,
  applyAppearance,
  currentAppearance,
  subscribeAppearance,
  type AppearanceKey,
} from './appearance'
import { api } from './api'
import { applyFont, currentFonts, resolveFont, subscribeFonts } from './fonts'
import { SYNTAX_THEMES, applySyntaxTheme, currentSyntaxTheme, subscribeSyntaxTheme, type SyntaxTheme } from './syntax-theme'
import { THEMES, applyTheme, currentTheme, subscribeTheme, type Theme } from './theme'
import { useUserSettings } from './user-settings'
import { applyTypingIndicator, currentTypingIndicator, resolveTypingIndicator, subscribeTypingIndicator } from './typing-indicator'

/**
 * Theme, code palette, fonts, indicator, session rows and appearance sliders stored on the account. `localStorage`
 * remains the pre-hydration cache read by `index.html` to prevent default-color flashes. The
 * account is authoritative: apply its copy when received and send every local change back.
 */

/** Sliders move continuously: write only after the gesture settles. */
const PUSH_DELAY_MS = 500

let timer: ReturnType<typeof setTimeout> | null = null
let inFlight = 0
// True while applying the server copy: do not send that back as a local change.
let adopting = false

function snapshot(): AppearancePrefs {
  return {
    theme: currentTheme(),
    syntax: currentSyntaxTheme(),
    typingIndicator: currentTypingIndicator(),
    // Null until chosen, so the profile's default keeps applying on every device.
    toolStyle: chosenToolStyle(),
    thinkingDisplay: chosenThinkingDisplay(),
    sessionRows: currentSessionRows(),
    fonts: { ...currentFonts() },
    values: { ...currentAppearance() },
  }
}

function schedulePush(): void {
  if (adopting) return
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    push()
  }, PUSH_DELAY_MS)
}

function push(): void {
  inFlight += 1
  // Do not update query cache: the reply adds nothing to the sent data and reapplying it could undo
  // a newer gesture.
  void api
    .patch('/api/me/settings', { appearance: snapshot() })
    .catch(() => {
      // Offline or expired session: local cache retains settings and the next change retries sending.
    })
    .finally(() => {
      inFlight -= 1
    })
}

function adopt(prefs: AppearancePrefs): void {
  adopting = true
  try {
    const toolStyle = knownToolStyle(prefs.toolStyle)
    if (toolStyle !== chosenToolStyle()) applyToolStyle(toolStyle)
    const thinkingDisplay = knownThinkingDisplay(prefs.thinkingDisplay)
    if (thinkingDisplay !== chosenThinkingDisplay()) applyThinkingDisplay(thinkingDisplay)
    const sessionRows = resolveSessionRows(prefs.sessionRows)
    if (sessionRows !== currentSessionRows()) applySessionRows(sessionRows)
    const typingIndicator = resolveTypingIndicator(prefs.typingIndicator)
    if (typingIndicator !== currentTypingIndicator()) applyTypingIndicator(typingIndicator)
    // A missing or unknown family means the system stack, like a reset on another device.
    for (const slot of ['sans', 'mono'] as const) {
      const font = resolveFont(slot, prefs.fonts?.[slot])
      if (font !== currentFonts()[slot]) applyFont(slot, font)
    }
    // Ignore names removed since saving rather than applying them unchanged.
    if (prefs.theme && THEMES.includes(prefs.theme as Theme) && prefs.theme !== currentTheme()) {
      applyTheme(prefs.theme as Theme)
    }
    if (
      prefs.syntax &&
      SYNTAX_THEMES.includes(prefs.syntax as SyntaxTheme) &&
      prefs.syntax !== currentSyntaxTheme()
    ) {
      applySyntaxTheme(prefs.syntax as SyntaxTheme)
    }

    // Apply all known sliders, including defaults for omitted ones: a reset on another device must
    // reset this one too.
    const current = currentAppearance()
    const next: Partial<Record<AppearanceKey, number>> = {}
    for (const [name, setting] of Object.entries(APPEARANCE_SETTINGS) as [AppearanceKey, typeof APPEARANCE_SETTINGS[AppearanceKey]][]) {
      const stored = prefs.values[name]
      const value =
        typeof stored === 'number' ? Math.min(setting.max, Math.max(setting.min, stored)) : setting.fallback
      if (value !== current[name]) next[name] = value
    }
    if (Object.keys(next).length > 0) applyAppearance(next)
  } finally {
    adopting = false
  }
}

/**
 * Someone who said they are not technical reads what agents say and do, not how (card 285): no
 * reasoning and one line per sequence of calls, until they choose otherwise in Appearance.
 */
function adoptProfile(profile: WelcomeProfile | null): void {
  const novice = profile === 'nonTechnical'
  adopting = true
  try {
    setToolStyleFallback(novice ? 'sober' : DEFAULT_TOOL_STYLE)
    setThinkingDisplayFallback(novice ? 'hidden' : DEFAULT_THINKING_DISPLAY)
  } finally {
    adopting = false
  }
}

/** Mount once in the authenticated shell. */
export function useAppearanceSync(): void {
  const { data: settings } = useUserSettings()

  // Before the first paint of a thread, which would otherwise show the reasoning for a moment.
  const profile = settings?.onboarding?.answers.profile ?? null
  useLayoutEffect(() => adoptProfile(profile), [profile])

  useEffect(() => {
    const unsubscribe = [
      subscribeTheme(schedulePush),
      subscribeSyntaxTheme(schedulePush),
      subscribeTypingIndicator(schedulePush),
      subscribeToolStyle(schedulePush),
      subscribeThinkingDisplay(schedulePush),
      subscribeSessionRows(schedulePush),
      subscribeFonts(schedulePush),
      subscribeAppearance(schedulePush),
    ]
    return () => {
      for (const stop of unsubscribe) stop()
    }
  }, [])

  const appearance = settings?.appearance
  useEffect(() => {
    if (appearance === undefined) return
    // Never saved: adopt this browser's existing settings for the account instead of overwriting
    // them with defaults.
    if (appearance === null) {
      push()
      return
    }
    // A pending or in-flight send is newer than this copy.
    if (timer || inFlight > 0) return
    adopt(appearance)
  }, [appearance])
}
