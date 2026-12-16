# The marker sheet in Excel (the team's manual layout)

Requirement (user, 2026-12-14): the Excel download of a SHELL sheet must have **the same structure as the team's
manual marker sheet**. Read from the team's workbook (style 1541; sheets SHELL, CON-8900, CON-9900, CON-9600,
INTER). Built in `marker_xlsx.py`.

## Positions (default: 36 size slots, 4 fabric-colors, 30 marker rows)

| Rows | Contents |
| --- | --- |
| 2–4 | `ST:NO`, `CL`, `DATE` in A:B; `PO#` (D) and `COLO` (E); size numbers from F; `ORD/QTY` in AQ:AT |
| 5–8 | one row per fabric-color: contracts, fabric-color, quantity per size, its total (stepping right: AQ5, AR6…) |
| 9–11 | marker table headers; `MARKER RATIO BREAKDOWN` over F:AO; `PCS` AP; `TOTL PLIS` AQ:AT; `CUT QTY` / `MAKER FABRIC` / `USED FABRIC` from AU, 3 columns per fabric-color |
| 12–41 | marker rows: A name, B width, C length, D layer, E eff, F:AO ratio |
| 42 | totals |
| 43–46 | left to cut per size, per fabric-color |
| 47–50 | summary: contracts, `SH`, fabric-color, pieces, maker fabric, used fabric, maker / pc, used / pc |
| 54… | PO table: contract, color, quantity per size, total |

Unused size columns, marker rows and fabric-color rows are hidden, not removed.

The fabric-color **columns** (`TOTL PLIS` and the `CUT QTY` / `MAKER` / `USED` blocks) are only made for the fabric-colors
the sheet has, so there are no empty ones (user, 2026-12-16). The column letters in this file are those of a sheet with
4 fabric-colors. The rows do not move.

## Formulas

- D = C + 1 (blank while C is blank); PCS = SUM(F:AO)
- CUT QTY = PCS × TOTL PLIS; MAKER = TOTL PLIS × C ÷ 100; USED = TOTL PLIS × D ÷ 100
- Left to cut = quantity − Σ(ratio × TOTL PLIS). (The manual sheet does this with helper columns from BG; the
  download uses SUMPRODUCT, with the same result.)

## Not known yet

- `CL` (the manual sheet shows `1811-8933`) and `BUYER`: the app does not know what they are, so they stay empty.
- `ST:NO` is filled with the Model ID read from the POs. To be confirmed by the user.

## Second order tested: style 1449, contract 355800 (2026-12-15)

Read from the team's `355800-1449.xls` (sheets `SH`, `CON-ST-PO-MESH-INT`, `ptn dtl`) and the order's screenshots.
The app's totals match the `SH` sheet: maker 1050.162, used 1051.962, maker / pc 0.7448, used / pc 0.7461.

Differences seen (not implemented, to be confirmed with the user):

- The shell fabric-color is `1845-8600` for PO color 8699: the **first** 2 digits, which is also what the BOM's
  `Shell 1` row prints under the 8699 column. (Style 1541 used the last 2 digits.) Reading the BOM cell would
  avoid the choice.
- The pattern details have two SHELL rows (codes `1` and `UN`). `UN` (pen pocket facing, all sizes) is not a
  separate sheet in the manual workbook: it is a line under the SH summary (`MKR NAME -1449-UN1`, 0.012 m per
  piece, 16.92 m for 1410 pieces).
- The SH summary of this workbook differs from style 1541: `COLOUR`, `FABRIC DESCRIPTION`, `CUT QTY`,
  `MKR USAGE`, `FABRIC USAGE`, `MKR YY (M)`, `FABRIC YY (M)`, `APPROVED YY` (0.76, typed), `DIFFERENCE`.
- The team's plan: 3 markers of 8, 8 and 7 pieces with 120, 30 and 30 plies (180). Auto plan also gives 3
  markers (8, 3, 6 pieces; 240 plies): it does not yet prefer fewer plies.

## Separators between fabric-colors (user, 2026-12-15)

- As in the team's CON-9900 sheet, an orange separator sits where the next fabric-color's markers start
  (ST 1648 | CA 1811 | 2CA 1845 | C 1948).
- **Only when every marker is for one fabric-color.** If any marker has TOTL PLIS in two or more colors (a shared
  SHELL marker), the plan has no separators at all.
- On screen it is a band above the group's first row. In the Excel file it is an empty orange row (an empty row
  already there is used).
- Seen in the team's CON-9900 screenshot: markers C2 and C3 have LAYER LENGTH = MARKER LENGTH + 2. The app keeps + 1.

## PO, BOM and pattern details sheets (user, 2026-12-15)

- "Download all sheets" ends with three more worksheets: **PO**, **BOM**, **Pattern details**. "Download this sheet"
  is unchanged (one marker sheet).
- **Screenshots only** (user: "I need screenshots only"): no tables, no captions. Each sheet holds the original
  uploads, pasted as pictures one under the other (the uploaded file's own bytes; wider than 1500 px is shown
  smaller but not re-encoded). POs sorted by contract.
- **PO sheet: a grid of 2 or 3 columns** (user, 2026-12-15), left to right then down, in contract order. 3 columns when
  every picture is 700 px wide or less, else 2. BOM and Pattern details stay one under the other.
- A PO/BOM/pattern without a screenshot (e.g. a PO added by hand) is skipped; a sheet with none is left out.
- The server accepts requests up to 96 MB for this (all screenshots go in one request).
