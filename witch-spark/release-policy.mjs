// Release is a reviewed build-time setting, never a public URL override.
// No changes to other games, databases, or Firebase rules.
export function witchClubEnabled({local, service, release, search=''}) {
  return service === true && (local === true
    ? new URLSearchParams(search).get('club020a') === '1'
    : release === true);
}
const historicalRoomActions = new Set(['inspect','leave','cancel','settle','sync','message','signal']);
export function legacyWitchCallAllowed(integrated, name, data) {
  if (!integrated) return true;
  if (name === 'witchRoomAction') return historicalRoomActions.has(data?.action);
  if (name === 'witchPurchase' || name === 'witchBotReward' || name === 'witchUse') return false;
  return true; // existing catalog, cosmetics, and historical refunds
}

// The legacy 'sync' operation can create a NEW debit in phase paying.
// The recovery-only variant never creates a missing legacy receipt.
export function legacyWitchRoomRequest(integrated, data) {
  return integrated && data?.action === 'sync' ? {...data, action:'recoverRound'} : data;
}
