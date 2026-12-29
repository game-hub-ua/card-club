// Stable game IDs and their financial capabilities.
import { witchSoloPolicy } from './witch-spark/solo-policy.mjs';
const stakeConfig = (min, quick) => Object.freeze({ min, max: 1000, quick: Object.freeze(quick) });
const DEFAULT_STAKES = stakeConfig(1, []);
const WITCH_STAKES = Object.freeze({
  1: stakeConfig(0, [5, 10, 25, 50]), // easy
  3: stakeConfig(5, [5, 10, 25, 50]), // medium
  2: stakeConfig(10, [10, 25, 50])    // hard (legacy difficulty ID)
});
export const WITCH_RANK_WEIGHTS = Object.freeze([50, 20, 15, 10, 5]);

// Keep the percentage distribution and deterministic largest-remainder rule
// used by WITCH-019J; this is also used to recover old Witch rounds.
export function rankedWitchShares(pot, ranked, ids) {
  const out = Object.fromEntries(ids.map(id => [id, 0]));
  const sum = ranked.reduce((n, x) => n + x.weight, 0);
  if (!sum) return out;
  let rest = pot;
  const order = ranked.map((x, i) => {
    const raw = pot * x.weight;
    out[x.uid] = Math.floor(raw / sum);
    rest -= out[x.uid];
    return { ...x, i, remainder: raw % sum };
  }).sort((a, b) => b.remainder - a.remainder || a.i - b.i);
  for (let i = 0; i < rest; i++) out[order[i].uid]++;
  return out;
}

function witchFinish(state, meta) {
  const k = meta?.k, deck = meta?.deck, witch = state.result?.witch;
  const fin = Object.values(state.fin || {});
  if (!((deck === 36 && [2, 6].includes(k)) || (deck === 52 && k === 2)) ||
      !Number.isInteger(witch) || witch < 0 || witch >= k ||
      (state.witch !== undefined && state.witch !== witch) ||
      fin.length !== k - 1 || new Set(fin).size !== k - 1 ||
      fin.some(i => !Number.isInteger(i) || i < 0 || i >= k || i === witch)) return;
  return { k, witch, fin };
}

function distributeWitch({ state, meta, eligible, uidAt, pot }) {
  const finish = witchFinish(state, meta);
  if (!finish) throw new Error('invalid-witch-result');
  const { k, witch, fin } = finish;
  if (!eligible(witch)) return null; // The Witch was a bot: refund each human's own bet.
  const ranked = fin.map((seat, i) => ({ uid: uidAt(seat), weight: k === 2 ? 100 : WITCH_RANK_WEIGHTS[i], seat }))
    .filter(x => eligible(x.seat));
  if (!ranked.length) return null;
  // A confirmed zero stake is participation, not an unpaid seat.
  return rankedWitchShares(pot, ranked, Array.from({ length: k }, (_, i) => i)
    .filter(eligible).map(uidAt));
}

function resultWitch(state, meta, seat) {
  const finish = witchFinish(state, meta);
  if (!finish || !Number.isInteger(seat) || seat < 0 || seat >= finish.k) return;
  return seat === finish.witch ? 'lose' : 'win';
}
export function splitPotByFinishOrder(pot, uids) {
  const n = uids.length, out = {};
  if (!n) return out;
  const weights = uids.map((_, i) => n - i), sum = weights.reduce((a, b) => a + b, 0);
  let used = 0;
  uids.forEach((uid, i) => { out[uid] = Math.floor(pot * weights[i] / sum); used += out[uid]; });
  out[uids[0]] += pot - used;
  return out;
}

function distributeWar({ state, uidAt, eligible, pot }) {
  return eligible(state.result.w) ? { [uidAt(state.result.w)]: pot } : null;
}

function distributeDurak({ state, meta, uidAt, eligible, pot }) {
  let winners = (state.fin || []).filter(i => eligible(i) &&
    (meta.fmt === 'ffa' || i % 2 === state.result.wt)).map(uidAt);
  if (meta.fmt === 'ffa') winners = winners.slice(0, 1);
  return winners.length ? splitPotByFinishOrder(pot, winners) : null;
}

function resultWar(state, meta, seat) {
  return Number.isInteger(state.result.w) ? (state.result.w === seat ? 'win' : 'lose') : undefined;
}

function resultDurak(state, meta, seat) {
  if (meta?.fmt === 'ffa') {
    const out = state.out?.[seat];
    if ([0, 1, false, true].includes(out)) return out ? 'win' : 'lose';
  } else if (['2x2', '3x3'].includes(meta?.fmt) && [0, 1].includes(state.result.wt)) {
    return seat % 2 === state.result.wt ? 'win' : 'lose';
  }
}

export const GAME_REGISTRY = Object.freeze({
  durak: Object.freeze({ onlineStakes: true, soloRewards: true, statistics: true, persistentSaves: false,
    statsKey: 'durakStats', distribute: distributeDurak, resultForSeat: resultDurak }),
  war: Object.freeze({ onlineStakes: true, soloRewards: true, statistics: true, persistentSaves: false,
    statsKey: 'warStats', distribute: distributeWar, resultForSeat: resultWar }),
  witch: Object.freeze({ onlineStakes: true, soloRewards: true, statistics: true, persistentSaves: false,
    statsKey: 'witchStats', stakes: WITCH_STAKES, paidActions: Object.freeze({ auto: 1, shuffle: 1 }),
    distribute: distributeWitch, resultForSeat: resultWitch, soloPolicy: witchSoloPolicy }),
  magnate: Object.freeze({ onlineStakes: false, soloRewards: false, statistics: false, persistentSaves: true,
    completionRewards: true, saveKey: 'magnateSave' })
});

export function gameSupports(game, capability) {
  return Object.hasOwn(GAME_REGISTRY, game) && GAME_REGISTRY[game][capability] === true;
}

// Price quotes are tied to the operation ID by the shared paid-action receipt.
export function getPaidActionCost(game, action) {
  if (!Object.hasOwn(GAME_REGISTRY, game)) return;
  const actions = GAME_REGISTRY[game].paidActions;
  const cost = actions && Object.hasOwn(actions, action) ? actions[action] : undefined;
  if (Number.isSafeInteger(cost) && cost > 0) return cost;
}

// Old games have the same bounds regardless of difficulty; unknown games fail closed.
export function getStakeConfig(game, difficulty) {
  if (!gameSupports(game, 'onlineStakes')) return;
  const configs = GAME_REGISTRY[game].stakes;
  return configs ? (Object.hasOwn(configs, difficulty) ? configs[difficulty] : undefined) : DEFAULT_STAKES;
}
export function validStakeConfig(config) {
  return !!config && Number.isSafeInteger(config.min) && Number.isSafeInteger(config.max) &&
    config.min >= 0 && config.max <= 1000 && config.min <= config.max && Array.isArray(config.quick) &&
    config.quick.every(n => Number.isSafeInteger(n) && n >= config.min && n <= config.max);
}
export function isStakeInConfig(config, amount) {
  return validStakeConfig(config) && Number.isSafeInteger(amount) && amount >= config.min && amount <= config.max;
}
export function isValidStake(game, difficulty, amount) {
  return isStakeInConfig(getStakeConfig(game, difficulty), amount);
}
export function getQuickStakes(game, difficulty) {
  return [...(getStakeConfig(game, difficulty)?.quick || [])];
}
// Round snapshots are used for configured games. Existing War/Durak rounds
// have no snapshot, and retain their original limits.
export function isValidRoundStake(game, round, amount) {
  if (!gameSupports(game, 'onlineStakes')) return false;
  if (!GAME_REGISTRY[game].stakes) return isValidStake(game, undefined, amount);
  return round?.stakeConfig?.game === game &&
    isStakeInConfig(round.stakeConfig, amount);
}

// Called with the confirmed room snapshot inside the finalization transaction.
export function distributeStakePot(game, round, state, meta, pot) {
  if (!gameSupports(game, 'onlineStakes')) throw new Error('unsupported-stake-game');
  if (state.result.draw) return null;
  const uidAt = i => round.seats?.[i]?.uid;
  const eligible = i => uidAt(i) && round.bets?.[uidAt(i)]?.paid;
  return GAME_REGISTRY[game].distribute({ state, meta, uidAt, eligible, pot });
}

// Results follow the game's statistics rules independently of the distribution of the bank.
export function collectStakeResults(game, round, state, meta) {
  if (!gameSupports(game, 'onlineStakes') || !state?.over || !state.result || state.gid !== round.id) return;
  const results = {};
  for (const [index, { uid }] of Object.entries(round.seats || {}).filter(([, seat]) => seat?.uid)) {
    const result = state.result.draw ? 'draw' : GAME_REGISTRY[game].resultForSeat(state, meta, Number(index));
    if (!result) return;
    results[uid] = result;
  }
  return results;
}
