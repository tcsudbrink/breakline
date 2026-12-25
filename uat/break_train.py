"""Trains the break mover (break_model.py) on every saved pass and decides where it may be used. Run by sstproj.yml every ~6 h, so
each new day of real passes corrects it: the projections it would have made are measured against what came, then it is refit.

  python uat/break_train.py --arch <archive checkout> --rows <cache dir>
Writes <arch>/sstproj/breakmodel.json: weights, the gate per area and lead, and a log of its unseen-day scores.
Every score is walk-forward: a day is only ever projected by weights fitted to passes from before that day.
"""
import argparse
import collections
import datetime as dt
import glob
import hashlib
import json
import math
import os
import pickle
import sys
from multiprocessing import Pool

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import break_check as BC  # noqa: E402
import break_model as BM  # noqa: E402
import break_report as BR  # noqa: E402
import proj_lab as PL  # noqa: E402

LEADS = (3, 6, 9, 12, 15)
# margin 0 since TCAP 3 (Dec 23): predicted misses are on a 0-3 nm scale, and a 0.6 nm margin left it holding nearly always
SETS = {"base": dict(lam=60, lbox=200, margin=0.0), "loose": dict(lam=20, lbox=60, margin=0.0), "tight": dict(lam=200, lbox=600, margin=0.0), "careful": dict(lam=60, lbox=200, margin=0.15)}
SEASON, YEAR = 20.0, 1.0   # (season study Dec 21, 2 years of unseen days: best of 36 settings) a pass counts by how close it is in the time of year (days, bell curve) and by this much per year back
EVAL_DAYS = 21


def case(st, H, bid, g, z, t, L, step):
    """One projection: every candidate line with what was known at t, and how far each ended up from the real hardest breaks."""
    act = BC.actual(st, bid, g, t + dt.timedelta(hours=L), z)
    c = BM.candidates(H, t, L, BR.segments) if act else None
    if c is None:
        return None
    y = [BC.grade(q["pts"], act, g) for _, _, q in c[1]]
    return {"b": bid, "step": step, "t": PL.iso(t), "L": L, "X": BM.features(H, c, L), "y": np.array([np.nan if q is None else q["hard"] for q in y], np.float32),
            "src": [s for s, _, _ in c[1]], "rank": [r for _, r, _ in c[1]], "xy": [BC.to_mi(q["pts"], g, act["cx"]).astype(np.float32) for *_, q in c[1]]}


def rows_for(a):
    arch, bid, step, day, hours, path = a
    st = PL.Store(arch); PL.OPT["src"] = "lab" if step == 0.02 else "all"
    if step == 0.04:
        st.lab = {k: v for k, v in st.lab.items() if "/goes/" not in k}
    g = PL.Grid(PL.BOXES[bid], step); z = BR.depth_grid(bid, g); H = BM.Hist(st, bid, g, z)
    out = [r for h in hours for L in LEADS if (r := case(st, H, bid, g, z, PL.P(h), L, step))]
    pickle.dump(out, open(path + ".tmp", "wb")); os.replace(path + ".tmp", path)
    return len(out)


def dated(D):
    for r in D:
        r["P"] = PL.P(r["t"]); r["T"] = r["P"] + dt.timedelta(hours=r["L"])
    D.sort(key=lambda r: (r["P"], r["b"], r["step"], r["L"]))
    return D


# A ridge fit only needs sums over the cases, kept per box, lead and day the real pass came in.
def moments(D):
    M = {}
    for d in D:
        o = np.isfinite(d["y"])
        if o.any():
            X = d["X"][o].astype(np.float64); y = np.minimum(d["y"][o], BM.TCAP).astype(np.float64); w = 1 / o.sum()
            k = (d["b"], d["L"], d["T"].toordinal()); m = (w * X.T @ X, w * X.T @ y, 1.0, float(o.sum()))
            M[k] = add([M[k], m]) if k in M else m
    return M


def add(ms, w=None):
    w = [1.0] * len(ms) if w is None else w
    return tuple(sum(q * m[i] for q, m in zip(w, ms)) for i in range(4))


def past(arch):
    """The past winters' sums (break_hist.py), or none when the features have changed since they were made."""
    p = os.path.join(arch, "hist", "moments.npz")
    if not os.path.exists(p):
        return {}
    f = np.load(p)
    if f["feats"].tolist() != BM.FEATS:
        print("past winters skipped: made for other features"); return {}
    if (float(f["tcap"]) if "tcap" in f.files else 10.0) != BM.TCAP:
        print("past winters skipped: made for another miss cap"); return {}
    n = len(BM.FEATS); iu = np.triu_indices(n); out = {}
    for (b, L, o), u, v, c in zip(f["key"], f["xx"], f["xy"], f["n"]):
        A = np.zeros((n, n)); A[iu] = u; out[(b, int(L), int(o))] = (A + np.triu(A, 1).T, v.astype(np.float64), float(c[0]), float(c[1]))
    return out


def build(arch, cache, procs):
    """Rows are kept per box, detail and day; only new days and the last two (still filling in) are worked out again."""
    src = "".join(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), f), encoding="utf-8").read() for f in ("break_model.py", "break_check.py", "proj_lab.py"))
    ver = hashlib.md5(src.encode()).hexdigest()[:8]
    d = os.path.join(cache, ver); os.makedirs(d, exist_ok=True)
    st = PL.Store(arch); jobs = []; now = dt.datetime.now(dt.timezone.utc); new = (now - dt.timedelta(days=2)).strftime("%Y-%m-%d")
    for bid in BM.BOX:
        zone = PL.BOXES[bid][4]
        for step, hs, ev in ((0.04, {k.split("/")[-1] for k in st.goes if k.startswith(f"{zone}/goes/")}, 2), (0.02, {k.split("/")[-1] for k in st.lab if k.startswith(f"{bid}/goes/")}, 1)):
            by = collections.defaultdict(list)
            for h in sorted(hs):
                if PL.P(h).hour % ev == 0:
                    by[h[:10]].append(h)
            for day, hh in by.items():
                p = os.path.join(d, f"{bid}_{int(step * 100)}_{day}.pkl")
                if day >= new or not os.path.exists(p):
                    jobs.append((arch, bid, step, day, hh, p))
    with Pool(procs) as pool:
        n = sum(pool.imap_unordered(rows_for, jobs))
    D = [r for p in glob.glob(os.path.join(d, "*.pkl")) for r in pickle.load(open(p, "rb"))]
    dated(D)
    print(f"rows: {len(jobs)} day files worked out ({n} cases), {len(D)} cases in all", flush=True)
    return D


def weight(day, now, season=SEASON, year=YEAR):
    """Both ordinals. A July pass says little about January; the same weeks a year ago say a lot."""
    ago = now - day; k = round(ago / 365.25)
    return year ** k * math.exp(-0.5 * ((ago - k * 365.25) / season) ** 2)


def solve(S, by, lam, lbox, boxes):
    """Ridge on the pooled sums, then each area shrunk toward it."""
    A, c, n, _ = add(list(S.values())); mu = A[0] / n; var = np.diag(A) / n - mu ** 2          # column 0 is the constant 1
    sd = np.sqrt(np.maximum(var, 0)) + 1e-6; mu[0], sd[0] = 0, 1
    T = np.diag(1 / sd); T[0, 1:] = -mu[1:] / sd[1:]                                             # Z = X T
    pen = np.full(len(mu), float(lam)); pen[0] = 1e-3
    b0 = np.linalg.solve(T.T @ A @ T + np.diag(pen), T.T @ c); per = {}
    for q in boxes:
        per[q] = np.linalg.solve(T.T @ S[q][0] @ T + lbox * np.eye(len(mu)), T.T @ S[q][1] + lbox * b0) if q in S and sum(m[3] for m, _ in by[q]) > 50 else b0
    return mu, sd, per


def fit(M, L, now, lam, lbox, season=SEASON, year=YEAR, **_):
    """Only sums from before day `now` (an ordinal)."""
    by = collections.defaultdict(list)
    for (b, l, o), m in M.items():
        if abs(l - L) <= 3 and o < now and (w := weight(o, now, season, year)) > 1e-3:
            by[b].append((m, w))
    S = {b: add([m for m, _ in v], [w for _, w in v]) for b, v in by.items()}
    if sum(len(v) for v in by.values()) == 0 or sum(m[2] for v in by.values() for m, _ in v) < 60:
        return None
    mu, sd, per = solve(S, by, lam, lbox, BM.BOX)
    if set(S) - set(BM.OLD) and set(S) & set(BM.OLD):
        # the first four areas keep their own pool: pooled with the new ones, 2024-26 walk-forward got worse at OBX, OC and
        # east Florida 12 h (Dec 25). Same fit as before, carried over to the shared mu/sd (exact: the model is linear).
        o = {b: v for b, v in S.items() if b in BM.OLD}
        if sum(m[2] for b in o for m, _ in by[b]) >= 60:
            mo, so, po = solve(o, by, lam, lbox, BM.OLD)
            for q, bo in po.items():
                bn = bo.copy(); bn[1:] = bo[1:] * sd[1:] / so[1:]
                bn[0] = bo[0] + float(bn[1:] @ (mu[1:] / sd[1:])) - float(bo[1:] @ (mo[1:] / so[1:])); per[q] = bn
    return {"mu": mu.round(6).tolist(), "sd": sd.round(6).tolist(), "b": {k: v.round(5).tolist() for k, v in per.items()}}


def walk(D, M, cfg, days):
    """Unseen-day cases at full detail: (box, lead, day, nm saved per line against held in place, share within 3 nm new / held, misses new / held)."""
    out = []
    for day in days:
        t0 = PL.P(day + "T00:00:00Z").toordinal()
        for L in (6, 12):
            te = [d for d in D if d["step"] == 0.02 and d["L"] == L and d["t"][:10] == day]
            m = fit(M, L, t0, **cfg) if te else None
            if not m:
                continue
            for d in te:
                h = BM.held(d["src"], d["rank"], d["xy"])
                if not h:
                    continue
                o = BM.choose(d["src"], d["rank"], d["xy"], BM.predict({"w": {str(L): m}}, d["b"], L, d["X"]), cfg["margin"])[:len(h)]
                a, b = d["y"][o], d["y"][h]; a, b = a[np.isfinite(a)], b[np.isfinite(b)]
                if len(a) and len(b):
                    out.append((d["b"], L, day, float(np.minimum(b, BM.CAP).mean() - np.minimum(a, BM.CAP).mean()), float((a <= 3).mean()), float((b <= 3).mean()), a.tolist(), b.tolist()))
    return out


def boot(q, rng):
    by = collections.defaultdict(list)
    for r in q:
        by[r[2]].append(r[3])
    v = list(by.values())
    return float(np.percentile([np.mean(np.concatenate([v[i] for i in rng.integers(0, len(v), len(v))])) for _ in range(500)], 10)), len(v)


def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--arch", required=True); ap.add_argument("--rows", required=True); ap.add_argument("--procs", type=int, default=os.cpu_count() or 2)
    a = ap.parse_args(); now = dt.datetime.now(dt.timezone.utc); rng = np.random.default_rng(0)
    path = os.path.join(a.arch, "sstproj", "breakmodel.json"); old = json.load(open(path)) if os.path.exists(path) else {}
    D = build(a.arch, a.rows, a.procs)
    days = sorted({d["t"][:10] for d in D if d["step"] == 0.02})[-EVAL_DAYS:]
    M = moments(D); M.update({k: v for k, v in past(a.arch).items() if k not in M})
    res = {n: walk(D, M, c, days) for n, c in SETS.items()}
    # each area and lead counts the same, however many clear passes it had
    avg = {n: float(np.mean([np.mean([r[3] for r in q if (r[0], r[1]) == k]) for k in {(r[0], r[1]) for r in q}])) for n, q in res.items() if q}
    if not avg:
        print("nothing to score yet"); return
    cur = old.get("name") if old.get("name") in avg else "base"
    top = max(avg, key=avg.get)
    name = top if avg[top] > avg[cur] + 0.15 else cur        # settings only change for a clear win; chasing the last few days made it worse
    g = {}
    for b in BM.BOX:
        for L in (6, 12):
            q = [r for r in res[name] if r[0] == b and r[1] == L]
            if not q:
                continue
            lo, nd = boot(q, rng); mean = float(np.mean([r[3] for r in q])); was = old.get("gate", {}).get(b, {}).get(str(L), {}).get("on")
            on = nd >= 4 and mean > 0.2 and lo > (0.15 if not was else -0.1)         # win over several days, not one lucky afternoon
            med = lambda i: round(float(np.median(np.concatenate([r[i] for r in q]))), 2)
            g.setdefault(b, {})[str(L)] = {"on": bool(on), "saves": round(mean, 2), "low": round(lo, 2), "days": nd, "n": len(q), "w3": round(float(np.mean([r[4] for r in q])), 3),
                                           "w3_held": round(float(np.mean([r[5] for r in q])), 3), "med": med(6), "med_held": med(7)}
            print(f"{b:5s} +{L:2d} h: {'NEW MODEL' if on else 'held'}  typical miss {med(7)} -> {med(6)} nm, within 3 nm {g[b][str(L)]['w3_held']:.0%} -> {g[b][str(L)]['w3']:.0%}, saves {mean:+.2f} (low {lo:+.2f}) over {nd} days, {len(q)} passes")
    w = {str(L): fit(M, L, now.toordinal() + 1, **SETS[name]) for L in LEADS}
    log = (old.get("log") or [])[-400:] + [{"at": now.isoformat()[:16], "set": name, "avg": {k: round(v, 3) for k, v in avg.items()}, "gate": {b: {L: [x["on"], x["saves"]] for L, x in v.items()} for b, v in g.items()}}]
    json.dump({"v": 1, "at": now.isoformat(), "name": name, "set": SETS[name], "feats": BM.FEATS, "w": {k: v for k, v in w.items() if v}, "gate": g, "cases": len(D), "from": D[0]["t"][:10], "log": log}, open(path, "w"), separators=(",", ":"))
    print("settings", name, avg)


if __name__ == "__main__":
    main()
