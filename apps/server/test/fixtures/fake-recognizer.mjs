// Stands in for `voice/parakeet/recognizer.mjs`: says how much it heard, or breaks as native code does.
process.on('disconnect', () => process.exit(0))
if (process.env.FAKE_RECOGNIZER === 'broken') throw new Error('GLIBC_2.38 not found')
process.on('message', ({ id, samples, rate }) => {
  if (samples[0] === 1) process.kill(process.pid, 'SIGKILL')
  else process.send({ id, text: ` ${samples.length / rate}s ` })
})
