// Emulator only. A root CAS keeps accounts, match, receipts and ledger in one commit.
// Never take the database URL or the namespace from a request.
const url = 'http://127.0.0.1:19042/.json?ns=demo-game-club-default-rtdb';
const headers = { Authorization: 'Bearer owner' };

export async function transact(change) {
  for (let retry = 0; retry < 20; retry++) {
    const snapshot = await fetch(url, { headers: { ...headers, 'X-Firebase-ETag': 'true' }, redirect: 'error' });
    const etag = snapshot.headers.get('etag');
    if (!snapshot.ok || !etag) throw Error('Snapshot unavailable');
    const db = await snapshot.json() || {};
    const result = change(db);
    if (result === undefined) return;
    const write = await fetch(url, {
      method: 'PUT', redirect: 'error', headers: { ...headers, 'if-match': etag, 'Content-Type': 'application/json' },
      body: JSON.stringify(db)
    });
    await write.body.cancel();
    if (write.ok) return result;
    if (write.status !== 412) throw Error('Commit failed: ' + write.status);
  }
  throw Error('Retry limit');
}
