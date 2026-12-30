const WITCH_RECEIPT_LIMIT=2000;
function witchBound(r, c) {
  return r && r.version === 9 && r.action === c.action && r.matchId === c.matchId &&
    (r.cost === 1 || (r.cost === 0 && r.status === 'refunded'));
}
// Pure atomic transition. undefined = reject/no mutation; null = retry cold cache.
function witchTransition(p, c, op) {
  if (p === null) return null;
  if (!p || !Number.isSafeInteger(p.gems) || p.gems < 0) return;
  const receipts = p.witchPurchaseReceipts || {};
  const r = receipts[c.id];
  if (r && !witchBound(r,c)) return; // legacy receipts are never refundable/reusable
  if (op === 'reserve') {
    if (r || Object.hasOwn(p.gemOperations||{},'op_paid-'+c.id) || p.gems < 1 || Object.keys(receipts).length >= WITCH_RECEIPT_LIMIT) return;
    if (c.action === 'auto' && Object.values(receipts).some(x =>
      x?.version === 9 && x.matchId === c.matchId && x.action === 'auto' &&
      (x.status === 'paid' || x.status === 'used'))) return;
    p.gems -= 1;
    p.witchPurchaseReceipts = receipts;
    receipts[c.id] = {version:9,action:c.action,matchId:c.matchId,cost:1,status:'paid'};
    return p;
  }
  if (op === 'use') {
    if (!r || r.status !== 'paid' || r.cost !== 1) return;
    r.status = 'used'; return p;
  }
  if (op === 'refund') {
    if (!r) {
      // Cancel even if reserve is still in flight. Tombstone prevents late debit.
      if (Object.keys(receipts).length >= WITCH_RECEIPT_LIMIT) return;
      p.witchPurchaseReceipts = receipts;
      receipts[c.id] = {version:9,action:c.action,matchId:c.matchId,cost:0,status:'refunded'};
      return p;
    }
    if (r.status !== 'paid' || r.cost !== 1 || !Number.isSafeInteger(p.gems+1)) return;
    p.gems += 1; r.status = 'refunded'; return p;
  }
}

export {witchBound,witchTransition};
