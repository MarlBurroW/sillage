// Asks its terminal where the cursor is, `process.argv[2]` times, and only then reads. It shows how many answers
// were waiting for it, once one more question proves that nothing else is.
const count = Number(process.argv[2])
process.stdin.setRawMode(true)
for (let asked = 0; asked < count; asked += 1_000) process.stdout.write('\x1b[6n'.repeat(1_000))

let received = ''
const asking = setInterval(() => process.stdout.write('\x1b[5n'), 200)
process.stdin.setEncoding('latin1').on('data', (answers) => {
  received += answers
  if (!received.includes('\x1b[0n')) return
  clearInterval(asking)
  process.stdout.write(`answers: ${received.split('R').length - 1}.\r\n`, () => process.exit())
})
