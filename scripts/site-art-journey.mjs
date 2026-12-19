// The guide follows one boat. The high peaks move more slowly than the
// tree line. Each landing has the same waterline and a different cargo.
export function firstSession(
  { paper, bg, blue, indigo, ink, warm, shade, edge, ice, bright },
  { many, round, group, shape, box, line, dot, seg, use, symbol, mountain, pineAt },
  { reflection, wakes, agents },
) {
  const sail = 'url(#sail)'
  const place = (picture, x, y, scale = 1) => group(picture, `translate(${x} ${y}) scale(${scale})`)
  const outline = (d, fill = bg, weight = 3) => shape(d, fill, indigo, weight)
  const oval = (x, y, rx, ry, fill, opacity = 1) =>
    `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${fill}" opacity="${opacity}"/>`
  const glint = (x, y, r = 5) => line(`M${x - r} ${y}h${r * 2}m-${r} -${r}v${2 * r}`, blue, 1.5, .52)
  const orbit = dot(387, 79, 130, 'url(#sunlight)') +
    dot(387, 79, 56, 'none', warm, 1.1, .53) + dot(426, 39, 4, warm, paper, 1.6)
  const day = dot(387, 79, 46, '#ffebcf', warm, 1.7) + dot(387, 79, 45, 'url(#hatch)')
  const night = shape('M383 33A46 46 0 1 0 430 93A46 46 0 0 1 383 33Z', '#c4d6ff', blue, 1.4) +
    line('M197 42L253 85L286 48M434 77L476 44L534 81', edge, 1.1, .75, 'stroke-dasharray="4 5"') +
    [[197, 42], [253, 85], [286, 48], [434, 77], [476, 44], [534, 81]]
      .map(([x, y]) => dot(x, y, 2.7, bright, blue)).join('')
  const sky =
    group(box(10, 4, 880, 204, 0, 'url(#grid)'), '', .3) +
    line('M37 99H235M75 91H144M286 57H478M454 49H509M692 107H857M561 78H601', edge, 1.2, .65) +
    line('M116 54V155M429 21V162M763 43V157M21 127H297M561 56H836', blue, 1.1, .42, 'stroke-dasharray="3 7"') +
    glint(116, 99) + glint(429, 57) + glint(763, 56) + orbit +
    `<g data-day="">${day}</g><g data-night="">${night}</g>`

  const peaks = mountain([
    0, 113, 50, 93, 90, 127, 124, 81, 151, 92, 205, 43, 251, 108, 284, 89, 346, 147, 413, 97, 468, 135,
    565, 91, 603, 112, 634, 86, 719, 129, 751, 114, 792, 146, 902, 59, 945, 77, 966, 51, 1019, 114, 1068, 92,
    1112, 146, 1152, 92, 1172, 105, 1218, 57, 1278, 108, 1300, 90, 1343, 135, 1365, 116, 1432, 83,
    1458, 97, 1513, 45, 1545, 73, 1564, 55, 1640, 128, 1675, 121, 1711, 142, 1756, 112, 1800, 137,
  ], 'peaks', 12, blue, .85, 204, 17) +
    mountain([
      0, 124, 80, 146, 129, 114, 174, 143, 226, 115, 270, 168, 355, 130, 411, 168, 488, 112, 561, 166,
      660, 114, 718, 143, 801, 102, 825, 125, 863, 119, 958, 167, 1075, 122, 1156, 161, 1226, 117,
      1288, 147, 1379, 116, 1483, 151, 1621, 105, 1690, 165, 1762, 134, 1800, 161,
    ], 'foothills', 8, indigo, .65, 204, 19)
  const cabin = (x, y, scale) => place(
    box(1, -18, 38, 18, 0, bg, indigo, 1.5) + box(30, -30, 4, 14, 0, indigo) +
    outline('M-3 -18L11 -31H30L43 -18Z', blue, 1.6) + outline('M1 -18L11 -29L21 -18V0H1Z', paper, 1.6) +
    box(8, -12, 6, 12, 0, warm) + box(25, -13, 9, 7, 0, shade, blue), x, y, scale)
  const island = (x, y, size) => place(
    shape('M0 0L45 -7L93 -27L139 -30L190 -10L274 0Z', edge) +
    many(35, (i) => {
      const t = i / 35
      const h = Math.sin(t * Math.PI)
      return pineAt(i * 7 + 7, -h * 17, round((.25 + .75 * h) * (15 + (i * 43) % 70)))
    }) +
    shape('M0 0L113 -16L166 -12L219 -5L246 -7L283 0Z', indigo) +
    line('M-4 0H283M19 5H65M83 5H221M156 11H256M37 11H110M51 18H134', blue, 2, .55), x, y, size)
  const water = box(0, 202, 1800, 151, 0, 'url(#lake)') +
    line('M0 202H1800', indigo, 1.9, .65) +
    many(158, (i) => {
      const x = (i * 727) % 1727
      const y = 206 + (i * 101) % 123
      return seg(x, y, x + 7 + i % 64, y, i % 4 ? blue : indigo, i % 3 ? 1.5 : 2.3, .09 + (i % 7) * .045)
    })
  const banks = water + island(0, 211, .68) + island(410, 208, .49) + island(696, 221, 1.1) +
    island(1040, 206, .32) + island(1230, 214, .77) + island(1510, 226, 1) +
    cabin(117, 207, .61) + cabin(407, 204, .42) + cabin(718, 213, .78) + cabin(755, 213, 1.13) +
    cabin(1292, 210, .82) + cabin(1330, 210, .63) + cabin(1670, 217, .95)
  const afloat = many(36, (i) => {
    const x = round(354 + Math.sin(i * 17) * (25 + i))
    return seg(x, 208 + i * 3, x + 9 + i % 27, 208 + i * 3, warm, 2, .65 - i * .014)
  }) + group(wakes + reflection, 'translate(284 282) scale(.48) translate(-515 -492)')

  const post = (x, y) => place(
    box(0, -35, 18, 83, 5, paper, indigo, 2.5) + box(12, -32, 4, 76, 2, shade) +
    box(-1, -32, 20, 7, 2, warm, indigo, 1.5) + box(-1, -20, 20, 6, 2, warm, indigo, 1.5) +
    dot(8, 15, 2.6, blue) + line('M-3 49H46M-9 54H12M3 62H19', blue, 1.6, .69), x, y)
  const jetty =
    oval(665, 292, 201, 10, blue, .13) +
    post(548, 220) + post(803, 220) +
    outline('M480 246L534 219H813L856 246V261H480Z', shade, 2.5) +
    outline('M480 246L534 219H813L856 246Z', paper, 2.5) +
    line('M494 249H844M505 256H615M664 255H788M510 231H831', edge, 1.6) +
    many(7, (i) => seg(568 + i * 36, 220, 540 + i * 45, 245, edge, 1.4, .85)) +
    line('M556 261l56 30V261M708 261V290L766 261M603 260V289H617V261M702 261V289H716V261', indigo, 4) +
    line('M575 294H731M689 302H825M530 306H663M538 312H582M473 319H533M690 321H758', blue, 2, .5) +
    oval(659, 236, 119, 8, indigo, .28)
  const piles = post(501, 246) + post(810, 246)
  const mooring = line('M454 308H503M414 314H483M438 321H453M467 328H490', blue, 1.6, .62) +
    outline('M438 303L442 296L448 294V283L456 282V294L461 297L465 303Z', warm, 2) +
    line('M438 304H464M442 297H461', bright, 2.2)

  // The six objects use a local 300 × 240 frame, with the planks at y=236.
  const parcel = outline('M42 111L161 98L255 114V211L148 236L42 212Z', shade) +
    outline('M42 111L148 132V236L42 212Z') +
    line('M158 226L243 206V123', edge, 2) +
    group(shape(symbol, blue), 'matrix(.68 .15 0 .59 59 157)') +
    outline('M42 111L146 89L255 114L148 136Z', ink) +
    outline('M42 111L146 89L116 67L14 89Z', shade) +
    outline('M146 89L255 114L286 90L177 67Z', ice) +
    outline('M42 111L148 136L117 172L11 143Z', paper) +
    outline('M148 136L255 114L287 143L176 169Z', paper) +
    line('M19 140L115 165M181 162L276 141', edge, 2) +
    outline('M127 28H167V82H194L148 127L100 82H127Z', sail) +
    line('M134 36V88H118', bright, 3) +
    line('M90 53l12 11M208 52L195 64M109 28l5 14M189 26l-6 15', warm, 3) +
    line('M179 196l51 -12M179 204l28 -6', indigo, 2)
  const compass = outline('M24 205L49 76L132 97L226 72L272 195L183 222L100 231Z', shade) +
    outline('M24 205L49 76L132 97L108 230Z') +
    outline('M132 97L226 72L203 205L108 230Z', ice) +
    outline('M226 72L280 92L265 225L203 205Z') +
    line('M54 92L63 112L54 151L45 162M92 101L73 165L79 208M243 96L235 137L249 165L248 198', edge, 2) +
    line('M50 184Q68 145 94 163T122 133M198 153Q250 136 255 117', blue, 3, 1, 'stroke-dasharray="6 7"') +
    dot(50, 184, 6, warm, indigo, 2) + dot(255, 117, 6, warm, indigo, 2) +
    dot(173, 47, 21, bg, indigo, 3) + dot(173, 47, 12, shade, blue, 2.5) +
    dot(173, 154, 82, blue, indigo, 3) + dot(173, 145, 82, paper, indigo, 3) +
    dot(173, 145, 68, bg, blue, 2) +
    many(32, (i) => group(line('M173 69v' + (i % 4 === 0 ? 17 : 6), indigo, i % 4 === 0 ? 3 : 1.7), `rotate(${i * 11.25} 173 145)`)) +
    outline('M217 79L189 156L129 210L157 133Z', shade) +
    outline('M217 79L189 156L157 133Z', sail) +
    line('M211 88L173 145L135 201', bright, 2.5) + dot(173, 145, 9, bg, ink, 2.5)
  const key = group(
    outline('M86 89H231L251 107L231 126H211V111H191V126H165V111H148V126H86Z', sail) +
    line('M99 100H227', bright, 3) +
    dot(78, 107, 40, sail, indigo, 3) + dot(62, 107, 11, bg, indigo, 3),
    'translate(-11 47) rotate(-32 149 108)',
  )
  const ring = [
    [38, 135], [63, 72], [133, 47], [211, 50], [266, 106], [248, 177],
  ]
  const account = line('M38 135C52 9 228 15 266 106L248 177L142 153L38 135Z', blue, 2.5, .76, 'stroke-dasharray="5 6"') +
    key + agents.map(({ id }, index) => {
      const [x, y] = ring[index]
      const color = id === 'mark-claude' ? warm : ink
      return place(dot(0, 4, 28, shade, indigo, 2.4) + dot(0, 0, 28, bg, indigo, 2.6) +
        `<use href="#${id}" x="-18" y="-18" width="36" height="36" color="${color}"/>`, x, y)
    }).join('') + line('M58 197C44 195 33 239 14 237S-7 214 -2 207', blue, 3.5)

  const folder = outline('M27 218V74Q27 64 37 64H117L135 84H240Q250 84 250 94V220Z', blue) +
    outline('M43 213L60 57L156 43L190 69L178 216Z', ice) +
    outline('M85 210L127 24L228 48L249 84L219 218Z') +
    outline('M228 48L221 77L249 84Z', shade) +
    line('M144 51L132 60L139 73M175 58L183 72L170 79M164 51L151 78', blue, 3) +
    outline('M27 218L60 108Q62 102 70 102H274Q282 102 279 111L244 225Q242 232 234 232H40Q22 232 27 218Z', paper) +
    line('M37 214L66 114H267M52 223H235L249 182', edge, 2.3) +
    line('M119 204L140 130M130 165C146 144 191 172 196 132', indigo, 5) +
    [[119,204],[140,130],[196,132]].map(([x,y]) => dot(x,y,10,warm,indigo,3)).join('')
  const letter = outline('M73 174V219Q73 229 84 229H204L252 241L249 229H258Q275 229 275 206V127Q275 112 257 112H73Z', shade) +
    line('M146 207H230M212 191H247', blue, 3) +
    outline('M35 64H184Q208 64 208 87V159Q208 181 187 181H94L45 212L52 181H35Q14 181 14 159V86Q14 64 35 64Z') +
    line('M46 96H134M46 112H159M46 128H96', edge, 4) + line('M46 149H104', indigo, 4) +
    group(
      outline('M0 10Q0 0 11 0H30Q41 0 41 10V160L20 202L0 160Z', sail) +
      outline('M0 160L20 202L41 160L28 152H10Z', paper) +
      shape('M20 200L10 181H31Z', indigo) + line('M10 44V151M30 44V151', '#ffd394', 2.3) +
      box(-1, 21, 43, 21, 1, shade, indigo, 3) + line('M4 35H35', blue, 2),
      'translate(251 16) rotate(37)',
    )
  const phone = outline('M183 226L211 103H250L273 226Z', shade) +
    outline('M201 148H260L257 125H206Z', sail) +
    outline('M190 191H267L263 170H196Z', sail) +
    outline('M200 107V64L230 34L261 64V107Z') +
    outline('M192 61L230 29L269 61Z', sail) +
    box(211, 69, 38, 28, 2, '#fff3cb', indigo, 2) + dot(230, 83, 10, warm) +
    box(190, 101, 80, 11, 3, paper, indigo, 3) +
    line('M230 29V16M272 81H293M163 81H188', indigo, 3) +
    line('M266 71L292 65M266 90L290 97M198 72L171 65', warm, 2) +
    box(47, 47, 120, 189, 23, shade, indigo, 3) + box(39, 47, 120, 189, 23, ink, indigo, 3) +
    box(47, 55, 104, 173, 17, bg, indigo, 1.8) + box(81, 60, 36, 7, 4, ink) +
    box(76, 214, 46, 4, 2, indigo) + place(shape(symbol, blue), 59, 105, .8) +
    group(line('M154 29Q187 -3 221 29M166 42Q186 19 208 42', blue, 6) + dot(187, 54, 6, warm), 'translate(-88 2) scale(.93)')

  const definitions = '<g id="jetty">' + jetty + '</g><g id="piles">' + piles + mooring + '</g>' +
    agents.map(({ svg }) => svg).join('')
  const stops = [parcel, compass, account, folder, letter, phone].map((drawing, i) =>
    place(use('jetty') + place(drawing, 510, 0) + use('piles'), (i % 2) * 900, (3 + Math.floor(i / 2)) * 360),
  ).join('')
  return {
    folder, letter,
    defs: definitions,
    body: sky + place(afloat, 900, 0) + place(peaks, 0, 360) + place(banks, 0, 720) + stops,
  }
}

// A pop-up book. The two ranges pivot on the back of the spread. The boat
// shares the original hull and rigging, with the reflection printed on paper.
export function guideBook(
  { paper, bg, blue, indigo, warm, shade, edge, ice, bright },
  { group, line, shape, box, dot, seg, many, round, pineAt },
  { reflection, wakes },
) {
  const sail = 'url(#sail)'
  const outline = (d, fill, w = 3) => shape(d, fill, indigo, w)
  const glint = (x, y) => line(`M${x - 6} ${y}h12m-6 -6v12`, blue, 1.65)
  const sky =
    group(box(60, 33, 640, 253, 0, 'url(#grid)'), '', .3) +
    line('M46 177H611M166 90H387M457 104H691M508 142H708', edge, 1.45, .55) +
    line('M240 198V34M155 225V72M453 51V159M598 34V237M58 142H482', edge, 1.5, .82, 'stroke-dasharray="3 7"') +
    glint(155, 177) + glint(240, 90) + glint(453, 104) + glint(598, 142) +
    dot(520, 113, 110, 'url(#sunlight)') + dot(520, 113, 69, 'none', warm, 1.7, .62) +
    dot(572, 68, 5, warm, paper, 2) +
    '<g data-day="">' + dot(520, 113, 56, '#ffe6c8', warm, 2) + dot(520, 113, 55, 'url(#hatch)') + '</g>' +
    '<g data-night="">' + shape('M494 63A56 56 0 1 0 568 142A56 56 0 0 1 494 63Z', '#c3d6ff', blue, 2) +
    line('M122 95L179 131L208 70L276 43L359 78', edge, 1.5) +
    [[122, 95], [179, 131], [208, 70], [276, 43], [359, 78]].map(([x, y]) => dot(x, y, 4, bright, blue)).join('') + '</g>'

  const shadow =
    '<ellipse cx="382" cy="450" rx="322" ry="21" fill="' + blue + '" opacity=".11"/>' +
    line('M14 443H133M115 474H309M382 480H511M636 453H743M73 460H105M668 438H722', edge, 2.2, .8)
  const binding =
    outline('M27 418L95 215Q228 184 380 220Q497 177 665 215L733 418Q735 430 724 429Q511 402 413 462Q399 474 380 473Q361 473 347 462Q248 402 37 429Q26 430 27 418Z', '#173994', 3.8) +
    line('M40 423Q244 395 348 453Q380 470 411 453Q517 395 720 423', edge, 2) +
    outline('M55 410V382L113 226Q227 184 380 223Q533 184 647 226L705 382V410Q526 393 412 445L396 458H364L348 445Q234 393 55 410Z', shade) +
    many(3, (i) => group(line('M56 389Q233 362 379 431Q532 362 703 389', edge, 1.85), `translate(0 ${i * 7})`)) +
    shape('M315 423L351 444L364 457H395L413 444L445 425L380 389Z', indigo, 'none', 0, .57) +
    outline('M55 383L111 193Q270 159 380 227Q490 159 649 193L705 383Q505 353 380 438Q255 353 55 383Z', bg, 3.3) +
    shape('M108 201L56 383Q254 352 380 437Q251 338 74 365Z', ice) +
    shape('M649 196L705 383Q505 352 380 438Q525 333 683 363Z', shade) +
    shape('M356 250L379 434L381 434L402 235Z', shade) +
    line('M380 228V438M75 366Q240 341 355 409M685 366Q521 341 405 409', edge, 1.7) +
    outline('M568 370Q588 365 612 367L628 456L603 438L582 465Z', sail, 2) +
    line('M583 374L593 441', '#ffcf91', 2, .84)

  // Flatten each contour against the fold as it approaches the water.
  const peak = (x, peakY, width, foot) => {
    const y = foot - peakY
    const a = round(width * .32)
    const b = round(y * .31)
    return group(
      outline(`M-${width} ${y}L-${a} ${b}L0 0L${width} ${y}Z`, 'url(#snow)', 2.6) +
      shape(`M0 0L${width} ${y}H-${a}L${round(.27 * a)} ${b}Z`, edge, 'none', 1, .52) +
      line(`M-${a} ${b}L0 ${round(b * .74)}L${round(.27 * a)} ${b}L${round(a * .54)} ${round(.8 * b)}L${a} ${b}`, indigo, 2) +
      many(9, (i) => {
        const f = (i + 1) / 10
        const base = round(y * (.92 + .08 * f))
        const s = round((base - b * f) / y * width * .98)
        const h = round(y * f * .79)
        return line(`M-${s} ${base}L-${a} ${round(h + b * (1 - f))}L${round(a * .23 * f)} ${h}L${round(s * .82)} ${base}`, blue, 1.55, .7)
      }) +
      line(`M0 0L${round(.27 * a)} ${b}L-${a} ${y}`, indigo, 2, .76), `translate(${x} ${peakY})`)
  }
  const ridge =
    peak(249, 118, 126, 238) + peak(423, 93, 159, 241) + peak(318, 56, 167, 248) + peak(536, 153, 114, 255) +
    line('M122 238H151L180 248H405M533 241H557', indigo, 2.6) +
    outline('M120 275L152 239L207 249L258 232L324 259L414 250L504 228L559 252L594 237L627 266L640 278L460 306L314 279Z', shade, 2.25)
  const shore = (x, y, width, size) => group(
    shape(`M0 0Q${width / 2} -56 ${width} 0Z`, indigo) +
    many(17, (i) => {
      const t = (i + 1) / 18
      return pineAt(round(width * t), round(-Math.sin(t * Math.PI) * 20), round((.27 + .73 * Math.sin(t * Math.PI)) * (20 + i * 19 % 51)))
    }) + seg(0, 0, width + 15, 0, blue, 2),
    `translate(${x} ${y}) scale(${size})`)
  const cabin =
    outline('M0 0V-45L33 -80H84L121 -45V0Z', shade) +
    outline('M0 0V-45L33 -80L68 -45V0Z', bg) +
    outline('M-8 -44L28 -85H88L130 -44H67L32 -77L0 -44Z', indigo) +
    box(16, -24, 16, 23, 1, warm, indigo, 2) + box(42, -37, 14, 14, 1, ice, indigo, 2) +
    box(79, -33, 25, 16, 1, warm, indigo, 2) + seg(91, -33, 91, -18, indigo, 2)
  const hillside = ridge + shore(410, 278, 235, .94) + group(cabin, 'translate(521 286) scale(.66)') +
    shore(90, 285, 226, 1.06) + shore(596, 294, 109, .61)
  const lake = shape('M115 286H318L379 305L426 280H603L438 347L379 405L253 340Z', shade, 'none', 0, .56) +
    many(52, (i) => {
      const x = 119 + (i * 37) % 491
      const y = 287 + (i * 31) % 64
      return seg(x, y, x + 7 + i % 36, y, blue, 2.1, .24 + (i % 5) * .1)
    }) +
    line('M99 313H166M143 319H190M245 303H326M388 371H438M399 377H417M618 323H641M489 351H549', edge, 2) +
    line('M592 313H658M583 319H631M467 331H517M502 326H542M451 341H478', warm, 2.4)
  const afloat = group(wakes + reflection, 'translate(393 336) scale(.49) translate(-515 -492)')
  return shadow + sky + binding + lake + group(hillside, 'translate(0 520)') + group(afloat, 'translate(0 1040)')
}
