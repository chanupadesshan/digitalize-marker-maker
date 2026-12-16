"""Marker nesting: place pattern pieces on fabric of a fixed width, keeping the marker as short as possible.

Method: each piece is drawn on a 1 cm grid (with the spacing added around it), then pieces are placed one by one,
biggest first, at the spot that ends furthest to the left (bottom-left fill). Rows of the grid are Python
integers used as bit sets, so a collision test is a single AND.

The shapes in SAMPLE are made-up test shapes for a shirt, not real patterns. Real pieces will come from the
company's CAD files (see sample_pieces for the shape the rest of the code expects).
"""
import math
import time

RES = 1.0  # grid cell size, cm

# name: (outline in cm for size 48, copies per garment)
SAMPLE = {
    "Front": ([(0, 0), (56, 0), (56, 66), (42, 72), (14, 72), (0, 66)], 1),
    "Back": ([(0, 0), (56, 0), (56, 68), (38, 72), (18, 72), (0, 68)], 1),
    "Sleeve": ([(0, 0), (40, 0), (35, 22), (22, 27), (5, 22)], 2),
    "Collar": ([(0, 0), (42, 0), (39, 8), (3, 8)], 2),
    "Cuff": ([(0, 0), (24, 0), (24, 8), (0, 8)], 2),
    "Pocket": ([(0, 0), (12, 0), (12, 13), (6, 16), (0, 13)], 1),
}


def sample_pieces(sizes):
    """One garment per size. Each size is graded by 2% per size step from size 48."""
    pieces = []
    for size in sizes:
        scale = 1 + (size - 48) * 0.02
        for name, (outline, copies) in SAMPLE.items():
            for copy in range(copies):
                points = [(x * scale, y * scale) for x, y in outline]
                label = f"{name} {size}" + (f" ({copy + 1})" if copies > 1 else "")
                pieces.append({"name": label, "size": size, "points": points})
    return pieces


def area(points):
    return abs(sum(points[i][0] * points[(i + 1) % len(points)][1] - points[(i + 1) % len(points)][0] * points[i][1]
                   for i in range(len(points)))) / 2


def rotate_180(points):
    return [(-x, -y) for x, y in points]


def footprint(points, pad):
    """Rows of the grid covered by the piece, as bit sets, with `pad` cells of spacing all round.
    Every cell the outline touches is filled, so two footprints that do not overlap never touch."""
    min_x, min_y = min(p[0] for p in points), min(p[1] for p in points)
    shape = [(x - min_x, y - min_y) for x, y in points]
    width = max(p[0] for p in shape)
    height = max(p[1] for p in shape)
    columns, rows = math.ceil(width / RES), math.ceil(height / RES)

    grid = []
    for j in range(rows):
        mask = 0
        for t in (0.0, 0.5, 1.0):
            y = (j + t) * RES
            crossings = []
            for i in range(len(shape)):
                (ax, ay), (bx, by) = shape[i], shape[(i + 1) % len(shape)]
                if ay <= y < by or by <= y < ay:
                    crossings.append(ax + (y - ay) * (bx - ax) / (by - ay))
            crossings.sort()
            for left, right in zip(crossings[::2], crossings[1::2]):
                first, last = max(0, math.floor(left / RES + 1e-9)), math.ceil(right / RES - 1e-9)
                mask |= ((1 << max(1, last - first)) - 1) << first
        grid.append(mask << pad)

    grid = [0] * pad + grid + [0] * pad
    for _ in range(pad):
        grid = [m | (m << 1) | (m >> 1) for m in grid]
        grid = [grid[i] | (grid[i - 1] if i else 0) | (grid[i + 1] if i + 1 < len(grid) else 0) for i in range(len(grid))]
    return grid, columns + 2 * pad, (min_x, min_y)


def find_spot(occupied, grid, columns, fabric_rows, limit):
    """Best (right edge, y, x) for this footprint, or None if it is taller than the fabric is wide."""
    rows = len(grid)
    best = None
    for y in range(fabric_rows - rows + 1):
        x = 0
        while x <= limit:
            if best and x + columns >= best[0]:
                break
            for r in range(rows):
                if occupied[y + r] & (grid[r] << x):
                    x += 1
                    break
            else:
                best = (x + columns, y, x)
                break
    return best


def nest(pieces, fabric_width, spacing=1.0, rotations=(0, 180), time_limit=60):
    """Returns the marker: placed outlines in cm, marker length, and fabric efficiency."""
    started = time.time()
    pad = max(1, math.ceil(spacing / (2 * RES))) if spacing > 0 else 0
    fabric_rows = int(fabric_width / RES)
    occupied = [0] * fabric_rows
    cache = {}
    placed = []

    for piece in sorted(pieces, key=lambda p: -area(p["points"])):
        if time.time() - started > time_limit:
            raise TimeoutError("Nesting took too long. Try fewer sizes.")
        length = max((row.bit_length() for row in occupied), default=0)
        best = None
        for rotation in rotations:
            points = piece["points"] if rotation == 0 else rotate_180(piece["points"])
            key = (piece["name"], rotation)
            if key not in cache:
                cache[key] = footprint(points, pad)
            grid, columns, origin = cache[key]
            spot = find_spot(occupied, grid, columns, fabric_rows, length)
            if spot and (best is None or spot[:2] < best[0][:2]):
                best = (spot, grid, origin, points)
        if best is None:
            raise ValueError(f"{piece['name']} is too wide for fabric {fabric_width:g} cm wide.")
        (_, y, x), grid, (min_x, min_y), points = best
        for r, row in enumerate(grid):
            occupied[y + r] |= row << x
        dx, dy = (x + pad) * RES - min_x, (y + pad) * RES - min_y
        placed.append({"name": piece["name"], "size": piece["size"],
                       "points": [[round(px + dx, 2), round(py + dy, 2)] for px, py in points]})

    marker_length = max((px for p in placed for px, _ in p["points"]), default=0)
    used = sum(area(p["points"]) for p in placed)
    return {
        "length": round(marker_length, 1),
        "width": fabric_width,
        "efficiency": round(100 * used / (marker_length * fabric_width), 1) if marker_length else 0,
        "pieces": placed,
        "seconds": round(time.time() - started, 1),
    }
