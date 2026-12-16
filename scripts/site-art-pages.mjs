// The six chapter drawings share a shoreline and a pair of inks. Their
// coordinates also position the live agent insignia and compass in style.css.
export function pageDrawings(
  { dark, paper, bg, blue, indigo, warm, shade, edge, ice, bright, metal, tint },
  { many, round, group, line, seg, shape, box, dot, use, gradient, symbol, mountain },
) {
  const navy = dark ? '#263f80' : '#1b388e'
  const outline = dark ? '#9eb9ff' : '#203eaa'
  const orange = 'url(#orange)'
  const shine = dark ? '#ffd4a2' : '#ffbd76'
  const surface = dark ? '#152749' : '#fff'
  const shadow = (cx, cy, r, h) =>
    '<ellipse cx="' +
    cx +
    '" cy="' +
    cy +
    '" rx="' +
    r +
    '" ry="' +
    h +
    '" fill="' +
    (dark ? '#030920' : '#9cb6f4') +
    '" opacity=".42"/>'
  const mark = (x, y, size, fill) =>
    group(shape(symbol, fill), 'translate(' + x + ' ' + y + ') scale(' + size / 100 + ')')
  const dashed = (d, c = blue, w = 2.4) => line(d, c, w, 1, 'stroke-dasharray="6 8"')
  const pin = (x, y, fill = warm, r = 7) => dot(x, y, r, bg, outline, 1.8) + dot(x, y, r * 0.54, fill)
  const corner = (x, y) => line('M' + (x - 6) + ' ' + y + 'h12m-6 -6v12', blue, 1.4, 0.57)
  const rule = (x, y, length) => seg(x, y, x + length, y, edge, 1.7, 0.74)
  const water = many(44, (i) => {
    const x = 18 + ((i * 137) % 535),
      y = 252 + ((i * 43) % 96)
    return seg(x, y, x + 10 + ((i * 11) % 43), y, blue, i % 5 ? 1.5 : 2.4, 0.48 - (y - 252) * 0.004)
  })
  const alpine =
    mountain(
      [
        0, 151, 60, 163, 114, 117, 127, 121, 161, 75, 217, 157, 256, 166, 275, 146, 295, 163, 337, 124, 353, 133, 387,
        107, 425, 136, 446, 109, 460, 117, 496, 70, 565, 149, 600, 139,
      ],
      'skyline',
      12,
      blue,
      0.78,
      242,
    ) +
    mountain(
      [
        0, 179, 56, 150, 137, 198, 168, 174, 217, 191, 254, 182, 285, 195, 338, 159, 388, 128, 463, 188, 492, 167, 514,
        172, 557, 123, 600, 147,
      ],
      'inlet',
      9,
      indigo,
      0.72,
      242,
    ) +
    shape('M0 242V192L105 224L167 238H439L494 220L565 204L600 181V242Z', shade, edge, 1.5) +
    line('M0 242H600M18 248H145M496 251H557', blue, 2) +
    water
  const pines = many(26, (i) => {
    const x = 438 + i * 5.2,
      y = 238 - (x - 438) * 0.218,
      h = 10 + (((i * 73) % 29) * i) / 21
    return use('spruce', 'translate(' + round(x) + ' ' + round(y) + ') scale(' + round(h / 34) + ')')
  })
  const paperSky =
    group(box(0, 22, 600, 246, 0, 'url(#grid)'), '', 0.18) +
    corner(87, 110) +
    corner(533, 121) +
    corner(476, 53) +
    corner(162, 306) +
    line('M70 116H161M87 72V172M438 54H549M477 38V143', edge, 1.4, 0.56, 'stroke-dasharray="3 7"') +
    rule(29, 148, 92) +
    rule(58, 138, 84) +
    rule(451, 176, 154) +
    rule(473, 166, 83)
  const moonOrSun = dark
    ? shape('M-8 -37A38 38 0 1 0 36 11A37 37 0 0 1 -8 -37Z', '#adc6ff', blue, 1.4)
    : dot(0, 0, 38, '#ffe9c9', warm, 1.8) + dot(0, 0, 37, 'url(#sun-stripes)')
  const sun = (x, y, s = 1) =>
    group(
      dot(0, 0, 104, 'url(#first-light)') +
        dot(0, 0, 47, 'none', dark ? edge : warm, 1.2, 0.53) +
        moonOrSun +
        dot(33, -33, 3.8, warm, paper, 1.6),
      'translate(' + x + ' ' + y + ') scale(' + s + ')',
    )
  const scene = (x, y, k = 1, opacity = 0.67) =>
    use('sky') + sun(x, y, k) + use('alps', x > 300 ? 'translate(600 0) scale(-1 1)' : '', opacity)
  const defs =
    gradient(
      'orange',
      [
        [0, '#ffb360'],
        [0.46, warm],
        [1, dark ? '#ff6026' : '#ed4b19'],
      ],
      0.64,
      0.92,
    ) +
    gradient('snow', [
      [0, bg],
      [1, metal],
    ]) +
    gradient(
      'cloud',
      [
        [0, metal],
        [1, bg],
      ],
      0.4,
      1,
    ) +
    '<radialGradient id="first-light"><stop stop-color="' +
    (dark ? '#8aaaff' : '#ffb361') +
    '" stop-opacity=".42"/><stop offset="1" stop-color="' +
    (dark ? '#8aaaff' : '#ffbc74') +
    '" stop-opacity="0"/></radialGradient>' +
    '<pattern id="sun-stripes" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(32)">' +
    line('M2 -1V7', warm, 1.4, 0.67) +
    '</pattern>' +
    '<g id="spruce">' +
    shape('M0 -34L-6 -17H-3L-9 -4H-1V0H1V-4H9L3 -17H6Z', navy) +
    shape('M0 -32L-5 -18H-2L-7 -5H0Z', edge, 'none', 1, 0.5) +
    '</g>' +
    '<g id="sky">' +
    paperSky +
    '</g><g id="alps">' +
    alpine +
    pines +
    '</g>'

  // A single wind, six hulls. Leave the leading mainsail clear for the
  // selected agent's real symbol. The five further boats use the same rig.
  const smallBoat =
    line('M-3 -94V-10M-36 -9L-3 -84L38 -10', outline, 1.9) +
    shape('M-7 -86Q-32 -58 -43 -21L-7 -18Z', metal, outline, 1.65) +
    shape('M1 -76L35 -17L1 -20Q9 -41 1 -76Z', bg, blue, 1.7) +
    line('M-31 -43L-7 -41M-18 -68L-7 -66M8 -42L20 -40', edge, 1.4) +
    shape('M-46 -14Q-9 -9 45 -15L33 -2Q1 3 -32 -1Z', navy, outline, 1.6) +
    line('M-36 -10L31 -9', bright, 1.7) +
    shape('M-3 -94L-29 -88L-3 -84Z', warm) +
    line('M-46 6H14M-23 13H29M-12 20H8', edge, 2.4, 0.74)
  const fleet =
    scene(131, 91, 1.09, 0.84) +
    [
      [76, 249, 0.4],
      [198, 243, 0.46],
      [406, 249, 0.56],
      [122, 274, 0.85],
      [463, 279, 0.98],
    ]
      .map(([x, y, k]) => use('skiff', 'translate(' + x + ' ' + y + ') scale(' + k + ')'))
      .join('') +
    many(23, (i) =>
      seg(
        236 + i * 3.1 + ((i * 29) % 44),
        312 + i * 2.42,
        round(366 - i * 1.6 - ((i * 13) % 31)),
        312 + i * 2.42,
        i % 4 ? warm : blue,
        i % 3 ? 1.9 : 3.1,
        0.81 - i * 0.033,
      ),
    ) +
    line(
      'M35 292C89 292 122 313 171 311L229 301M20 303C119 303 152 341 218 313L271 294M100 345C195 350 194 316 262 298',
      blue,
      2.5,
      0.7,
    ) +
    pin(120, 306) +
    pin(175, 326, blue, 5.5)
  const leader =
    line('M212 279L324 64L413 272M324 56V280M236 266L324 119L397 272', outline, 2.4) +
    shape('M324 57C304 40 286 66 256 49C271 69 297 56 324 75Z', orange) +
    shape('M319 69Q224 165 195 257Q270 232 319 243Z', orange, warm, 2) +
    shape('M319 69Q234 176 219 249L195 257Q224 165 319 69Z', '#ffbf67', 'none', 1, 0.67) +
    line(
      'M210 219Q266 203 319 212M249 146Q278 136 319 139M276 118Q294 113 319 115M228 183L248 177M304 170H319',
      bright,
      2,
      0.75,
    ) +
    shape('M330 86Q346 161 331 245L411 263Q375 171 330 86Z', bright, outline, 2) +
    shape('M332 97Q364 180 353 250L331 245Q345 160 332 97Z', '#b5ccff') +
    line('M340 145L360 151M339 180L375 188M337 215L392 226', navy, 1.6, 0.6) +
    line('M194 262L323 245M214 276V264L278 257V275M359 278V264L412 258V272', outline, 2.4) +
    shape('M257 280L281 258L329 255L355 273Z', bright, outline, 2.4) +
    shape('M278 271L286 263L301 262V270ZM306 262L326 261L335 267L306 269Z', navy) +
    shape('M182 276Q283 283 426 266Q404 302 368 306L222 308Z', navy, outline, 2.8) +
    line('M194 282Q310 288 413 273', bright, 4) +
    line('M207 293Q293 308 394 286', edge, 1.9) +
    many(5, (i) => dot(263 + i * 21, 293 - i * 0.7, 2.8, bright)) +
    line(
      'M183 302L208 307L195 296L218 304L212 297L238 308M352 308Q400 304 422 282L412 300L439 293L403 309',
      bright,
      3.8,
    ) +
    line('M178 309H251M350 310H449M407 317H469M483 317H506', blue, 2)

  // An unfolded hydrographic chart. The folds shade the contours, the
  // plotted route and the eight landmarks together.
  const sheet = 'M94 118L211 71L331 111L449 67L486 254L351 302L208 262L65 314Z'
  const chartPaper =
    shape(sheet, bg, outline, 3.2) +
    shape('M211 71L331 111L351 302L208 262Z', metal) +
    shape('M331 111L449 67L486 254L351 302Z', 'url(#cloud)') +
    many(12, (i) => seg(88 + i * 34, 74, 71 + i * 38, 316, edge, 1.3, 0.28)) +
    many(8, (i) => line('M60 ' + (131 + i * 24) + 'l150 -48l120 39l160 -53', edge, 1.3, 0.25))
  const contours = (x, y, k) =>
    group(
      shape('M-100 -70H100V-4Q86 -3 67 -8Q44 -17 29 5C11 24 11 -2 -12 23C-34 47 -26 39 -56 35L-100 61Z', shade) +
        many(10, (i) =>
          group(
            line(
              'M-100 61L-56 35C-26 39 -34 47 -12 23C11 -2 11 24 29 5Q44 -17 67 -8Q86 -3 100 -4',
              i % 3 ? edge : blue,
              i % 3 ? 1.5 : 2,
              0.77,
            ),
            'translate(0 ' + -i * 7 + ')',
          ),
        ),
      'translate(' + x + ' ' + y + ') ' + k,
    )
  const points = [
    [109, 263],
    [150, 202],
    [195, 212],
    [234, 176],
    [285, 195],
    [318, 143],
    [382, 145],
    [418, 119],
  ]
  const crossing =
    'M109 263C126 254 110 194 150 202S182 220 195 212C220 198 203 174 234 176S265 195 285 195C311 195 282 138 318 143S350 176 382 145L418 119'
  const chart =
    scene(485, 103, 0.92, 0.5) +
    shadow(289, 306, 213, 17) +
    '<clipPath id="fold">' +
    shape(sheet, 'white') +
    '</clipPath>' +
    '<g clip-path="url(#fold)">' +
    chartPaper +
    contours(141, 120, 'scale(1.2 1.15)') +
    contours(308, 279, 'rotate(175) scale(1.5 1)') +
    use('spruce', 'translate(247 219) scale(.74)') +
    use('spruce', 'translate(234 225) scale(.58)') +
    line(crossing, surface, 9) +
    dashed(crossing, warm, 3.5) +
    line('M211 71L208 262M331 111L351 302', outline, 2, 0.56) +
    points.map(([x, y], i) => pin(x, y, i ? warm : blue, i ? 6.8 : 9)).join('') +
    '</g>' +
    line(sheet, outline, 3) +
    line('M418 116V50', outline, 3) +
    shape('M420 50Q444 65 471 49Q455 77 420 75Z', orange) +
    shadow(407, 326, 80, 11)
  const compass =
    dot(410, 191, 15, surface, outline, 3) +
    dot(410, 191, 8, metal, outline, 2) +
    dot(410, 270, 71, navy, outline, 2) +
    dot(410, 263, 71, metal, outline, 3) +
    dot(410, 263, 64, surface, outline, 1.8) +
    many(40, (i) =>
      group(
        line(i % 5 ? 'M410 204V209' : 'M410 204V216', i === 0 ? warm : indigo, i % 5 ? 1.25 : 2.5),
        'rotate(' + i * 9 + ' 410 263)',
      ),
    ) +
    dot(410, 263, 39, metal, edge, 1.4) +
    line('M378 263H442M410 231V295', edge, 1.6) +
    many(4, (i) => group(shape('M410 223L416 263H404Z', i % 2 ? tint : edge), 'rotate(' + (45 + i * 90) + ' 410 263)'))

  // The field guide is an open binding rather than a miniature webpage.
  const pageD = 'M300 128Q245 77 132 93L91 260Q220 239 300 299Q380 239 509 260L468 93Q355 77 300 128Z'
  const book =
    scene(412, 91, 0.95, 0.48) +
    shadow(303, 306, 228, 19) +
    shape(
      'M74 284L116 104Q218 72 300 138Q398 77 484 104L526 284Q401 267 322 318H277Q196 268 74 284Z',
      navy,
      outline,
      3,
    ) +
    shape('M87 274L128 106Q211 77 300 139Q389 77 472 106L513 274Q397 256 300 309Q203 256 87 274Z', tint, outline, 2.4) +
    line('M88 268Q205 249 298 304M304 304Q393 251 512 268', surface, 3) +
    shape(pageD, surface, outline, 2.8) +
    shape('M282 116L300 128L318 117L323 284L300 298L275 282Z', metal) +
    line('M300 128V297', edge, 2.4) +
    group(
      shape('M0 95L14 0Q82 -5 134 15L130 113Q86 91 0 95Z', metal, edge, 1.6) +
        dot(108, 43, 13, ice, edge, 1.3) +
        line('M6 82L55 43L68 55L79 50L124 87M18 82H127M19 88H55M88 92H115', edge, 1.8) +
        shape('M31 80L77 74V28Q49 50 31 80Z', orange) +
        shape('M83 34L82 75L113 80Z', bright, blue, 1.5) +
        line('M80 24V83', blue, 2) +
        shape('M36 82L113 81L104 91L53 90Z', navy),
      'translate(135 119) rotate(3)',
    ) +
    line('M128 231Q220 225 263 250M127 241Q172 237 207 243', edge, 2.5) +
    many(8, (i) =>
      group(
        line(
          i === 0 ? 'M336 152Q386 125 441 133' : i === 5 ? 'M341 152Q373 134 396 135' : 'M336 152Q391 125 452 133',
          i === 0 ? indigo : edge,
          i === 0 ? 5 : 2.8,
          i === 0 ? 1 : 0.8,
        ),
        'translate(' + i * 1.5 + ' ' + i * 14 + ')',
      ),
    ) +
    shape('M369 94L396 89L402 177L387 164L374 183Z', orange, warm, 1.7) +
    line('M391 95L396 155', bright, 1.6, 0.6)
  const pencil = group(
    box(-2, 0, 20, 163, 4, metal, outline, 2) +
      box(-2, 10, 20, 141, 1, orange, outline, 2) +
      line('M3 11V151', bright, 2.3, 0.74) +
      shape('M-2 151L8 181L18 151Z', '#ffd4a2', outline, 2) +
      shape('M4 169L8 181L12 169Z', navy),
    'translate(503 152) rotate(26)',
  )

  const packageBox =
    shape('M0 22L82 0L148 22V105L67 135L0 109Z', metal, outline, 3) +
    shape('M0 22L83 0L148 22L66 48Z', surface, outline, 2.4) +
    shape('M66 48L148 22V105L67 135Z', tint, outline, 2.4) +
    shape('M30 14L51 8L112 34V66L103 64L95 73V39Z', orange) +
    mark(11, 38, 53, indigo) +
    line('M12 95L46 108M80 118L106 109M80 112L93 108', blue, 2) +
    line('M124 99V79M119 88L124 78L130 83M136 95V75M131 84L136 74L141 79', outline, 2.8)
  const unit =
    shape('M0 0L49 -31H178L139 0Z', metal, outline, 2.4) +
    shape('M139 0L178 -31V10L139 40Z', tint, outline, 2.4) +
    box(0, 0, 139, 40, 5, surface, outline, 2.5) +
    box(9, 8, 83, 24, 3, metal, outline, 1.8) +
    many(12, (i) => seg(16 + i * 6, 14, 16 + i * 6, 26, indigo, 2.8, 1)) +
    dot(120, 20, 5, warm, outline, 1.5)
  const parcel =
    scene(115, 91, 1, 0.58) +
    shadow(302, 298, 243, 21) +
    line('M49 253H550M99 270H512M51 291H580M143 253L54 319M205 253L162 319M469 253L573 319', edge, 1.6, 0.6) +
    group(use('rack', 'translate(0 82)') + use('rack', 'translate(0 41)') + use('rack'), 'translate(327 140)') +
    shape('M110 268L128 106Q129 94 143 94H365Q379 94 378 107L364 268Z', tint, outline, 2.8) +
    shape('M114 263L132 108Q132 99 143 99H367Q373 99 373 108L359 265Z', '#162b5f') +
    group(
      box(0, 0, 227, 144, 2, 'url(#cloud)') +
        use('alps', 'translate(0 10) scale(.378 .41)', 0.51) +
        dot(116, 73, 43, bg, blue, 1.6) +
        shape('M108 45H124V72H141L116 96L91 72H108Z', orange) +
        line('M94 93v6h44v-6', indigo, 2.5),
      'matrix(1 0 -.106 1 138 109)',
    ) +
    shape('M110 262H364L406 287V293Q406 298 398 298H78Q69 298 69 290V287Z', metal, outline, 2.6) +
    shape('M131 266H338L362 278H111Z', navy) +
    many(12, (i) => seg(144 + i * 17, 266, 126 + i * 20, 278, edge, 1.4, 0.85)) +
    line('M122 272H349M70 287H404M204 292H276', outline, 2.3) +
    shadow(424, 326, 100, 14)
  const delivery = group(packageBox, 'translate(360 198) scale(1.02)')

  const route = 'M-14 283C139 233 76 331 199 309C342 283 261 161 188 208C113 256 277 361 366 211'
  const launch =
    scene(206, 118, 1.19, 0.51) +
    line(route, surface, 6, 0.83) +
    dashed(route, indigo, 2.7) +
    pin(85, 272) +
    pin(191, 310) +
    pin(262, 203) +
    pin(348, 236)
  const plane =
    line('M88 190L220 153M53 214L171 183M182 287L268 260M103 260L213 230', blue, 2.1, 0.78) +
    line('M131 194L217 170M145 279L224 259', warm, 2.5, 0.9) +
    shape('M136 157L489 56L362 245L293 193L241 251L231 182Z', orange, outline, 2.4) +
    shape('M231 182L489 56L277 174L241 251Z', shine, outline, 2) +
    shape('M277 174L241 251L306 199Z', navy, outline, 2) +
    shape('M277 174L489 56L362 245Z', orange, outline, 2.3) +
    line('M155 157L462 65M364 234L467 84', bright, 2.4, 0.65) +
    group(shape(symbol, '#fff'), 'matrix(.43 -.22 .1 .34 330 162)')

  const cord =
    'M6 310C114 364 169 297 152 234C123 117 248 47 320 66C481 104 470 224 393 282C331 338 193 332 156 238M379 293C483 248 489 360 591 287'
  const ring = (w, c) => dot(291, 191, 97, 'none', c, w)
  const safe =
    scene(419, 110, 0.94, 0.52) +
    shadow(281, 319, 169, 16) +
    line(cord, outline, 9) +
    line(cord, metal, 5.6) +
    line(cord, edge, 5.6, 1, 'stroke-dasharray="1 9"') +
    ring(63, outline) +
    ring(57, metal) +
    ring(41, surface) +
    many(4, (i) =>
      group(
        shape('M239 77A126 126 0 0 1 343 77L319 129A68 68 0 0 0 263 129Z', orange, outline, 2.4) +
          line('M249 84Q288 67 332 84', bright, 3.8, 0.66) +
          line('M258 87L272 117M324 87L310 117', '#e9490f', 1.8, 0.5),
        'rotate(' + (28 + 90 * i) + ' 291 191)',
      ),
    ) +
    line('M337 91A110 110 0 0 1 394 153M189 151A110 110 0 0 1 234 99', bright, 3.4, 0.74) +
    shadow(385, 314, 79, 13)
  const lock =
    line('M344 226V196A43 43 0 0 1 430 196V233', outline, 23) +
    line('M344 226V196A43 43 0 0 1 430 196V233', tint, 17) +
    line('M340 226V196A47 47 0 0 1 416 159', bright, 3.5) +
    box(313, 215, 146, 101, 15, navy, outline, 3) +
    box(313, 215, 138, 94, 15, dark ? '#1f3976' : '#3451ce', outline, 2.6) +
    line('M322 249V233Q322 223 335 223H430', bright, 2.5, 0.51) +
    dot(382, 261, 32, navy, '#829ef5', 1.9) +
    dot(382, 254, 12, bright) +
    shape('M377 258L374 281H390L387 258Z', bright)
  return {
    defs: defs + '<g id="skiff">' + smallBoat + '</g><g id="rack">' + unit + '</g>',
    // Pair each landscape with the moving subject three rows below it.
    drawings: [chart, fleet, book, parcel, launch, safe, compass, leader, pencil, delivery, plane, lock],
  }
}
