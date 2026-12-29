/** One line: less of a thread than that says nothing. */
const MIN_THREAD_HEIGHT = 22

/** Between the parts of a card, as in wall.css. */
const GAP = 12

/** Two lines of an answer, beside what waits: less of it only crowds what has to be read. */
const WORTH_HEIGHT = 44

/** A step of the thread, in one line of its own or at the head of what it holds. */
const STEP = '.sg-tool-heading, .sg-tool-group-heading, .step-top'

/** How far down the edge that cuts a step goes for that step not to show at all, so that no line stands alone. */
function cutStep(thread: HTMLElement, edge: number): number {
  const row = [...thread.children].find((node) => node.getBoundingClientRect().bottom > edge + 0.5)
  if (!row) return 0
  const box = row.getBoundingClientRect()
  if (box.top >= edge - 0.5) return 0
  for (const step of row.matches(STEP) ? [row] : row.querySelectorAll(STEP)) {
    const { top, bottom } = step.getBoundingClientRect()
    // Folded, its frame goes with it.
    if (top < edge - 0.5 && bottom > edge + 0.5) return Math.ceil((box.height - (bottom - top) < 8 ? box.bottom : bottom) - edge)
  }
  return 0
}

/**
 * Says how much of the thread its box can show, which styles alone cannot tell: all of it, its end,
 * or too little to be worth a look. `--wall-cut` is the height of the step that its top cuts.
 */
export function markFit(box: HTMLDivElement | null) {
  const thread = box?.firstElementChild as HTMLElement | null | undefined
  if (!box || !thread) return
  const observer = new ResizeObserver(() => {
    const room = box.clientHeight
    const fit = thread.scrollHeight <= room + 1 ? 'whole' : room < MIN_THREAD_HEIGHT ? 'none' : 'end'
    box.dataset.fit = fit
    const cut = fit === 'end' ? cutStep(thread, box.getBoundingClientRect().top) : 0
    if (cut) box.style.setProperty('--wall-cut', `${cut}px`)
    else box.style.removeProperty('--wall-cut')
    box.toggleAttribute('data-cut', cut > 0)
  })
  observer.observe(box)
  observer.observe(thread)
  return () => observer.disconnect()
}

/**
 * What a short card gives up for its request or its decision, in `data-tight`: the end of the answer,
 * then the second line of what was asked, then all of it. Never what waits.
 */
export function giveWay(body: HTMLDivElement | null) {
  if (!body) return
  const ask = body.querySelector<HTMLElement>('.wall-tile-ask')
  const asks = body.querySelector<HTMLElement>('.wall-tile-request .sg-request')
  const observer = new ResizeObserver(() => {
    delete body.dataset.tight
    // A decision stands under the body, which has what it leaves.
    const below = asks ? asks.scrollHeight + asks.offsetHeight - asks.clientHeight + GAP : 0
    const room = body.clientHeight - parseFloat(getComputedStyle(body).paddingTop) - below
    if (room >= (ask ? ask.offsetHeight + GAP : 0) + WORTH_HEIGHT) return
    body.dataset.tight = '1'
    if (!ask || room >= ask.offsetHeight) return
    body.dataset.tight = '2'
    if (room >= ask.offsetHeight) return
    body.dataset.tight = '3'
  })
  observer.observe(body)
  if (asks) observer.observe(asks)
  return () => observer.disconnect()
}

/**
 * What a decision gives up on a short card, in `data-tight`: the end of its explanation, then all of it,
 * then the end of its question and the time that is left, which its window says too. Never an answer.
 */
export function keepAnswers(decision: HTMLElement | null) {
  if (!decision) return
  const observer = new ResizeObserver(() => {
    delete decision.dataset.tight
    for (const step of ['1', '2', '3']) {
      if (decision.scrollHeight <= decision.clientHeight + 1) return
      decision.dataset.tight = step
    }
  })
  observer.observe(decision)
  return () => observer.disconnect()
}
