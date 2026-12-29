import { transition as legacyTransition } from './legacy-room.mjs';
// WITCH-020A: adapter for NEW common rooms. Historical witch_{code} rooms
// remain on their recovery path. No profile or balance writes in this module.
export const WITCH_CLUB_PROTOCOL = 'club-stakes-v1';
export const witchClubRoomPath = code => {
  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) throw Error('invalid-room-code');
  return 'rooms/witch/' + code;
};
export function validWitchRoomMeta(meta) {
  return !!meta && ((meta.deck === 36 && [2, 6].includes(meta.k)) ||
    (meta.deck === 52 && meta.k === 2)) && [1, 2, 3].includes(meta.lv);
}
const ownSeat = (round, uid) => Object.values(round?.seats || {}).some(s => s?.uid === uid);
export function assertClubRoom(room) {
  if (!room || room.protocol !== WITCH_CLUB_PROTOCOL || !validWitchRoomMeta(room.meta) ||
      !room.stakeRound || room.host !== room.stakeRound.host ||
      !['lobby','betting','paying','play','over','aborted'].includes(room.stakeRound.phase))
    throw Error('not-a-witch-club-room');
  return room;
}
export function projectWitchClubRoom(room, uid) {
  if (room == null) return null;
  const { stakeRound: round, meta, host } = assertClubRoom(room);
  const bets = { ...round.bets };
  if (round.phase === 'lobby' && round.lobbyBet) bets[host] = round.lobbyBet;
  const seats = Object.fromEntries(Object.entries(round.seats || {}).map(([i, seat]) => [i, {
    ...seat, connected: !!seat.bot || Object.values(room.presence?.[seat.uid] || {}).some(p => p === true)
  }]));
  const claims = {}, shares = {};
  for (const seat of Object.values(seats)) if (seat.uid) {
    const bet = bets[seat.uid];
    if (round.phase === 'over') {
      if (round.refund) {
        claims[seat.uid] = bet?.refunded === true;
        shares[seat.uid] = bet?.amount ?? 0;
      } else {
        claims[seat.uid] = bet?.settled === true;
        shares[seat.uid] = round.payouts?.[seat.uid] ?? 0;
      }
    } else if (round.phase === 'aborted') {
      claims[seat.uid] = !bet?.confirmed || !!(bet.refunded || bet.cancelled || bet.failed);
    }
  }
  const phase = { betting: 'ready', over: 'play' }[round.phase] || round.phase;
  return { protocol: WITCH_CLUB_PROTOCOL, economy: WITCH_CLUB_PROTOCOL, payoutPolicy: 'ranked018c',
    meta, host, phase, actualPhase: round.phase, roundId: round.id ?? null, seats, bets,
    stakeConfig: round.stakeConfig, payoutDone: round.phase === 'over', shares, claimed: claims,
    abortReason: round.abortReason, state: room.state ?? null, hands: room.hands?.[uid] ?? [],
    voicePrivate: room.voicePrivate?.[uid] ?? null, chat: room.chat, signals: room.signals,
    actions: uid === host ? room.actions || {} : {},
    ownActions: room.actions?.[uid] || {}, ownActionAcks: room.actionAcks?.[uid] || {},
    paidDecisions: uid === host ? room.paidActionDecisions || {} : {},
    refund: round.refund === true, member: ownSeat(round, uid),
    hostSession: round.hostSession, startedBy: round.startedBy };
}
// UI must separately verify the full private game checkpoint.
export function canResumeWitchHost(room, saved, checkpoint, uid, code) {
  const r = assertClubRoom(room).stakeRound;
  if (r.host !== uid || r.phase !== 'play' || saved?.protocol !== WITCH_CLUB_PROTOCOL ||
      saved.uid !== uid || saved.code !== code || saved.clientId !== r.startedBy) return false;
  return room.state ? checkpoint?.ver === room.state.ver && checkpoint?.game?.gid === r.id &&
    (!room.state.writeId || checkpoint?.writeId === room.state.writeId) : true;
}
export function makeWitchClubRoom({ core, readRoom, currentUid, code, uid, saved = null }) {
  const path = witchClubRoomPath(code);
  if (!uid || currentUid() !== uid) throw Error('room-account-changed');
  const context = core.stakes.context('witch', code, uid);
  if (saved?.protocol === WITCH_CLUB_PROTOCOL && saved.code === code && saved.uid === uid &&
      typeof saved.clientId === 'string' && /^[a-z0-9-]{36}$/i.test(saved.clientId))
    context.clientId = saved.clientId;
  let closed = false;
  const active = () => {
    if (closed || currentUid() !== uid) throw Error('room-account-changed');
  };
  const read = async () => {
    active();
    const room = await readRoom(path);
    active();
    return room === null ? null : assertClubRoom(room);
  };
  const memberRoom = async () => {
    const room = await read();
    if (!room || !ownSeat(room.stakeRound, uid)) throw Error('room-membership');
    return room;
  };
  const confirmed = tx => {
    active();
    if (!tx?.committed) throw Error('room-operation-unconfirmed');
    return tx;
  };
  // Transactions remain authoritative; a refreshed snapshot can be newer.
  const run = async (method, ...args) => {
    active();
    const result = confirmed(await core.stakes[method](context, ...args));
    const snapshot = result.snapshot?.val();
    // Root transactions already return a consistent room snapshot. Avoid a
    // second full room read after publishing every card move.
    return projectWitchClubRoom(snapshot?.protocol === WITCH_CLUB_PROTOCOL ? snapshot : await read(), uid);
  };
  const savedMembership = () => ({ protocol: WITCH_CLUB_PROTOCOL, code, uid, clientId: context.clientId });
  return Object.freeze({
    context, path, savedMembership,
    inspect: async () => projectWitchClubRoom(await memberRoom(), uid),
    async create(meta, nick) {
      active();
      if (!validWitchRoomMeta(meta)) throw Error('invalid-room-meta');
      return run('create', { deck: meta.deck, k: meta.k, lv: meta.lv }, nick);
    },
    async join(nick) {
      const room = await read();
      if (!room) throw Error('room-missing');
      if (ownSeat(room.stakeRound, uid)) return projectWitchClubRoom(room, uid);
      return run('join', nick, room.meta.k);
    },
    async bet(amount) {
      const room = await memberRoom(), r = room.stakeRound;
      const valid = r.phase === 'lobby' ? core.isValidStake('witch', room.meta.lv, amount) :
        r.phase === 'betting' && Number.isSafeInteger(amount) && amount >= r.stakeConfig?.min &&
        amount <= r.stakeConfig?.max;
      if (!valid) throw Error('invalid-stake-amount');
      return r.phase === 'lobby' ? run('draftBet', amount) : run('bet', r.id, amount, true);
    },
    async addBot(all, botName) {
      const room = await memberRoom();
      return all ? run('fill', room.meta.k, botName) : run('fillOne', botName);
    },
    async prepare() {
      const { stakeRound } = await memberRoom();
      return run('open', stakeRound);
    },
    async cancel() {
      const { stakeRound } = await memberRoom();
      return run('cancelRound', stakeRound.id);
    },
    async rematch() {
      const { stakeRound } = await memberRoom();
      return run('resetLobby', stakeRound.id);
    },
    // Guest may return to menu during a paid match, with membership retained.
    async leave() {
      const room = await memberRoom(), r = room.stakeRound;
      if (r.phase === 'lobby') {
        await core.stakes.leave(context, r.host === uid, r.id);
        const next = await read();
        if (r.host === uid ? next && next.stakeRound.phase !== 'aborted' : ownSeat(next?.stakeRound, uid))
          throw Error('room-leave-unconfirmed');
        return { kept: false, room: projectWitchClubRoom(next, uid) };
      }
      if (r.phase === 'betting' || (r.host === uid && ['paying','play'].includes(r.phase))) {
        const next = await run('cancelRound', r.id);
        return { kept: true, room: next };
      }
      const view = projectWitchClubRoom(room, uid);
      return { kept: !view.claimed[uid], room: view };
    },
    async drive(retry, snapshot = null, hostAllowed = true) {
      const { stakeRound } = snapshot ? assertClubRoom(snapshot) : await memberRoom();
      if (!ownSeat(stakeRound, uid)) throw Error('room-membership');
      active();
      core.stakes.drive(context, stakeRound, stakeRound.host === uid && hostAllowed, () => {
        if (!closed && currentUid() === uid) retry?.();
      });
    },
    async publish(id, expectedRevision, patch, action) {
      return run('publish', id, expectedRevision, patch, action);
    },
    async queue(id, revision, actionId, action) {
      return run('queueAction', id, revision, actionId, action);
    },
    async discard(id, revision, action) {
      return run('discardAction', id, revision, action);
    },
    close() {
      if (closed) return;
      closed = true;
      core.stakes.stopHost(context);
    }
  });
}

// Reuse the old pure text/voice/signal validation against a minimal room
// projection, not the old financial state machine or database namespace.
export function clubChatChange(room, command) {
  if (!['message', 'signal'].includes(command.action)) return;
  const view = projectWitchClubRoom(room, command.uid);
  if (!view?.member) return;
  const key='witch_'+command.code;
  const legacy={host:view.host,meta:view.meta,seats:view.seats,phase:view.phase,
    chat:room.chat||{},signals:room.signals||{}};
  const changed=legacyTransition({rooms:{[key]:legacy}},command);
  if(changed.reason)return;
  if(!changed.next)return room;
  const next=changed.next.rooms[key],channel=command.action==='signal'?'signals':'chat';
  return {...room,[channel]:next[channel]};
}
