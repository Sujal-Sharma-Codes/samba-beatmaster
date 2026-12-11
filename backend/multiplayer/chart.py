"""
multiplayer/chart.py: the server's own copy of the chart generator.

The game's chart is built in the browser by planChart() in frontend/src/engine/game.ts. For an online
battle the SERVER must know the chart too, because it validates every reported note event against it
and computes the authoritative score. So planChart() and the small helpers it uses (frontend/src/engine/
analysis.ts) are ported here line for line, keeping every JavaScript detail that could change a result:
Math.round rounds halves up (Python's round() does not), mulberry32 works on signed 32-bit integers, sorts
are stable, and sums are taken in the same order.

It is not trusted on faith. backend/tests/test_mp_chart.py compares this port, note for note, with golden
files produced by the real TypeScript planChart (frontend/scripts/gen_chart_golden.ts) for several analyses,
difficulties, modes and seeds. If planChart ever changes, bump CHART_GENERATOR_VERSION here AND in
frontend/src/engine/battle.ts and regenerate the golden files; the server refuses a client whose version differs.
"""

import math
from typing import Any, Dict, List, Optional

CHART_GENERATOR_VERSION = "planchart-2"

START_AFTER = 1.5
SILENCE_FRACTION = 0.05
PULSE_MIN = 0.15
# ---- V7.1 intensity curve (see docs/V7.1-TECHNICAL-REPORT.md). Only + - * / sqrt, sort and comparisons are used,
# so the JavaScript and Python results agree to the last bit (no exp/log/pow, which may differ in the last digit). ----
CTRL_DT = 0.1                       # control rate of the curve: 10 values per second
BAND_KEYS = ("low_energy", "low_mid_energy", "high_mid_energy", "high_energy")
BAND_W = (0.15, 0.35, 0.35, 0.15)   # vocals and presence (250 Hz - 6 kHz) count most, the sub-bass the least
RMS_W, BAND_CAP = 0.6, 4.0          # loudness = 0.6 x RMS term + 0.4 x band term; one band may count at most 4x its song median
SMOOTH_WIN = 6                      # control steps either side of the moving average that removes beat-by-beat wobble (1.3 s)
TAU_ATTACK = 0.4                    # seconds: a rise in sustained loudness is followed quickly
TAU_RELEASE = 2.0                   # seconds: a fall is followed slowly ...
TAU_DROP = 0.6                      # ... unless it is a real drop, which is followed quickly
DROP_FULL = 0.6                     # a fall of this size (in loudness-ratio units) uses the fast release completely
SPREAD_FLOOR = 0.5                  # songs with less dynamic range than this stay in the middle (no tier flicker)
BURST_WIN = 20                      # control steps either side used as the local onset baseline (2 s)
BURST_START, BURST_SPAN, BURST_GAIN, TAU_BURST = 1.8, 1.5, 0.16, 1.2
TIER_UP = (0.28, 0.64, 0.82)        # intensity needed for Steady, Dense, Intense
MACRO_GAIN = 0.6                    # intensity = 0.5 + 0.6 x (loudness - median) / spread
TIER_DOWN_MARGIN = 0.06             # hysteresis: a tier is only left when intensity is 0.06 below the level that entered it
HOLD_UP, HOLD_DOWN, HOLD_DROP = 2, 4, 1   # beats a tier is held for: before a rise, before a fall, before a fall after a sudden drop
SUDDEN = 0.25                       # a change of this size within 1 s counts as sudden
SUBDIV_MIN_GAP = {"easy": 0.26, "normal": 0.20, "hard": 0.17}   # seconds: the closest an eighth-note may sit to another note
TIER_NAMES = ("Sparse", "Steady", "Dense", "Intense")

VARY = {"dropSparse": 0.08, "dropSteady": 0.12, "bonusSteady": 0.2, "relane": 0.35, "anchorEvery": 4, "minLaneGap": 0.12}

# timing windows (ms from the note) and points: the same as game.ts
WINDOWS_MS = {"anomaly": 4, "exceptional": 15, "perfect": 50, "great": 100}
GOOD_MS = {"easy": 180, "normal": 150, "hard": 120}
POINTS = {"ANOMALY": 180, "EXCEPTIONAL": 130, "PERFECT": 100, "GREAT": 70, "GOOD": 40}
GRADE_WEIGHT = {"ANOMALY": 1.0, "EXCEPTIONAL": 1.0, "PERFECT": 1.0, "GREAT": 0.7, "GOOD": 0.4, "MISS": 0.0}
DIFFICULTIES = ("easy", "normal", "hard")
MODES = ("half", "normal", "double")


def js_round(x: float) -> int:
    """JavaScript's Math.round: halves go up (Python's round() goes to even)."""
    return math.floor(x + 0.5)


def grade_for(abs_ms: float, difficulty: str) -> str:
    if abs_ms <= WINDOWS_MS["anomaly"]:
        return "ANOMALY"
    if abs_ms <= WINDOWS_MS["exceptional"]:
        return "EXCEPTIONAL"
    if abs_ms <= WINDOWS_MS["perfect"]:
        return "PERFECT"
    if abs_ms <= WINDOWS_MS["great"]:
        return "GREAT"
    if abs_ms <= GOOD_MS[difficulty]:
        return "GOOD"
    return "MISS"


def letter_grade(acc: float) -> str:
    return "S" if acc >= 95 else "A" if acc >= 88 else "B" if acc >= 75 else "C" if acc >= 60 else "D"


# ---- mulberry32: the same seeded generator as game.ts, on signed 32-bit integers ----
def _i32(x: int) -> int:
    x &= 0xFFFFFFFF
    return x - 0x100000000 if x & 0x80000000 else x


def _imul(a: int, b: int) -> int:
    return _i32((a & 0xFFFFFFFF) * (b & 0xFFFFFFFF))


def mulberry32(seed: int):
    state = [_i32(seed)]

    def rng() -> float:
        a = _i32(state[0] + 0x6D2B79F5)
        state[0] = a
        t = _imul(a ^ ((a & 0xFFFFFFFF) >> 15), 1 | a)
        t = _i32(t + _imul(t ^ ((t & 0xFFFFFFFF) >> 7), 61 | t)) ^ t
        t = _i32(t)
        return (((t ^ ((t & 0xFFFFFFFF) >> 14)) & 0xFFFFFFFF)) / 4294967296

    return rng


# ---- helpers from analysis.ts ----
def percentile(vals: List[float], p: float) -> float:
    if not vals:
        return 1
    s = sorted(vals)
    v = s[min(len(s) - 1, math.floor((p / 100) * len(s)))]
    return v if v else 1  # JS: `|| 1`


def row_index(tl: List[Dict[str, Any]], t: float) -> int:
    if len(tl) < 2:
        return 0
    t0 = tl[0]["timestamp"]
    hop = (tl[-1]["timestamp"] - t0) / (len(tl) - 1)
    if hop == 0:
        return 0
    return min(len(tl) - 1, max(0, js_round((t - t0) / hop)))


def onset_at(tl: List[Dict[str, Any]], t: float) -> float:
    i = row_index(tl, t)
    m = 0.0
    for k in range(max(0, i - 2), min(len(tl) - 1, i + 2) + 1):
        m = max(m, tl[k]["onset_strength"])
    return m


def uses_onset_grid(a: Dict[str, Any]) -> bool:
    tempo = a["tempo"]
    ps = tempo.get("pulse_strength")
    return (not tempo.get("reliable")) or len(a["beats"]) < 8 or (ps is not None and ps < PULSE_MIN)


def onset_grid(a: Dict[str, Any]) -> List[float]:
    tl = a["timeline"]
    ranked = sorted(({"t": t, "s": onset_at(tl, t)} for t in a["onsets"]["times"]), key=lambda r: -r["s"])
    floor = ranked[math.floor(len(ranked) * 0.5)]["s"] if ranked else 0
    kept: List[float] = []
    for r in ranked:
        if r["s"] < floor:
            break
        if all(abs(k - r["t"]) >= 0.3 for k in kept):
            kept.append(r["t"])
    kept.sort()
    return kept


def chart_beats(a: Dict[str, Any], mode: str) -> List[float]:
    if uses_onset_grid(a):
        return onset_grid(a)
    b = a["beats"]
    if mode == "normal" or len(b) < 3:
        return b
    if mode == "double":
        out: List[float] = []
        for i in range(len(b)):
            out.append(b[i])
            if i < len(b) - 1:
                out.append((b[i] + b[i + 1]) / 2)
        return out
    even = odd = 0.0
    for i, t in enumerate(b):
        s = onset_at(a["timeline"], t)
        if i % 2 == 0:
            even += s
        else:
            odd += s
    keep = 0 if even >= odd else 1
    return [t for i, t in enumerate(b) if i % 2 == keep]


def _clamp01(x: float) -> float:
    return 0.0 if x < 0 else 1.0 if x > 1 else x


def intensity_curve(a: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """
    The continuous intensity of the song, 0..1, at 10 values per second (None if there is no usable timeline).

    macro  SUSTAINED loudness: RMS plus band-weighted spectral loudness, relative to the song's own median, followed with a
           fast attack and a slow (but, for real drops, fast) release. A held vocal climax has no sharp onsets and still
           raises it; it never looks at the song position, only at the music.
    burst  MICRO activity: onset peaks far above their local (4 s) average. It adds a small boost that decays within a
           couple of seconds, so a drum fill lifts the density for a moment and leaves nothing behind.
    """
    tl = a["timeline"]
    n = len(tl)
    if n < 20:
        return None
    t0 = tl[0]["timestamp"]
    hop = (tl[n - 1]["timestamp"] - t0) / (n - 1)
    if not hop > 0:
        return None
    m = max(1, js_round(CTRL_DT / hop))
    dt = m * hop
    k_n = -(-n // m)
    ref_e = percentile([r["energy"] for r in tl], 50)
    ref_b = [percentile([r.get(key, 0.0) for r in tl], 50) for key in BAND_KEYS]
    loud: List[float] = []
    onm: List[float] = []
    for k in range(k_n):
        lo, hi = k * m, min(n, (k + 1) * m)
        e = 0.0
        b = [0.0, 0.0, 0.0, 0.0]
        om = 0.0
        for j in range(lo, hi):
            r = tl[j]
            e += r["energy"]
            for q in range(4):
                b[q] += r.get(BAND_KEYS[q], 0.0)
            if r["onset_strength"] > om:
                om = r["onset_strength"]
        c = hi - lo
        bl = 0.0
        for q in range(4):
            rb = (b[q] / c) / ref_b[q]
            bl += BAND_W[q] * math.sqrt(min(BAND_CAP, max(0.0, rb)))
        loud.append(RMS_W * math.sqrt(max(0.0, (e / c) / ref_e)) + (1.0 - RMS_W) * bl)
        onm.append(om)

    pl = [0.0]
    for v in loud:
        pl.append(pl[-1] + v)
    loud = [(pl[min(k_n, k + SMOOTH_WIN + 1)] - pl[max(0, k - SMOOTH_WIN)]) / (min(k_n, k + SMOOTH_WIN + 1) - max(0, k - SMOOTH_WIN)) for k in range(k_n)]
    a_up, a_slow, a_fast = dt / (TAU_ATTACK + dt), dt / (TAU_RELEASE + dt), dt / (TAU_DROP + dt)
    y = [loud[0]]
    for k in range(1, k_n):
        prev, x = y[k - 1], loud[k]
        if x > prev:
            al = a_up
        else:
            f = (prev - x) / DROP_FULL
            al = a_slow + (a_fast - a_slow) * (1.0 if f > 1 else f)
        y.append(prev + al * (x - prev))
    srt = sorted(y)
    pick = lambda p: srt[min(len(srt) - 1, math.floor(p * len(srt)))]
    med, spread = pick(0.5), pick(0.9) - pick(0.1)
    eff = spread if spread > SPREAD_FLOOR else SPREAD_FLOOR
    macro = [_clamp01(0.5 + MACRO_GAIN * (v - med) / eff) for v in y]

    # micro: onset peaks relative to the local average, as a decaying boost
    pre = [0.0]
    for v in onm:
        pre.append(pre[-1] + v)
    decay = 1.0 / (1.0 + dt / TAU_BURST)
    bo = 0.0
    out: List[float] = []
    for k in range(k_n):
        lo, hi = max(0, k - BURST_WIN), min(k_n, k + BURST_WIN + 1)
        base = (pre[hi] - pre[lo]) / (hi - lo)
        burst = _clamp01((onm[k] / (base + 1e-9) - BURST_START) / BURST_SPAN)
        bo = burst if burst > bo * decay else bo * decay
        out.append(_clamp01(macro[k] + BURST_GAIN * bo))
    return {"t0": t0, "dt": dt, "macro": macro, "i": out}


def curve_at(c: Dict[str, Any], t: float) -> float:
    pos = (t - c["t0"]) / c["dt"] - 0.5
    arr = c["i"]
    if pos <= 0:
        return arr[0]
    k0 = math.floor(pos)
    if k0 >= len(arr) - 1:
        return arr[len(arr) - 1]
    f = pos - k0
    return arr[k0] * (1 - f) + arr[k0 + 1] * f


def intensity_at(a: Dict[str, Any], t: float) -> Optional[str]:
    for s in a["intensity"]["segments"]:
        if s["start"] <= t < s["end"]:
            return s["label"]
    return None


def plan_chart(a: Dict[str, Any], difficulty: str, mode: str, seed: Optional[int] = None) -> List[Dict[str, Any]]:
    """The notes of planChart(a, difficulty, mode, seed): [{id, time, lane, kind, tier}, ...]."""
    tl = a["timeline"]
    beats = chart_beats(a, mode)
    loud = percentile([r["energy"] for r in tl], 95)
    quiet = loud * SILENCE_FRACTION

    def energy_at(t: float) -> float:
        i = row_index(tl, t)
        s = 0.0
        n = 0
        for k in range(max(0, i - 5), min(len(tl) - 1, i + 5) + 1):
            s += tl[k]["energy"]
            n += 1
        return s / n if n else 0

    def is_silent(t: float) -> bool:
        return len(tl) > 0 and energy_at(t) < quiet

    shift = -1 if difficulty == "easy" else 1 if difficulty == "hard" else 0
    curve = intensity_curve(a)

    # 1) tier per beat from the intensity curve: a fast rise, a slower fall, hysteresis, and a hold so the density cannot flicker
    tiers: List[int] = []
    if curve is None:
        tiers = [min(3, max(0, 1 + shift))] * len(beats)
    else:
        cur = -1
        since = 99
        for t in beats:
            v = curve_at(curve, t)
            before = curve_at(curve, t - 1.0)
            raw = sum(1 for u in TIER_UP if v >= u)
            if cur < 0:
                cur = raw
            elif raw > cur:
                if since >= HOLD_UP:
                    cur = raw if v - before >= SUDDEN else cur + 1
                    since = 0
            else:
                keep = sum(1 for u in TIER_UP if v >= u - TIER_DOWN_MARGIN)
                if keep < cur and since >= (HOLD_DROP if before - v >= SUDDEN else HOLD_DOWN):
                    cur -= 1
                    since = 0
            since += 1
            tiers.append(min(3, max(0, cur + shift)))

    # 2) pick notes
    picks: List[Dict[str, Any]] = []
    for i, t in enumerate(beats):
        if t < START_AFTER:
            continue
        if is_silent(t):
            continue
        if tiers[i] == 0 and i % 2 != 0:
            continue
        picks.append({"time": t, "kind": "beat", "tier": tiers[i]})

    # 3) strong onsets in Dense passages
    beat_set = [t for t in beats if t >= START_AFTER]

    def tier_at(t: float) -> int:
        lo, hi = 0, len(beats) - 1
        while lo < hi:
            m = (lo + hi + 1) >> 1
            if beats[m] <= t:
                lo = m
            else:
                hi = m - 1
        return tiers[lo] if 0 <= lo < len(tiers) else 1

    onset_gap = SUBDIV_MIN_GAP[difficulty]      # V7.1: the closest any extra note may sit to another one, per difficulty
    last = -1.0
    for t in a["onsets"]["times"]:
        if t < START_AFTER or tier_at(t) < 2 or is_silent(t):
            continue
        if t - last < onset_gap:
            continue
        if any(abs(b - t) < onset_gap for b in beat_set):
            continue
        picks.append({"time": t, "kind": "onset", "tier": 2})
        last = t

    # 3a) Intense passages: the off-beat eighth note after every second beat (the "&" of 2 and 4), on the beat grid and only
    #     when it keeps the difficulty's minimum spacing to every other note. A held vocal climax has few onsets of its own.
    if not uses_onset_grid(a):
        gap_min = SUBDIV_MIN_GAP[difficulty]
        for i in range(len(beats) - 1):
            if tiers[i] < 3 or i % 2 != 1 or beats[i] < START_AFTER:
                continue
            mid = (beats[i] + beats[i + 1]) / 2
            if (beats[i + 1] - beats[i]) / 2 < gap_min or is_silent(mid):
                continue
            if any(abs(p["time"] - mid) < gap_min for p in picks):
                continue
            picks.append({"time": mid, "kind": "onset", "tier": 3})
    picks.sort(key=lambda p: p["time"])

    # 3b) seeded variety
    rng = None if seed is None else mulberry32(seed)
    work = picks
    if rng is not None:
        beat_idx = 0
        kept = []
        for p in picks:
            if p["kind"] != "beat":
                kept.append(p)
                continue
            anchor = beat_idx % VARY["anchorEvery"] == 0
            beat_idx += 1
            if anchor or p["tier"] >= 2:
                kept.append(p)
                continue
            if rng() >= (VARY["dropSparse"] if p["tier"] == 0 else VARY["dropSteady"]):
                kept.append(p)
        work = kept
        strengths = [onset_at(tl, t) for t in a["onsets"]["times"]]
        med = percentile(strengths, 50)
        last_bonus = -1.0
        for i, t in enumerate(a["onsets"]["times"]):
            if t < START_AFTER or strengths[i] < med or tier_at(t) != 1 or is_silent(t):
                continue
            if t - last_bonus < 0.3 or any(abs(w["time"] - t) < onset_gap for w in work):
                continue
            if rng() < VARY["bonusSteady"]:
                work.append({"time": t, "kind": "onset", "tier": 1})
                last_bonus = t
        work.sort(key=lambda p: p["time"])

    # 4) lanes
    centroids: List[float] = []
    for p in work:
        i = row_index(tl, p["time"])
        s = 0.0
        n = 0
        for k in range(max(0, i - 2), min(len(tl) - 1, i + 2) + 1):
            s += tl[k]["spectral_centroid"]
            n += 1
        centroids.append(s / n if n else 0)
    srt = sorted(centroids)

    def q(p: float) -> float:
        if not srt:
            return 0
        return srt[min(len(srt) - 1, math.floor(p * len(srt)))]

    q1, q2, q3 = q(0.25), q(0.5), q(0.75)

    def lane_of(c: float) -> int:
        return 0 if c < q1 else 1 if c < q2 else 2 if c < q3 else 3

    last_in_lane = [-9.0, -9.0, -9.0, -9.0]
    notes: List[Dict[str, Any]] = []
    for i, p in enumerate(work):
        lane = lane_of(centroids[i])
        if rng is None:
            if p["time"] - last_in_lane[lane] < 0.12:
                lane = (lane + 1) % 4
        else:
            if rng() < VARY["relane"]:
                others = [l for l in (0, 1, 2, 3) if l != lane]
                lane = others[math.floor(rng() * 3)]
            prev = notes[i - 1] if i - 1 >= 0 else None
            prev2 = notes[i - 2] if i - 2 >= 0 else None

            def ok(l: int, prev=prev, prev2=prev2, p=p) -> bool:
                return (
                    p["time"] - last_in_lane[l] >= VARY["minLaneGap"]
                    and not (prev and prev2 and prev["lane"] == l and prev2["lane"] == l)
                    and not (prev and p["time"] - prev["time"] < 0.25 and abs(prev["lane"] - l) == 3)
                )

            if not ok(lane):
                order = [lane + d for d in (0, 1, -1, 2, -2, 3, -3)]
                order = [l for l in order if 0 <= l <= 3]
                found = next((l for l in order if ok(l)), None)
                lane = found if found is not None else lane
        last_in_lane[lane] = p["time"]
        notes.append({"id": i, "time": p["time"], "lane": lane, "kind": p["kind"], "tier": p["tier"]})
    return notes


# ---- the checksum both sides compute ----
def _fnv1a32(s: str, basis: int) -> int:
    h = basis
    for ch in s.encode("ascii"):
        h ^= ch
        h = (h * 0x01000193) & 0xFFFFFFFF
    return h


def chart_checksum(notes: List[Dict[str, Any]], difficulty: str, mode: str, seed: Optional[int]) -> str:
    """16 hex characters over the exact chart: generator version, settings and every note (time rounded to the
    millisecond, lane, kind, tier). Same function in frontend/src/engine/battle.ts. Detects divergence; it is
    an integrity check, not a security feature."""
    parts = [f"{CHART_GENERATOR_VERSION}|{difficulty}|{mode}|{'null' if seed is None else seed}|{len(notes)}"]
    for n in notes:
        parts.append(f"{js_round(n['time'] * 1000)}:{n['lane']}:{n['kind'][0]}:{n.get('tier', 0)}")
    s = ",".join(parts)
    return f"{_fnv1a32(s, 0x811C9DC5):08x}{_fnv1a32(s, 0x1B873593):08x}"


def clip_chart(notes: List[Dict[str, Any]], start: float, end: float) -> List[Dict[str, Any]]:
    """The notes of one part of the song, rebased so the part starts at 0 s. Mirrors planHighlightChart() in
    frontend/src/engine/highlight.ts: the chart is planned on the WHOLE song, then the notes inside
    [start + START_AFTER, end - 0.25) are kept, renumbered from 0 and shifted by -start."""
    keep = [n for n in notes if n["time"] >= start + START_AFTER and n["time"] < end - 0.25]
    return [{**n, "id": i, "time": n["time"] - start} for i, n in enumerate(keep)]
