# Which sheets a combined-PO order gets (all fabrics)

Read on 2026-12-15 from the team's 1541 workbook (`361071-…-363372-1541.xls`: sheets `SHELL`, `CON-8900`,
`CON-9900`, `CON-9600`, `INTER`, `PTN DTL`, `Sheet1` with the PO, BOM and pattern screenshots).
**Implemented 2026-12-15** (the user confirmed this layout).

## Sheets

| Sheet | One per | Columns (fabric-colors) |
| --- | --- | --- |
| `SHELL` | order | every shell fabric-color: 1812-5300, 1811-3300, 1812-5500 |
| `CON-8900`, `CON-9900`, `CON-9600` | **contrast color** | every contrast fabric of that color: 1648, 1811, 1845, 1948 (Cordura) |
| `INTER` | order | 7902-9900 twice: `All Inter` and `WB` |

The app makes the same sheets. A pattern row is shell when it says SHELL, interlining when it says INTERLINING,
and otherwise goes on the contrast sheets. Interlining is also written apart or short: `INTER LINING` (PO 355800),
`INTER-LINING`, `INT. LINING` (confirmed by the user 2026-12-17). A row that only says LINING is not interlining.

A fabric that is in a sheet but has no code from the BOM cannot be planned. The app warns about it (user, 2026-12-17)
and does not show the all-fine check mark until the code is typed. Example, PO 355800: the pattern says `2000`
POCKETING, the BOM says `R2020` Pocket Lining.

### Interlining together with the contrast fabrics

The team sometimes puts the interlining on the contrast sheets (user, 2026-12-17). Step 3 offers it as a choice, for a
single PO and for multiple POs, whenever the order has interlining and contrast fabrics:

- One interlining row: its own `INTER` sheet (the default) or with the CON sheets.
- Two or more: merged into one `INTER` sheet, kept separate, or with the CON sheets. One of them must be chosen.

With the CON sheets there is no INTER sheet. Every CON sheet gets the interlining fabric-colors of its own POs, each
with its own markers. The interlining color does not split a CON sheet: the CON sheets stay the same ones.

### Reading the pattern details, and checking them against the BOM (PO 361061, 2026-12-17)

The pattern details screenshot often has **no header row**. The columns are still: bulk style, model number, VARIANT
(`1478`, `1478C`, `1478D`), **FABRIC ARTICAL** (`1514`, `1514`, `1548`, `2020`), fabric name, code. The article is the
number right before the fabric name; it is never the variant. The last rows often have the first columns empty
(`2020 POCKETING 10`) and are still fabric rows.

This one was misread: the variants were read as articles and the POCKETING row was skipped, so contrast, Cordura and
pocketing were lost. Two guards:

- An article that is the same as the variant of its row is a misreading: the screenshot is read again, and if it
  stays that way the pattern details show a warning.
- **Every fabric in the BOM should be in a sheet.** A BOM row with a length (`0.15 m`) and a color for a PO color,
  whose fabric no row of the pattern details leads to, is warned about: *"2020-9900 is in your BOM but not in any
  sheet"*. It is a warning only; the user can still finish the job.

## The color rule: read the BOM cell

Fabric-color = **Dev No of the BOM row** + **the color printed in that row under the PO's color**.

| PO color | Shell 1 | 1648 | 1811 contrast | 1845 | 1948 Cordura | 7902 |
| --- | --- | --- | --- | --- | --- | --- |
| 8933 | 1811-3300 | 8904 | 8904 | 8900 | 8904 | 9900 |
| 8953 | 1812-5300 | 8904 | 8904 | 8900 | 8904 | 9900 |
| 9933 | 1811-3300 | 9904 | 9904 | 9900 | 9904 | 9900 |
| 9955 | 1812-5500 | 9904 | 9904 | 9900 | 9904 | 9900 |
| 9633 / 9653 | 1811-3300 / 1812-5300 | 9604 | 9604 | 9600 | 9604 | 9900 |

So in this order the shell groups by the **last** 2 digits and the contrast sheets by the **first** 2 digits. One
digit choice cannot serve both; reading the BOM cell serves both.

- POs with the same contrast colors share one contrast sheet: 89xx = 2130 pieces, 99xx = 3440, 96xx = 230
  (together 5800, the whole order).
- Match a pattern row to a BOM row by **Dev No**, not by the placement name: pattern `CONTRAST -2` (1648) is
  `Shell 2` in the BOM. When a Dev No is used twice (1811), pattern `SHELL` is the `Shell 1` row and `CON` is the
  other row.

## Marker plan on a contrast sheet

- Each fabric has its **own markers** (its own block of rows), with plies only in that fabric's column.
- Marker names are `<first contract of the sheet>-<code><number>`: `ST` 1648, `CA` 1811, `2CA` 1845, `C` 1948.
- Every fabric block cuts the sheet's whole quantity on its own.
- Same formulas as SHELL: maker = TOTL PLIS × marker length ÷ 100, used = TOTL PLIS × layer length ÷ 100.
- Qty (BOM) per piece: 1648 0.42, 1811 0.25, 1845 0.12, 1948 0.16, 7902 0.01.
- The summary has one row per fabric: contracts, code (`ST`, `CAN`, `2CAN`, `COD`), fabric-color, cut quantity,
  maker, used, maker YY, fabric YY.

## Interlining sheet

One sheet for the whole order (5800 pieces), two columns of 7902-9900: `All Inter` (markers `I1`, `I2`) and `WB`
(markers `I2-1`, `I2-2`). The workbook has no marker lengths typed on it.

## In the app

- Each sheet keeps its own marker plan. On CON and INTER sheets Auto plan plans every fabric on its own, with the
  table length and that fabric's Qty; SHELL keeps the three methods.
- Checked with the 1541 screenshots: same sheets, fabric-colors and quantities as the workbook; the team's
  CON-8900 markers give its totals. Auto plan markers (team in brackets): CON-8900 9 (10), CON-9900 10 (14),
  CON-9600 5 (6), INTER 4 (4), SHELL 7 (9), with an 8 m table.
- Differences from the workbook: the summary's code column says `CON` / `COD` (team: `ST`, `CAN`, `2CAN`,
  `COD`), INTER columns are named by pattern code (`F`, `I`), marker names are not filled by Auto plan.

## Pieces per contrast marker

**No maximum** (user, 2026-12-15): only the table length limits them (PCS × Qty ≤ table length). The app already
works this way. It also stops at 200 pieces per marker, which with these quantities only interlining reaches.

## Open questions

- Which pattern code is `All Inter` and which is `WB` (`F` or `I`)?

## Which row is the main fabric, and changing a fabric (2026-12-15)

- The main fabric is the BOM row marked **Shell 1**; else a row saying "Main fabric", or "Shell" with no number.
  When a BOM says none of these, the app takes its first row and warns on step 4.
- Step 4 (Marker sheets) lists every sheet with one plain box per fabric-color, filled from the BOM. To change one,
  type over it and press Enter (no dropdowns: the user found them hard). ↺ goes back to what the BOM says, ✓ confirms
  a guessed main fabric. The change applies to every sheet, the Excel download and the piece counts. A changed
  fabric-color starts with empty TOTL PLIS in a marker plan.
- A contrast sheet is named by the colour most of its fabrics have (CON-9900), so changing one fabric does not rename it.

## Checking the originals (user, 2026-12-15)

- Step 4 has a button **View POs and BOMs side by side**. What the user means (after two wrong tries: a pop-up window,
  then tables): the **page itself splits**. The Marker sheets page shrinks to the left, and a pane on the right shows
  the **original PO and BOM screenshots** at the same time, so a fabric can be changed while the originals are in sight.
- The right pane shows **POs on top and BOMs under them** (one under the other). The user tried side by side and said it
  was hard to read, so there is no switch for it. Each part has its own scroll and size slider. Click a picture to
  enlarge. The divider can be dragged to change the width (kept for the browser session; the page keeps at least 400 px).
  The same button (or Close) hides it again. It follows new uploads, and stays open when moving between steps.
- Opening and closing is animated (user asked for a smooth animation): the page and the pane slide over 0.4 s, the
  pictures fade in. No animation while dragging the divider, and none if the computer is set to reduce motion.

## Changing the colors of a sheet, and new sheets (user, 2026-12-15; built)

The user asked for a safety net: the app suggests the sheets, but the team can change them.

- A sheet holds **PO colors** (its fabric-color columns follow from the BOM). On step 4 each sheet has a **Colors** line:
  a chip per PO color with **×** to take it out, **+ Add color** (the choices show pcs and which sheet has the color now),
  **Back to the colors the app suggested**, and **Delete this sheet** for a sheet the user added.
- **A color moves.** Adding a color to a sheet takes it out of the other sheet of the same fabric, so it is not cut
  twice. A sheet left with no color asks first; an app sheet is then "taken out" (button **Bring back** under the
  sheets), a sheet the user added is deleted.
- **+ New sheet**: choose the fabric (Shell, Contrast, Interlining), a name (always says SHELL, CON or INTER, so it
  gets the right icon) and the PO colors. Colors that are in no sheet of that fabric are suggested. A new SHELL sheet
  can hold only some colors (for example 8933 on its own); its markers are shared by its fabric-colors like SHELL.
- **The safety check:** for every fabric, every PO color must be in exactly one sheet. Shown on step 4 (green tick,
  or an amber box saying what would not be cut or would be cut twice, with **Add to <sheet>** buttons), in the step 4
  summary ("check the colors") and as a banner at the top of every open sheet tab. It does not block the download.
- Saved in `sheetValues`: `sheetedit` (app sheet id -> colors), `newsheets` (added sheets) and `nextnew`.
  An edit follows the sheet's id (`con_8900_1`): if a fabric change renames a CON sheet, its edit no longer applies,
  and the safety check shows what is left out.
- The first SHELL sheet keeps its marker plan where it always was; other SHELL sheets use `sheetValues.plans[id]`.

## Cordura: connected with the CON sheets, or its own sheet? (user, 2026-12-15; built)

The user first said the 1541 order must have **at least 6 sheets**, and Cordura got its own sheet. Then the user pointed
out that the manual workbook has Cordura as a column inside the CON sheets, and asked for **a question like the
interlining one**, so both ways are possible.

- Step 3 asks **"Is Cordura connected with the CON sheets?"** when the pattern has a Cordura row and a contrast row.
  The answer is required (like the interlining answer), each answer shows the sheets it makes, and it is saved with the
  pattern details (changing it needs the pattern details approved again).
- **Yes, with the CON sheets** (the manual workbook's way): Cordura is a column in every CON sheet, so it follows the
  contrast color (1948-8904 in CON-8900, 1948-9904 in CON-9900, 1948-9604 in CON-9600). No CORDURA sheet.
  1541: 5 sheets when interlining is merged (6 when separate).
- **No, its own sheet:** one `CORDURA` sheet for the order, with a column for every Cordura fabric-color; each has its
  own markers. 1541: 6 sheets when interlining is merged (7 when separate).
- With "Yes", a color moved between CON sheets takes its Cordura with it. With "No", it does not.
- A pattern with Cordura and no other contrast fabric has no question: only the CORDURA sheet.
- Pattern details sometimes misspell it: **CODURA** (and CORDUA) is Cordura too (user, 2026-12-16).
- `+ New sheet` offers the Cordura kind only with "No". The safety check follows the answer.
- Open: the 1811(CON) row of the pattern has `1585` where the name is (e.g. CONTRAST -3). The app shows the fabric
  as "1811(CON) 1585". The last interlining row (I) is yellow in the user's file; it may be the `WB` one.

## Auto suggestion or manual sheets (user, 2026-12-16; built)

The suggested sheets are correct, but **sometimes the team merges everything into one sheet**, and the app cannot
predict when. So step 4 has two options:

- **Auto suggestion** (default): the sheets as described above.
- **Manual**: the team makes the sheets. For each sheet they tick the **fabrics** (pattern rows: SHELL, each contrast
  article, Cordura, each interlining row) and the **PO colors**, and give it a name. The form starts with everything
  that is not in a sheet yet ticked, so one click makes **one sheet with all fabrics**.
- A fabric + PO color can be in one manual sheet only. The form says which sheet has it already. The same safety check
  runs, per fabric.
- A sheet with several fabrics has one column per fabric-color. Markers: the **shell** fabric-colors share markers
  (like SHELL); **every other fabric-color has its own markers**. Auto plan works the same way.
- Switching between the two options deletes nothing: each keeps its own sheets and marker plans.
- Saved in `sheetValues`: `sheetmode` ('manual'), `mansheets` (id, name, fabric slots, PO colors) and `nextman`.

## A fabric with the same color for every PO color has one sheet (user, 2026-12-21)

The marker maker said the same fabric-color must not be repeated in several sheets: each sheet plans its own markers, so
the same fabric would get several sets of markers where one set (for all the PO colors) is right. It happened when an
order has two contrast fabrics and only one of them changes color: PO 1541-style order with `1645 CON 1` always 9900,
`1800 CON 2` 8603 / 9603 / 9900, and the interlining `1980(ALL) MESH` 9906 and `2020 POCKETING` 9900 (with "interlining on
the CON sheets"). The CON sheets are made per combination of the colors, so 1645-9900, 1980-9906 and 2020-9900 were in all
four CON sheets.

Rule (Auto suggestion): on the CON sheets, a fabric (contrast, and the interlining when it is on the CON sheets) whose
fabric-color is **the same for every PO color** goes to **one sheet with all the PO colors**. The fabrics that change color
are split into sheets as before (by the combination of their colors). It is done only when some fabric is shared and some
contrast fabric changes color, and there are at least two PO colors; otherwise nothing changes.
Names: `CON-9900 (1645 + 1980 + 2020)` for the shared sheet, `CON-8600 (1800)` for a sheet of the changing fabric; the
names of sheets that are not split are the same as before. Jobs saved before this (with marker plans, edits or sheets done)
keep their old sheets (`sheetValues.shared = 'keep'`), so nothing they have planned is lost; new jobs and jobs with no plan
yet get the new sheets (`'split'`). The safety check now looks at every contrast fabric, not only the first.

## The BOM is right: every BOM fabric must be in a sheet (user, 2026-12-21)

The marker maker: the pattern details or a PO may be wrong (old data, a typing mistake), but **the BOM is 100% correct, and
the BOM must be covered**. Case (job with R1800 / R1845): the pattern details have `1800 CON 2` only. The BOM has two rows for
Fabric 4 (same place, 0.80 m): `R1800` used for 8600, 9600, 9900 and `NOT USED` for 4298, 7699, and `R1845` the other way round
(4209, 7600). So 1845 replaces 1800 for those colors, and nothing in the pattern leads to it.

How the app follows the BOM (Auto suggestion; manual sheets read fabrics the same way):
- **A BOM row replaces a pattern fabric.** When the BOM row of a pattern fabric is `NOT USED` (no code) for a PO color, and
  another BOM row, whose article is not in the pattern details, has **the same placement text** and a code for that color, that row
  is the fabric for that color. So `1800 CON 2` reads 1845-4209 for 4298 and 1845-7600 for 7699, in the same box and the same
  column, and the CON sheets are split by those codes.
- **A BOM fabric the pattern does not have is added.** A BOM row (an article that is not in the pattern details, with a code and a
  quantity in meters for some PO color, and not a replacement above) becomes a contrast fabric called `<article> (from the BOM)`.
  It is in the CON sheets (a new CON sheet kind appears if the pattern has none) and in the safety check. Only the PO colors that
  use it have a column for it: no "not found" warning for the colors where the BOM does not use it. If the user types a code of
  that article into some other fabric's box (step 4), it counts as taken and is not added.
- A pattern fabric that is not in the BOM at all is still warned about (pattern details wrong: check step 3).
- The warning "X is in the BOM but in no sheet" stays as the last safety net.

## A contrast fabric that changes color: one sheet, its colors share markers (user, 2026-12-21)

The user pointed at the SHELL sheet (five colors of one fabric in one sheet, markers shared, each color with its own plies)
and at the CON sheets of 1800 CON 2 (five sheets, one color each, each with its own markers): the colors of a contrast fabric
can be combined like the shell. First both ways were offered as a choice in step 3; the user then said: **no choice, just give
that combination**. So (Auto suggestion):

- When **exactly one** contrast fabric has more than one fabric-color over the PO colors (1800 CON 2), it gets **its own sheet** `CON-<article> (all colors)`
  (a sheet with `share: true`, kind contrast) with **all PO colors**. Its fabric-colors (1800-8603, 1800-9603, 1800-9900,
  1845-4209, 1845-7600) share the markers like SHELL (`sharedMarkers()`; Auto plan asks for the method as on SHELL; the table
  length of each fabric-color still counts; marker names are style-article-CON<code>-M01, no color).
- The fabrics that have the **same fabric-color for every PO color** (1645-9900, 1933, 1936, 2020, 1980) stay together in **one
  sheet with all PO colors, each fabric with its own markers** (a different fabric has different pieces), named
  `CON-9900 (1645 + ...)`. Interlining kept on the CON sheets goes to that sheet too, each row with its own markers.
- When **two or more** contrast fabrics change color together (1845, 1648, 1811 follow the color, as in the 1541 order), nothing
  changes: one CON sheet for each color combination, each holding all of them, as in the team's workbook (each CON-8900 / 9600 /
  9900 sheet has its own markers per fabric). Nothing changes either where no contrast fabric changes color. A job saved with marker work, edited sheets or sheets
  done before this (`sheetValues.shared = 'keep'`) keeps its old sheets, so nothing planned is lost.
- Check with the marker maker: the colors of one sheet can be of two articles (1800 and 1845 for the same place, same 0.80 m),
  and then the markers are shared by both; the fabric width of the two must be the same. If not, Manual sheets can split them.

## Sheet names have no set format (marker maker, 2026-12-28)

The team only asks that each name is unique, and left the format to the app. A CON sheet is named by the color of its
contrast fabrics (`CON-9600`). A sheet with no contrast fabric to take it from (interlining of one color for every PO, on
its own) is named by the color of what it holds: `CON-9900 (interlining)`. A repeated name gets ` (2)`, ` (3)`.
