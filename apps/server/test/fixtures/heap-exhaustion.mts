import { watchHeap } from '../../src/instance/heap.js'

watchHeap(process.argv[2]!)
const held: unknown[] = []
for (;;) held.push(JSON.parse(JSON.stringify({ text: 'x'.repeat(1000), n: held.length })))
