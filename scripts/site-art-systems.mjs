// The installer link can land below the page illustration. A silhouette
// beside each label keeps the four destinations easy to tell apart there too.
export function machines(
  { dark, bg, blue, indigo, edge, shade, warm, metal, tint, bright },
  { group, line, box, shape, dot, many, symbol },
) {
  const rim = dark ? '#9eb9ff' : '#203eaa'
  const navy = dark ? '#233e79' : '#1a3589'
  const pen = (d, w = 2) => line(d, rim, w)
  const slab = (d, fill = bg, w = 2.8) => shape(d, fill, rim, w)
  const logo = (x, y, k, color) => group(shape(symbol, color), 'translate(' + x + ' ' + y + ') scale(' + k + ')')
  const floor =
    '<ellipse cx="93" cy="122" rx="76" ry="7" fill="' +
    shade +
    '"/>' +
    line('M6 121H39M151 121H183M51 130H114M123 130H139', edge, 1.8, 0.74)
  const lake =
    shape('M40 89L71 67L90 76L120 46L145 68V95H38Z', shade, blue, 1.75) +
    shape('M40 95L62 81L78 85L101 71L116 79L136 65L148 78V98H38Z', tint, blue, 1.5) +
    line('M38 99H153M62 105H98M42 110H58M74 110H122', edge, 1.8)
  const mac =
    floor +
    box(30, 26, 132, 88, 7, navy, rim, 2.7) +
    box(36, 32, 120, 76, 2, bg, rim, 1.5) +
    box(84, 30, 24, 7, 1, navy) +
    '<clipPath id="retina">' +
    box(36, 33, 120, 75, 2, 'white') +
    '</clipPath>' +
    '<g clip-path="url(#retina)">' +
    dot(75, 61, 23, 'none', warm, 1.4, 0.62) +
    dot(75, 61, 17, warm) +
    line('M44 54H60M51 49H64M100 48H119', edge, 1.7) +
    lake +
    '</g>' +
    slab('M11 111H181Q180 123 161 123H30Q12 123 11 111Z', metal) +
    pen('M78 112L80 116H112L114 112', 2.4)
  const pc =
    floor +
    slab('M29 94V34L61 16H100L110 22V109L87 122H47Z', tint) +
    slab('M69 34L100 16V108L69 122Z', navy) +
    box(24, 33, 49, 89, 3, metal, rim, 2.8) +
    dot(36, 46, 3.8, warm, rim, 1.5) +
    pen('M48 46H62M32 57H65M32 64H61') +
    many(4, (i) => pen('M33 ' + (98 + i * 5) + 'h24', 1.8)) +
    slab('M107 93H122L126 113H141L148 120H86L92 113H105Z', tint) +
    box(60, 40, 114, 64, 5, navy, rim, 2.8) +
    box(65, 45, 104, 51, 2, bg) +
    line('M63 97H171', rim, 1.6) +
    group(
      shape('M-16 -16H-2V-2H-16ZM2 -16H16V-2H2ZM-16 2H-2V16H-16ZM2 2H16V16H2Z', blue) + box(2, -16, 14, 14, 0, warm),
      'translate(117 71)',
    ) +
    line('M95 114H132', indigo, 1.8)
  const penguin =
    floor +
    slab(
      'M81 22Q91 14 104 17Q123 19 127 43C131 64 152 77 147 99Q144 105 130 90Q128 122 95 122Q62 122 59 92C54 95 41 106 40 95C39 82 59 70 65 50Q68 29 81 22Z',
      navy,
    ) +
    shape(
      'M65 95C62 81 78 68 75 55Q71 33 86 33Q94 33 96 45Q101 27 113 35C128 46 109 55 119 73C140 105 112 118 92 116C76 115 68 106 65 95Z',
      bright,
    ) +
    dot(87, 46, 3.4, '#122453') +
    dot(107, 46, 3.4, '#122453') +
    shape('M84 55Q96 44 110 55L98 64Z', warm, navy, 1.9) +
    shape('M91 111Q93 105 77 105Q66 104 56 119Q56 123 89 121Z', warm, rim, 2) +
    shape('M105 111Q103 105 119 105Q130 104 140 119Q140 123 107 121Z', warm, rim, 2) +
    logo(78, 68, 0.37, blue)
  const network =
    floor +
    line('M16 59H56V105M172 52H149V30H108M36 58V18H103', blue, 1.8, 1, 'stroke-dasharray="4 6"') +
    dot(36, 18, 4, bg, blue, 2) +
    dot(149, 30, 3.5, warm, rim, 1.5) +
    many(3, (i) =>
      group(
        slab('M54 26L85 10H161L138 27Z', metal, 2.3) +
          slab('M137 27L161 10V33L136 50Z', tint, 2.3) +
          many(4, (j) => line('M' + (142 + j * 4) + ' ' + (29 - 2.8 * j) + 'v11', indigo, 1.5)) +
          box(53, 26, 85, 24, 3, bg, rim, 2.25) +
          box(61, 33, 29, 10, 1, metal, edge, 1.3) +
          many(5, (j) => pen('M' + (65 + j * 5) + ' 36v4', 1.8)) +
          dot(116, 38, 2.6, blue) +
          dot(127, 38, 3.4, i === 2 ? warm : blue),
        'translate(0 ' + (62 - i * 28) + ')',
      ),
    ) +
    box(23, 62, 41, 62, 6, navy, rim, 2.2) +
    box(27, 66, 33, 54, 4, bg) +
    logo(30, 80, 0.27, blue) +
    pen('M40 115H48', 2) +
    box(117, 86, 57, 32, 4, metal, rim, 2.4) +
    logo(132, 88, 0.28, blue) +
    slab('M117 117H174L181 121L178 124H109L108 121Z', tint, 2)

  // The download and the setup instructions use the same pen and baseline.
  // macOS and Windows reverse the order of the app and Git.
  const folder =
    floor +
    slab('M31 112V47Q31 40 39 40H78L90 53H151Q158 53 158 60V112Z', tint) +
    group(
      box(0, 0, 66, 64, 13, bg, rim, 3) +
        box(5, 5, 56, 54, 9, metal) +
        logo(9, 8, .48, blue),
      'translate(77 8) rotate(9)',
    ) +
    slab('M20 70Q18 63 26 63H138Q144 63 147 70L158 112Q159 119 152 119H41Q34 119 32 112Z', metal) +
    line('M32 71H131M41 110H78', blue, 2) +
    line('M90 73V104M78 93L90 105L102 93', warm, 6)

  const branch =
    floor +
    group(
      box(0, 0, 76, 76, 8, warm, rim, 2.8) +
        line('M25 3V55M25 24H55V54', bright, 5) +
        dot(25, 55, 7, bright) + dot(25, 24, 7, bright) + dot(55, 54, 7, bright),
      'translate(78 13) rotate(45)',
    ) +
    slab('M147 40Q167 33 151 52L145 59L157 72L175 57Q180 91 150 89L118 122Q109 129 101 120Q94 113 102 105L134 73Q125 53 147 40Z', metal) +
    line('M117 105L139 83', blue, 2) +
    dot(110, 113, 3.5, bg, rim, 1.8)

  const notice =
    floor +
    slab('M39 37L89 15L140 37V62Q140 100 89 123Q39 100 39 62Z', metal) +
    slab('M49 44L89 26L130 44V62Q130 93 89 112Q49 93 49 62Z', bg, 2) +
    logo(59, 37, .6, blue) +
    slab('M103 114L130 62Q136 52 142 62L170 114Q173 122 163 122H110Q99 122 103 114Z', warm) +
    line('M136 79V98', bright, 5) +
    dot(136, 110, 3.5, bright)

  const chip =
    floor +
    many(4, (i) =>
      group(
        many(7, (n) => pen('M' + (66 + 10 * n) + ' 17V32', 4)),
        'rotate(' + i * 90 + ' 96 69)',
      ),
    ) +
    box(52, 26, 88, 86, 7, metal, rim, 3) +
    box(61, 35, 70, 68, 5, tint, blue, 2) +
    box(69, 43, 54, 52, 5, bg, rim, 2.3) +
    logo(74, 47, .44, blue) +
    dot(130, 102, 4, warm, rim, 1.7)

  const parcel =
    floor +
    slab('M35 42L94 18L155 42V101L95 124L35 101Z', metal) +
    slab('M35 42L94 18L155 42L95 66Z', bg) +
    slab('M95 66L155 42V101L95 124Z', tint) +
    slab('M63 31L80 24L142 47V71L134 69L125 80V54Z', warm, 1.8) +
    group(shape(symbol, blue), 'matrix(.43 .15 0 .45 43 51)') +
    pen('M111 104l30-11M125 105l16-6')

  const portable =
    floor +
    slab('M58 120Q48 120 48 110V29Q48 19 58 19H113L142 49V110Q142 120 132 120Z', bg) +
    slab('M113 19V41Q113 49 121 49H142Z', tint) +
    logo(59, 39, .52, blue) +
    pen('M63 96H96M63 105H82') +
    dot(130, 97, 26, warm, rim, 3) +
    shape('M124 84L142 97L124 110Z', bright)

  const host =
    floor +
    many(2, (i) =>
      group(
        slab('M31 39L60 17H162L135 39Z', metal) +
          slab('M135 39L162 17V51L135 72Z', tint) +
          box(30, 38, 106, 34, 5, bg, rim, 2.8) +
          box(38, 45, 59, 20, 2, metal, edge, 2) +
          many(9, (j) => pen('M' + (44 + j * 6) + ' 50v10', 2.8)) +
          dot(109, 55, 3.2, blue) +
          dot(123, 55, 4, i ? blue : warm),
        'translate(0 ' + (48 - i * 36) + ')',
      ),
    ) +
    group(shape(symbol, blue), 'matrix(.38 0 -.31 .17 86 31)')

  const account =
    floor +
    box(25, 30, 130, 82, 9, metal, rim, 2.7) +
    box(31, 36, 118, 70, 5, bg, edge, 1.6) +
    box(81, 39, 19, 4, 2, tint) +
    dot(63, 64, 13, tint, blue, 2.4) +
    shape('M42 96Q43 80 63 80Q82 80 84 96Z', metal, blue, 2.6) +
    logo(98, 45, .36, blue) +
    slab('M114 94A22 22 0 1 0 114 108H130V118H142V108H153V118H162L174 104L166 94Z', warm) +
    dot(90, 101, 6, bg, rim, 1.9)

  const devices =
    floor +
    box(25, 36, 112, 78, 8, metal, rim, 3) +
    box(33, 44, 96, 62, 3, bg, blue, 2.2) +
    logo(57, 51, .51, blue) +
    slab('M25 111H137L145 119Q146 124 141 124H20Q15 124 16 119Z', tint) +
    box(122, 54, 46, 74, 7, navy, rim, 2.5) +
    box(127, 59, 36, 64, 3, bg) +
    logo(130, 76, .3, blue) +
    pen('M141 117H149') +
    line('M118 24Q145 1 172 24M129 34Q145 21 161 34', blue, 4) +
    dot(145, 44, 4, warm)

  return {
    systems: [mac, pc, penguin, network],
    setup: [folder, branch, notice, chip, parcel, portable, host, account, devices],
  }
}
