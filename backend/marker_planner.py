"""Creates a marker plan automatically, the way our marker makers do it (see knowledge/marker-making-process.md),
but trying many choices and keeping the plan with the fewest markers.

The rules, for each new marker:
1. Focus on the first fabric-color (in the user's order) that still has pieces left to cut.
2. Choose plies for it. The ratio of each size is then floor(left / plies): the marker takes everything
   those plies can cut. PCS (the sum of the ratio) must fit the table: PCS <= max_pcs.
3. The same marker is used for every other fabric-color where none of the marker's sizes has 0 left, with the
   largest plies that cut no more than is left: min over the marker's sizes of floor(left / ratio).
4. Repeat until nothing is left. Nothing is ever cut beyond the order (no over-cut).

A marker maker chooses the plies in step 2 by judgement. Here the computer tries the sensible values (those
that bring a size to exactly 0, as 70 does for 140 left), builds the whole plan, goes back, tries other
values, and keeps the best plan found: the fewest markers, then the fewest lays.

There are three methods (the user chooses one):
  "order"    rule 1 as written, with the fabric-colors in the user's order.
  "compare"  "order" once for every order of the fabric-colors; the best plan is kept.
  "marker"   at every marker, any fabric-color with pieces left may be the one in focus. It starts from the
             result of "compare", so it is never worse.

With `split` (the shell), the plan of the method is then improved if possible: the search runs again, and a marker
may also take only part of what its plies can cut, when all of it does not fit the table (15 PCS at 30 plies become
8 + 7). A plan replaces the first one only if it has fewer markers, or as many and fewer lays, or as many of both
and fewer plies.

Last, except with "order" for several fabric-colors, a second method looks for a plan with FULL markers (see
"full markers" below). The rules above choose the ratio from one fabric-color and can end in markers of 1 or 2 pieces
laid hundreds of times. It replaces the plan when it has fewer plies; every marker it needs on top of the first plan
must save another tenth of the plies.
"""
import functools
import itertools
import math
import random
import time

DEFAULT_TIME = 10.0   # seconds of searching
METHODS = ("order", "compare", "marker")
MAX_ORDERS = 120      # "compare": every order of up to 5 fabric-colors
FILL_TIME = 8.0       # seconds for the full markers method
EXTRA_MARKER = 0.1    # full markers: what one more marker must save, as a part of its plies


def ratio_for(left, plies):
    return tuple(q // plies for q in left)


def shared_plies(left, ratio):
    """The most plies of a fabric-color this ratio can cut without cutting more than is left (0 = not used)."""
    return min(q // r for q, r in zip(left, ratio) if r)


def choices(left, max_pcs):
    """The markers worth trying for the fabric-color in focus: (plies, ratio), at most one per ratio.

    Plies that bring some size to exactly 0 (left / k for k = 1 .. max_pcs). For each ratio only the largest
    plies is kept: it cuts the most with the same marker, and it gives the same ratio."""
    found = {}
    for q in set(left):
        for k in range(1, max_pcs + 1):
            if q and q % k == 0:
                ratio = ratio_for(left, q // k)
                if 1 <= sum(ratio) <= max_pcs and ratio not in found:
                    found[ratio] = shared_plies(left, ratio)
    if not found and any(left):
        # Every ratio has more PCS than the table allows (more sizes share the largest quantity than fit in a
        # marker). Take as many PCS as fit, sizes with the most left first; the other sizes get the next markers.
        by_left = sorted(range(len(left)), key=lambda s: -left[s])
        for plies in {q // k for q in left for k in range(1, max_pcs + 1) if q and q % k == 0}:
            ratio, room = [0] * len(left), max_pcs
            for s in by_left:
                ratio[s] = min(left[s] // plies, room)
                room -= ratio[s]
            ratio = tuple(ratio)
            if ratio not in found:
                found[ratio] = shared_plies(left, ratio)
    return [(plies, ratio) for ratio, plies in found.items()]


def split_choices(left, max_pcs):
    """Markers that take part of a ratio too big for the table: (plies, ratio). The next marker can take the rest.

    Two ways to choose the part: one PCS of each size in turn, from the largest size down (as the marker makers
    do), and the sizes with the most left first."""
    found = {}
    for plies in sorted({q // k for q in left for k in range(1, max_pcs + 1) if q and q % k == 0}, reverse=True):
        full = ratio_for(left, plies)
        if sum(full) <= max_pcs:
            continue
        in_turn, room = [0] * len(left), max_pcs
        while room:
            for s in reversed(range(len(left))):
                if room and in_turn[s] < full[s]:
                    in_turn[s] += 1
                    room -= 1
        most_left, room = [0] * len(left), max_pcs
        for s in sorted(range(len(left)), key=lambda s: -left[s]):
            most_left[s] = min(full[s], room)
            room -= most_left[s]
        for ratio in (tuple(in_turn), tuple(most_left)):
            if ratio not in found:
                found[ratio] = shared_plies(left, ratio)
    return [(plies, ratio) for ratio, plies in found.items()]


def apply(state, focus, plies, ratio):
    """Cuts one marker: the plies of every fabric-color and what is left after it."""
    used, after = [], []
    for c, left in enumerate(state):
        p = plies if c == focus else shared_plies(left, ratio)
        used.append(p)
        after.append(tuple(q - p * r for q, r in zip(left, ratio)) if p else left)
    return tuple(used), tuple(after)


def search_plan(start, max_pcs, time_limit, any_color=False, known=None):
    """Tries marker plans from `start` and returns (plan, (markers, lays), stats) of the best one found.

    any_color: any fabric-color with pieces left may be in focus, not only the first one.
    known: (markers, lays, plan) of a plan already found; only a better one replaces it."""
    deadline = time.monotonic() + time_limit
    best = {"plan": None, "score": (float("inf"), float("inf"))}
    if known:
        best = {"plan": known[2], "score": (known[0], known[1])}
    seen = {}        # state -> the best (markers, lays) it was reached with
    stats = {"plans": 0, "timed_out": False}

    def search(state, plan, lays):
        waiting = [c for c, left in enumerate(state) if any(left)]
        if not waiting:
            stats["plans"] += 1
            score = (len(plan), lays)
            if score < best["score"]:
                best["plan"], best["score"] = list(plan), score
            return
        # Branch and bound: at least one more marker (and lay) is needed, so stop when that cannot be better.
        markers, fewest_lays = best["score"]
        reached = (len(plan), lays)
        if any_color:
            if len(plan) + 1 > markers or (len(plan) + 1 == markers and lays + 1 >= fewest_lays):
                return
            if state in seen and seen[state] <= reached:
                return
        else:
            if len(plan) + 1 >= markers:
                return
            if state in seen and seen[state][0] <= len(plan):
                return
        seen[state] = reached
        if time.monotonic() > deadline:
            stats["timed_out"] = True
            return
        options = []
        for focus in (waiting if any_color else waiting[:1]):
            for plies, ratio in choices(state[focus], max_pcs):
                used, after = apply(state, focus, plies, ratio)
                cut = sum(p * sum(ratio) for p in used)
                done = sum(1 for left in after for q in left if q == 0)
                options.append((done, cut, ratio, used, after, focus))
        # Try first the markers that finish the most sizes, then cut the most pieces.
        options.sort(key=lambda o: (o[0], o[1]), reverse=True)
        tried = set()
        for done, cut, ratio, used, after, focus in options:
            if any_color:
                if after in tried:   # two colors in focus can give the same marker
                    continue
                tried.add(after)
            plan.append({"ratio": list(ratio), "plies": list(used), "focus": focus})
            search(after, plan, lays + sum(1 for p in used if p))
            plan.pop()
            if stats["timed_out"]:
                return

    search(start, [], 0)
    return best["plan"], best["score"], stats


def score_of(markers):
    """(markers, lays, plies): smaller is better."""
    return (len(markers), sum(1 for m in markers for p in m["plies"] if p), sum(sum(m["plies"]) for m in markers))


def improve_plan(start, max_pcs, time_limit, known, any_color=False):
    """The best plan found that beats `known` when markers may be split, or `known` itself."""
    deadline = time.monotonic() + time_limit
    best = {"plan": known, "score": score_of(known)}
    seen = {}
    timed_out = False

    def search(state, plan, reached):
        nonlocal timed_out
        waiting = [c for c, left in enumerate(state) if any(left)]
        if not waiting:
            if reached < best["score"]:
                best["plan"], best["score"] = list(plan), reached
            return
        # At least one more marker, lay and ply is needed. Stop when even that is not better.
        if tuple(n + 1 for n in reached) >= best["score"]:
            return
        if state in seen and seen[state] <= reached:
            return
        seen[state] = reached
        if time.monotonic() > deadline:
            timed_out = True
            return
        options = []
        for focus in (waiting if any_color else waiting[:1]):
            whole = choices(state[focus], max_pcs)
            ratios = {ratio for _, ratio in whole}
            parts = [c for c in split_choices(state[focus], max_pcs) if c[1] not in ratios]
            for split, group in ((False, whole), (True, parts)):
                for plies, ratio in group:
                    used, after = apply(state, focus, plies, ratio)
                    cut = sum(p * sum(ratio) for p in used)
                    done = sum(1 for left in after for q in left if q == 0)
                    options.append((done, cut, ratio, used, after, focus, split))
        options.sort(key=lambda o: (o[0], o[1]), reverse=True)
        for done, cut, ratio, used, after, focus, split in options:
            marker = {"ratio": list(ratio), "plies": list(used), "focus": focus}
            if split:
                marker["split"] = True
            plan.append(marker)
            search(after, plan, (reached[0] + 1, reached[1] + sum(1 for p in used if p), reached[2] + sum(used)))
            plan.pop()
            if timed_out:
                return

    search(start, [], (0, 0, 0))
    return best["plan"]


def compare_orders(start, max_pcs, time_limit):
    """One plan for every order of the fabric-colors; the best is kept, with its plies in the user's color order.
    With too many colors for that, the user's order, biggest first and smallest first are tried first."""
    n = len(start)
    by_size = sorted(range(n), key=lambda c: -sum(start[c]))
    orders = list(dict.fromkeys([tuple(range(n)), tuple(by_size), tuple(reversed(by_size)),
                                 *itertools.islice(itertools.permutations(range(n)), MAX_ORDERS)]))[:MAX_ORDERS]
    deadline = time.monotonic() + time_limit
    best, tried, complete, plans = None, 0, True, 0
    for i, order in enumerate(orders):
        left_time = deadline - time.monotonic()
        if best and left_time <= 0:
            break
        plan, score, stats = search_plan(tuple(start[c] for c in order), max_pcs,
                                         max(0.3, left_time / (len(orders) - i)))
        tried += 1
        plans += stats["plans"]
        complete = complete and not stats["timed_out"]
        if plan is None or (best and score >= best[0]):
            continue
        markers = []
        for m in plan:
            plies = [0] * n
            for place, c in enumerate(order):
                plies[c] = m["plies"][place]
            markers.append({"ratio": m["ratio"], "plies": plies, "focus": order[m["focus"]]})
        best = (score, markers, list(order))
    score, markers, order = best or ((0, 0), [], list(range(n)))
    total = math.factorial(n)
    return markers, score, {"order": order, "orders_tried": tried, "orders_total": total,
                            "plans_tried": plans, "searched_all": complete and tried == total}


# ---------------------------------------------------------------- full markers
# The ratio is built one piece at a time until the marker is full, choosing sizes that several fabric-colors still
# need, so that each of them gets many plies out of it. Many such plans are tried: some markers of the best plan are
# taken out and made again, and the change is kept when the plan is no worse.

def fill_marker(left, max_pcs, rng):
    """One marker, filled size by size: (ratio, plies of every fabric-color)."""
    focus = rng.choice([c for c, row in enumerate(left) if any(row)])
    row, others = left[focus], [left[c] for c in range(len(left)) if c != focus]
    levels = sorted({q // k for q in row for k in range(1, max_pcs + 1) if q >= k}, reverse=True)
    full = [p for p in levels if sum(q // p for q in row) >= max_pcs]   # plies that still fill the marker
    level = full[min(len(full) - 1, int(rng.random() ** 2 * 6))] if full else 1
    ratio, reach, lean = [0] * len(row), [10 ** 9] * len(others), rng.random() * 10
    for _ in range(max_pcs):
        best = None
        for s, q in enumerate(row):
            r = ratio[s] + 1
            if r * level > q:
                continue
            # the plies the other colors could still cut with this size added
            gain = sum(min(most, other[s] // r, level * 3) for most, other in zip(reach, others))
            key = (gain + lean * q / r / level + rng.random() * 3, q / r)
            if best is None or key > best[0]:
                best = (key, s)
        if best is None:
            break
        s = best[1]
        ratio[s] += 1
        for i, other in enumerate(others):
            v = other[s] // ratio[s]
            # now and then a color is left out of this marker, so that the others can have the size
            if v < reach[i] and (v > 0 or rng.random() < 0.3):
                reach[i] = v
    return tuple(ratio), tuple(shared_plies(row, ratio) for row in left)


def fill_all(left, max_pcs, rng, tries):
    """Full markers until nothing is left: [(ratio, plies), ...]."""
    plan = []
    while any(map(any, left)):
        best = None
        for _ in range(tries):
            ratio, plies = fill_marker(left, max_pcs, rng)
            pcs = sum(ratio)
            # the pieces it cuts, less a charge for the room left empty in it
            value = sum(plies) * (pcs - 1.5 * (max_pcs - pcs)) * (1 + 0.3 * rng.random())
            if best is None or value > best[0]:
                best = (value, ratio, plies)
        plan.append(best[1:])
        left = after_markers(left, plan[-1:])
    return plan


def after_markers(left, plan):
    """What is left to cut after these markers."""
    for ratio, plies in plan:
        left = [[q - p * r for q, r in zip(row, ratio)] for row, p in zip(left, plies)]
    return left


def worth(plies, markers, usual):
    """The plies of a plan, counted higher for every marker more than `usual` (None: no charge). Smaller is better."""
    return plies * (1 + EXTRA_MARKER * max(0, markers - usual)) if usual else plies


def full_markers(start, max_pcs, usual, time_limit):
    """A plan with full markers and as few plies as found. `usual` is the number of markers of the first plan."""
    # Quantities often come in packs (all multiples of 7): planned in packs, the plies are turned back at the end.
    pack = functools.reduce(math.gcd, (q for row in start for q in row), 0)
    if not pack:
        return []
    units = [[q // pack for q in row] for row in start]
    rng = random.Random(1)
    began = improved = time.monotonic()

    def cost(plan):
        return worth(sum(sum(plies) for _, plies in plan), len(plan), usual) + 2 * len(plan)

    best = fill_all(units, max_pcs, rng, 20)
    while time.monotonic() - began < time_limit * 0.3:
        plan = fill_all(units, max_pcs, rng, rng.choice((10, 30, 60)))
        if cost(plan) < cost(best):
            best, improved = plan, time.monotonic()
    current = best
    while time.monotonic() - began < time_limit and time.monotonic() - improved < time_limit / 2:
        # Take out a few markers, the weak ones more often than the big ones, and make them again.
        out = min(len(current), rng.randint(2, 10))
        weight = rng.choice((0, 0.5, 1))
        order = sorted(range(len(current)),
                       key=lambda i: rng.random() * (1 + sum(current[i][1]) * sum(current[i][0])) ** weight)
        kept = [current[i] for i in order[out:]]
        plan = kept + fill_all(after_markers(units, kept), max_pcs, rng, rng.choice((5, 15, 40)))
        if cost(plan) <= cost(current):
            current = plan
            if cost(plan) < cost(best):
                best, improved = plan, time.monotonic()
    return [{"ratio": list(ratio), "plies": [p * pack for p in plies], "focus": plies.index(max(plies))}
            for ratio, plies in best]


def plan_markers(orders, max_pcs, time_limit=DEFAULT_TIME, method="order", split=False):
    """orders: one list of quantities per fabric-color (same size order for all), in the user's order.
    Returns (markers, finished, info). Each marker is {"ratio": [...], "plies": [...], "focus": color}."""
    if method not in METHODS:
        raise ValueError("Unknown planning method.")
    if max_pcs < 1:
        raise ValueError("The table is too short for even one piece.")
    start = tuple(tuple(int(q) for q in row) for row in orders)
    if any(q < 0 for row in start for q in row):
        raise ValueError("Quantities cannot be negative.")
    if method == "order":
        plan, score, stats = search_plan(start, max_pcs, time_limit)
        markers = plan or []
        info = {"plans_tried": stats["plans"], "searched_all": not stats["timed_out"]}
    else:
        markers, score, info = compare_orders(start, max_pcs, time_limit)
    if method == "marker":
        known = (score[0], score[1], markers) if markers else None
        plan, score, stats = search_plan(start, max_pcs, time_limit, any_color=True, known=known)
        markers = plan or []
        info.update(plans_tried=info["plans_tried"] + stats["plans"], searched_all=not stats["timed_out"])
    left = [list(row) for row in start]
    for m in markers:
        for c, p in enumerate(m["plies"]):
            for s, r in enumerate(m["ratio"]):
                left[c][s] -= p * r
    finished = all(q == 0 for row in left for q in row)
    info["lays"] = score[1] if markers else 0
    if split and markers and finished:
        # "compare" keeps one color in focus after the other, in the order it chose. So does its improvement.
        order = info["order"] if method == "compare" else list(range(len(start)))
        known = [{"ratio": m["ratio"], "plies": [m["plies"][c] for c in order], "focus": order.index(m["focus"])}
                 for m in markers]
        better = improve_plan(tuple(start[c] for c in order), max_pcs, time_limit / 2, known, any_color=method == "marker")
        if better is not known:
            markers = []
            for m in better:
                plies = [0] * len(order)
                for place, c in enumerate(order):
                    plies[c] = m["plies"][place]
                markers.append({**m, "plies": plies, "focus": order[m["focus"]]})
            info["lays"] = score_of(markers)[1]
    if method != "order" or len(start) == 1:
        other = full_markers(start, max_pcs, len(markers) if finished else None, min(FILL_TIME, time_limit * 0.8))
        if other and (not finished or (worth(score_of(other)[2], len(other), len(markers)), len(other))
                      < (score_of(markers)[2], len(markers))):   # score_of: (markers, lays, plies)
            markers, finished = other, True
            info.update(lays=score_of(other)[1], searched_all=False)
    return markers, finished, info
