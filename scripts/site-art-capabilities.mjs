// The stationary part of each home drawing. The SVG in the page carries
// its moving parts in the same coordinates, including the agents' marks.
// The four narrow drawings have extra water on each side for wide phones.
export function capabilityDrawings(
  { bg, blue, indigo, ink, warm, shade, edge, ice, bright },
  { many, round, group, line, seg, shape, box, dot, symbol, mountain, pineAt },
) {
  const sail = 'url(#sail)'
  const dash = 'stroke-dasharray="2 5"'
  const pen = (d, w = 1.5) => line(d, indigo, w)
  const surface = (d, fill = bg, w = 1.5) => shape(d, fill, indigo, w)
  const ellipse = (x, y, w, h, color, a = 1) =>
    `<ellipse cx="${x}" cy="${y}" rx="${w}" ry="${h}" fill="${color}" opacity="${a}"/>`
  const cross = (x, y, r = 4) => line(`M${x - r} ${y}h${r * 2}m-${r} -${r}v${r * 2}`, blue, 1, .6)
  const knot = (x, y, r = 4, color = blue) =>
    dot(x, y, r, bg, indigo, 1.3) + dot(x, y, r * .46, color)
  const rays = (n, r, l, w, c) =>
    many(n, (i) => group(seg(0, -r, 0, l - r, c, w), `rotate(${i * 360 / n})`))
  const glow = (x, y, r) => dot(x, y, r, 'url(#sunlight)')
  const sun = (x, y, r) =>
    glow(x, y, r * 2.8) +
    `<g data-day="">${dot(x, y, r, '#ffebcf', warm, 1)}${dot(x, y, r - 1, 'url(#hatch)')}</g>` +
    `<g data-night="">${group(shape('M-3 -20A20 20 0 1 0 19 6A20 20 0 0 1 -3 -20Z', '#bdd3ff', blue), `translate(${x} ${y}) scale(${r / 20})`)}</g>`

  // A contour crosses the frame, so the chart continues out to its edges.
  const shore = (t) => {
    const d = 'M-48 114Q-5 80 25 86C93 97 55 38 114 42S167 8 213 -17L-48 -17Z'
    return group(
      many(8, (i) => {
        const shift = 7 - i
        return group(shape(d, i === 7 ? shade : 'none', blue, i === 7 ? 1.2 : .9, i === 7 ? .76 : .16 + .035 * i),
          `scale(${round(1 + .096 * shift)} ${round(1 + .076 * shift)}) translate(${shift * 1.8} ${shift * 3})`)
      }) +
      shape('M-18 79C42 58 38 85 60 43S144 43 171 -9H-18Z', blue, 'none', 1, .12) +
      line('M-6 69C42 51 24 72 56 33S121 42 150 -3', blue, 1, .4) +
      dot(100, 26, 6, 'none', indigo, 1.2, .5) + cross(100, 26, 2.5), t)
  }
  const ripples = (x, y, w, a = .45) =>
    group(line(`M0 0h${w}m7 0h3m-${w * .5} 6h${round(.65 * w)}M-5 5h6`, edge, 1), `translate(${x} ${y})`, a)
  const channel =
    shore('translate(0 -10) scale(.93 .65)') + shore('translate(640 234) scale(-.91 -.65)') +
    line('M85 -2V229M555 -2V229M-2 112H642M320 14V200', edge, 1, .65, dash) +
    cross(522, 24, 4) + cross(85, 193, 5) + cross(236, 191, 3) + cross(440, 82, 3) +
    ripples(337, 21, 33) + ripples(476, 134, 20) + ripples(101, 139, 16) + ripples(19, 167, 21) +
    ripples(134, 196, 32) + ripples(526, 63, 24) + ripples(593, 42, 18) + ripples(242, 90, 12) +
    group(
      dot(0, 0, 25, 'none', edge, 1) + dot(0, 0, 19, 'none', blue, .8) +
      rays(12, 24, 2, 1.4, indigo) + line('M0 -36V36M-36 0H36', blue, 1) +
      group(surface('M0 -27L6 0L0 27L-6 0Z', bg, 1.2) + shape('M0 -27L6 0H-6Z', warm) + knot(0, 0, 3),
        'rotate(27)'), 'translate(578 31) scale(.74)', .8) +
    line('M-5 112H66M574 112H645', blue, 1.65) +
    line('M66 112C114 112 112 47 161 47H480C528 47 526 112 574 112M66 112H574M66 112C114 112 112 177 161 177H480C528 177 526 112 574 112', blue, 1.65) +
    line('M66 106C109 106 108 41 161 41H216M66 118C109 118 108 183 161 183H252M503 104H575', edge, .9, .7) +
    dot(66, 112, 17, 'none', blue, .9, .4) + knot(66, 112, 9.5) +
    glow(574, 112, 37) + line('M574 111V71', indigo, 2) +
    shape('M575 71C587 65 598 80 608 71C597 92 586 79 575 87Z', sail, warm, 1.1) +
    knot(574, 112, 9.5, warm) + dot(574, 71, 2.4, warm)

  // A checkpoint is enlarged by the lens, in the middle of a continuous branch.
  const graph =
    shore('translate(387 258) scale(-.77 -.67)') +
    line('M-10 91H330M47 22V165M146 17V197M264 18V164', edge, 1, .6, dash) +
    cross(47, 42) + cross(264, 21) + cross(146, 196) +
    line('M-8 91H327M47 91C76 91 62 149 96 149H151C181 149 174 91 207 91', indigo, 1.7) +
    line('M-8 91H327', blue, 1.3) +
    knot(47, 91, 6) + knot(96, 149, 5) + knot(264, 91, 6) +
    ripples(35, 177, 27) + ripples(253, 57, 14) +
    group(
      dot(0, 4, 60, shade) +
      surface('M-10 50H10V88H-10Z', shade) + box(-14, 70, 28, 73, 8, indigo, indigo, 1.5) +
      box(-12, 70, 24, 70, 7, sail, ink, 1.5) + line('M-5 82V126', bright, 2.6, .76) +
      box(-13, 69, 26, 10, 3, bg, indigo, 1.6) +
      dot(0, 0, 59, blue, indigo, 1.6) + dot(0, -3, 59, bg, indigo, 1.8) +
      dot(0, -3, 51, ice, indigo, 1.5) + line('M-47 -37A57 57 0 0 1 27 -53', edge, 1.6, .7),
      'translate(146 91) rotate(-46)') +
    line('M93 89H195', blue, 3.2) +
    line('M115 71l18 -19M120 77l21 -23M174 116l8 -8', bright, 4.5, .76) +
    dot(144, 89, 20, bg, blue, 2.5) + dot(144, 89, 10, sail)

  // Both screens have the same wallpaper. Neither depicts application UI.
  const wallpaper = (x, y, w, h) => group(
    shape('M0 78L23 52L37 60L65 23L89 57L104 44L141 79L164 58L200 76V100H0Z', shade) +
    line('M0 78L23 52L37 60L65 23L89 57L104 44L141 79L164 58L200 76', blue, 1.7, .53) +
    line('M0 86H200M116 80l12 -7 11 8 25 -15 36 18', edge, 2, .8),
    `translate(${x} ${y}) scale(${w / 200} ${h / 100})`)
  const devices =
    line('M-34 75H183M237 39H321', edge, 1, .7, dash) +
    sun(92, 63, 24) + cross(209, 31) + cross(37, 46, 3) +
    mountain([-30, 134, 9, 78, 42, 99, 73, 83, 110, 108, 146, 98, 167, 107, 205, 70, 220, 80, 259, 54, 300, 91, 321, 63, 345, 122],
      'remote', 8, blue, .56, 144) +
    box(-18, 144, 355, 54, 0, 'url(#lake)') +
    line('M-20 144H364', blue, 1, .55) +
    group(pineAt(4, 144, 42) + pineAt(14, 144, 35) + pineAt(21, 144, 50) +
      pineAt(300, 144, 38) + pineAt(309, 144, 29) + pineAt(316, 144, 50), '', .75) +
    ripples(60, 180, 59, .87) + ripples(157, 167, 24) + ripples(275, 189, 29) +
    ellipse(106, 165, 92, 6, shade) + ellipse(240, 178, 48, 4, shade) +
    box(42, 70, 128, 80, 6, ink, indigo, 1.5) + box(47, 75, 118, 72, 2, bg) +
    wallpaper(47, 75, 118, 72) +
    surface('M21 159L41 145H171L191 159V161Q191 165 186 165H26Q21 165 21 161Z', shade) +
    surface('M37 156L47 149H165L175 156Z', blue, .9) + pen('M21 159H191M90 161H122', 1) +
    box(214, 57, 61, 120, 10, blue, indigo, 1.4) + box(211, 57, 61, 120, 10, ink, indigo, 1.4) +
    box(215, 61, 53, 112, 7, bg) + box(232, 64, 18, 4, 2, ink) + box(231, 167, 21, 2, 1, ink) +
    wallpaper(215, 111, 53, 48) +
    line('M153 61C170 27 208 29 224 49', indigo, 1.6, .9, 'stroke-dasharray="3 5"')

  const subjects = [35, 85, 135, 185, 235, 285]
  const paths = subjects.map((x) => `M160 98C160 135 ${x} 117 ${x} 170`)
  const book =
    line('M36 17V193M284 17V193M8 67H312', edge, 1, .6, dash) +
    cross(36, 67, 5) + cross(284, 67, 5) + ripples(39, 101, 19) + ripples(229, 41, 12) +
    paths.map((d) => line(d, blue, 1.35, .9)).join('') +
    ellipse(160, 107, 86, 5, edge, .23) +
    surface('M86 39L160 47L234 39L242 97L168 108H152L78 97Z', blue, 1.7) +
    surface('M91 33L160 42L229 33L236 92L160 105L84 92Z', shade) +
    surface('M94 30L160 40L226 30L233 87L160 101L87 87Z') +
    surface('M101 26Q132 19 160 38Q188 19 219 26L225 84Q186 79 160 98Q134 79 95 84Z') +
    shape('M160 39Q180 24 198 26L199 81Q177 84 160 97Z', ice) +
    pen('M160 39V97') +
    group(shape(symbol, blue), 'translate(108 37) scale(.38)') +
    many(5, (i) => line(`M174 ${46 + 7 * i}q18 -8 ${i === 4 ? 25 : 36} -7`, blue, 1.2, .7)) +
    shape('M188 28l4 63 6 -7 8 4 -5 -64Q193 24 188 28Z', sail, warm, 1) +
    dot(160, 105, 5, warm, bg, 1.5)

  // A pair of escapement wheels behind an analogue timer.
  const wheel = (x, y, size) => group(
    many(10, (i) => group(box(-4.4, -34, 8.8, 15, 2, shade, indigo, 1.7), `rotate(${i * 36 + 9})`)) +
    dot(0, 0, 27, shade, indigo, 1.7) + dot(0, 0, 24, shade) +
    dot(0, 0, 12, bg, indigo, 1.5) + dot(0, 0, 5, blue),
    `translate(${x} ${y}) scale(${size})`)
  const clock =
    sun(76, 80, 24) + line('M6 80H135M93 50H260M-23 169H329M160 27V205', edge, 1, .75, dash) +
    cross(48, 80, 4) + cross(283, 139, 4) + cross(255, 50) +
    ellipse(160, 188, 100, 8, edge, .18) + ripples(35, 161, 17) + ripples(263, 170, 21) +
    wheel(227, 143, 1.3) + wheel(85, 143, .91) +
    group(
      dot(4, 6, 70, blue, indigo, 1.5) +
      box(-10, -85, 20, 21, 3, shade, indigo, 1.7) +
      box(-17, -93, 34, 15, 3, bg, indigo, 1.7) +
      many(6, (i) => seg(i * 5 - 12.5, -89, i * 5 - 12.5, -81, blue, .95)) +
      group(box(-10, -79, 20, 14, 3, warm, indigo, 1.5), 'rotate(44)') +
      dot(0, 0, 70, shade, indigo, 1.8) + dot(0, 0, 64, bg, indigo, 1.4) +
      dot(0, 0, 58, ice) + dot(0, 0, 51, bg) +
      rays(60, 58, 2, 1, edge) + rays(12, 58, 7, 1.9, indigo) +
      dot(0, 0, 40, 'none', edge, .8, .75) +
      line('M0 -43A43 43 0 0 1 43 0', warm, 3) +
      shape('M-5 5L-28 -19L4 -5Z', indigo),
      'translate(160 113)')

  // A plotted series, deliberately without agent names or numbers. The
  // illustration makes no claims about relative cost or performance.
  const heights = [129, 115, 123, 80, 107, 88, 52, 70, 32]
  const x = (i) => 112 + i * 52
  const plot =
    group(
      mountain([0, 130, 21, 86, 38, 98, 79, 45, 122, 102, 144, 82, 212, 132, 272, 60, 287, 72, 299, 64, 331, 98, 354, 75, 384, 105, 435, 65, 463, 83, 498, 62, 547, 92, 566, 61, 614, 117, 654, 85],
        'survey', 10, blue, .65, 172), '', .8) +
    box(0, 171, 640, 52, 0, 'url(#lake)') +
    line('M-18 171H673', indigo, 1.3, .65) +
    ripples(65, 195, 40) + ripples(264, 188, 35) + ripples(488, 197, 50) +
    group(many(10, (i) => pineAt(i * 7 - 5, 171, 25 + (i * 43) % 46 - i * 2)) +
      many(11, (i) => pineAt(579 + i * 7, 171, 14 + (i * 55) % 30 + i * 3)), '', .91) +
    line('M91 35H579M91 80H579M91 125H579M91 148H579', indigo, 1, .42, dash) +
    line('M73 33V171H567', indigo, 1.1) +
    many(12, (i) => seg(i % 4 === 0 ? 63 : 68, 171 - 11 * i, 73, 171 - 11 * i, indigo, 1.2)) +
    many(9, (i) => line(`M${x(i)} 19V191`, edge, .8, .83, dash)) +
    cross(73, 32, 4) + cross(573, 80, 4) +
    many(heights.length, (i) => {
      const px = x(i), y = heights[i] + 14, h = 171 - y
      return box(px - 13, y, 26, h, 1, bg, indigo, 1.25) +
        shape(`M${px - 12} ${y + 3}h24v${h - 4}h-24Z`, i % 2 === 0 ? blue : shade) +
        line(`M${px + 8} ${y + 5}V168`, indigo, 2, .4) +
        line(`M${px - 9} 177h18m-14 5h10`, blue, 2, .5)
    }) +
    glow(528, 32, 36) + line('M112 129L164 115L216 123L268 80L320 107L372 88L424 52L476 70L528 32', bg, 6) +
    line('M112 129L164 115L216 123L268 80L320 107L372 88L424 52L476 70L528 32', warm, 2.8) +
    heights.map((y, i) => knot(x(i), y, i === 8 ? 8 : 5, warm)).join('')

  return [channel, graph, devices, book, clock, plot].map((drawing, i) => {
    const inset = i > 0 && i < 5 ? 160 : 0
    return group(`<g clip-path="url(#plate)">${group(drawing, `translate(${inset} 0)`)}</g>`,
      `translate(0 ${i * 224})`)
  }).join('')
}
