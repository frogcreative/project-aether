'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { quickCommand, parseChat, parseWalk } = require('../commands');

test('quick commands', () => {
  const cases = {
    'Aether kamu dikordinat berapa': 'position',
    'aether kamu dimana': 'position',
    'aether follow me': 'follow',
    'Aether, sini!': 'follow',
    'aether ikutin gw dong': 'follow',
    'aether stop': 'stop',
    'aether diam di sini': 'stop',
    'aether kenapa kamu diam aja': null,
    'aether pergi ke koordinat 1 2': null,
    'aether halo': null,
    'aether lagi ngapain?': 'activity',
  };
  for (const [message, want] of Object.entries(cases)) {
    assert.strictEqual(quickCommand(message, 'Aether'), want, message);
  }
});

test('chat formats', () => {
  for (const line of ['<Budi> halo', '[VIP] Budi: halo', 'Budi » halo', '<[Admin] Budi> halo']) {
    assert.deepStrictEqual(parseChat(line, ['Budi']), { name: 'Budi', message: 'halo' }, line);
  }
  assert.strictEqual(parseChat('Budi joined the game', ['Budi']), null);
  assert.deepStrictEqual(parseChat('<.Steve> hai', ['.Steve']), { name: '.Steve', message: 'hai' });
});

test('walk arguments', () => {
  assert.deepStrictEqual(parseWalk(['91', '83', '729']), { x: 91, z: 729 });
  assert.deepStrictEqual(parseWalk(['-5.5', '7']), { x: -6, z: 7 });
  assert.strictEqual(parseWalk(['a', 'b']), null);
  assert.strictEqual(parseWalk(['1']), null);
});
