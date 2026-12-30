// Witch-specific rules only. ClubCore owns the balance, outcome counters,
// transaction and common gameResults receipt. Historical receipt projection
// is retained solely as an atomic compatibility fence for old clients.
import { valid, chances, coefficient, roll, STREAK } from './witch-reward.mjs';

const keys = ['matchId', 'lv', 'k', 'deck', 'place'];
const own = (value,key) => value && Object.hasOwn(value,key) ? value[key] : undefined;
const safeCount = v => Number.isSafeInteger(v) && v >= 0;
export const sameWitchSolo = (a,b) => !!a && !!b && keys.every(k => a[k] === b[k]);

function normalize(id, details) {
  if (!valid(details) || details.matchId !== id || ['__proto__','constructor','prototype'].includes(id))
    throw Error('invalid-solo-result-details');
  return Object.fromEntries(keys.map(k => [k, details[k]]));
}
function result(details) { return details.place < details.k ? 'win' : 'lose'; }
function plan(details, random) {
  if (result(details) === 'lose') return {base:0,bonus:0};
  const draw = () => {
    const n = random();
    if (!Number.isFinite(n) || n < 0 || n >= 1) throw Error('invalid-solo-randomness');
    return n;
  };
  const tiers = chances(details);
  // Separate independent draws, maximum successful tier (not a sum).
  return {base:roll(tiers,tiers.map(draw)),bonus:roll(STREAK,STREAK.map(draw))};
}
function legacy(profile, details) {
  const old = own(profile.witchRewardReceipts, details.matchId);
  if (old === undefined) return null;
  if (!sameWitchSolo(old,details) || !safeCount(old.gems) || !safeCount(old.bonus) ||
      !safeCount(old.streak) || !Number.isSafeInteger(old.gems+old.bonus) ||
      old.coefficient !== coefficient(details.k,details.place) ||
      (result(details)==='lose' && (old.gems!==0 || old.bonus!==0 || old.streak!==0)))
    throw Error('legacy-solo-receipt-conflict');
  // This marker without a matching canonical record is ambiguous. Do not
  // turn an incomplete/corrupt common receipt into a new payment.
  if (old.protocol === 'club-v1') throw Error('legacy-solo-common-receipt-missing');
  return {mode:'bots',result:result(details),base:old.gems,bonus:old.bonus,
    streak:old.streak,streakAward:old.bonus,details,legacy:true};
}
function receipt(details, record) {
  return {...details,gems:record.base,bonus:record.streakAward,streak:record.streak,
    coefficient:coefficient(details.k,details.place)};
}
function compatibility(profile, details, record) {
  if (own(profile.witchRewardReceipts,details.matchId) !== undefined)
    throw Error('legacy-solo-receipt-conflict');
  // Keep the established historical limit until retention is agreed.
  if (Object.keys(profile.witchRewardReceipts || {}).length >= 5000)
    throw Error('legacy-solo-receipt-limit');
  profile.witchRewardReceipts = {...profile.witchRewardReceipts,
    [details.matchId]: {...receipt(details,record),protocol:'club-v1'}};
}
function verifyCompatibility(profile, details, record) {
  const old = own(profile.witchRewardReceipts,details.matchId);
  const expected=receipt(details,record);
  if (!sameWitchSolo(old,details) || ['gems','bonus','streak','coefficient'].some(k=>old[k]!==expected[k]) ||
      (!record.legacy && old.protocol!=='club-v1'))
    throw Error('legacy-solo-receipt-conflict');
}
export const witchSoloPolicy = Object.freeze({ normalize,result,plan,same:sameWitchSolo,legacy,receipt,compatibility,verifyCompatibility });
