// The window spans the page. Each machine has its own 900 × 420 frame so
// CSS can move it closer to the reader on a phone without cropping the other.
export function studioDrawing(
  { paper, bg, blue, indigo, edge, shade, warm, metal, tint, border, split, bright, deskShadow },
  { group, line, box, shape, dot, many, symbol, use, seg, round, pineAt },
  { sun, constellation, boat, softShadow, coffee, books, keyboard, server },
) {
  // Look back at the hero's lake from the other shore. Each headland reuses
  // its contours at a different depth. They meet behind the sail at x = 900.
  const window =
    box(0, 0, 1800, 275, 0, paper) +
    box(0, 0, 1800, 216, 0, 'url(#glow)') +
    group(box(0, 0, 1800, 171, 0, 'url(#grid)'), '', 0.16) +
    group(sun, 'translate(520 -86) scale(.8)') +
    group(constellation, 'translate(418 -34) scale(.84)') +
    line('M248 88h90m-36 -14h123M497 39h97m20 0h19M692 96h89m61 -20h142m-49 -9h69M1146 83h58m-22 -8h68', edge, 2, 0.6) +
    line('M550 0V175M1335 0V175M45 51H1750', edge, 1, 0.62, 'stroke-dasharray="3 8"') +
    line('M544 51h12m-6 -6v12M1329 51h12m-6 -6v12M1026 51h12m-6 -6v12', indigo, 2.2, 0.7) +
    group(use('shore', 'matrix(-1.145 0 0 .39 900 44.8)') + use('shore', 'matrix(.94 0 0 .525 900 -6.5)'), '', 0.78) +
    many(42, (i) => {
      const t = i / 42
      const x = round(809 + Math.sin(i * 4.7) * (26 + t * 38))
      return seg(x, round(197 + t * 64), x + 17 + (i % 5) * 5, round(197 + t * 64), warm, 2, 0.52 - t * 0.42)
    }) +
    group(boat, 'translate(752 86) scale(.285)') +
    group(many(10, (i) => pineAt(110 + i * 14, 201, 88 - i * 5 + (i % 3) * 19)), '', 0.79) +
    many(2, (i) => group(
      box(0, -3, 17, 265, 0, bg, split, 2) + box(12, -3, 5, 265, 0, metal) + line('M11 0V263', edge, 1.5),
      'translate(' + (i ? 1590 : 187) + ' 0)',
    ))
  const table =
    box(-1, 261, 1802, 11, 0, shade, split, 2) +
    box(0, 273, 1800, 147, 0, bg) +
    line('M0 315H1800M0 372H1800M38 273l-164 146M310 273L125 421M715 273L644 421M1085 273L1156 421M1490 273L1675 421M1762 273l164 146', edge, 1.5, 0.4) +
    shape('M20 276H1511L1235 317H0Z', edge, 'none', 0, 0.055)

  const desk =
    group(books, 'translate(72 78)') +
    group(coffee, 'translate(-566 64)') +
    group(softShadow + keyboard, 'translate(-15 65)')
  const rack = group(softShadow + server, 'translate(-29 70)')

  // The keyboard hinge sits at (450, 317). At the shallow angle of the
  // closed lid, a projected outline keeps the rim legible at phone sizes.
  const lid = box(270, 90, 360, 227, 15, metal, border, 3.5)
  const screen = lid +
    box(274, 94, 352, 223, 12, '#172957') +
    box(285, 105, 330, 198, 2, paper) +
    group(box(284, 104, 332, 199, 2, 'url(#grid)'), '', 0.18) +
    group(use('shore'), 'translate(285 113) scale(.33 .282)', 0.55) +
    group(shape(symbol, blue), 'translate(398 119) scale(1.04)') +
    dot(450, 100, 1.8, edge)
  const back =
    shape('M270 316H630L681 339Q686 344 675 344H225Q215 344 219 339Z', metal, border, 3) +
    shape('M273 318H627L528 338H228Z', tint, 'none', 0, 0.6) +
    group(shape(symbol, blue), 'matrix(.93 0 -.31 .22 420 318)') +
    line('M226 340H675', split, 2)

  const handset =
    '<ellipse cx="57" cy="208" rx="88" ry="12" fill="' + deskShadow + '"/>' +
    box(0, 0, 114, 210, 21, metal, border, 3.6) +
    box(5, 5, 104, 200, 17, '#172957') +
    line('M-3 43V63M-3 75V90M117 56V88', border, 3.2)
  const phone = (awake) => handset +
    box(10, 10, 94, 190, 13, awake ? bg : '#172957') +
    box(40, 15, 34, 8, 4, '#172957') +
    line('M39 192H75', awake ? border : split, 2.8) +
    (awake
      ? group(shape(symbol, blue), 'translate(20 68) scale(.74)') +
        line('M28 -33Q57 -56 86 -33M39 -21Q57 -35 75 -21', indigo, 5) +
        dot(57, -11, 4.5, warm, bright, 1)
      : line('M24 96Q57 69 90 96M36 110Q57 92 78 110M50 124Q57 118 64 124', bright, 6, 0.74) +
        line('M30 78L85 133', '#172957', 16) +
        line('M30 78L85 133', warm, 6))
  const frame = (x, y, body) =>
    '<g transform="translate(' + x + ' ' + y + ')" clip-path="url(#slot)">' + body + '</g>'
  return '<clipPath id="slot"><rect width="900" height="420"/></clipPath>' +
    window + table +
    frame(0, 420, desk) + frame(900, 420, rack) +
    frame(0, 840, screen) + frame(900, 840, back) +
    frame(0, 1260, group(phone(true), 'translate(528 170)')) +
    frame(900, 1260,
      group(phone(false), 'translate(528 170)') +
      line('M371 205h42l-42 44h42 M432 165h28l-28 30h28', indigo, 6.5),
    )
}
