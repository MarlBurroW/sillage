// Short silent cuts for the chapter picker. Each narration is a separate edit.
// Choose a representative moment within the chapter, not its title transition.
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const cuts = {
  preview: [84, 74],
  parallel: [131, 127],
  board: [251, 243],
  editions: [401, 390],
}

// Keep decoding out of the browser. Draw the RMS level of each slice of
// the actual voice track, with the time axis spanning the whole recording.
function writeWave(cwd) {
  const pcm = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', 'tour.mp4', '-vn', '-ac', '1',
    '-ar', '8000', '-f', 's16le', 'pipe:1'], { cwd, maxBuffer: 16 * 1024 * 1024 })
  const bars = 216
  const samples = pcm.length / 2 / bars
  const levels = Array.from({ length: bars }, (_, index) => {
    let squares = 0
    for (let i = Math.floor(index * samples); i < Math.floor((index + 1) * samples); i++) {
      squares += pcm.readInt16LE(i * 2) ** 2
    }
    return Math.sqrt(squares / samples)
  })
  const peak = Math.max(...levels)
  const lines = levels.map((level, index) => {
    const height = 1 + Math.round(14 * (level / peak) ** 1.65)
    return `M${index * 4 + 2} ${16 - height}v${height * 2}`
  })
  writeFileSync(cwd + 'tour-wave.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${bars * 4} 32" preserveAspectRatio="none"><path fill="none" stroke="black" stroke-width="2.25" stroke-linecap="round" d="${lines.join('')}"/></svg>\n`)
}

for (const [language, folder] of ['', 'fr/'].entries()) {
  const cwd = fileURLToPath(new URL('../site/film/' + folder, import.meta.url))
  writeWave(cwd)
  for (const [name, times] of Object.entries(cuts)) {
    const input = ['-loglevel', 'error', '-y', '-ss', String(times[language]), '-i', 'tour.mp4', '-an']
    const clip = 'chapter-' + name
    execFileSync('ffmpeg', [...input, '-t', '4', '-vf', 'fps=15,scale=960:540:flags=lanczos', '-c:v', 'libx264',
      '-threads', '4', '-preset', 'slow', '-crf', '22', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', clip + '.mp4'], { cwd })
    execFileSync('ffmpeg', [...input, '-frames:v', '1', '-vf', 'scale=800:450:flags=lanczos',
      '-c:v', 'libwebp', '-quality', '81', clip + '.webp'], { cwd })
  }
}
