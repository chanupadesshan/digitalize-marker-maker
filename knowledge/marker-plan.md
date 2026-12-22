# The marker plan (SHELL-INT sheet)

Learned from the Excel workbook `…-1541.xls`, sheet SHELL-INT, and confirmed by the user.
One marker plan per fabric sheet. Each **marker row** is one marker (one cutting lay pattern).

## Columns

| Column | Typed or calculated | Meaning |
|---|---|---|
| MARKER NAME | typed | for example 355346-1 |
| MARKER WIDTH | typed | |
| MARKER LENGTH | typed | length of the marker: a plain number, no unit shown (user, 2026-12-14: unit not known yet) |
| LAYER LENGTH | calculated, can be typed over | MARKER LENGTH + 1 (user, 2026-12-14: 397 gives 398) |
| MARKER EFF | typed | marker efficiency |
| MARKER RATIO BREAKDOWN | typed | how many garments of each size are in the marker (one column per size of the PO) |
| PCS | calculated | sum of the size ratios |
| TOTL PLIS (per fabric-color) | typed | how many plies (layers) of that fabric-color are cut with this marker |
| CUT QTY (per fabric-color) | calculated | PCS × TOTL PLIS |
| MAKER FABRIC (per fabric-color) | calculated | TOTL PLIS × MARKER LENGTH ÷ 100 |
| USED FABRIC (per fabric-color) | calculated | TOTL PLIS × LAYER LENGTH ÷ 100 |

**One marker is shared by several fabric-colors**: the same ratio is laid with different plies per color.
Example from the Excel: marker 355346-1 has ratio 48:2, 50:2, 52:1, 54:2, 56:1 (PCS 8) and is cut with
70 plies of 1812-5300, 220 plies of 1811-3300 and 40 plies of 1812-5500.

## Rows under the markers

- **Totals row**: per fabric-color, the sum of CUT QTY, MAKER FABRIC and USED FABRIC over all markers.
- **Left to cut** (one row per fabric-color): per size,
  `order quantity − Σ over markers (TOTL PLIS × ratio of that size)`; PCS = sum over sizes.
  **Rule:** a finished plan has 0 everywhere. Negative (red) means more was cut than ordered.

## Shell fabrics table (above the marker plan)

| Column | Meaning |
|---|---|
| Type | SH |
| Fabric - color | for example 1812-5300 |
| Pieces | total order quantity of the merged group |
| Fabric length | typed |
| Qty (BOM) | fabric per garment, from the BOM Shell 1 row |
| Maker fabric, Used fabric | the totals row of the marker plan |
| Maker / pc, Used / pc | those totals ÷ CUT QTY total |

## Order of the markers

**Most pieces first** (user decided, 2026-12-19, for the cutting department). Auto plan lists the marker with the biggest
total cut quantity (PCS × all its plies) at the top and the small leftovers last. Ordering by PCS alone was tried the same
day and dropped: it put the biggest job far down the list.
SHELL markers are ordered
together, whatever their colors; on a contrast, Cordura or interlining sheet each fabric keeps its markers together
(one fabric is cut at a time), biggest first within the fabric. Only the order of the rows changes: the same markers,
plies and totals. Rows typed by hand are not moved.

## Table length rule

**Warning** (user asked, 2026-12-19). A marker longer than its table is shown red. Pressing **Done** on such a sheet, or
**Finish job**, also says so and lists the rows: the person fixes them, or goes on anyway. It warns, it does not block.

**Rule:** for every marker, `PCS × Qty (BOM) ≤ table length` (table length in meters, entered for each
fabric-color in the sheet's fabric table; see marker-making-process.md). When a marker has plies of several fabric-colors, the largest Qty of those is used (all fabric-colors
when no plies are typed yet). So the most PCS a marker can have is `floor(table length ÷ Qty)`,
for example 12 m ÷ 0.55 m → 21 PCS.
A marker that breaks the rule is marked red; it is not blocked (decided by the user).

## Difference found in the Excel

Row 355346-10 has no LAYER LENGTH formula (cell D21 empty), so its used fabric counts as 0 in Excel.
The software uses MARKER LENGTH + 1 for every row.

**Confirmed from the team's Excel (2026-12-14):** on every sheet (SHELL, CON-8900, CON-9900, CON-9600, INTER)
MAKER FABRIC = TOTL PLIS × MARKER LENGTH ÷ 100 and USED FABRIC = TOTL PLIS × LAYER LENGTH ÷ 100. Marker
lengths are typed like 397.1. Some rows in the Excel use + 2 for the layer length, but **the rule (user,
2026-12-14) is: LAYER LENGTH is always MARKER LENGTH + 1.**

## The warning "Check the fabrics of the sheets" (user asked, 2026-12-21)
Shown on step 4 (and on top of a sheet tab). It was a list of long sentences; now each thing is a card: a short heading,
one sentence on why it matters, the facts (fabric, what it is used for, BOM quantity, PO colors with pieces) and **What to
do**, with a button to the step where it is fixed (step 2 BOM, step 3 pattern details; step 4 is the page itself). The
kinds: a fabric of the pattern details not found in the BOM, or in no uploaded BOM; a fabric of the BOM that no sheet
uses (a wrong or missing pattern details row); a PO color in no sheet (Add to sheet buttons); a PO color in two sheets.
The plain one-line sentences are kept for the Finish job list and the dashboard.
