// Shared paid game actions. Financial receipts live ONLY in users/<uid>/gemOperations.
// Online decisions live with game state, not balances. This is a cooperative client
// protocol; Firebase rules and trusted clients are still required.
const KIND = 'paidAction-v1';
const PENDING = new Set(['reserved', 'executing']);
const TERMINAL = new Set(['confirmed', 'refunded', 'cancelled', 'insufficient']);
const ROOM_TERMINAL = new Set(['executed', 'cancelled']);
const validId = id => typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(id);
const validUid = uid => typeof uid === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(uid);
const own = (obj, key) => obj && Object.hasOwn(obj, key) ? obj[key] : undefined;
const fields = ['uid', 'id', 'game', 'round', 'action', 'mode', 'room', 'cost'];
const bound = (a, b) => a?.kind === KIND && fields.every(k => a[k] === b[k]);
const keyOf = cmd => 'op_paid-' + cmd.id;
const receiptOf = (profile, cmd) => own(profile?.gemOperations, keyOf(cmd));
const decisionOf = (room, cmd) => own(own(room?.paidActionDecisions, cmd.uid), cmd.id);
const clone = value => JSON.parse(JSON.stringify(value));
const stable = value => value && typeof value === 'object'
  ? Array.isArray(value) ? value.map(stable) : Object.fromEntries(Object.keys(value).sort().map(k => [k, stable(value[k])]))
  : value;
const equal = (a, b) => JSON.stringify(stable(a)) === JSON.stringify(stable(b));
const identified = (cmd, state) => ({ kind: KIND, ...cmd, state });
const putReceipt = (profile, cmd, receipt, gems = profile.gems) => ({
  ...profile, gems, gemOperations: { ...profile.gemOperations, [keyOf(cmd)]: receipt }
});
const putDecision = (room, cmd, decision) => ({
  ...room, paidActionDecisions: {
    ...room.paidActionDecisions,
    [cmd.uid]: { ...own(room.paidActionDecisions, cmd.uid), [cmd.id]: decision }
  }
});
const currentRound = (room, cmd) => room?.stakeRound?.id === cmd.round;
function liveRound(room, cmd) {
  return currentRound(room, cmd) && room.stakeRound.phase === 'play' &&
    room.state?.gid === cmd.round && !room.state.over &&
    Object.values(room.stakeRound.seats || {}).some(seat => seat?.uid === cmd.uid);
}
function safeGameState(value) {
  // A bounded JSON-compatible checkpoint, never a function, undefined, cyclic object or RTDB-invalid key.
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('invalid-paid-game-state');
  let count = 0;
  const check = (v, depth) => {
    if (++count > 12000 || depth > 24) throw Error('invalid-paid-game-state');
    if (v === null || typeof v === 'boolean' || typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v))) return;
    if (typeof v !== 'object') throw Error('invalid-paid-game-state');
    if (Object.prototype.toString.call(v) !== '[object Object]' && !Array.isArray(v)) throw Error('invalid-paid-game-state');
    if (Array.isArray(v) && Object.keys(v).length !== v.length) throw Error('invalid-paid-game-state');
    for (const [k, child] of Object.entries(v)) {
      if (!k || /[.#$\[\]/\x00-\x1f\x7f]/.test(k) || ['__proto__', 'constructor', 'prototype'].includes(k)) throw Error('invalid-paid-game-state');
      check(child, depth + 1);
    }
  };
  check(value, 0);
  const encoded = JSON.stringify(value);
  if (new TextEncoder().encode(encoded).length > 65536) throw Error('paid-game-state-too-large');
  return JSON.parse(encoded);
}

// All data operations are injected from ClubCore. Its profile transaction and
// nextGemBalance are also used by ordinary gem operations and stake receipts.
export function createPaidActions({ currentUid, connected, profileTx, roomTx, readProfile, nextGemBalance, getCost, knownGame, knownReceiptGame = knownGame, finishOnline, allowNewReceipt = () => true }) {
  // A fresh authentication session must recover reservations left by an earlier
  // session, without racing ordinary profile notifications during its own purchase.
  const ownSoloReservations = new Map();
  const abandonedSoloReservations = new Map();
  let sessionEpoch=0;
  const soloKey = cmd => cmd.uid + "/" + cmd.id;
  const resetSession = () => {
    sessionEpoch++;
    // A server acknowledgement may arrive after a logout/re-login. Keep the
    // old local IDs eligible for recovery even if the login scan ran first.
    for(const [key,cmd] of ownSoloReservations)abandonedSoloReservations.set(key,cmd);
    ownSoloReservations.clear();
  };
  const registeredAction = cmd => {
    const cost = getCost(cmd.game, cmd.action);
    return Number.isSafeInteger(cost) && cost > 0;
  };
  function requireRegisteredAction(cmd) {
    if (!registeredAction(cmd)) throw Error("invalid-paid-action");
  }
  function endSoloAttempt(cmd, receipt) {
    if (cmd.mode === "solo" && TERMINAL.has(receipt?.state)) {
      ownSoloReservations.delete(soloKey(cmd));abandonedSoloReservations.delete(soloKey(cmd));
    }
  }
  function command(input) {
    if (!input || !validUid(input.uid) || !validId(input.id) || !validId(input.round) ||
        !['online', 'solo'].includes(input.mode) || !validId(input.game) || !validId(input.action) ||
        !knownReceiptGame(input.game) ||
        !Number.isSafeInteger(input.cost) || input.cost <= 0 ||
        (input.mode === 'online' ? (typeof input.room !== 'string' || !/^\d{6}$/.test(input.room)) : (input.room != null && input.room !== '')))
      throw Error('invalid-paid-action');
    return Object.freeze({ uid: input.uid, id: input.id, game: input.game, round: input.round, action: input.action,
      mode: input.mode, room: input.mode === 'online' ? input.room : '', cost: input.cost });
  }
  function requireAccount(uid) {
    if (currentUid() !== uid) throw Error('paid-action-account-changed');
    if (!connected()) throw Error('paid-action-offline');
  }
  function checkReceipt(entry, cmd) {
    if (entry === undefined) return;
    if (!bound(entry, cmd) || (!PENDING.has(entry.state) && !TERMINAL.has(entry.state))) throw Error('paid-action-id-conflict');
    return entry;
  }
  function checkDecision(entry, cmd) {
    if (entry === undefined) return;
    if (!bound(entry, cmd) || !['prepared', 'queued', 'executed', 'cancelled'].includes(entry.state))
      throw Error('paid-action-decision-conflict');
    return entry;
  }
  function quote(cmd) {
    if (getCost(cmd.game, cmd.action) !== cmd.cost) throw Error('paid-action-price-changed');
  }
  async function profile(uid, fn) {
    requireAccount(uid);
    const tx = await profileTx(uid, value => {
      if (currentUid() !== uid || !connected()) return;
      if (value === null) return null; // retry cold Firebase cache without inventing a profile
      if (!Number.isSafeInteger(value.gems) || value.gems < 0) throw Error('invalid-gem-balance');
      return fn(value);
    });
    requireAccount(uid);
    if (!tx.committed || !tx.snapshot.val()) throw Error('paid-action-profile-unconfirmed');
    return tx.snapshot.val();
  }
  async function roomState(cmd, actor, fn) {
    requireAccount(actor);
    const tx = await roomTx(cmd, value => {
      if (currentUid() !== actor || !connected()) return;
      if (value === null) return null;
      return fn(value);
    });
    requireAccount(actor);
    if (!tx.committed) throw Error('paid-action-room-unconfirmed');
    // A missing room NEVER proves an action was not performed.
    return tx.snapshot.val();
  }
  async function knownReceipt(cmd) {
    const saved = await profile(cmd.uid, p => { checkReceipt(receiptOf(p, cmd), cmd); return p; });
    return checkReceipt(receiptOf(saved, cmd), cmd);
  }
  const outcome = receipt => receipt ? { state: receipt.state, receipt: clone(receipt) } : { state: 'missing' };

  async function reserve(input) {
    const cmd = command(input);
    requireAccount(cmd.uid);
    // New reservations and execution still require a current catalog entry.
    requireRegisteredAction(cmd);
    const epoch=sessionEpoch;
    if (cmd.mode === "solo") {
      if(abandonedSoloReservations.has(soloKey(cmd)))throw Error("paid-action-session-changed");
      ownSoloReservations.set(soloKey(cmd), cmd);
    }
    // Prepare the online intent before the debit. If the debit response is lost,
    // the original binding already exists in a room and cannot be executed yet.
    let initialDecision;
    if (cmd.mode === 'online') {
      const existing = await knownReceipt(cmd);
      if (existing) return outcome(existing);
      quote(cmd);
      const room = await roomState(cmd, cmd.uid, current => {
        const old = checkDecision(decisionOf(current, cmd), cmd);
        if (old) return old.state === 'prepared' && !liveRound(current, cmd)
          ? putDecision(current, cmd, { ...old, state: 'cancelled' }) : current;
        if (!liveRound(current, cmd)) return current;
        return putDecision(current, cmd, identified(cmd, 'prepared'));
      });
      initialDecision = checkDecision(decisionOf(room, cmd), cmd);
      if (!initialDecision) throw Error('paid-action-room-unavailable');
      if (!['prepared', 'cancelled'].includes(initialDecision.state)) {
        // A concurrent retry may already have advanced the original reservation.
        const current = await knownReceipt(cmd);
        if (current) return outcome(current);
        throw Error('paid-action-missing-receipt');
      }
    }
    const saved = await profile(cmd.uid, p => {
      if (checkReceipt(receiptOf(p, cmd), cmd)) return p;
      if(cmd.mode==="solo"&&epoch!==sessionEpoch)throw Error("paid-action-session-changed");
      if(!allowNewReceipt(p,cmd))throw Error('legacy-paid-action-conflict');
      quote(cmd);
      if (initialDecision?.state === 'cancelled') return putReceipt(p, cmd, identified(cmd, 'cancelled'));
      if (cmd.mode === 'solo') {
        const checkpoint = own(p.paidActionCheckpoints, cmd.game);
        if (checkpoint?.round !== cmd.round || !validId(checkpoint.revision) || typeof checkpoint.stateJson !== 'string')
          throw Error('paid-action-checkpoint-required');
        safeGameState(JSON.parse(checkpoint.stateJson));
      }
      if (!Number.isSafeInteger(p.gems) || p.gems < 0) throw Error('invalid-gem-balance');
      const gems = nextGemBalance(p.gems, -cmd.cost);
      return gems === undefined
        ? putReceipt(p, cmd, identified(cmd, 'insufficient'))
        : putReceipt(p, cmd, identified(cmd, 'reserved'), gems);
    });
    const receipt = checkReceipt(receiptOf(saved, cmd), cmd);
    endSoloAttempt(cmd, receipt);
    if(cmd.mode==="solo"&&epoch!==sessionEpoch)throw Error("paid-action-session-changed");
    return outcome(receipt);
  }

  async function settleDecision(cmd, decision) {
    if (!decision || !ROOM_TERMINAL.has(decision.state)) return outcome(await knownReceipt(cmd));
    checkDecision(decision, cmd);
    const saved = await profile(cmd.uid, p => {
      const old = checkReceipt(receiptOf(p, cmd), cmd);
      if (!old) return p; // Never invent a debit or credit from a room marker.
      if (TERMINAL.has(old.state)) {
        if (decision.state === 'executed' && old.state !== 'confirmed') throw Error('paid-action-terminal-conflict');
        if (decision.state === 'cancelled' && old.state === 'confirmed') throw Error('paid-action-terminal-conflict');
        return p;
      }
      if (decision.state === 'executed') {
        if (!Number.isFinite(decision.revision)) throw Error('paid-action-execution-unproven');
        // A different device's cache may still say reserved. A no-op allows
        // Firebase to compare the actual server revision and retry this callback.
        if (old.state !== 'executing') return p;
        return putReceipt(p, cmd, { ...old, state: 'confirmed', evidence: { kind: 'room', revision: decision.revision } });
      }
      if (!Number.isSafeInteger(p.gems) || p.gems < 0) throw Error('invalid-gem-balance');
      const gems = nextGemBalance(p.gems, cmd.cost);
      if (gems === undefined) throw Error('paid-action-refund-overflow');
      return putReceipt(p, cmd, { ...old, state: 'refunded', evidence: { kind: 'room-cancelled' } }, gems);
    });
    return outcome(checkReceipt(receiptOf(saved, cmd), cmd));
  }

  async function begin(input) {
    const cmd = command(input);
    requireRegisteredAction(cmd);
    if (cmd.mode !== 'online') throw Error('paid-action-not-online');
    const saved = await profile(cmd.uid, p => {
      const old = checkReceipt(receiptOf(p, cmd), cmd);
      if (!old || old.state !== 'reserved') return p;
      return putReceipt(p, cmd, { ...old, state: 'executing' });
    });
    const receipt = checkReceipt(receiptOf(saved, cmd), cmd);
    if (receipt?.state !== 'executing') return outcome(receipt);
    const room = await roomState(cmd, cmd.uid, current => {
      const old = checkDecision(decisionOf(current, cmd), cmd);
      if (!old || old.state !== 'prepared') return current;
      return putDecision(current, cmd, { ...old, state: liveRound(current, cmd) ? 'queued' : 'cancelled' });
    });
    const decision = checkDecision(decisionOf(room, cmd), cmd);
    if (ROOM_TERMINAL.has(decision?.state)) return settleDecision(cmd, decision);
    // Executing is NOT success, even if the room acknowledged the queued command.
    return { ...outcome(receipt), queued: decision?.state === 'queued' };
  }

  async function executeOnline(input, host, expectedRevision, change) {
    const cmd = command(input);
    requireRegisteredAction(cmd);
    if (cmd.mode !== 'online' || !validUid(host?.uid) || !validId(host?.clientId) || !validId(host?.connection) ||
        !Number.isFinite(expectedRevision) || typeof change !== 'function') throw Error('invalid-paid-action-execution');
    const actor = Object.freeze({ uid: host.uid, clientId: host.clientId, connection: host.connection });
    const room = await roomState(cmd, actor.uid, current => {
      const old = checkDecision(decisionOf(current, cmd), cmd);
      if (!old || old.state !== 'queued' || !liveRound(current, cmd)) return current;
      const round = current.stakeRound;
      if (round.host !== actor.uid || round.startedBy !== actor.clientId || round.hostSession?.clientId !== actor.clientId ||
          round.hostSession?.connection !== actor.connection || round.hostDisconnects?.[actor.connection] ||
          current.state.ver !== expectedRevision) return current;
      // The game adapter must be pure and retry-safe; it may change only actual game state.
      const view = clone({ state: current.state, hands: current.hands ?? null, voicePrivate: current.voicePrivate ?? null });
      const patch = change(view);
      if (patch === undefined) return current; // caller may retry with the current revision
      if (patch === null) return putDecision(current, cmd, { ...old, state: 'cancelled' }); // definitive rejection by the active host
      if (!patch || typeof patch !== 'object' || Array.isArray(patch) ||
          Object.keys(patch).some(k => !['state', 'hands', 'voicePrivate'].includes(k)) ||
          patch.state?.gid !== cmd.round || !Number.isFinite(patch.state.ver) || patch.state.ver <= expectedRevision)
        throw Error('invalid-paid-action-effect');
      const nextState = safeGameState(patch.state);
      const { ver: beforeVersion, ...before } = current.state;
      const { ver: afterVersion, ...after } = nextState;
      const nextHands = Object.hasOwn(patch, 'hands') ? (patch.hands === null ? null : safeGameState(patch.hands)) : current.hands;
      if (equal(before, after) && equal(current.hands, nextHands)) throw Error('paid-action-no-effect');
      const next = { ...current, state: nextState, ...(Object.hasOwn(patch, 'hands') ? { hands: nextHands } : {}),
        ...(Object.hasOwn(patch, 'voicePrivate') ? { voicePrivate: patch.voicePrivate === null ? null : safeGameState(patch.voicePrivate) } : {}) };
      const executed = putDecision(next, cmd, { ...old, state: 'executed', revision: nextState.ver });
      if (!nextState.over) return executed;
      // Do not leave a terminal state in phase play without a bank decision.
      const finished = finishOnline?.(cmd, actor, executed);
      if (!finished || finished.stakeRound?.phase !== 'over') throw Error('paid-action-finalization-unconfirmed');
      return finished;
    });
    const decision = checkDecision(decisionOf(room, cmd), cmd);
    return { state: decision?.state || 'missing', revision: decision?.revision, gameState: room?.state ?? null };
  }

  async function resolveOnline(cmd, cancel = false, recover = false) {
    const room = await roomState(cmd, cmd.uid, current => {
      const old = checkDecision(decisionOf(current, cmd), cmd);
      if (!old || ROOM_TERMINAL.has(old.state)) return current;
      // A retained nonterminal intent is evidence that execution has not happened.
      // A missing intent/room is ambiguous; never synthesize a cancellation.
      if (cancel || (recover && !liveRound(current, cmd))) return putDecision(current, cmd, { ...old, state: 'cancelled' });
      return current;
    });
    return settleDecision(cmd, checkDecision(decisionOf(room, cmd), cmd));
  }
  async function confirm(input) {
    const cmd = command(input), receipt = await knownReceipt(cmd);
    if (cmd.mode === 'solo' || !receipt || TERMINAL.has(receipt.state)) return outcome(receipt);
    return resolveOnline(cmd);
  }
  async function refund(input) {
    const cmd = command(input);
    const saved = await profile(cmd.uid, p => {
      const old = checkReceipt(receiptOf(p, cmd), cmd);
      if (!old) {
        quote(cmd);
        return putReceipt(p, cmd, identified(cmd, 'cancelled')); // tombstone blocks late reserve; no credit
      }
      if (TERMINAL.has(old.state) || cmd.mode === 'online') return p;
      // Solo effect and receipt share this profile transaction, so execution and
      // refund are mutually exclusive without any localStorage assumption.
      if (!Number.isSafeInteger(p.gems) || p.gems < 0) throw Error('invalid-gem-balance');
      const gems = nextGemBalance(p.gems, cmd.cost);
      if (gems === undefined) throw Error('paid-action-refund-overflow');
      return putReceipt(p, cmd, { ...old, state: 'refunded', evidence: { kind: 'solo-cancelled' } }, gems);
    });
    const receipt = checkReceipt(receiptOf(saved, cmd), cmd);
    endSoloAttempt(cmd, receipt);
    if (!receipt || TERMINAL.has(receipt.state) || cmd.mode === 'solo') return outcome(receipt);
    return resolveOnline(cmd, true);
  }
  async function recover(input, { recoverSession = false } = {}) {
    const cmd = command(input);
    if (cmd.mode === 'solo') {
      const saved = await profile(cmd.uid, p => {
        const old = checkReceipt(receiptOf(p, cmd), cmd);
        if (old?.state !== 'reserved') return p;
        const sameRound = own(p.paidActionCheckpoints, cmd.game)?.round === cmd.round;
        const owned = ownSoloReservations.get(soloKey(cmd));
        const abandoned = abandonedSoloReservations.get(soloKey(cmd));
        const abandonedHere = abandoned && fields.every(k => abandoned[k] === cmd[k]);
        if (sameRound && registeredAction(cmd) && !abandonedHere && (!recoverSession || (owned && fields.every(k => owned[k] === cmd[k])))) return p;
        // The solo effect and its confirmation are atomic in this profile.
        // A prior-session reservation has no live local attempt. Cancel it
        // even while the original checkpoint exists; a competing execution
        // either wins first (confirmed) or sees the refunded receipt.
        const gems = nextGemBalance(p.gems, cmd.cost);
        if (gems === undefined) throw Error('paid-action-refund-overflow');
        return putReceipt(p, cmd, { ...old, state: 'refunded', evidence: {
          kind: !registeredAction(cmd) ? 'solo-action-retired' : sameRound ? 'solo-session-recovered' : 'solo-round-closed'
        } }, gems);
      });
      const receipt = checkReceipt(receiptOf(saved, cmd), cmd);
      endSoloAttempt(cmd, receipt);
      return outcome(receipt);
    }
    const receipt = await knownReceipt(cmd);
    if (!receipt || TERMINAL.has(receipt.state)) return outcome(receipt);
    // A removed function may no longer execute. A durable nonterminal room
    // decision can be cancelled; an executed decision must be confirmed.
    // Missing evidence is still ambiguous and never produces a credit.
    return resolveOnline(cmd, !registeredAction(cmd), true);
  }

  // One versioned gameplay checkpoint per account/game, not a separate balance.
  // Game integration must save all relevant transitions through this CAS interface.
  // Encode the checkpoint as text so RTDB cannot remove null fields, empty
  // arrays/objects or alter their representation during acknowledgement.
  const decodeCheckpoint = checkpoint => checkpoint ? { round: checkpoint.round, revision: checkpoint.revision,
    state: JSON.parse(checkpoint.stateJson) } : null;
  async function inspectSolo({uid,game}) {
    if (!validUid(uid) || !validId(game) || !knownGame(game)) throw Error('invalid-paid-checkpoint');
    const saved=await profile(uid,p=>p);
    return {checkpoint:decodeCheckpoint(own(saved.paidActionCheckpoints,game)),
      pending:pending(saved.gemOperations,uid).filter(c=>c.game===game&&c.mode==='solo')};
  }
  async function saveSoloCheckpoint({ uid, game, round, expectedRevision, revision, state }) {
    if (!validUid(uid) || !validId(game) || !knownGame(game) || !validId(round) || !validId(revision) ||
        (expectedRevision !== null && !validId(expectedRevision))) throw Error('invalid-paid-checkpoint');
    const next = { round, revision, stateJson: JSON.stringify(stable(safeGameState(state))) };
    const saved = await profile(uid, p => {
      const old = own(p.paidActionCheckpoints, game);
      if (old?.revision === revision) {
        if (!equal(old, next)) throw Error('paid-checkpoint-conflict');
        return p;
      }
      if ((old?.revision ?? null) !== expectedRevision) return p;
      return { ...p, paidActionCheckpoints: { ...p.paidActionCheckpoints, [game]: next } };
    });
    const confirmed = own(saved.paidActionCheckpoints, game);
    return { saved: equal(confirmed, next), checkpoint: decodeCheckpoint(confirmed) };
  }
  async function executeSolo(input, expectedRevision, revision, change) {
    const cmd = command(input);
    requireRegisteredAction(cmd);
    if (cmd.mode !== 'solo' || !validId(expectedRevision) || !validId(revision) || revision === expectedRevision ||
        typeof change !== 'function') throw Error('invalid-paid-action-execution');
    const epoch=sessionEpoch;
    const saved = await profile(cmd.uid, p => {
      const receipt = checkReceipt(receiptOf(p, cmd), cmd);
      if (!receipt || receipt.state !== 'reserved') return p;
      if(epoch!==sessionEpoch||abandonedSoloReservations.has(soloKey(cmd)))throw Error('paid-action-session-changed');
      const old = own(p.paidActionCheckpoints, cmd.game);
      if (old?.round !== cmd.round || old.revision !== expectedRevision) return p;
      const previousState = JSON.parse(old.stateJson);
      const changed = change(clone(previousState));
      if (changed === undefined) return p;
      if (changed === null) {
        const gems = nextGemBalance(p.gems, cmd.cost);
        if (gems === undefined) throw Error('paid-action-refund-overflow');
        return putReceipt(p, cmd, { ...receipt, state: 'refunded', evidence: { kind: 'solo-rejected' } }, gems);
      }
      const state = safeGameState(changed);
      if (equal(previousState, state)) throw Error('paid-action-no-effect');
      const next = { round: cmd.round, revision, stateJson: JSON.stringify(stable(state)) };
      return putReceipt({ ...p, paidActionCheckpoints: { ...p.paidActionCheckpoints, [cmd.game]: next } }, cmd,
        { ...receipt, state: 'confirmed', evidence: { kind: 'solo', revision } });
    });
    const checkpoint = own(saved.paidActionCheckpoints, cmd.game);
    const receipt = checkReceipt(receiptOf(saved, cmd), cmd);
    endSoloAttempt(cmd, receipt);
    return { ...outcome(receipt), checkpoint: decodeCheckpoint(checkpoint) };
  }
  function pending(operations, uid) {
    const out = [];
    for (const [key, entry] of Object.entries(operations || {})) {
      if (entry?.kind !== KIND || entry.uid !== uid || !PENDING.has(entry.state)) continue;
      try { const cmd = command(entry); if (key === keyOf(cmd)) out.push(cmd); } catch { /* ambiguous legacy/malformed record: never act */ }
    }
    return out;
  }
  async function recoverAll(uid, options) {
    requireAccount(uid);
    const saved = await readProfile(uid);
    requireAccount(uid);
    const results = [];
    for (const cmd of pending(saved?.gemOperations, uid)) {
      requireAccount(uid);
      try { results.push({ id: cmd.id, ...await recover(cmd, options) }); }
      catch (error) { results.push({ id: cmd.id, state: 'pending', error: String(error?.message || error) }); }
    }
    return results;
  }
  return Object.freeze({ reserve, begin, executeOnline, confirm, refund, recover, recoverAll, pending, inspectSolo, saveSoloCheckpoint, executeSolo, resetSession });
}
