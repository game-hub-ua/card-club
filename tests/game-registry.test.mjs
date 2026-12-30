import test from 'node:test';
import assert from 'node:assert/strict';
import { GAME_REGISTRY, gameSupports, distributeStakePot, splitPotByFinishOrder, collectStakeResults } from '../game-registry.mjs';

const round = {
  seats: { 0: { uid: 'a' }, 1: { uid: 'b' }, 2: { uid: 'c' }, 3: { bot: true } },
  bets: { a: { paid: true, amount: 20 }, b: { paid: true, amount: 30 }, c: { paid: true, amount: 50 } }
};

test('registered capabilities and database keys remain compatible', () => {
  assert.deepEqual(Object.keys(GAME_REGISTRY), ['durak', 'war', 'witch', 'magnate']);
  for (const game of ['durak', 'war']) {
    assert.equal(gameSupports(game, 'onlineStakes'), true);
    assert.equal(gameSupports(game, 'soloRewards'), true);
    assert.equal(gameSupports(game, 'statistics'), true);
    assert.equal(GAME_REGISTRY[game].statsKey, game + 'Stats');
  }
  assert.equal(gameSupports('magnate', 'persistentSaves'), true);
  assert.equal(gameSupports('magnate', 'completionRewards'), true);
  assert.equal(GAME_REGISTRY.magnate.saveKey, 'magnateSave');
  assert.equal(gameSupports('magnate', 'onlineStakes'), false);
  assert.equal(gameSupports('magnate', 'statistics'), false);
  assert.equal(gameSupports('future', 'statistics'), false);
  assert.equal(gameSupports('__proto__', 'statistics'), false);
  assert.throws(() => distributeStakePot('magnate', round, { result: {} }, {}, 100), /unsupported-stake-game/);
  assert.throws(() => { GAME_REGISTRY.war.onlineStakes = false; }, TypeError);
});

test('War awards the entire bank to a paid human or requests a refund', () => {
  assert.deepEqual(distributeStakePot('war', round, { result: { w: 1 } }, {}, 100), { b: 100 });
  assert.equal(distributeStakePot('war', round, { result: { w: 3 } }, {}, 100), null);
  assert.equal(distributeStakePot('war', round, { result: { draw: true, w: 0 } }, {}, 100), null);
  const unpaid = { ...round, bets: { ...round.bets, b: { paid: false } } };
  assert.equal(distributeStakePot('war', unpaid, { result: { w: 1 } }, {}, 100), null);
});

test('Durak preserves FFA and weighted team settlement', () => {
  const state = { result: { draw: false, wt: 0 }, fin: [2, 3, 0, 1] };
  assert.deepEqual(distributeStakePot('durak', round, state, { fmt: 'ffa' }, 100), { c: 100 });
  assert.deepEqual(distributeStakePot('durak', round, state, { fmt: '2x2' }, 100), { c: 67, a: 33 });
  assert.equal(distributeStakePot('durak', round, { result: { draw: true }, fin: [0] }, { fmt: 'ffa' }, 100), null);
  assert.equal(distributeStakePot('durak', round, { result: { wt: 1 }, fin: [3] }, { fmt: '2x2' }, 100), null);
  assert.deepEqual(splitPotByFinishOrder(100, ['a', 'b', 'c']), { a: 51, b: 33, c: 16 });
});

test('completed War outcomes include losses, draws and bot victories', () => {
  const match = { ...round, id: 'match' };
  const state = { gid: 'match', over: 1, result: { w: 1, draw: 0 } };
  assert.deepEqual(collectStakeResults('war', match, state, {}), { a: 'lose', b: 'win', c: 'lose' });
  assert.deepEqual(collectStakeResults('war', match, { ...state, result: { w: 3 } }, {}), { a: 'lose', b: 'lose', c: 'lose' });
  assert.deepEqual(collectStakeResults('war', match, { ...state, result: { draw: 1 } }, {}), { a: 'draw', b: 'draw', c: 'draw' });
  assert.equal(collectStakeResults('war', match, { ...state, over: 0 }, {}), undefined);
  assert.equal(collectStakeResults('war', match, { ...state, gid: 'other' }, {}), undefined);
});

test('Durak counts each finished player or winning teammate independently of payout', () => {
  const match = { ...round, id: 'match' };
  const state = { gid: 'match', over: 1, out: [1, 1, 0, 0], fin: [0, 1], result: { draw: 0, wt: 0 } };
  assert.deepEqual(collectStakeResults('durak', match, state, { fmt: 'ffa' }), { a: 'win', b: 'win', c: 'lose' });
  assert.deepEqual(collectStakeResults('durak', match, state, { fmt: '2x2' }), { a: 'win', b: 'lose', c: 'win' });
  assert.deepEqual(collectStakeResults('durak', match, { ...state, result: { draw: 1 } }, { fmt: 'ffa' }), { a: 'draw', b: 'draw', c: 'draw' });
});
