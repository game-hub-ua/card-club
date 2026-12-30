"""Static markup checks only; dynamic names and assistive technology need a browser."""
from html.parser import HTMLParser
from collections import Counter
from pathlib import Path
class Markup(HTMLParser):
    def __init__(self):
        super().__init__()
        self.elements = []
    def handle_starttag(self, tag, attrs):
        self.elements.append((tag, dict(attrs)))
p = Markup()
p.feed((Path(__file__).resolve().parents[2] / 'games/witch.html').read_text())
ids = Counter(a['id'] for _, a in p.elements if 'id' in a)
assert all(n == 1 for n in ids.values()), 'Duplicate IDs'
labels = {a['for'] for t, a in p.elements if t == 'label' and 'for' in a}
refs = controls = dialogs = toolbars = 0
for t, a in p.elements:
    for k in ('aria-labelledby', 'aria-controls', 'for'):
        for target in (a.get(k) or '').split():
            assert target in ids, (t, k, target)
            refs += 1
    if t in ('select', 'input') and a.get('type') != 'hidden':
        assert a.get('id') in labels or a.get('aria-label') or a.get('aria-labelledby'), a
        controls += 1
    if a.get('role') == 'dialog':
        assert a.get('aria-modal') == 'true' and a.get('aria-labelledby'), a
        dialogs += 1
    if a.get('role') == 'toolbar':
        assert a.get('aria-label') or a.get('aria-labelledby') or a.get('data-aria'), a
        toolbars += 1
ready = next(a for _,a in p.elements if a.get('id') == 'room-ready')
assert ready.get('role') == 'status' and ready.get('aria-live') == 'polite'
print(f'PASS: {len(ids)} unique IDs; {refs} valid ID references; {controls} labeled form controls; {dialogs} labeled modal roles; {toolbars} toolbar naming hooks; readiness status.')
print('Static markup only. Runtime localization, focus order, screen readers and visual contrast are not certified.')
