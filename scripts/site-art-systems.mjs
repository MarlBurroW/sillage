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
  return [mac, pc, penguin, network]
}
