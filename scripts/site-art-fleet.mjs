// A continuous shore and six independent rigs. The second row carries
// the hulls, the third just the canvas that fills on a change of crew.
// Reflections stay at the waterline when a boat heels in the wind.
export function fleetDrawing(
  { paper, bg, blue, indigo, warm, edge, bright },
  { many, group, shape, box, line, dot, seg, mountain, pineAt },
  { sun, constellation, folder, letter },
) {
  const scaleAt = (x, y, scale) => `translate(${x} ${y}) scale(${scale})`
  // The sun, the pass and the light sit between masts, including in
  // the two independent half-width landscapes on small screens.
  const sky =
    group(box(0, 10, 1800, 176, 0, 'url(#grid)'), '', .23) +
    line('M70 101H340M226 112H376M559 74H948M903 84H1026M1278 62H1576M1582 53H1677', edge, 1.4, .55) +
    line('M293 62V180M601 23V181M898 41V168M1189 9V190M1494 38V175M870 39H1320',
      blue, 1.15, .41, 'stroke-dasharray="3 7"') +
    group(sun, 'translate(601 76) scale(.71) translate(-364 -206)') +
    group(constellation, scaleAt(1010, 5, .76)) +
    group(constellation, scaleAt(-51, -14, .68)) +
    [293, 898, 1189, 1494].map((x, i) => group(
      line('M-8 0H8M0 -8V8', blue, 1.6) + dot(0, 0, 3.8, paper, blue, 1.6),
      'translate(' + x + ' ' + [101, 74, 39, 62][i] + ')',
    )).join('')
  const land = mountain([
    0, 119, 89, 73, 124, 92, 170, 80, 201, 111, 227, 93, 297, 55, 318, 61, 366, 117, 419, 88, 470, 140,
    556, 96, 582, 116, 630, 107, 678, 72, 709, 81, 723, 68, 784, 125, 866, 95, 925, 129, 997, 86,
    1070, 126, 1128, 92, 1157, 96, 1189, 39, 1221, 82, 1244, 66, 1314, 134, 1355, 95, 1385, 117,
    1448, 76, 1517, 128, 1574, 104, 1612, 112, 1665, 69, 1756, 133, 1800, 100,
  ], 'peaks', 13, blue, .78, 193, 16) +
    mountain([
      0, 99, 90, 164, 215, 115, 266, 134, 302, 99, 381, 157, 456, 124, 576, 178, 686, 115, 740, 152,
      822, 123, 948, 176, 1031, 139, 1071, 155, 1169, 119, 1257, 145, 1314, 109, 1410, 157, 1463, 137,
      1547, 171, 1684, 119, 1714, 141, 1800, 100,
    ], 'shore', 9, indigo, .63, 193, 19)
  const island = (x, y, s) => group(
    shape('M0 0L42 -7L102 -26L154 -18L211 -20L270 -7L329 0Z', edge) +
    many(45, (i) => {
      const t = Math.sin(i / 45 * Math.PI)
      return pineAt(8 + i * 7, -t * 13, Math.round((.25 + .75 * t) * (18 + i * 17 % 42)))
    }) +
    shape('M0 0L74 -9L115 -16L219 -12L334 0Z', indigo) +
    line('M-9 0H343M46 7H216M233 7H286M123 12H269M156 16H226', blue, 2, .5),
    scaleAt(x, y, s))
  const beacon = group(
    shape('M-13 0L-8 -52H8L13 0Z', bg, indigo, 2.2) +
    shape('M-11 -15L-10 -25H10L11 -15Z', warm) +
    line('M-13 -50H13M-7 -50V-65H7V-50M0 -72V-78', indigo, 2.6) +
    shape('M-11 -65L0 -74L11 -65Z', warm, indigo, 1.8) +
    dot(0, -57, 4.3, warm) + line('M-15 -57H-36M15 -57H36', warm, 2), scaleAt(1492, 190, .94))
  const water = box(0, 193, 1800, 94, 0, 'url(#lake)') +
    line('M0 193H1800', indigo, 1.7, .66) +
    many(131, (i) => {
      const x = i * 691 % 1744, y = 198 + i * 47 % 77
      return seg(x, y, x + 7 + i % 53, y, i % 3 ? blue : indigo, i % 4 ? 1.7 : 2.6, .12 + i % 5 * .05)
    }) +
    many(26, (i) => {
      const x = Math.round(590 + Math.sin(i * 17) * (12 + i * .65))
      return seg(x, 196 + i * 3, x + 10 + i % 23, 196 + i * 3, warm, 2, .71 - i * .023)
    })
  const panorama = sky + land + water + island(-112, 208, .94) + island(191, 197, .62) +
    island(656, 198, .58) + island(839, 205, .91) + island(1083, 195, .49) +
    island(1366, 199, .56) + island(1628, 209, 1.2) + beacon

  // Keep the marks in HTML. They share the flight to the profiles with
  // the marks under the hero and stay sharp at any page magnification.
  const white = '#fbfdff', shadow = '#d7e5ff', skyBlue = '#8daeff', navy = '#193780', pen = '#203b99'
  const outline = (d, fill = white, w = 3) => shape(d, fill, pen, w)
  const cord = (d) => line(d, pen, 2)
  const shadeLine = (d) => line(d, skyBlue, 1.85)
  const flag = (x, y) => group(
    shape('M0 0C-17 -10 -22 5 -51 -2C-35 15 -14 7 0 16Z', 'url(#sail)', '#f36722', 1.4) +
    line('M-32 4Q-25 6 -14 2', bright, 1.6, .7), `translate(${x} ${y})`)
  const ports = (x, y, count) => many(count, (i) => dot(x + i * 17, y, 3.3, white))
  const cabin = (x, y) => group(
    outline('M-43 1L-30 -13L14 -15L41 0Z', shadow, 2.6) +
    shape('M-29 -4L-24 -9H-10V-4ZM-5 -4V-9H11L21 -4Z', navy), `translate(${x} ${y})`)
  const stick = (x, y, bottom) =>
    line(`M${x} ${y}V${bottom}`, pen, 4.3) + flag(x, y + 3)
  const sail = (d, seams, cut = '') => ({
    white: outline(d) + shadeLine(seams) + (cut ? shape(cut, shadow) : ''),
    orange: shape(d, 'url(#sail)', '#ee561a', 2.8) +
      line(seams, bright, 2.3, .71) + (cut ? shape(cut, '#c93b0d', 'none', 0, .28) : ''),
  })

  const boats = [
    { // A cruising sloop with a high, rounded main.
      rig: stick(181, 21, 223) + cord('M31 221L181 34L264 216M64 208L85 219L177 193') +
        outline('M189 55Q209 144 190 190L263 204Z', shadow) +
        shape('M195 77L251 194L217 184Q220 136 195 77', white) +
        shadeLine('M205 133L233 146M202 169L246 179') +
        cord('M185 197L255 211'),
      main: sail('M175 46Q96 84 41 207L175 192Z',
        'M91 125L174 96M55 186L175 175M110 100L175 78',
        'M173 55Q157 119 167 190L173 190Z'),
      hull: cabin(136, 219) +
        outline('M28 211Q112 227 276 204L240 239L63 246Z', navy) +
        line('M42 220Q125 232 258 214M66 239L234 232', white, 3.2) +
        ports(107, 233, 4) + line('M63 241L169 237', warm, 2.8),
    },
    { // Spinnaker, running before the wind.
      rig: stick(188, 42, 221) + cord('M36 213L188 46L259 215M73 198L61 220M184 171L159 212') +
        outline('M195 67Q207 153 195 188L256 206Q247 135 195 67Z', shadow) +
        shape('M216 109Q230 163 219 191L252 202Q244 149 216 109', white) +
        shadeLine('M205 158L242 166'),
      main: sail('M182 53C62 38 -3 122 73 202Q123 183 181 197Q147 121 182 53Z',
        'M56 172Q111 156 168 174M47 109Q102 85 168 93M72 77Q118 63 174 73',
        'M70 196Q23 97 136 59C51 71 16 127 70 196Z'),
      hull: cord('M46 225V207L64 217M234 218L263 197V211') +
        outline('M97 216L116 204H166L210 218Z', shadow) +
        outline('M31 212Q132 226 271 205Q245 238 210 241L82 244Q53 241 31 212Z', white) +
        shape('M45 222Q147 234 260 214L245 227Q127 247 61 235Z', navy) +
        line('M213 219l-14 14m29 -16l-13 15', skyBlue, 4.5) + ports(87, 231, 3),
    },
    { // Square-top catamaran, with a second hull beyond the trampolines.
      rig: stick(181, 17, 226) + cord('M36 212L129 50L181 24L269 215M47 185L109 216') +
        outline('M190 61L258 190L191 174Z', shadow) +
        shape('M207 106L247 182L214 174Z', white) +
        shadeLine('M192 132L233 145M192 146L241 159'),
      main: sail('M175 37H135L46 193L175 182Z',
        'M58 172L175 164M99 100L175 89M114 76L175 67M126 54L175 49',
        'M55 188L135 42L143 42L71 186Z'),
      hull: outline('M58 203L287 192L275 208L99 221Z', navy) +
        line('M87 201L72 227M228 198L197 221M130 205L103 218', pen, 6) +
        outline('M19 219L271 205L243 237L57 246Z', white) +
        shape('M29 225L266 210L256 221L41 233Z', navy) +
        line('M63 240L211 232', skyBlue, 3.3) +
        line('M225 214L208 235M236 213L219 234M247 213L230 233', warm, 4.3),
    },
    { // A cutter with a bowsprit and two headsails.
      rig: stick(174, 28, 227) + cord('M23 214L174 39L284 205M49 195L79 217L173 185M233 212L173 61') +
        outline('M182 71L257 194L181 178Z', white) +
        outline('M181 98Q200 154 182 199L238 203Z', shadow, 2.6) +
        shadeLine('M191 155L215 159M189 178L226 183') +
        line('M157 133H198M248 213L289 202', pen, 3),
      main: sail('M168 54L116 85L37 199L168 187Z',
        'M96 115L168 99M54 174L168 161M110 101L168 83',
        'M162 64L162 184L145 186Q157 150 162 64Z'),
      hull: cabin(138, 220) + cord('M32 211V201L76 208V222M222 219V204L266 197V211') +
        outline('M19 207Q102 232 278 207L225 240L82 244Q64 226 40 226Z', navy) +
        line('M46 220Q153 234 261 213', warm, 3) + line('M85 239L222 235', white, 2.9) +
        ports(117, 231, 5),
    },

    { // A foiler with a swept wing and a rudder in the water.
      rig: stick(185, 29, 215) + cord('M31 221L185 42L271 206M71 197L94 219') +
        outline('M195 72L267 191L191 173Q210 119 195 72Z', white) +
        shape('M195 171L203 149L251 171L264 188Z', skyBlue) +
        shadeLine('M205 132L236 145'),
      main: sail('M178 41L105 81Q49 120 40 206L177 185Q160 93 178 41Z',
        'M84 101L171 68M51 172L173 157M44 187L174 173',
        'M48 195Q54 114 163 55Q79 126 78 191Z'),
      hull: outline('M51 218L65 244H75L70 217ZM187 219L147 245H164L214 219Z', skyBlue) +
        outline('M20 214L150 207L180 192L196 192L202 204L281 191L239 219L86 232Z', navy) +
        line('M32 217L85 221L253 205', white, 3) + line('M94 226L211 217', warm, 2.8) +
        line('M103 240L151 242M163 241H184', blue, 2.3),
    },
    { // A ketch. Its smaller mizzen sits behind the main.
      rig: stick(169, 30, 218) + cord('M22 215L169 41L270 212M41 128V222L18 214M48 197L87 221') +
        outline('M35 135L12 198L35 194Z', shadow, 2.4) +
        line('M39 126L18 130L39 132', warm, 3) +
        outline('M177 59Q218 156 179 188L262 203Q241 152 177 59Z', white) +
        shape('M189 187Q219 151 186 80Q231 160 219 193Z', shadow) +
        shadeLine('M203 157L238 163M194 177L250 184'),
      main: sail('M163 51Q68 83 48 199L163 188Z',
        'M93 99L162 85M79 118L162 101M53 178L163 165',
        'M161 57Q128 94 74 120Q105 76 161 57Z'),
      hull: cabin(131, 215) + cord('M35 212V204L72 208V218M225 214V203L259 199V211') +
        outline('M15 208Q126 224 278 204L245 228L216 240L67 244Z', white) +
        shape('M25 214Q136 227 269 209L244 225L57 234Z', navy) +
        line('M69 239L213 235L235 229', skyBlue, 2.8) + ports(87, 226, 4) + ports(179, 223, 2),
    },
  ]
  const spray =
    shape('M17 244L45 236L57 242L69 233L63 243L221 241L272 218L254 237L279 232L241 246Z', bright, edge, 1.1) +
    line('M9 244H38M44 244H149M201 243H269M25 250H104M186 249H238M251 248H288', blue, 2.3, .87)
  const reflection =
    shape('M39 246L77 265L168 280L237 254L215 246Z', edge, 'none', 0, .22) +
    line('M60 252H216M72 257H131M148 257H234M110 263H186M91 269H147M156 269H178M125 276H165M109 282H136',
      blue, 3.2, .53) + line('M36 263H83M218 265H254M67 275H92M151 285H188', edge, 2.2, .64)
  const sheets = boats.map(({ rig, main, hull }, i) =>
    group(rig + main.white + hull, 'translate(' + 300 * i + ' 300)') +
    group(main.orange, 'translate(' + 300 * i + ' 600)'),
  )
  const ripples = line('M94 257H162M109 263H183M87 269H151M137 276H186M118 282H148', warm, 3.6)
  const details = [reflection + spray, ripples, folder, letter].map((drawing, i) =>
    group(drawing, 'translate(' + i * 300 + ' 900)'),
  )
  return panorama + sheets.join('') + details.join('')
}
