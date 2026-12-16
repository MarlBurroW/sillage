// The two middle landings share a shore because Sillage and the CLIs run
// on the same host. The foreground can lift off the lake independently.
export function routeDrawing(
  { dark, paper, blue, indigo, ink, warm, edge, bright, metal, tint, border },
  { many, round, group, line, seg, shape, box, dot, gradient, symbol, mountain, pineAt },
  agents,
) {
  const navy = dark ? '#203a76' : '#1c398f'
  const pen = dark ? '#b7ccff' : '#1c389b'
  const hi = dark ? '#4362b8' : '#f1f5ff'
  const face = dark ? '#142654' : '#fff'
  const side = dark ? '#1b3675' : '#ccdaff'
  const sketch = (d, w = 2) => line(d, pen, w)
  const orange = 'url(#sail)'
  const wall = 'url(#sheet)'
  const disk = (x, y, w, h, fill, alpha = 1) =>
    '<ellipse cx="' + x + '" cy="' + y + '" rx="' + w + '" ry="' + h + '" fill="' + fill + '" opacity="' + alpha + '"/>'
  const cross = (x, y, r) =>
    line('M' + (x - r) + ' ' + y + 'h' + 2 * r + 'm-' + r + ' -' + r + 'v' + r * 2, blue, 1.3, 0.55)
  const sunset = group(
    dot(0, 0, 85, 'url(#sunlight)') +
      dot(0, 0, 42, 'none', dark ? edge : warm, 1.2, 0.52) +
      (dark
        ? shape('M-3 -33A34 34 0 1 0 32 9A34 34 0 0 1 -3 -33Z', '#adc6ff', blue, 1.4)
        : dot(0, 0, 34, '#ffe9c9', warm, 1.5) + dot(0, 0, 33, 'url(#hatch)')) +
      dot(31, -29, 3.8, warm, paper, 1.6),
    'translate(326 82)',
  )
  const sky =
    group(box(0, 4, 1440, 184, 0, 'url(#grid)'), '', 0.2) +
    line(
      'M32 130H155M269 67H448M324 57H406M650 119H818M691 111H774M930 49H1014M1077 96H1259M1303 60H1372M1303 67H1350',
      edge,
      1.2,
      0.7,
    ) +
    line(
      'M337 10V128M88 51V168M442 37V166M882 56H1181M1115 26V154M1340 30V145',
      edge,
      1.1,
      0.56,
      'stroke-dasharray="3 7"',
    ) +
    [
      [88, 130, 6],
      [442, 67, 5],
      [738, 119, 4],
      [1115, 56, 6],
      [1340, 60, 4],
    ]
      .map(([x, y, r]) => cross(x, y, r))
      .join('') +
    sunset
  const ridge = group(
    mountain(
      [
        0, 105, 24, 79, 51, 121, 73, 102, 108, 140, 130, 123, 141, 129, 174, 88, 209, 127, 244, 126, 262, 94, 280, 109,
        325, 57, 356, 128, 387, 109, 431, 144, 478, 130, 512, 76, 523, 84, 538, 62, 571, 108, 584, 94, 623, 138, 645,
        114, 657, 126, 696, 77, 724, 112,
      ],
      'ridge-high',
      13,
      blue,
      0.71,
      186,
    ) +
      mountain(
        [
          0, 128, 53, 159, 70, 146, 102, 160, 119, 142, 154, 124, 187, 154, 225, 128, 258, 150, 279, 136, 303, 154, 332,
          125, 373, 152, 417, 100, 468, 144, 502, 101, 531, 145, 563, 117, 612, 153, 658, 111, 673, 130, 708, 113, 724,
          132,
        ],
        'ridge-low',
        9,
        indigo,
        0.65,
        186,
      ),
    'scale(2 1)',
    0.82,
  )
  const forest = (x, y, n, step, rise, height) =>
    many(n, (i) => {
      const f = i / (n - 1)
      return pineAt(round(x + i * step), round(y - f * rise), round((8 + height * f) * (0.47 + ((i * 99) % 31) / 44)))
    })
  const banks = group(
    forest(435, 194, 16, -5.7, 22, 32) +
      forest(739, 185, 20, -5.3, 25, 48) +
      forest(720, 184, 14, 5, 17, 29) +
      forest(980, 192, 24, 4.3, 33, 45) +
      forest(1186, 190, 49, 5.6, 42, 44) +
      forest(139, 192, 27, -5.3, 35, 54) +
      shape(
        'M0 153L151 191L359 168L417 189H535L641 155L722 185L778 164L908 190L1082 156L1166 193L1440 148V197H0Z',
        navy,
      ),
    '',
    0.78,
  )
  const water =
    box(0, 194, 1440, 105, 0, 'url(#lake)') +
    line('M0 194H1440M23 201H290M131 209H357M1032 208H1209M1224 201H1437', blue, 1.5, 0.7) +
    many(156, (i) => {
      const x = (i * 139) % 1430,
        y = 199 + ((i * 43) % 96)
      return seg(x, y, x + 8 + ((i * 29) % 65), y, edge, i % 4 ? 1.45 : 2.48, 0.8 - (y - 198) * 0.0076)
    }) +
    many(21, (i) =>
      seg(
        311 + ((i * 17) % 33),
        197 + 3 * i,
        369 - ((i * 13) % 28),
        197 + 3 * i,
        warm,
        i % 4 ? 1.5 : 2.8,
        0.89 - i * 0.038,
      ),
    )
  const quay =
    shape(
      'M350 224L396 208L463 192L573 180L646 196L694 192L721 199H835L872 180L972 183L1082 211L1118 227L865 233L698 226L571 234Z',
      metal,
      border,
      1.6,
    ) +
    shape(
      'M350 224L445 218L510 212L649 219L687 210L768 217L860 207L961 213L1019 218L1064 212L1118 227L865 233L698 226L571 234Z',
      navy,
    ) +
    shape(
      'M430 228L445 218L510 212L468 228ZM596 231L649 219L687 210L658 226ZM866 231L930 213L963 214L936 230Z',
      blue,
      'none',
      1,
      0.67,
    ) +
    line('M375 232H473M498 239H659M729 233H782M922 239H1040M1001 235H1110', blue, 2.1, 0.5) +
    forest(455, 209, 12, -5.05, 6, 56) +
    forest(618, 213, 11, 4.4, 9, 36) +
    forest(1002, 203, 12, 4.3, 3, 56) +
    pineAt(999, 210, 74) +
    pineAt(1016, 211, 61) +
    line('M612 208H664L682 194H754L773 207H861', blue, 1.8) +
    dot(681, 194, 5, face, blue, 1.9) +
    dot(754, 194, 5, face, blue, 1.9) +
    dot(719, 194, 5.5, warm, face, 2)
  const dock =
    many(4, (i) =>
      group(box(0, 206, 7, 30, 1, navy) + line('M1 230H6', blue, 2), 'translate(' + (68 + i * 68) + ' 0)'),
    ) +
    shape('M28 211L55 187H280L309 211V219H28Z', side, border, 1.8) +
    shape('M28 212H309V219H28Z', navy, pen, 1.4) +
    many(13, (i) => seg(56 + 18 * i, 189, 34 + 22 * i, 210, blue, 1.4, 0.69)) +
    line('M57 239H134M207 237H302M241 230H263', edge, 2.4, 0.53)
  const panorama = sky + ridge + banks + water + quay + dock
  // All four devices sit in the same 360 x 300 cell, even on a narrow phone.
  const devices =
    disk(177, 208, 109, 6, navy, 0.4) +
    shape('M83 183L95 92Q96 84 103 84H234Q244 84 243 92L235 183Z', navy, pen, 2.4) +
    shape('M91 179L102 92H235L228 179Z', wall, edge, 1.3) +
    shape('M94 175L103 109L137 92H225L93 161Z', bright, 'none', 1, dark ? 0.04 : 0.76) +
    group(shape(symbol, blue), 'translate(139 108) scale(.5)') +
    line('M156 88H175', tint, 2.3) +
    shape('M83 182H235L255 201V205Q254 210 246 210H57Q52 210 52 205V201Z', side, pen, 2.4) +
    shape('M83 182H235L255 201H52Z', face, pen, 1.7) +
    shape('M92 186L218 186L224 194H79Z', navy) +
    many(12, (i) => seg(88 + 11 * i, 186, 84 + 12 * i, 194, edge, 1.1)) +
    line('M85 190H221M133 199L138 196H172L176 199', edge, 1.35) +
    line('M134 204H174', indigo, 2.8) +
    group(
      box(0, 0, 49, 94, 8, navy, pen, 2.2) +
        box(4, 4, 41, 85, 5, wall, edge, 1.4) +
        box(16, 3, 18, 4, 2, navy) +
        group(shape(symbol, warm), 'translate(10 31) scale(.29)') +
        line('M18 84H32', indigo, 1.7),
      'translate(239 124) rotate(5)',
    )
  const rack =
    disk(177, 215, 89, 6, navy, 0.3) +
    many(3, (i) =>
      group(
        shape('M93 9L135 -10H267V24L230 44H93Z', navy, pen, 2.3) +
          shape('M96 10L136 -11H265L230 9Z', hi, pen, 2.1) +
          shape('M230 10L266 -9V17L230 37Z', side, pen, 1.6) +
          many(6, (j) => line('M' + (236 + j * 4) + ' ' + (12 - j * 2) + 'v16', blue, 1.45)) +
          box(91, 9, 140, 31, 5, face, pen, 2.1) +
          box(101, 17, 51, 14, 2, metal, edge, 1.5) +
          many(8, (j) => line('M' + (106 + j * 5.8) + ' 21v6', indigo, 2.4)) +
          dot(199, 24, 3.8, side, blue, 1.3) +
          dot(215, 24, 5.4, i === 2 ? warm : blue, pen, 1.2) +
          dot(214, 23, 1.3, bright),
        'translate(0 ' + (170 - i * 39) + ')',
      ),
    ) +
    group(shape(symbol, blue), 'matrix(.37 0 -.31 .17 180 81)') +
    line('M276 160H297V185M285 153H304', blue, 1.9) +
    dot(297, 186, 4.4, warm, pen, 1.5)
  const coin = (id, x, y) => {
    return group(
      dot(0, 3, 23, navy, pen, 1.6) +
        dot(0, 0, 23, face, pen, 2) +
        '<use href="#' +
        id +
        '" width="30" height="30" x="-15" y="-15" color="' +
        (id === 'mark-claude' ? warm : ink) +
        '"/>',
      'translate(' + x + ' ' + y + ')',
    )
  }
  const slots = [
    [80, 119],
    [134, 70],
    [219, 70],
    [273, 119],
    [242, 193],
    [114, 193],
  ]
  const consoleKey =
    disk(180, 214, 78, 6, navy, 0.3) +
    shape('M76 117L130 70H223L277 117L246 195L114 195Z', side, pen, 2, 0.75) +
    slots.map(([x, y]) => seg(x, y, 177, 142, blue, 2.8)).join('') +
    shape('M130 131L157 103H238L226 170L202 187H119Z', navy, pen, 2) +
    shape('M134 121L157 103H238L211 121Z', hi, pen, 2) +
    shape('M211 121L238 103L226 166L204 184Z', side, pen, 2) +
    shape('M134 121H211L203 179H124Z', face, pen, 2) +
    line('M147 137L160 150L143 163', blue, 6.6) +
    line('M169 163H188', warm, 6.3) +
    agents.map(({ id }, index) => coin(id, ...slots[index])).join('')
  const cloudOutline =
    'M104 162C63 162 56 105 99 97C103 78 117 70 134 72C155 25 218 41 226 85C244 82 259 94 259 106C297 113 283 162 250 162Z'
  const uplink = group(
    disk(179, 210, 72, 5, blue, 0.16) +
      shape(cloudOutline, navy, pen, 2.5) +
      group(shape(cloudOutline, wall, pen, 2.5), 'translate(0 -7)') +
      line('M123 92C132 92 141 98 144 109M235 100Q247 96 253 99M147 59C169 32 213 49 218 81', edge, 2.1) +
      line('M124 155V190H100V204M178 155V213M233 155V190H257V204M214 155V178H196V188', pen, 2.8) +
      dot(100, 205, 6, face, blue, 2.3) +
      dot(257, 205, 6, face, blue, 2.3) +
      dot(196, 188, 4, face, pen, 2) +
      dot(178, 215, 7.5, warm, pen, 2) +
      line('M85 225H142M211 224H271M154 234H211', edge, 2.5, 0.75) +
      shape('M173 138V102H153L181 75L209 102H189V138Z', orange, warm, 1.8),
    'translate(0 -8)',
  )
  const stations = [devices, rack, consoleKey, uplink]
    .map((drawing, i) => group(drawing, 'translate(' + i * 360 + ' 300)'))
    .join('')
  const paint =
    gradient(
      'sheet',
      [
        [0, face],
        [1, metal],
      ],
      0.4,
      1,
    ) + agents.map(({ svg }) => svg).join('')
  return { body: panorama + stations, defs: paint }
}
