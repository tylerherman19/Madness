// The demo's data file is what its builder makes from the current migrations
// and grading, and the demo's clock knows when its games end.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { buildDemo, demoJson } from './demo/build.mjs'
import { DEMO_GAMES_END, DEMO_OPENS } from '../src/lib/demo/time.ts'

const data = await buildDemo()
assert.ok(await readFile('src/lib/demo/data.json', 'utf8') === demoJson(data), 'src/lib/demo/data.json is out of date: run npm run demo:build')
assert.deepEqual(data.steps.slice(1).map((step) => (Date.parse(step.at) - DEMO_OPENS) / 60_000), DEMO_GAMES_END)
const alive = data.steps.map((step) => step.answers.contest_state.alive)
assert.equal(data.steps[0].answers.contest_state.registered, 500)
assert.ok(alive.every((count, i) => i === 0 || count < alive[i - 1]), 'every game that ends puts somebody out')
console.log(`demo data: 500 entries, ${alive.join(' > ')} alive`)
