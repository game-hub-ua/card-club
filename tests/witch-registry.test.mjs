import test from 'node:test';
import assert from 'node:assert/strict';
import { GAME_REGISTRY, getStakeConfig, getQuickStakes, isValidStake, isValidRoundStake,
  collectStakeResults, distributeStakePot, rankedWitchShares } from '../game-registry.mjs';
import { rankedShares as legacyRanked } from '../witch-spark/legacy-room.mjs';

test('Witch registration and legacy difficulty IDs', () => {
  assert.equal(GAME_REGISTRY.witch.statsKey, 'witchStats');
  assert.deepEqual(GAME_REGISTRY.witch.paidActions, { auto: 1, shuffle: 1 });
  for (const [lv, min, quick] of [[1, 0, [5,10,25,50]], [3, 5, [5,10,25,50]], [2, 10, [10,25,50]]]) {
    assert.equal(getStakeConfig('witch', lv).min, min);
    assert.deepEqual(getQuickStakes('witch', lv), quick);
    for (const n of [min, 1000]) assert.equal(isValidStake('witch', lv, n), true);
    for (const n of [min-1, 1001, -1, 5.5, NaN, Infinity, String(min), null]) assert.equal(isValidStake('witch', lv, n), false);
  }
  for (const lv of [0, 4, undefined, '__proto__']) assert.equal(isValidStake('witch', lv, 10), false);
  assert.equal(isValidStake('magnate', 1, 100), false);
  for (const game of ['war','durak']) {
    assert.equal(isValidStake(game, 1, 0), false);
    assert.equal(isValidStake(game, 99, 1), true);
    assert.equal(isValidStake(game, undefined, 1000), true);
    assert.equal(isValidStake(game, 1, 1001), false);
  }
  assert.throws(() => getStakeConfig('witch', 1).min = 2, TypeError);
  const quick = getQuickStakes('witch', 1); quick.pop(); assert.equal(getQuickStakes('witch', 1).length, 4);
});

test('Round configuration is required for new Witch rounds and preserved independently of current config', () => {
  const previous = { stakeConfig: { game:'witch', difficulty:1, min:2, max:90, quick:[5,10] } };
  assert.equal(isValidRoundStake('witch', previous, 0), false);
  assert.equal(isValidRoundStake('witch', previous, 90), true);
  assert.equal(isValidRoundStake('witch', previous, 100), false);
  assert.equal(isValidRoundStake('witch', {}, 5), false);
  assert.equal(isValidRoundStake('witch', { stakeConfig: { ...previous.stakeConfig, game:'war' } }, 10), false);
  assert.equal(isValidRoundStake('war', previous, 1000), true);
  assert.equal(isValidRoundStake('durak', {}, 0), false);
});

const seats = Object.fromEntries('abcdef'.split('').map((uid,i)=>[i,{uid}]));
const match = amounts => ({ id:'match', seats, bets:Object.fromEntries(Object.entries(seats).map(([i,{uid}])=>[uid,{paid:true,amount:amounts[i]}])) });
const meta={ k:6,deck:36,lv:1 };
const state={ gid:'match', over:1, witch:5, result:{witch:5},fin:[0,1,2,3,4] };
test('Six human participants: original ranked percentages and rounding', () => {
  const round=match([10,20,30,40,50,60]);
  assert.deepEqual(distributeStakePot('witch', round, state, meta, 210), { a:105,b:42,c:32,d:21,e:10,f:0 });
  assert.deepEqual(collectStakeResults('witch', round, state, meta), { a:'win',b:'win',c:'win',d:'win',e:'win',f:'lose' });
  assert.equal(rankedWitchShares, legacyRanked);
});
test('Confirmed zero participant may receive a share; empty bank remains empty', () => {
  assert.deepEqual(distributeStakePot('witch', match([0,0,0,0,0,100]), state, meta, 100), {a:50,b:20,c:15,d:10,e:5,f:0});
  assert.deepEqual(distributeStakePot('witch', match([0,0,0,0,0,0]), state, meta, 0), {a:0,b:0,c:0,d:0,e:0,f:0});
});
test('Bot Witch triggers individual refunds, humans count as winners', () => {
  const round=match([10,20,30,40,50,60]); round.seats={...round.seats,5:{bot:true}};delete round.bets.f;
  assert.equal(distributeStakePot('witch', round, state, meta, 150), null);
  assert.deepEqual(collectStakeResults('witch',round,state,meta),{a:'win',b:'win',c:'win',d:'win',e:'win'});
});
test('Bot finish positions are removed and weights renormalized, with sum preserved',()=>{
  const round=match([10,20,30,40,50,60]);round.seats={...round.seats,0:{bot:true},2:{bot:true}};delete round.bets.a;delete round.bets.c;
  const out=distributeStakePot('witch',round,state,meta,170);
  assert.equal(Object.values(out).reduce((a,b)=>a+b,0),170);assert.deepEqual(out,{b:97,d:49,e:24,f:0});
});
test('Two players (36 and 52 cards) and malformed results',()=>{
  const round={id:'match',seats:{0:{uid:'a'},1:{uid:'b'}},bets:{a:{paid:true,amount:0},b:{paid:true,amount:100}}};
  for(const deck of [36,52]){
    const m={k:2,deck,lv:1}, st={gid:'match',over:1,result:{witch:1},fin:[0]};
    assert.deepEqual(distributeStakePot('witch',round,st,m,100),{a:100,b:0});
    for(const broken of [{...st,fin:[]},{...st,fin:[1]},{...st,result:{witch:3}},{...st,witch:0}]){
      assert.equal(collectStakeResults('witch',round,broken,m),undefined);
      assert.throws(()=>distributeStakePot('witch',round,broken,m,100),/invalid-witch-result/);
    }
  }
});
