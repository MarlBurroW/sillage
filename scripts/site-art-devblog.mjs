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

// v0.62.0 opens with the welcome conversation: a lighthouse hails a newcomer
// and lights the buoys that lead in, as its agent points out the interface.
export function welcomeCover(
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
    group(sun, 'translate(150 170) scale(.7) translate(-364 -206)') +
    group(constellation, 'translate(21 -20) scale(.77)') +
    line('M-3 222H97m-46 -10h45m14 0h36m-66 16h101M868 131h53m-77 9h43m9 0h104', edge, 2, 0.8) +
    many(5, (i) => cross(100 + i * 200, 39, 5, blue, 0.48)) +
    line('M29 193H971M240 112V379', edge, 1, 0.52, 'stroke-dasharray="3 7"') +
    group(ranges + markers, 'translate(0 76) scale(1 .8)', 0.67) +
    lake +
    forest

  // The beam reaches over the water toward the boat; the hails echo the voice cover's arcs.
  const beam =
    '<linearGradient id="beam" x1="1" x2="0">' +
    `<stop stop-color="${warm}" stop-opacity="${dark ? 0.3 : 0.24}"/><stop offset="1" stop-color="${warm}" stop-opacity="0"/>` +
    '</linearGradient>' +
    shape('M600 140L170 70V230L600 160Z', 'url(#beam)') +
    shape('M600 146L330 118V186L600 156Z', 'url(#beam)') +
    dot(600, 143, 70, 'url(#sunlight)')
  const hails = ['M548 126Q536 152 548 178', 'M526 106Q506 152 526 198', 'M502 86Q474 152 502 218']
    .map((d, i) => line(d, paper, 10, 0.77) + line(d, blue, 6 - i, 1 - i * 0.12))
    .join('')

  const buoy = (x, y, s) => group(
    shape('M-10 9Q0 15 10 9L6 -4H-6Z', navy, border, 2) +
    shape('M-8 3H8L7 -1H-7Z', orange) +
    line('M0 -4V-22', border, 2.4) + dot(0, -24, 4.5, gold, border, 2) +
    line('M-22 14h44m-38 6h30', blue, 1.6, 0.5),
    `translate(${x} ${y}) scale(${s})`)
  const route =
    line('M296 436C318 486 420 516 520 484', blue, 2.2, 0.7, 'stroke-dasharray="4 9"') +
    buoy(352, 496, 1.25) + buoy(438, 500, 1.35) +
    dot(352, 466, 11, 'none', warm, 2, 0.6) + dot(438, 467, 12, 'none', warm, 2, 0.6)

  const water =
    many(4, (i) => {
      const rx = 120 + i * 52
      const ry = 16 + i * 10
      return line(`M${600 - rx} 470a${rx} ${ry} 0 1 0 ${rx * 2} 0a${rx} ${ry} 0 1 0 ${-rx * 2} 0`, blue, 2 - i * 0.3, 0.6 - i * 0.12)
    }) +
    many(34, (i) => {
      const x = 600 + Math.sin(i * 7) * (40 - i * 0.8)
      const width = (100 - 2 * i) * (1 + Math.cos(i * 17) * 0.6)
      const y = round(478 + i * 3)
      return seg(round(x - width / 2), y, round(x + width / 2), y, i % 4 ? warm : blue, i % 4 ? 2 : 3, 0.7 - i * 0.018)
    }) +
    group(boat, 'translate(250 420) scale(.3) translate(-515 -492)')

  // A tapered tower: x at height y on each side, for the bands to follow its edges.
  const left = (y) => round(548 + (452 - y) * 0.072)
  const right = (y) => round(652 - (452 - y) * 0.072)
  const band = (top, bottom) =>
    shape(`M${left(bottom)} ${bottom}L${left(top)} ${top}H${right(top)}L${right(bottom)} ${bottom}Z`, orange, border, 2.4)
  const tower =
    shape('M470 476Q478 440 520 446Q540 420 580 432Q620 418 660 436Q706 430 730 476Z', navy, border, 3) +
    line('M494 466q16 -12 32 -6m80 -22q24 -6 40 10m22 8q14 -2 24 10', steel, 2.4, 0.7) +
    shape(`M548 452L${left(196)} 196H${right(196)}L652 452Z`, steel, border, 3.2) +
    band(232, 278) + band(330, 376) +
    line(`M${left(220)} 220V440`, bright, 3.4, 0.6) +
    line(`M${right(240) - 8} 244V440`, navy, 6, 0.18) +
    shape('M582 452V418a18 18 0 0 1 36 0V452Z', navy, border, 2.6) +
    group(shape(symbol, navy), `translate(572 288) scale(.56)`) +
    box(546, 182, 108, 16, 5, navy, border, 3) +
    line('M552 182V166H648V182M570 166V182M590 166V182M610 166V182M630 166V182', border, 2.6) +
    box(568, 118, 64, 50, 8, gold, border, 3) +
    box(578, 126, 44, 34, 5, '#fff3d6', border, 2) +
    dot(600, 143, 12, warm) + dot(600, 143, 5, bright) +
    line('M600 126V160', border, 2, 0.5) +
    shape('M556 120L600 80L644 120Z', orange, border, 3) +
    line('M600 80V70', border, 3) + dot(600, 66, 6, gold, border, 2.4)

  return sky + beam + water + route + hails + tower
}

// v0.63.0 follows pull requests: a boat leaves the main course for a lock,
// the beacon on the lock calls it back round to fix and return, and the
// keeper on the quay decides when the gate opens.
export function pullRequestCover(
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
    group(sun, 'translate(176 138) scale(.6) translate(-364 -206)') +
    group(constellation, 'translate(21 -20) scale(.77)') +
    line('M-3 232H97m-46 -10h45m14 0h36m-66 16h101M858 121h63m-87 9h43m9 0h114', edge, 2, 0.8) +
    many(5, (i) => cross(100 + i * 200, 39, 5, blue, 0.48)) +
    line('M29 193H971M300 112V379', edge, 1, 0.52, 'stroke-dasharray="3 7"') +
    group(ranges + markers, 'translate(0 76) scale(1 .8)', 0.67) +
    lake +
    forest

  // The courses on the water: the main one, the branch the boat took, the
  // loop it sails back round to push its fix, and the merge past the gate.
  const knot = (x, y, r = 9, mark = blue) => dot(x, y, r, paper, blue, 3) + dot(x, y, r * 0.42, mark)
  const courses =
    line('M-10 562H1010', blue, 3) +
    line('M54 562C112 562 96 488 156 488H352', blue, 3) +
    line('M336 488C340 556 214 560 214 520C214 498 236 489 270 488', indigo, 2.2, 0.8, 'stroke-dasharray="5 8"') +
    line('M258 480L272 488L258 496', indigo, 2.6, 0.9) +
    line('M466 488H508M806 490C852 492 852 562 892 562', blue, 2.2, 0.75, 'stroke-dasharray="4 9"') +
    knot(54, 562) + knot(250, 562, 7) + knot(560, 562, 7) + knot(740, 562, 7) +
    dot(892, 562, 12, paper, blue, 3) + dot(892, 562, 20, 'none', edge, 2, 0.6) +
    knot(274, 548, 8, warm) + dot(274, 548, 15, 'none', warm, 2, 0.6)

  const water =
    many(4, (i) => {
      const rx = 150 + i * 46
      const ry = 12 + i * 8
      return line(`M${640 - rx} 484a${rx} ${ry} 0 1 0 ${rx * 2} 0a${rx} ${ry} 0 1 0 ${-rx * 2} 0`, blue, 1.8 - i * 0.3, 0.55 - i * 0.11)
    }) +
    many(30, (i) => {
      const x = 548 + Math.sin(i * 7) * (30 - i * 0.7)
      const width = (80 - 2 * i) * (1 + Math.cos(i * 17) * 0.6)
      const y = round(492 + i * 2.6)
      return seg(round(x - width / 2), y, round(x + width / 2), y, i % 4 ? warm : blue, i % 4 ? 2 : 3, 0.66 - i * 0.02)
    }) +
    group(boat, 'translate(412 478) scale(.3) translate(-515 -492)')

  // The beacon calls the boat back: its light and hails reach over the water.
  const beam =
    '<linearGradient id="beacon" x1="1" x2="0">' +
    `<stop stop-color="${warm}" stop-opacity="${dark ? 0.3 : 0.24}"/><stop offset="1" stop-color="${warm}" stop-opacity="0"/>` +
    '</linearGradient>' +
    shape('M548 206L300 176V300L548 216Z', 'url(#beacon)') +
    dot(548, 208, 64, 'url(#sunlight)')
  const hails = ['M514 186Q504 208 514 230', 'M494 168Q476 208 494 248', 'M472 150Q446 208 472 266']
    .map((d, i) => line(d, paper, 10, 0.77) + line(d, blue, 6 - i, 1 - i * 0.12))
    .join('')
  const beacon =
    shape('M538 290L541.5 228H554.5L558 290Z', steel, border, 2.6) +
    shape('M539.6 262L540.7 244H555.3L556.4 262Z', orange) +
    line('M545 232V286', bright, 2, 0.6) +
    box(532, 220, 32, 10, 3, navy, border, 2.4) +
    box(536, 196, 24, 24, 5, gold, border, 2.4) +
    dot(548, 208, 6.5, warm) + dot(548, 208, 2.6, bright) +
    shape('M530 198L548 181L566 198Z', navy, border, 2.4) + dot(548, 177, 3.6, gold, border, 2)

  // The lock: two piers, a closed pair of gates and their balance beams,
  // painted like a barrier across the course.
  const pier = (x) =>
    box(x, 302, 48, 180, 4, navy, border, 3) +
    many(5, (i) => line(`M${x + 3} ${332 + i * 30}H${x + 45}M${x + (i % 2 ? 16 : 32)} ${302 + i * 30}V${332 + i * 30}`, steel, 1.6, 0.35)) +
    box(x - 7, 290, 62, 15, 4, steel, border, 2.6)
  const leaf = (x, flip) =>
    box(x, 320, 72, 160, 2, steel, border, 2.6) +
    many(5, (i) => line(`M${x + 4} ${344 + i * 24}H${x + 68}`, navy, 1.4, 0.3)) +
    line(flip ? `M${x + 66} 444L${x + 8} 328` : `M${x + 6} 444L${x + 64} 328`, navy, 4)
  const beamBar = (from, to) => {
    const left = Math.min(from, to)
    const width = Math.abs(to - from)
    return box(left, 293, width, 12, 6, bright, border, 2.6) +
      many(Math.floor(width / 34), (i) => box(round(left + 9 + i * 34), 295, 16, 8, 2, navy))
  }
  const gate =
    shape('M498 492Q504 472 530 474H750Q776 472 782 492Z', navy, border, 3) +
    leaf(568, false) + leaf(640, true) +
    box(570, 450, 140, 28, 0, blue, 'none', 1) + box(570, 450, 140, 28, 0, paper, 'none', 1) +
    group(box(570, 450, 140, 28, 0, blue), '', 0.28) + line('M570 450H710', blue, 2.4) +
    line('M640 320V478', border, 4) +
    pier(520) + pier(712) +
    box(566, 308, 148, 12, 3, navy, border, 2.6) +
    line('M568 290H712M580 290V308M610 290V308M640 290V308M670 290V308M700 290V308', border, 2.4) +
    box(590, 274, 12, 16, 2, steel, border, 2.2) + box(678, 274, 12, 16, 2, steel, border, 2.2) +
    beamBar(606, 448) + beamBar(674, 858)

  // The keeper's quay and hut, and the keeper at the end of the beam.
  const quay =
    many(4, (i) => line(`M${800 + i * 62} 324V${472 - (i % 2) * 8}`, border, 3.4)) +
    line('M800 390L862 420L924 390L986 420', border, 1.8, 0.45) +
    box(760, 318, 260, 10, 2, navy, border, 2.6) +
    group(
      shape('M0 62V24L32 0L64 24V62Z', steel, border, 3) +
      box(24, 36, 16, 26, 3, navy, border, 2.2) +
      box(8, 28, 12, 12, 2, gold, border, 2) + box(44, 28, 12, 12, 2, gold, border, 2) +
      line('M-6 26L32 -3L70 26', border, 4) + line('M50 8V-6', border, 3.4),
      'translate(918 256)') +
    group(
      dot(0, -42, 8, navy, border, 2.4) +
      shape('M-9 -30Q0 -34 9 -30L11 -2H-11Z', navy, border, 2.4) +
      line('M-5 -2V6M5 -2V6', border, 3.4) +
      line('M-8 -24L-24 -18M8 -26L-20 -22', border, 3.2),
      'translate(884 318) scale(1.15)')

  return sky + beam + water + courses + gate + quay + hails + beacon
}

// On the chart table, the dividers span two successive marks of the same voyage.
// A fold changes the bearing of every line on the paper, including the route.
export function chartCover(
  { dark, paper, blue, indigo, warm, edge, bright, shade },
  { many, group, line, seg, shape, box, dot, cross },
  { sun, constellation, ranges, lake, forest, markers, boat },
) {
  const rim = dark ? '#87a8ff' : '#173e98'
  const navy = dark ? '#122446' : '#dfe9ff'
  const brass = dark ? '#ffae64' : '#ec641c'
  const dash = 'stroke-dasharray="5 8"'
  const sky =
    box(0, 0, 1000, 600, 0, paper) +
    box(0, 0, 1000, 380, 0, 'url(#glow)') +
    group(box(0, 0, 1000, 380, 0, 'url(#grid)'), '', .18) +
    group(sun, 'translate(235 138) scale(.72) translate(-364 -206)') +
    group(constellation, 'translate(245 0) scale(.69)') +
    line('M-3 167H89m16 0h48m-81 -9h105M617 124h162m16 0h205m-300 9h52M96 27V362M526 32V392', edge, 1.4, .58, dash) +
    many(6, i => cross(96 + i * 143, 49, 5, blue, .5)) +
    group(ranges + markers, 'translate(0 60) scale(1 .843)', .84) + lake + forest +
    line('M0 449Q144 432 292 444T564 454Q734 457 846 430', blue, 2, .8, dash) +
    group(boat, 'translate(258 432) scale(.53) translate(-515 -492)')
  const mark = (x, y) => dot(x, y, 10, paper, blue, 2.5) + dot(x, y, 4.5, warm)
  const chart =
    shape('M-40 642L997 398L1090 425V640Z', navy, indigo, 3) +
    shape('M21 618L236 492L464 463L669 376L861 383L1040 302V640Z', shade, edge, 2) +
    shape('M8 617L234 480L463 451L663 361L855 367L1020 298V622Z', paper, rim, 3) +
    shape('M463 451L663 361L772 614H544Z', navy) +
    shape('M855 367L1020 298V628H969Z', navy) +
    line('M463 451L544 614M663 361L772 614M855 367L969 628', edge, 2) +
    many(8, i => group(line('M160 582Q195 524 279 521C373 517 352 489 393 479M684 402Q714 433 757 420T839 410M738 583Q770 538 849 538T988 451', blue, 1.3, .46), 'translate(' + i * 6 + ' ' + i * 7 + ')')) +
    many(4, i => seg(438 + i * 104, 511 - i * 30, 470 + i * 110, 579 - i * 28, edge, 1, .6)) +
    line('M202 615L314 554L426 534L493 514L586 471L688 421L792 438L879 423L1015 346', blue, 3.2, 1, dash) +
    mark(314, 554) + mark(426, 534) + mark(586, 471) + mark(792, 438) + mark(942, 387)
  const leg = (x, y) => {
    const angle = Math.atan2(696 - x, y - 183) * 180 / Math.PI
    const length = Math.hypot(x - 696, y - 183)
    return group(shape('M-5 -14L0 0L5 -14L4 -65H-4Z', rim, rim, 1.5) +
      box(-10, -length, 20, length - 48, 4, navy, rim, 3) +
      box(-10, -length, 8, length - 49, 2, edge) + box(-12, -70, 24, 21, 3, 'url(#sail)', rim, 2) +
      many(5, i => seg(-9, -73 - i * 8, 0, -73 - i * 8, rim, 1.5)),
    'translate(' + x + ' ' + y + ') rotate(' + angle + ')')
  }
  const divider =
    line('M590 474L861 578M796 439L1008 503', blue, 13, .12) +
    line('M632 313Q701 347 749 301', rim, 10) + line('M632 313Q701 347 749 301', paper, 5) +
    leg(586, 471) + leg(792, 438) +
    box(686, 108, 20, 72, 4, navy, rim, 3) + box(679, 95, 34, 39, 5, brass, rim, 3) +
    many(4, i => seg(685 + i * 7, 100, 685 + i * 7, 127, bright, 2, .78)) +
    dot(696, 183, 35, navy, rim, 3) + dot(696, 183, 27, 'url(#sail)', rim, 2) +
    dot(696, 183, 12, paper, rim, 2) + line('M689 188L703 178', rim, 3)
  return sky + chart + divider
}


// From the headland you can ask for a signal from the smaller light on
// the far shore. The timetable in the story belongs to the boat between them.
export function crossingCover(
  { dark, paper, blue, indigo, warm, edge, bright, shade },
  { many, group, line, seg, shape, box, dot, cross },
  { sun, constellation, ranges, lake, forest },
) {
  const rim = dark ? '#9ebcff' : '#183883'
  const navy = dark ? '#152c59' : '#1c3894'
  const wall = dark ? '#233f73' : '#fafaff'
  const lit = dark ? '#ffb35a' : '#ff7928'
  const shadow = dark ? '#142a52' : '#b5cafa'
  const mist = dark ? '#88b2ff' : '#fff'
  const dash = 'stroke-dasharray="6 8"'
  const sky =
    box(0, 0, 1000, 600, 0, paper) +
    box(0, 0, 1000, 380, 0, 'url(#glow)') +
    group(box(0, 0, 1000, 380, 0, 'url(#grid)'), '', .21) +
    group(sun, 'translate(550 214) scale(1.33) translate(-364 -206)') +
    group(constellation, 'translate(52 7) scale(.8)') +
    line('M-3 91H118m13 0h26M268 174H374m13 0h40M615 163H740m-39 9h75M774 97H1021M82 34V552M918 37V570', edge, 1.4, .75, dash) +
    many(7, i => cross(82 + i * 139.33, 54, 4.5, blue, .5)) +
    group(ranges, 'translate(0 42) scale(1 .89)', .89) + lake + forest

  const headland = (x, y, s, flip) => group(
    shape('M-338 -61L-187 -24L-139 -30L-52 -7L75 -4L122 16L152 19L183 44L223 73H-339Z', shadow, rim, 2.4) +
    shape('M-276 -41L-124 0L-56 -8L58 -3L107 14L66 8L87 41L105 50L61 43L20 12L-16 9L-104 22L-194 0Z', wall, rim, 1.8) +
    shape('M-297 18L-145 5L-82 21L-9 12L8 16L-28 37L21 48L42 73H-297Z', navy, rim, 2) +
    line('M-60 61L-24 47L-50 37L-93 34M19 48L89 57L107 73M102 39L130 43L159 64M142 20L160 44M125 54L140 73', rim, 2, .8) +
    line('M-200 72H225M-70 80H18m39 0h97m20 0h67M106 89h62', blue, 2.8) +
    many(9, i => seg(-152 + i * 34, 96 + (i % 3) * 11, -68 + i * 34, 96 + (i % 3) * 11, edge, 2, .65)),
    `translate(${x} ${y}) scale(${flip ? -s : s} ${s})`)

  const light = (x, y, s) => group(
    shape('M-54 0L-29 -196H29L54 0Z', wall, rim, 3.2) +
    shape('M13 -196H29L54 0H19Z', shadow) +
    shape('M-36 -141H36L40 -108H-40ZM-46 -64H46L50 -31H-50Z', navy, rim, 2.4) +
    line('M-51 -31L-30 -196M30 -196L54 0M-55 -4H55', rim, 2.8) +
    box(-11, -35, 22, 32, 3, shadow, rim, 2.5) +
    box(-6, -175, 12, 21, 5, navy, rim, 2.3) + box(-6, -94, 12, 21, 5, navy, rim, 2.3) +
    seg(0, -89, 0, -78, lit, 4) + seg(0, -169, 0, -158, mist, 4, .8) +
    box(-52, -205, 104, 10, 2, navy, rim, 2.7) +
    many(9, i => seg(-48 + 12 * i, -205, -48 + 12 * i, -225, rim, 1.8)) +
    line('M-51 -224H51M-49 -216H49M0 -268V-308', rim, 2.3) +
    dot(0, -308, 4, lit, rim, 2) +
    box(-29, -256, 58, 50, 2, shadow, rim, 2.8) +
    shape('M-40 -255L0 -288L40 -255Z', navy, rim, 3) +
    shape('M-33 -258L-1 -284L-10 -258Z', edge) +
    line('M-30 -246H30M-31 -213H31M-17 -248V-211M17 -248V-211', rim, 2.6) +
    dot(0, -230, 72, 'url(#sunlight)') +
    dot(0, -230, 28, 'none', lit, 2.4, .63) +
    dot(0, -230, 18, lit, rim, 2) + dot(0, -230, 9.5, '#fff2c9') +
    line('M-50 -251Q-62 -231 -50 -211M50 -251Q62 -231 50 -211', warm, 2.8),
    `translate(${x} ${y}) scale(${s})`)

  const crossing =
    shape('M-135 2L-85 -10L-7 -4L46 -12L95 -9L114 -14L84 15L-117 15Z', navy, rim, 2.7) +
    box(-95, -44, 168, 30, 2, wall, rim, 2.8) +
    box(-18, -72, 78, 28, 2, wall, rim, 2.4) +
    shape('M-116 -12V-27H92L97 -15Z', wall, rim, 2.4) +
    box(-73, -71, 22, 25, 2, lit, rim, 2.4) + box(-73, -72, 22, 8, 1, navy, rim, 2) +
    line('M-101 -46H80M-27 -73H66M16 -74V-104M0 -88H34', rim, 3) +
    shape('M17 -102L52 -97L17 -91Z', lit) +
    many(4, i => box(-11 + i * 17, -66, 12, 14, 1.5, navy, rim, 1.4)) +
    many(11, i => box(-88 + i * 14.6, -40, 9, 9, 1.4, i % 4 === 1 ? lit : navy)) +
    line('M-117 -10H104L98 -4H-114Z', lit, 3.4) +
    many(6, i => dot(-75 + i * 24, 6, 2.8, bright)) +
    line('M-244 13H129M-175 22H37m26 0h62M-64 34H67', blue, 3.2) +
    line('M80 14Q105 -2 125 2M91 15Q135 7 162 12M-143 13Q-171 2 -186 7Q-220 -2 -238 5', mist, 3.8) +
    many(4, i => seg(-65 + i * 27, 44 + (i % 2) * 12, -38 + i * 23, 44 + (i % 2) * 12, lit, 3, .72))

  const signal =
    line('M222 154C365 6 668 12 818 203', paper, 7, .82) +
    line('M222 154C365 6 668 12 818 203', blue, 2.6, 1, dash) +
    group(dot(0, 0, 25, paper, blue, 2.7) + dot(0, 0, 17, shade, rim, 1.5) +
      shape('M-10 -4H1L-2 -12L13 0L-2 12L1 4H-10Z', warm), 'translate(506 49) rotate(4)')
  return sky + signal +
    headland(818, 341, .6, true) + light(818, 341, .6) +
    headland(222, 384, 1, false) + light(222, 384, 1) +
    line('M-3 530C178 508 336 562 583 506S767 410 1012 435', rim, 1.7, .72, dash) +
    group(crossing, 'translate(581 489) scale(1.08)') +
    cross(82, 530, 7, blue, .9) + cross(918, 431, 7, blue, .9)
}
