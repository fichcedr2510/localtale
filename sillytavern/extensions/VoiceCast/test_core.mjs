// Run: node test_core.mjs
import assert from 'node:assert/strict';
import * as C from './voicecast_core.js';

const chars = {
  Alice: { aliases: ['Alice'], gender: 'female' },
  Bob: { aliases: ['Bob'], gender: 'male' },
};
const cfg = C.PROFILES.default;
const r1 = C.resolveVoice({ chunk: 'Alice smiled. "Hello there!"', chars, cfg, state: {}, narratorVoice: 'eve', cardName: 'Story' });
assert.equal(r1.speaker, 'Alice'); assert.equal(r1.role, 'char');
const r2 = C.resolveVoice({ chunk: 'Bob grinned. "Nice to meet you."', chars, cfg, state: {}, narratorVoice: 'eve', cardName: 'Story' });
assert.equal(r2.speaker, 'Bob'); assert.ok(C.isMale(r2.voice));
const r3 = C.resolveVoice({ chunk: 'The rain kept falling over the harbor.', chars, cfg, state: {}, narratorVoice: 'eve', cardName: 'Story' });
assert.equal(r3.role, 'narrator'); assert.equal(r3.voice, 'eve');
const strict = C.resolveVoice({ chunk: 'Bob grinned. "Hi."', chars, cfg: C.PROFILES.strict, state: {}, narratorVoice: 'eve', cardName: 'Story' });
assert.ok(!C.isMale(strict.voice), 'strict profile: unstarred male gets a female/narrator voice');
const seeded = C.seedFromLore([{ comment: 'Mira (captain)', key: ['mira'], content: 'She commands the ship.' }, { comment: 'World rules', content: 'Magic exists.' }]);
assert.deepEqual(Object.keys(seeded), ['Mira']);
console.log('all tests passed');
