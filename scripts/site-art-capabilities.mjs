// The stationary part of each home drawing. The SVG in the page carries
// its moving parts in the same coordinates, including the agents' marks.
// The narrow drawings have extra water on each side for wide phones.
export function capabilityDrawings(
  { bg, blue, indigo, ink, warm, shade, edge, ice, bright },
  { many, round, group, line, seg, shape, box, dot, symbol, mountain, pineAt, steady },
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
    // An open berth for a command or an agent from the ACP registry.
    line('M320 47C345 47 341 80 372 80H406C432 80 428 47 453 47', indigo, 1.4, .94, 'stroke-dasharray="4 4"') +
    dot(390, 80, 14, bg, indigo, 1.5) + line('M384 80H396M390 74V86', warm, 2.8) +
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
    knot(106, 89, 6, warm) + knot(182, 89, 6) +
    line('M138 121l6 5 6 -5', indigo, 1.6) +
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
    // A spoken message across the two devices, and a session picking up again.
    many(7, (i) => {
      const h = [3, 8, 13, 6, 11, 6, 2][i]
      return seg(176 + 4.5 * i, 100 - h, 176 + 4.5 * i, 100 + h, indigo, 2.6)
    }) +
    line('M225 49l-9 1m9 -1l-2 -9M153 61l1 -9m-1 9l8 -3', indigo, 1.6) +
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

  // Every project's automations meet in one timer, and a cabin with its own
  // small clock stands for those that belong to no project.
  const project = (y, mark) => box(27, y - 13, 26, 26, 6, bg, indigo, 1.5) + mark
  const clock =
    sun(262, 54, 18) + line('M6 113H120M210 113H329M165 20V205', edge, 1, .75, dash) +
    cross(96, 40, 4) + cross(296, 96, 4) + cross(122, 196) +
    ellipse(165, 182, 82, 7, edge, .18) + ripples(30, 196, 17) + ripples(250, 194, 21) +
    line('M53 62C86 62 90 92 113 98M53 113H107M53 164C86 164 90 134 113 128', blue, 1.4, .9) +
    line('M252 152C238 152 232 136 219 129', blue, 1.4, .9) +
    project(62, dot(40, 62, 5, blue)) +
    project(113, box(34, 107, 12, 12, 2, warm)) +
    project(164, shape('M40 157L46.5 169H33.5Z', blue)) +
    group(
      shape('M0 38V16L18 1L36 16V38Z', bg, indigo, 1.5) +
      box(12, 24, 12, 14, 2, shade, indigo, 1.2) +
      dot(18, 12, 6, ice, indigo, 1.2) + line('M18 12V8.5M18 12H21', indigo, 1.1) +
      line('M-4 18L18 -1.5L40 18', indigo, 2.2) + line('M-10 38H46', blue, 1.2, .8),
      'translate(252 130)') +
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
      'translate(165 113) scale(.82)')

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
    line('M92 21H560', indigo, 1.8, .97, 'stroke-dasharray="6 4"') +
    shape('M84 15h9v12h-9Z', sail, indigo, 1.3) + shape('M559 15h9v12h-9Z', sail, indigo, 1.3) +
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

  // A lighthouse hails a newcomer and lights the buoys on the way in. The
  // scene spans the whole sheet: the tile is wide in the two-column layout.
  const buoy = (x, y) => group(
    ellipse(0, 9, 13, 2.4, edge, .45) +
    shape('M-7 6Q0 10 7 6L4 -3H-4Z', bg, indigo, 1.4) + shape('M-5.3 2H5.3L4.6 -1H-4.6Z', warm) +
    line('M0 -3V-15', indigo, 1.5) + dot(0, -16, 2.6, bg, indigo, 1.2),
    `translate(${x} ${y})`)
  const welcome =
    shore('translate(-44 -14) scale(.82 .62)') +
    line('M-4 70H200M455 70H644M240 14V204', edge, 1, .6, dash) +
    cross(198, 34, 4) + cross(560, 40, 4) + cross(92, 120, 3) + cross(612, 196, 3) +
    group(steady(() => mountain([-20, 160, 30, 128, 66, 140, 120, 112, 168, 136, 214, 124, 262, 150, 520, 152, 560, 118, 596, 132, 628, 104, 660, 160],
      'welcome', 7, blue, .5, 160)), '', .7) +
    box(-20, 160, 680, 64, 0, 'url(#lake)') + line('M-20 160H660', blue, 1, .55) +
    group(many(5, (i) => pineAt(588 + i * 8, 160, 22 + (i * 37) % 20)), '', .8) +
    ripples(40, 186, 44) + ripples(150, 200, 30) + ripples(470, 192, 36) + ripples(566, 180, 22) +
    line('M150 179C228 192 296 194 360 172', edge, 1.1, .8, 'stroke-dasharray="3 6"') +
    buoy(296, 186) + buoy(338, 180) +
    shape('M392 46L262 30V68L392 54Z', warm, 'none', 1, .07) +
    shape('M392 48L300 42V58L392 52Z', warm, 'none', 1, .1) +
    glow(400, 50, 34) +
    shape('M351 164Q356 146 374 150Q386 134 404 142Q424 136 438 152Q452 156 458 164Z', shade, indigo, 1.5) +
    line('M362 158q8 -6 15 -2m24 -8q12 -2 18 6', indigo, 1, .6) +
    shape('M382 146L388 66H412L418 146Z', bg, indigo, 1.7) +
    shape('M385.2 104L386 92H414L414.8 104Z', sail) + shape('M383.2 130L384.1 118H415.9L416.8 130Z', sail) +
    line('M408 70L412 140', bright, 2.4, .7) +
    shape('M396 146V137a4 4 0 0 1 8 0V146Z', indigo) +
    group(shape(symbol, blue), 'translate(391 70) scale(.18)') +
    box(381, 60, 38, 6, 2, bg, indigo, 1.5) + line('M384 60V56H416V60M392 56V60M400 56V60M408 56V60', indigo, 1) +
    box(390, 38, 20, 18, 3, ice, indigo, 1.5) + line('M400 38V56', indigo, 1, .6) +
    dot(400, 47, 5, warm) +
    shape('M385 39L400 25L415 39Z', indigo) + dot(400, 23, 2.2, warm) +
    line('M372 40Q365 49 372 58M362 33Q351 49 362 65', blue, 1.6, .85) +
    line('M438 158H520V164M446 158V174M470 158V176M494 158V174M518 158V176', indigo, 1.4) +
    // A discussion, with its paper trail, arriving on the project quay.
    surface('M429 153V124H445L451 130H471V153Z', shade) +
    group(surface('M0 0H30V20H0Z') + line('M5 5H25M5 10H17', blue, 1.4), 'translate(433 121) rotate(-8)') +
    surface('M429 153L435 135H477L471 153Z', sail) +
    line('M447 144H457', bright, 2.2) +
    box(436, 154, 86, 5, 1.5, shade, indigo, 1.2)

  // A question goes out to a session that keeps sailing on its own line,
  // and the answer comes back without joining that line.
  const aside =
    shore('translate(-200 -34) scale(1.1 .66)') +
    line('M-10 186H330M58 18V204M266 18V204', edge, 1, .6, dash) +
    cross(266, 40) + cross(58, 196) + cross(300, 118, 3) +
    ripples(30, 116, 24) + ripples(250, 186, 30) + ripples(96, 200, 18) +
    line('M-40 150H360', blue, 1.65) +
    line('M140 144H186M146 156H186', edge, 1, .7) +
    knot(28, 150, 5.5) + knot(92, 150, 5.5) +
    line('M152 110C170 132 190 138 206 140', indigo, 1.3, .7, 'stroke-dasharray="3 5"') +
    group(
      shape('M-38 -24Q-38 -32 -30 -32H34Q42 -32 42 -24V16Q42 24 34 24H24L36 42L8 24H-30Q-38 24 -38 16Z', blue, indigo, 1.6) +
      shape('M-42 -28Q-42 -36 -34 -36H30Q38 -36 38 -28V12Q38 20 30 20H20L32 38L4 20H-34Q-42 20 -42 12Z', bg, indigo, 1.8) +
      shape('M-34 -28H28Q31 -28 31 -25V10Q31 13 28 13H-34Q-35 13 -35 10V-25Q-35 -28 -34 -28Z', ice) +
      line('M-30 -22Q-14 -27 6 -24', bright, 3, .8) +
      line('M-12 -12A9 9 0 1 1 1 -4Q-3 -2 -3 4', warm, 5) + dot(-3, 12, 3.3, warm),
      'translate(118 72)')

  // Signal flags pinned on a mast, the others folded in a chest beside it.
  const flag = (y, fill, mark) => box(127, y, 32, 20, 1.5, fill, indigo, 1.4) + mark
  const mast =
    line('M-10 40H330M58 18V176M262 18V176', edge, 1, .6, dash) +
    cross(262, 92) + cross(40, 70, 3) + cross(300, 30) +
    box(-180, 184, 680, 40, 0, 'url(#lake)') +
    ripples(28, 204, 30) + ripples(150, 212, 24) + ripples(270, 202, 34) +
    line('M40 184V210M96 184V214M176 184V212M244 184V210M292 184V214', indigo, 1.4, .8) +
    box(16, 176, 292, 8, 2, shade, indigo, 1.4) +
    line('M120 34L86 176M120 34L154 176', edge, 1.1, .8) +
    line('M120 176V30', indigo, 2.6) + line('M100 52H140', indigo, 2) + dot(120, 28, 3.2, warm) +
    line('M126 38V170', blue, 1, .8) +
    flag(76, blue, line('M143 76V96M127 86H159', bg, 4)) +
    flag(106, shade, dot(143, 116, 5, warm)) +
    shape('M198 146L192 122H258L266 146Z', bg, indigo, 1.5) +
    box(214, 132, 14, 14, 1, warm) + box(232, 136, 14, 10, 1, blue) + box(248, 133, 12, 13, 1, ice, indigo, 1) +
    box(196, 144, 74, 32, 4, shade, indigo, 1.6) +
    line('M196 158H270', indigo, 1.2, .7) + line('M202 148H264', bright, 2, .7) +
    box(229, 152, 10, 11, 2, warm, indigo, 1.1)

  // A pull request leaves the main course for a lock. The beacon on the lock
  // sends the same boat round to fix and come back, and the gate opens only
  // when its keeper says. The route past the gate is not sailed yet.
  const keeper = group(
    ellipse(18, 41, 28, 3, edge, .4) +
    shape('M0 38V16L18 1L36 16V38Z', bg, indigo, 1.5) +
    box(14, 24, 10, 14, 2, shade, indigo, 1.2) +
    box(5, 18, 7, 7, 1.5, ice, indigo, 1.1) + box(24, 18, 7, 7, 1.5, ice, indigo, 1.1) +
    line('M-4 18L18 -1.5L40 18', indigo, 2.2) + line('M28 6V-2', indigo, 2) +
    line('M-12 38H48', blue, 1.2, .8),
    'translate(478 14)')
  const beacon = group(
    glow(0, -30, 32) +
    line('M-14 -38Q-19 -30 -14 -22M-21 -43Q-29 -30 -21 -17M14 -38Q19 -30 14 -22M21 -43Q29 -30 21 -17', blue, 1.3, .8) +
    shape('M-6 0L-3.5 -22H3.5L6 0Z', bg, indigo, 1.3) + line('M-4.6 -9H4.6', indigo, 1, .7) +
    box(-6, -26, 12, 5, 1.5, bg, indigo, 1.1) + dot(0, -30.5, 4.2, warm) + shape('M-5 -34L0 -39L5 -34Z', indigo),
    'translate(288 62) scale(1.3)')
  const lock =
    shore('translate(-26 -14) scale(.8 .6)') + shore('translate(664 238) scale(-.86 -.62)') +
    line('M-2 34H226M424 14V214M576 132H642M86 104V214', edge, 1, .6, dash) +
    cross(86, 34, 4) + cross(576, 214, 4) + cross(262, 210, 3) + cross(612, 62, 3) + cross(176, 60, 3) +
    ripples(26, 128, 22) + ripples(180, 214, 30) + ripples(470, 210, 26) + ripples(566, 98, 18) +
    line('M-10 188H650', blue, 1.65) +
    line('M140 188C188 188 184 96 232 96H410', blue, 1.65) +
    box(286, 69, 130, 54, 0, shade) + line('M306 79h22m6 0h4M370 113h26', edge, 1, .7) +
    box(282, 62, 140, 7, 2, bg, indigo, 1.4) + box(282, 123, 140, 7, 2, bg, indigo, 1.4) +
    line('M280 96C284 156 212 160 212 124C212 108 226 97 248 96', indigo, 1.3, .75, 'stroke-dasharray="3 5"') +
    line('M240 91L248 96L240 101', indigo, 1.5, .85) +
    line('M432 96H466C508 96 510 188 552 188', edge, 1.3, .9, 'stroke-dasharray="3 6"') +
    line('M431 61L478 48M431 131L478 146', indigo, 3.8) + line('M431 61L478 48M431 131L478 146', bright, 1, .5) +
    box(416, 55, 16, 16, 3, shade, indigo, 1.5) + box(416, 121, 16, 16, 3, shade, indigo, 1.5) +
    line('M424 71L409 96L424 121', indigo, 3.6) + line('M421 75L411 96', bright, 1.1, .6) +
    dot(495, 97, 17, bg, indigo, 1.6) +
    line('M487 97l6 6 11 -13', warm, 3) +
    keeper + beacon +
    knot(52, 188, 5.5) + knot(140, 188, 7) + knot(300, 188, 5) + knot(436, 188, 5) +
    dot(552, 188, 9, bg, indigo, 1.4) + dot(552, 188, 13, 'none', edge, 1, .6)

  // Matching lights stand on separate headlands. Everything important stays
  // inside the middle 320 units when the illustration loses its outer shores.
  const tower = (x, y) => group(
    shape('M-16 0L-9 -69H9L16 0Z', bg, indigo, 1.65) +
    shape('M-13 -32L-12 -43H12L13 -32Z', shade, blue, 1.1) +
    shape('M-15 -11L-13.8 -22H13.8L15 -11Z', blue) +
    box(-4, -12, 8, 12, 1.5, bg, indigo, 1.2) + box(-2.2, -57, 4.4, 8, 2, indigo) +
    line('M-16 -75V-66H16V-75M-17 -73H17M0 -87V-99', indigo, 1.45) +
    glow(0, -80, 31) + box(-9, -87, 18, 15, 2, bg, indigo, 1.5) +
    shape('M-13 -87L0 -96L13 -87Z', blue, indigo, 1.25) + dot(0, -80, 5.3, warm) +
    line('M-19 0H19', indigo, 2), `translate(${x} ${y})`)
  const bank = shape('M-8 83Q70 98 137 129L222 139L254 157L271 168L276 185H-8Z', ice, indigo, 1.5) +
    shape('M-8 123L86 148H175L218 139L195 155L240 166L258 185H-8Z', shade, edge, 1.2) +
    line('M202 158L229 173L238 185M248 154L243 165M262 164L270 184', blue, 1.1, .7)
  const strait =
    sun(320, 95, 29) +
    line('M126 65H160m12 0h9M380 43H421m6 0h9M88 98H170M310 21H332M72 150H567', edge, 1.1, .75, dash) +
    shape('M36 147L109 82L140 107L178 73L265 127L281 112L325 139L380 99L420 132L481 86L529 114L571 64L648 128V149H36Z', shade, blue, 1.35) +
    line('M142 107L178 73L155 117L173 112L156 132M265 127L281 112L287 128L294 125M350 121L380 99L367 125L379 119L365 139M466 97L481 86L498 111', edge, 1.15) +
    bank + group(bank, 'translate(640 0) scale(-1 1)') +
    line('M0 185H640M209 197H249m7 0h31M376 197H458', blue, 1.3, .7) +
    line('M217 58H423', indigo, 1.55, .8, 'stroke-dasharray="4 5"') +
    tower(217, 138) + tower(423, 138) +
    ripples(316, 200, 21) + ripples(264, 208, 19) + ripples(438, 211, 27) + ripples(121, 204, 48) +
    cross(181, 27) + cross(313, 22) + cross(467, 78)
  // Two wards on the bit of the key, one open route on the chart.
  const keyring =
    shore('translate(-155 7) scale(.98 .83)') + shore('translate(463 218) scale(-.95 -.84)') +
    line('M-154 113H480M98 10V219M260 15V222', edge, 1.05, .6, dash) +
    cross(260, 41) + cross(260, 182) + cross(98, 202) + cross(47, 42) +
    many(3, i => dot(98, 113, 56 + 8 * i, 'none', edge, 1.2, .8 - i * .23)) +
    group(
      shape('M138 102H260L272 113L262 124H251V142H233V124H223V135H207V124H138A42 42 0 1 1 138 102Z', ice, indigo, 2) +
      line('M141 112H257', blue, 1.8) + line('M148 117H201', edge, 1.2) +
      dot(98, 113, 27, bg, indigo, 1.5) + dot(98, 113, 22, 'none', blue, 1.2, .6) +
      shape('M98 98L104 110L113 113L101 119L98 128L92 116L83 113L95 107Z', warm),
      'rotate(-18 152 108)') +
    ripples(179, 175, 36) + ripples(270, 119, 18) + ripples(53, 26, 23)
  const summit =
    sun(171, 90, 34) + line('M19 48H101M-76 147H403M88 30V212M210 155H340', edge, 1, .7, dash) +
    shape('M-154 138L-12 101L40 138L102 61L168 121L203 108L247 152L313 88L396 134L477 78V227H-154Z', ice, edge, 1.35) +
    line('M39 138L102 61L80 108L92 104L61 146M134 104H155m7 0h12M82 34H115m8 0h20', edge, 1.3) +
    shape('M-150 213L37 171L94 156L146 115L182 111L227 74L264 132L290 145L345 179L487 207V231H-150Z', shade, indigo, 1.65) +
    shape('M227 74L246 104L233 100L227 107L215 102L198 108L182 111Z', bg, blue, 1.25) +
    line('M227 106L236 128L259 138L264 158L309 180M187 124L161 135L138 163M272 162L299 177', edge, 1.3) +
    line('M227 75V22', indigo, 2) + dot(227, 22, 2.8, indigo) +
    shape('M228 26Q238 22 248 27T277 27L265 37L274 47Q261 52 248 46T228 46Z', warm, indigo, 1.3) +
    line('M42 201C57 178 140 203 139 175S92 168 115 148S242 146 199 119Q181 107 227 74', indigo, 1.8, .88, 'stroke-dasharray="3 5"') +
    knot(42, 201, 5) + knot(139, 175, 5) + knot(115, 148, 5) + knot(199, 119, 5) + knot(227, 74, 5) +
    cross(41, 96) + cross(152, 40) + cross(290, 69)

  return [channel, graph, devices, book, clock, plot, welcome, aside, mast, lock, strait, keyring, summit].map((drawing, i) => {
    const inset = [1, 2, 3, 4, 7, 8, 11, 12].includes(i) ? 160 : 0
    return group(`<g clip-path="url(#plate)">${group(drawing, `translate(${inset} 0)`)}</g>`,
      `translate(0 ${i * 224})`)
  }).join('')
}
