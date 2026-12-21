import { createHash, randomInt } from 'node:crypto';
import { newGame, rules } from '../games/durak-engine.mjs';
import { cancel, confirm, openMatch, requireValid, settle } from './ledger.mjs';

const WAIT = 60000;
const BOT_DELAY = 850;
const digest = text => createHash('sha256').update(text).digest('hex');

// A private snapshot survives a referee restart. JSON preserves empty hands,
// empty tables and null slots that RTDB would otherwise drop.
function checkpoint(db, room, game) {
  db.checkpoints ??= {};
  db.checkpoints[room.gid] = JSON.stringify({ ...game, passed: [...game.passed], seen: [...game.seen] });
  db.ledger[room.gid].digest = digest(db.checkpoints[room.gid]);
}

function restore(db, room) {
  const raw = db.checkpoints?.[room.gid];
  if (!raw || digest(raw) !== db.ledger[room.gid].digest) throw Error('Damaged checkpoint');
  const g = JSON.parse(raw);
  if (!g || g.gid !== room.gid || g.over || g.p.length !== room.meta.k ||
      !g.p[g.act] || !Array.isArray(g.deck) || !Array.isArray(g.table) ||
      !g.p.every((p, i) => p.id === i && p.uid === (room.seats[i].uid || null) && Array.isArray(p.hand))) {
    throw Error('Invalid checkpoint');
  }
  g.passed = new Set(g.passed);
  g.seen = new Set(g.seen);
  return g;
}

function publish(db, room, g, events, now, start = false) {
  g.version = (g.version || 0) + 1;
  room.hands = {};
  for (const p of g.p) if (p.uid) room.hands[p.uid] = p.hand;
  room.state = {
    gid: g.gid, order: g.order, names: g.p.map(p => p.name), bots: g.p.map(p => +p.bot),
    cnt: g.p.map(p => p.hand.length), out: g.p.map(p => +p.out), fin: g.fin,
    trump: g.trump, deckN: g.deck.length, table: g.table, atk: g.atk, def: g.def, act: g.act,
    taking: +g.taking, tk: +g.lastTook, over: +g.over, result: g.result || null,
    events, start: +start, ver: g.version
  };
  if (g.over) {
    settle(db, room, room.state);
    room.series = g.series;
    delete db.checkpoints[g.gid];
  } else {
    g.botAt = now + BOT_DELAY;
    checkpoint(db, room, g);
  }
}

function advance(db, room, g, now, action) {
  let changed = false;
  const engine = rules(g, room.meta, { publish(events) {
    publish(db, room, g, events, now);
    changed = true;
  } });
  if (action) engine.act(g.act, action);
  else engine.botMove();
  return changed;
}

function tickRoom(db, room, now) {
  let g;
  try { g = restore(db, room); }
  catch {
    // Only a successfully read, irrecoverable snapshot qualifies, never an HTTP error.
    return cancel(db, room, 'lost');
  }
  if (!room.state || room.state.gid !== g.gid || room.state.ver !== g.version) {
    publish(db, room, g, [['next', g.act]], now);
    return true;
  }
  const state = room.state;
  let changed = false;
  for (const p of g.p) {
    if (p.sub && room.seats[p.id].connected) { p.sub = false; changed = true; }
  }
  const p = g.p[g.act];
  if (p.uid && !p.sub && !room.seats[p.id].connected) {
    if (!state.timer) {
      state.timer = { seat: p.id, id: g.gid + ':' + state.ver, until: now + WAIT, left: WAIT };
      changed = true;
    } else if (now >= state.timer.until) {
      p.sub = true;
      g.notes.push(['subBot', p.id]);
      const open = g.table.some(x => !x.d);
      if (p.id === g.def && open && !g.taking) return advance(db, room, g, now, { a: 'K' });
      if (p.id !== g.def && g.table.length && (g.taking || !open)) return advance(db, room, g, now, { a: 'B' });
      return advance(db, room, g, now);
    }
  } else {
    if (state.timer) { delete state.timer; changed = true; }
    if ((p.bot || p.sub) && now >= g.botAt) return advance(db, room, g, now);
  }
  if (changed) checkpoint(db, room, g);
  return changed;
}

export function tick(db, now = Date.now()) {
  let changed = false;
  for (const [gid, match] of Object.entries(db.ledger || {})) {
    if (match.status !== 'play') continue;
    const room = db.rooms?.durak?.[match.code];
    if (!room || room.gid !== gid || !room.seats || !room.meta) {
      // No client may delete an active room. A lost room must not strand its bank.
      changed = cancel(db, { gid }, 'lost') || changed;
    } else if (tickRoom(db, room, now)) changed = true;
  }
  return changed || undefined;
}

function setup(db, uid, meta) {
  const { k, deck, fmt, mode, lv } = meta;
  requireValid(Number.isInteger(k) && k >= 2 && k <= 6 && [24, 36, 52].includes(deck));
  requireValid(fmt === 'ffa' || (fmt === '2x2' && k === 4) || (fmt === '3x3' && k === 6));
  requireValid(['transfer', 'throw'].includes(mode) && ['easy', 'medium', 'hard'].includes(lv));
  db.rooms ??= {};
  db.rooms.durak ??= {};
  let code;
  do { code = String(randomInt(100000, 1000000)); } while (db.rooms.durak[code]);
  db.rooms.durak[code] = {
    host: uid, phase: 'lobby', meta: { k, deck, fmt, mode, lv },
    seats: { 0: { uid, nick: db.users[uid].nickname, connected: false } }
  };
  return { code };
}

export function command(db, uid, input, now = Date.now()) {
  const { op, code, gid } = input;
  if (op === 'profile') {
    db.users ??= {};
    db.users[uid] ??= { nickname: 'Player ' + uid.slice(-5), gems: 50, games: 0 };
    return {};
  }
  requireValid(db.users?.[uid]);
  if (op === 'create') return setup(db, uid, input.meta);
  requireValid(typeof code === 'string' && /^\d{6}$/.test(code));
  const room = db.rooms?.durak?.[code];
  requireValid(room);
  const seat = Object.keys(room.seats).find(i => room.seats[i]?.uid === uid);
  const host = room.host === uid;
  if (op === 'join') {
    if (seat == null) {
      requireValid(room.phase === 'lobby');
      let i = 0;
      while (room.seats[i]) i++;
      requireValid(i < room.meta.k);
      room.seats[i] = { uid, nick: db.users[uid].nickname, connected: false };
    }
    return { code, host, phase: room.phase, gid: room.gid };
  }
  requireValid(seat != null && (room.gid || null) === (gid || null));
  switch (op) {
    case 'fill':
      requireValid(host && room.phase === 'lobby');
      for (let i = 0; i < room.meta.k; i++) room.seats[i] ??= { bot: true, nick: 'Bot ' + i };
      break;
    case 'open':
      requireValid(host);
      return { gid: openMatch(db, room, code) };
    case 'bet':
      if (room.phase !== 'betting' && db.ledger[gid]?.players[uid]?.amount === input.amount) return {};
      confirm(db, room, uid, input.amount);
      if (room.phase === 'play') {
        const seats = Array.from({ length: room.meta.k }, (_, i) => room.seats[i]);
        const { game, events } = newGame(room.meta, seats, room.series, room.gid);
        publish(db, room, game, events, now, true);
      }
      break;
    case 'move': {
      requireValid(room.phase === 'play' && input.ver === room.state.ver && +seat === room.state.act);
      const { a, i, s } = input.action;
      requireValid(['T', 'P', 'D', 'K', 'B'].includes(a));
      if (['T', 'P', 'D'].includes(a)) requireValid(Number.isInteger(i) && i >= 0);
      if (a === 'D') requireValid(Number.isInteger(s) && s >= 0);
      const g = restore(db, room);
      requireValid(room.seats[seat].connected && g.act === +seat && g.version === input.ver);
      g.p[seat].sub = false;
      requireValid(advance(db, room, g, now, { a, i, s }));
      break;
    }
    case 'leave':
      if (room.phase === 'lobby' && !host) delete room.seats[seat];
      else if (host && room.phase !== 'play') {
        if (room.phase === 'betting') cancel(db, room, 'closed');
        delete db.rooms.durak[code];
      } else room.seats[seat].connected = false;
      break;
    default: throw Error('Unknown command');
  }
  return {};
}
