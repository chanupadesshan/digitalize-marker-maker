# Workflow: from PO screenshots to sheets

1. **PO screenshots** (one PO per screenshot) are read: contract, color, quantity per size (44–64), total.
   The table is checked and approved by the user.
2. **BOM screenshots** are read: garment colors, and per fabric row the Dev No, placement, Qty and the
   fabric color code per garment color.
3. **Fabric-colors come from the BOM** (changed 2026-12-15; before, the user picked the first or last 2 digits):
   the Dev No of a BOM row plus the color printed in that row under the PO's color. The step is done when every PO
   color is found in a BOM. The **merged table** groups the POs by their shell fabric-color.
4. **Pattern details** screenshot is read: one row per fabric (FABRIC ARTICAL + FABRIC). **Sheets** (see
   fabric-sheets.md): one `SHELL`, one `CON-xx00` per contrast color with every contrast fabric and Cordura, and
   `INTER`. **Rule:** when there are two or more interlining rows, the user decides whether they are merged into
   one sheet. The question shows, for each answer, the sheets it makes. Changing an answer already given asks first.
5. **Cutting table length** (meters) is typed in the marker plan of the sheet, next to the line that checks
   the markers against it (changed 2026-12-11; before, it was typed on the main page before the sheets opened).
   **Rule:** sheets open without it, but the marker plan is locked (no typing, no tools, no Auto plan) until a length
   bigger than 0 is given. Clearing it locks the plan again; values already typed are kept.
6. **Sheets** open in a new browser tab. Every sheet holds its fabrics table, its marker plan and its quantities.

## The shell fabric of each merged group

- Fabric-color name: `<Dev No>-<color code>` of the BOM row whose placement is **Shell 1**, read under the PO's
  color, for example `1812-5300`.
- **Qty (BOM)** is that row's quantity, for example 0.55 m (fabric per garment).

## Single PO job (user, 2026-12-16; built)

Create job offers **Single PO** and **Multiple POs**. A Single PO job is the same four steps (PO, BOM, pattern details,
marker sheets), limited to one PO: a second screenshot or a second row is refused.

Pressing **Single PO** or **Multiple POs** on the Create job page always starts a new, empty job, with no question.
The job that was open is removed completely (POs, BOMs, pattern details, sheets, marker plans), however many POs it had.
A reload, or leaving for another page and coming back from the sidebar, keeps the job.
