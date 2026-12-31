"""The Auto plan, checked against the rules and examples in knowledge/marker-plan.md and marker-making-process.md."""
import random
import unittest

import support  # noqa: F401  (puts the backend folder on the path)
from marker_planner import plan_markers

# The plan made by hand in knowledge/marker-making-process.md: ratio of each size, then the plies of
# 1812-5300, 1811-3300 and 1812-5500. What it cuts is the order.
SIZES = (44, 46, 48, 50, 52, 54, 56, 58, 60, 62, 64)
BY_HAND = [
    ({48: 2, 50: 2, 52: 1, 54: 2, 56: 1}, (70, 220, 40)),
    ({50: 1, 52: 1, 54: 1, 56: 1}, (30, 280, 0)),
    ({50: 2, 54: 2, 56: 1}, (10, 0, 0)),
    ({46: 1, 50: 1, 52: 3, 58: 1}, (0, 190, 0)),
    ({44: 1, 46: 2, 54: 1, 60: 1, 62: 1, 64: 1}, (0, 40, 0)),
    ({44: 3, 46: 2, 50: 3, 52: 2, 60: 1}, (0, 10, 0)),
    ({52: 3, 54: 1, 58: 1}, (0, 0, 40)),
    ({48: 1, 52: 1, 54: 1, 56: 1, 60: 1}, (0, 0, 20)),
    ({56: 1, 58: 1, 60: 1, 64: 1}, (0, 0, 10)),
]
ORDERS = [[sum(plies[color] * ratio.get(size, 0) for ratio, plies in BY_HAND) for size in SIZES] for color in range(3)]

# A real order the marker maker complained about (2026-12-31): 5 fabric-colors, 28 sizes (C44..C64, D84..D124,
# C146..C156), 8 PCS on the table. Auto plan gave 2149 plies, 798 of them in a marker of ONE piece.
BIG_ORDER = [
    [14, 0, 35, 336, 441, 301, 126, 84, 70, 21, 42, 14, 28, 42, 70, 28, 0, 14, 21, 0, 14, 7, 21, 56, 28, 84, 49, 21],
    [14, 42, 126, 259, 238, 175, 84, 35, 7, 0, 0, 0, 21, 0, 0, 0, 7, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    [14, 140, 434, 476, 420, 238, 126, 14, 0, 14, 21, 14, 28, 56, 28, 56, 14, 14, 14, 14, 7, 0, 42, 14, 28, 28, 14, 14],
    [14, 70, 140, 98, 182, 105, 84, 7, 7, 7, 0, 0, 7, 0, 0, 7, 21, 21, 0, 0, 0, 0, 7, 14, 28, 28, 0, 0],
    [7, 14, 63, 112, 126, 70, 49, 21, 0, 0, 0, 0, 7, 0, 14, 14, 14, 0, 0, 0, 0, 0, 0, 7, 7, 7, 0, 0],
]


class Rules(unittest.TestCase):
    def check(self, orders, max_pcs, markers, finished):
        """The rules every plan must keep."""
        left = [list(row) for row in orders]
        for marker in markers:
            self.assertEqual((len(marker["ratio"]), len(marker["plies"])), (len(orders[0]), len(orders)))
            self.assertTrue(1 <= sum(marker["ratio"]) <= max_pcs, f"{sum(marker['ratio'])} PCS, the table takes {max_pcs}")
            self.assertTrue(all(n >= 0 for n in marker["ratio"] + marker["plies"]) and any(marker["plies"]))
            for color, plies in enumerate(marker["plies"]):
                for size, ratio in enumerate(marker["ratio"]):
                    left[color][size] -= plies * ratio
        self.assertTrue(all(q >= 0 for row in left for q in row), "more was cut than ordered")
        self.assertEqual(finished, all(q == 0 for row in left for q in row))


class KnownOrders(Rules):
    def test_the_example_order_is_read_correctly(self):
        self.assertEqual([sum(row) for row in ORDERS], [730, 4410, 660])

    def test_no_worse_than_the_documented_auto_plan(self):
        """8 markers in the given colour order (the hand made plan has 9)."""
        markers, finished, _ = plan_markers(ORDERS, 14, 10, "order")
        self.check(ORDERS, 14, markers, finished)
        self.assertTrue(finished)
        self.assertLessEqual(len(markers), 8)

    def test_full_markers_need_far_fewer_plies(self):
        """The same order with all colour orders compared: 7 markers took 1100 plies, one more takes under half."""
        markers, finished, _ = plan_markers(ORDERS, 14, 10, "compare")
        self.check(ORDERS, 14, markers, finished)
        self.assertTrue(finished)
        self.assertLessEqual(len(markers), 8)
        self.assertLessEqual(sum(sum(m["plies"]) for m in markers), 500)

    def test_no_weak_marker_is_laid_many_times(self):
        markers, finished, _ = plan_markers(BIG_ORDER, 8, 4, "compare", split=True)
        self.check(BIG_ORDER, 8, markers, finished)
        self.assertTrue(finished)
        self.assertLessEqual(len(markers), 24)
        self.assertLessEqual(sum(sum(m["plies"]) for m in markers), 1100)   # 831 if every marker were full
        for marker in markers:
            if sum(marker["plies"]) >= 100:
                self.assertGreaterEqual(sum(marker["ratio"]), 6)

    def test_shell_marker_is_split_like_the_manual_plan(self):
        """PO 355800: 3 markers and 180 plies, not 240 (8 PCS fit on the table)."""
        orders = [[30, 90, 210, 240, 330, 270, 150, 30, 30, 30]]
        markers, finished, _ = plan_markers(orders, 8, 4, "compare", split=True)
        self.check(orders, 8, markers, finished)
        self.assertTrue(finished)
        self.assertEqual((len(markers), sum(sum(m["plies"]) for m in markers)), (3, 180))

    def test_more_sizes_than_fit_on_the_table(self):
        orders = [[98] * 7]
        markers, finished, _ = plan_markers(orders, 4, 2)
        self.check(orders, 4, markers, finished)
        self.assertTrue(finished)


class AnyOrder(Rules):
    def test_made_up_orders(self):
        random.seed(20261223)
        for case in range(12):
            colors, sizes, max_pcs = random.randint(1, 4), random.randint(1, 8), random.randint(2, 16)
            orders = [[random.choice((0, random.randint(1, 500))) for _ in range(sizes)] for _ in range(colors)]
            method, split = ("order", "compare", "marker")[case % 3], case % 2 == 0
            with self.subTest(case=case, orders=orders, max_pcs=max_pcs, method=method, split=split):
                markers, finished, info = plan_markers(orders, max_pcs, 0.3, method, split=split)
                self.check(orders, max_pcs, markers, finished)
                self.assertTrue(finished)
                self.assertEqual(info["lays"], sum(1 for m in markers for p in m["plies"] if p))

    def test_nothing_ordered(self):
        markers, finished, _ = plan_markers([[0, 0]], 8, 1)
        self.assertEqual((markers, finished), ([], True))

    def test_what_cannot_be_planned_is_refused(self):
        for orders, max_pcs, method in (([[10]], 0, "order"), ([[-1]], 8, "order"), ([[10]], 8, "guess")):
            with self.subTest(orders=orders, max_pcs=max_pcs, method=method), self.assertRaises(ValueError):
                plan_markers(orders, max_pcs, 1, method)


if __name__ == "__main__":
    unittest.main()
