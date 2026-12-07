"""Founding member month copy (Tyler 2026-12-07): every Breakline trial runs through Dec 31, 2026.
python tools/promo_copy.py on   -> site pages say "free through December 31"
python tools/promo_copy.py off  -> back to the normal "5 days free" copy (run this in January)
track.js also swaps the promo text back in the browser from 2027-01-01, so a late revert never shows a stale offer.
Meta descriptions are left alone (search snippets would outlive the promo)."""
import sys, glob
PAIRS = [  # (normal, promo); longest first so shorter phrases don't eat longer ones
    ('Create an account and you get everything for 5 days, no card needed', 'Create an account and you get everything free through December 31, no card needed'),
    ('Try everything free for 5 days, AI assistant included, no card needed', 'Try everything free through December 31, AI assistant included, no card needed'),
    ('Open the full chart: 5 days free', 'Open the full chart: free through December 31'),
    ('Start your 5-day free trial', 'Start free through December 31'),
    ('5 days free, no card needed', 'Free through December 31, no card needed'),
    ('5 days free, then $100 a year', 'Free through December 31, then $100 a year'),
    ('5-day free trial, then $100 per year', 'free trial through December 31, then $100 per year'),
]
mode = sys.argv[1] if len(sys.argv) > 1 else ''
if mode not in ('on', 'off'): sys.exit(__doc__)
total = 0
for f in sorted(glob.glob('*.html')):
    s = open(f, encoding='utf-8', newline='').read()
    head, sep, body = s.partition('</head>')
    if not sep: head, body = '', s
    n0 = body
    for a, b in PAIRS:
        body = body.replace(a, b) if mode == 'on' else body.replace(b, a)
    if body != n0:
        c = sum(n0.count(a if mode == 'on' else b) for a, b in PAIRS)
        total += c; print(f, c)
        open(f, 'w', encoding='utf-8', newline='').write(head + sep + body)
print('changed', total)
