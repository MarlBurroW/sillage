// The voice buoy shares the home page's lake. Lower the ridges behind the
// microphone so its sound travels through open sky on either side.
export function voiceCover(
  { dark, paper, blue, indigo, warm, edge, bright, border },
  { many, round, group, line, seg, shape, box, dot, symbol, cross },
  { sun, constellation, ranges, lake, forest, markers, boat },
) {
  const navy = dark ? '#172f6d' : '#1a3589'
  const steel = dark ? '#769ae8' : '#e5eeff'
  const gold = '#ffcb82'
  const orange = 'url(#sail)'
  const sky =
    box(0, 0, 1000, 600, 0, paper) +
    box(0, 0, 1000, 380, 0, 'url(#glow)') +
    group(box(0, 0, 1000, 380, 0, 'url(#grid)'), '', 0.17) +
    group(sun, 'translate(180 183) scale(.8) translate(-364 -206)') +
    group(constellation, 'translate(21 -20) scale(.77)') +
    line('M-3 222H117m-56 -10h55m14 0h36m-66 16h111M858 141h63m-87 9h43m9 0h114', edge, 2, 0.8) +
    many(5, (i) => cross(100 + i * 200, 39, 5, blue, 0.48)) +
    line('M29 193H971M778 112V379', edge, 1, 0.52, 'stroke-dasharray="3 7"') +
    group(ranges + markers, 'translate(0 76) scale(1 .8)', 0.67) +
    lake +
    forest

  // Bright points on the sound arcs echo the plotted route on the lake.
  const echoes = ['M634 158Q656 193 634 228', 'M660 126Q706 193 660 260', 'M690 95Q760 193 690 291']
    .map((d, i) => line(d, paper, 10, 0.77) + line(d, blue, 6 - i, 1 - i * 0.1))
    .join('')
  const sound =
    echoes +
    group(echoes, 'translate(1000 0) scale(-1 1)') +
    dot(683, 193, 9, paper, indigo, 2.5) +
    dot(683, 193, 4.5, warm) +
    dot(287, 135, 9, paper, indigo, 2.5) +
    dot(287, 135, 4.5, warm)

  const water =
    many(5, (i) => {
      const rx = 147 + i * 56
      const ry = 24 + i * 15
      return line(
        `M${500 - rx} 478a${rx} ${ry} 0 1 0 ${rx * 2} 0a${rx} ${ry} 0 1 0 ${-rx * 2} 0`,
        blue,
        2.1 - i * 0.23,
        0.7 - i * 0.12,
      )
    }) +
    many(42, (i) => {
      const x = 500 + Math.sin(i * 7) * (51 - i * 0.85)
      const width = (125 - 2 * i) * (1 + Math.cos(i * 17) * 0.6)
      const y = round(484 + i * 2.7)
      return seg(
        round(x - width / 2),
        y,
        round(x + width / 2),
        y,
        i % 4 ? warm : blue,
        i % 4 ? 2 : 3.2,
        0.78 - i * 0.018,
      )
    }) +
    group(boat, 'translate(153 405) scale(.22) translate(-515 -492)')

  const float =
    shape('M374 447Q374 423 409 413L456 404H544L591 413Q626 423 626 447L611 473Q518 486 389 473Z', navy, border, 3) +
    shape('M375 444Q378 416 453 410H547Q622 416 625 444Q532 466 375 444Z', orange) +
    shape('M401 429Q500 446 599 429Q577 408 500 408Q423 408 401 429Z', steel, border, 2.6) +
    shape('M408 431L446 435L428 450L388 444Z M591 431L554 435L572 450L612 444Z', bright) +
    line('M376 444Q500 470 624 444M387 468Q500 489 613 468', border, 3) +
    line('M383 452Q500 475 617 452', bright, 3.2) +
    line('M321 477h110m-53 -5h36m140 5h111m-82 -7h42m21 0h28', indigo, 2.3) +
    line('M415 477l-19 -4 -9 -9 -1 9 -15 -3 12 7 M565 478l25 -3 15 -13 -3 12 29 -6 -21 10', bright, 3.2)

  const yoke = 'M394 250V277A106 106 0 0 0 606 277V250'
  const support =
    box(483, 373, 34, 52, 4, steel, border, 3) +
    box(502, 375, 12, 46, 1, navy) +
    box(471, 393, 58, 12, 4, navy, border, 2.5) +
    box(457, 415, 86, 11, 5, navy, border, 2.8) +
    line(yoke, border, 27) +
    line(yoke, navy, 21) +
    line('M389 254V277A111 111 0 0 0 611 277V254', steel, 8) +
    line('M393 267V277A107 107 0 0 0 420 348', bright, 2.2) +
    box(374, 235, 252, 29, 8, navy, border, 3) +
    [394, 606].map((x) => dot(x, 249, 19, steel, border, 3) + dot(x, 249, 11, navy) + dot(x, 249, 6, warm)).join('')

  const body =
    box(417, 78, 166, 262, 76, orange, border, 3.4) +
    shape('M492 82A71 71 0 0 0 421 153V264Q421 303 456 323Q437 299 437 263V154Q437 109 492 82Z', gold) +
    shape(
      'M554 99Q565 123 565 151V260Q565 315 508 336Q579 328 579 264V154Q579 121 554 99Z',
      '#d7371a',
      'none',
      1,
      0.52,
    ) +
    line('M424 204V147Q424 114 455 97', bright, 3.6, 0.84) +
    many(7, (i) => {
      const y = 111 + i * 21
      const inset = [19, 6, 0, 0, 0, 0, 4][i]
      const slots = 'M' + (441 + inset) + ' ' + y + 'H483M517 ' + y + 'H' + (559 - inset)
      return group(line(slots, gold, 13), 'translate(0 2.3)') + line(slots, navy, 13)
    }) +
    line('M499 98V244', gold, 3, 0.96) +
    line('M422 255H578', gold, 2.8) +
    line('M422 259H578', '#cd4420', 2, 0.8) +
    group(shape(symbol, bright), 'translate(468 262) scale(.64)')

  return sky + water + sound + float + support + body
}
