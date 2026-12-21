// Shared rules. The browser and the local referee supply their own UI callbacks.
export const SUITS = [['h', '♥', 'red'], ['d', '♦', 'red'], ['c', '♣', 'black'], ['s', '♠', 'black']];
const publicCard = ({ suit, v }) => ({ suit, v });
const shuf = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const botCtl = p => !!(p.bot || p.sub);

export function newGame(c, seats, series, gid) {
  const k = seats.length;
  let n = c.deck, up = false; while (k * 6 >= n) { n = n === 24 ? 36 : 52; up = true; }
  const min = n === 24 ? 9 : (n === 36 ? 6 : 2), deck = [];
  SUITS.forEach(([id, sym, col]) => { for (let v = min; v <= 14; v++) deck.push({ id: id + v, suit: id, sym, col, v }); });
  shuf(deck);
  const G = { p: [], deck, all: deck.slice(), gid, seen: new Set(), table: [], fin: [], notes: [], n, over: false, taking: false, passed: new Set(), tSuit: '', trump: null, atk: 0, def: 0, act: 0, lim: 6, lastTook: false };
  G.p = seats.map((p, id) => ({ id, name: p.nick, uid: p.uid || null, team: c.fmt === 'ffa' ? id : id % 2, bot: !!p.bot, hand: [], out: false }));
  const events = rules(G, c).deal(series, up);
  return { game: G, events };
}

const noop = () => {};
export function rules(G, cur, { publish = noop, reactEnd = noop, reactBeat = noop, botSay = noop } = {}) {
  // G.p та всі дії індексуються сталим id місця в кімнаті.
  // Лише G.order визначає, хто за ким сидить у цій партії.
  function makeOrder(winner, loser) {
    const ids = G.p.map(p => p.id);
    if (cur.fmt !== 'ffa') {
      const a = shuf(ids.filter(id => G.p[id].team === 0));
      const b = shuf(ids.filter(id => G.p[id].team === 1));
      return a.flatMap((id, i) => [id, b[i]]);
    }
    shuf(ids);
    if (winner != null && loser != null) {
      const next = (ids.indexOf(winner) + 1) % ids.length;
      const from = ids.indexOf(loser);
      [ids[next], ids[from]] = [ids[from], ids[next]];
    }
    return ids;
  }
  function orderFrom(id) {
    const pos = G.order.indexOf(id);
    return G.order.slice(pos).concat(G.order.slice(0, pos));
  }
  const str = c => (G && c.suit === G.tSuit ? 100 : 0) + c.v;
  const beats = (a, c) => c.suit === a.suit ? c.v > a.v : (c.suit === G.tSuit && a.suit !== G.tSuit);
  const sortH = h => h.sort((a, z) => (a.suit === G.tSuit) - (z.suit === G.tSuit) || a.suit.localeCompare(z.suit) || a.v - z.v);
  function deal(series, up) {
    const { deck, n } = G, k = G.p.length;
    const rematch = series?.seriesActive && series.lastWinnerId != null && !!G.p[series.lastWinnerId];
    G.order = makeOrder(rematch ? series.lastWinnerId : null, rematch ? series.lastLoserId : null);
    G.order.forEach(id => { G.p[id].hand = deck.splice(-6); });
    G.trump = deck.pop(); deck.unshift(G.trump); G.tSuit = G.trump.suit;
    G.p.forEach(p => sortH(p.hand));
    let first, why;
    if (rematch) {
      first = series.lastWinnerId;
    } else {
      const tp = G.p.map(p => ({ id: p.id, c: p.hand.filter(x => x.suit === G.tSuit).sort((a, z) => a.v - z.v)[0] })).filter(x => x.c).sort((a, z) => a.c.v - z.c.v);
      if (tp.length) { first = tp[0].id; why = ['f1', first]; } else { first = Math.floor(Math.random() * k); why = ['f2', first]; }
    }
    setRoles(first);
    if (!why) why = ['f3', first, G.def];
    const events = [['hi']];
    if (up) events.push(['deckUp', n]);
    events.push(['trump', publicCard(G.trump)], why);
    return events;
  }
  function setRoles(a) {
    G.atk = a;
    G.def = orderFrom(a).find(id => !G.p[id].out && G.p[id].team !== G.p[a].team) ?? a;
    G.act = a; G.lim = Math.min(6, G.p[G.def].hand.length); G.taking = false; G.passed = new Set();
  }
  const nextActive = id => orderFrom(id).slice(1).find(i => !G.p[i].out) ?? id;
  function markOut() {
    if (G.deck.length) return;
    G.p.forEach(p => { if (!p.out && !p.hand.length) { p.out = true; G.fin.push(p.id); G.notes.push(['out', p.id]); } });
  }
  function thrOrder(start, after = false) {
    const order = orderFrom(start);
    if (after) order.push(order.shift());
    return order.find(id => {
      const p = G.p[id];
      return p.team !== G.p[G.def].team && !p.out && p.hand.length && !G.passed.has(id);
    }) ?? -1;
  }
  const canThrow = c => G.table.length < G.lim && (!G.table.length || G.table.some(x => x.a.v === c.v || (x.d && x.d.v === c.v)));
  function refill() {
    const order = orderFrom(G.atk).filter(id => id !== G.def);
    order.push(G.def);
    order.forEach(i => { const p = G.p[i]; while (p.hand.length < 6 && G.deck.length) p.hand.push(G.deck.pop()); sortH(p.hand); });
  }
  function step(action, showNext, roundEnd) {
    const events = [action];
    if (roundEnd) events.push(roundEnd);
    events.push(...G.notes.splice(0));
    if (endCheck(events)) return;
    if (showNext !== false) events.push(['next', G.act]);
    publish(events);
  }
  function endRound(bito, msg) {
    const d = G.p[G.def]; reactEnd(bito, d);
    G.table.forEach(x => { G.seen.add(x.a.id); if (x.d) G.seen.add(x.d.id); });
    if (!bito) { G.table.forEach(x => { d.hand.push(x.a); if (x.d) d.hand.push(x.d); G.seen.delete(x.a.id); if (x.d) G.seen.delete(x.d.id); }); sortH(d.hand); }
    G.table = []; G.taking = false; G.passed = new Set(); G.rounds = (G.rounds || 0) + 1; refill(); markOut();
    let a = bito ? G.def : nextActive(G.def);
    if (G.p[a].out) a = nextActive(G.def);
    setRoles(a);
    step(msg, true, bito ? ['bitoM'] : ['took', d.id]);
  }
  function act(seat, a) {
    if (!G || G.over || seat !== G.act) return;
    const p = G.p[seat];
    if (a.a === 'T' && seat !== G.def) {
      const c = p.hand[a.i]; if (!c || !canThrow(c)) return;
      const first = !G.table.length;
      p.hand.splice(a.i, 1); G.table.push({ a: c, d: null, by: seat }); G.passed.clear(); markOut();
      if (G.taking) {
        const nx = p.hand.length ? seat : thrOrder(seat, true);
        if (G.table.length >= G.lim || nx < 0) return endRound(false, ['thr', seat, publicCard(c)]);
        G.act = nx; return step(['thr', seat, publicCard(c)]);
      }
      G.act = G.def;
      return step(first ? ['atk', seat, publicCard(c), G.def] : ['thr', seat, publicCard(c)], false);
    }
    if (a.a === 'D' && seat === G.def) {
      const c = p.hand[a.i], sl = G.table[a.s];
      if (!c || !sl || sl.d || !beats(sl.a, c)) return;
      p.hand.splice(a.i, 1); sl.d = c; markOut(); reactBeat(seat, sl.a, c);
      const msg = ['def', seat, publicCard(sl.a), publicCard(c)];
      if (G.table.some(x => !x.d)) { G.act = G.def; return step(msg, false); }
      if (!p.hand.length || G.table.length >= G.lim) return endRound(true, msg);
      G.passed.clear(); const nx = thrOrder(G.atk);
      if (nx < 0) return endRound(true, msg);
      G.act = nx; return step(msg);
    }
    if (a.a === 'P' && seat === G.def) {
      const c = p.hand[a.i]; if (!c) return;
      const nd = xferTo(seat, c); if (nd < 0) return;
      p.hand.splice(a.i, 1); G.table.push({ a: c, d: null, by: seat }); G.atk = seat; G.def = nd; G.act = nd; G.lim = Math.min(6, G.p[nd].hand.length); G.passed.clear(); markOut();
      if (p.bot) botSay(seat, 5, 0.5);
      return step(['xfer', seat, publicCard(c), nd], false);
    }
    if (a.a === 'B' && seat !== G.def) {
      if (!G.table.length || (!G.taking && G.table.some(x => !x.d))) return;
      G.passed.add(seat);
      const nx = thrOrder(seat, true);
      if (nx < 0) return endRound(!G.taking, ['pass', p.id]);
      G.act = nx; return step(['pass', p.id]);
    }
    if (a.a === 'K' && seat === G.def) {
      if (!G.table.length || G.taking || !G.table.some(x => !x.d)) return;
      G.taking = true; G.passed.clear();
      const nx = thrOrder(G.atk);
      if (nx < 0 || G.table.length >= G.lim) return endRound(false, ['takes', p.id]);
      G.act = nx; return step(['takes', p.id], false);
    }
  }
  function endCheck(events) {
    markOut();
    if (G.table.length) return false;
    const alive = [...new Set(G.p.filter(p => !p.out).map(p => p.team))];
    const stall = (G.rounds || 0) > 150;
    if (alive.length >= 2 && !stall) return false;
    G.over = true;
    const ffa = cur.fmt === 'ffa', series = {};
    const wt = !ffa && alive.length === 1 ? 1 - alive[0] : null;
    if (alive.length === 1) {
      const ws = G.fin.filter(id => ffa || G.p[id].team === wt);
      series.lastWinnerId = ws.length ? ws[0] : null; series.lastWinnerTeam = ffa ? null : wt;
      series.lastLoserId = ffa ? alive[0] : null; series.seriesActive = series.lastWinnerId != null;
    }
    G.series = series;
    G.result = { alive, wt: wt ?? -1, draw: alive.length === 1 ? 0 : 1 };
    events.push(...G.notes.splice(0), ['result']);
    publish(events);
    return true;
  }
  function beaters(b, c) { return G.all.filter(x => !G.seen.has(x.id) && !b.hand.some(h => h.id === x.id) && beats(c, x)).length; }
  function botMove() {
    if (!G || G.over) return;
    const s = G.act, b = G.p[s]; if (!botCtl(b)) return;
    const lv = cur.lv, hand = b.hand.map((c, i) => ({ c, i }));
    if (s === G.def) {
      const open = G.table.map((x, i) => ({ x, i })).filter(o => !o.x.d), used = new Set(), plan = [];
      const need = lv === 'easy' ? open.slice(0, 1) : open.slice().sort((a, z) => str(z.x.a) - str(a.x.a));
      for (const o of need) {
        const f = hand.filter(h => !used.has(h.i) && beats(o.x.a, h.c)).sort((a, z) => str(a.c) - str(z.c))[0];
        if (!f) { plan.length = 0; break; }
        used.add(f.i); plan.push({ s: o.i, i: f.i, c: f.c });
      }
      const tu = plan.filter(q => q.c.suit === G.tSuit && G.table[q.s].a.suit !== G.tSuit);
      const waste = (lv === 'medium' && G.deck.length > 6 && tu.length && G.table.length <= 2) || (lv === 'hard' && G.deck.length > 3 && tu.some(q => q.c.v >= 12) && G.table.length <= 2);
      if (cur.mode === 'transfer' && !G.taking) {
        const xs = hand.filter(h => xferTo(s, h.c) >= 0 && (h.c.suit !== G.tSuit || (lv === 'hard' && !plan.length))).sort((a, z) => str(a.c) - str(z.c));
        if (xs.length) { const pr = lv === 'easy' ? 0.12 : (lv === 'medium' ? (plan.length ? 0.35 : 0.85) : (plan.length ? 0.55 : 1)); if (Math.random() < pr) return act(s, { a: 'P', i: xs[0].i }); }
      }
      if (!plan.length || waste) return act(s, { a: 'K' });
      return act(s, { a: 'D', i: plan[0].i, s: plan[0].s });
    }
    const opts = hand.filter(h => canThrow(h.c)).sort((a, z) => str(a.c) - str(z.c));
    const cnt = v => b.hand.filter(c => c.v === v).length, nt = opts.filter(h => h.c.suit !== G.tSuit);
    if (!G.table.length) {
      let pick = opts[0];
      if (lv !== 'easy') pick = nt.find(h => cnt(h.c.v) >= 2) || nt[0] || opts[0];
      if (lv === 'hard' && G.deck.length <= 6) pick = opts.slice().sort((a, z) => beaters(b, a.c) - beaters(b, z.c) || str(a.c) - str(z.c))[0];
      return act(s, { a: 'T', i: pick.i });
    }
    const partner = G.p[G.atk].team === b.team && G.atk !== s;
    let pick = null;
    if (lv === 'easy') pick = Math.random() < 0.2 ? opts[0] : null;
    else if (lv === 'medium') pick = Math.random() < (partner ? 1 : 0.6) ? nt[0] : null;
    else pick = nt[0] || ((G.deck.length === 0 || G.p[G.def].hand.length <= 2) ? opts[0] : null);
    if (pick) act(s, { a: 'T', i: pick.i }); else act(s, { a: 'B' });
  }

  function xferTo(seat, c) {
    if (!cur || cur.mode !== 'transfer' || seat !== G.def || G.taking || !G.table.length || G.table.some(x => x.d) || c.v !== G.table[0].a.v) return -1;
    const nd = nextActive(G.def); if (nd === G.def) return -1;
    const t = G.p[nd]; if (t.out || t.hand.length < G.table.length + 1) return -1;
    if (cur.fmt !== 'ffa') { const teams = new Set(G.table.map(x => G.p[x.by].team)); teams.add(G.p[seat].team); if (teams.has(t.team)) return -1; }
    return nd;
  }
  return { deal, act, botMove, orderFrom, canThrow, beats, xferTo };
}
