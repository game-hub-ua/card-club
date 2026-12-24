// Stable game IDs and their financial capabilities.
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

export const GAME_REGISTRY = Object.freeze({
  durak: Object.freeze({ onlineStakes: true, soloRewards: true, statistics: true, persistentSaves: false,
    statsKey: 'durakStats', distribute: distributeDurak }),
  war: Object.freeze({ onlineStakes: true, soloRewards: true, statistics: true, persistentSaves: false,
    statsKey: 'warStats', distribute: distributeWar }),
  magnate: Object.freeze({ onlineStakes: false, soloRewards: false, statistics: false, persistentSaves: true,
    completionRewards: true, saveKey: 'magnateSave' })
});

export function gameSupports(game, capability) {
  return Object.hasOwn(GAME_REGISTRY, game) && GAME_REGISTRY[game][capability] === true;
}

// Called with the confirmed room snapshot inside the finalization transaction.
export function distributeStakePot(game, round, state, meta, pot) {
  if (!gameSupports(game, 'onlineStakes')) throw new Error('unsupported-stake-game');
  if (state.result.draw) return null;
  const uidAt = i => round.seats?.[i]?.uid;
  const eligible = i => uidAt(i) && round.bets?.[uidAt(i)]?.paid;
  return GAME_REGISTRY[game].distribute({ state, meta, uidAt, eligible, pot });
}
