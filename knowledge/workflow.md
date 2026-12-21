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
5. **Table length** (meters) is typed for each fabric in the sheet's fabric table (changed 2026-12-18; before,
   one length was typed for the whole job).
   **Rule:** sheets open without it, but the marker plan is locked (no typing, no tools, no Auto plan) until a length
   bigger than 0 is given. Clearing it locks the plan again; values already typed are kept.
6. **Sheets** open in a new browser tab. Every sheet holds its fabrics table, its marker plan and its quantities.

## Checking the POs one at a time (user asked, 2026-12-18; built)

Marker makers found it slow to compare the whole table with the screenshots, because a PO lists sizes top to bottom and the table lists them left to right, all POs together. **Check one by one** in step 1 shows one PO: its screenshot beside its contract, color and sizes, listed top to bottom. A value can be corrected there. Enter marks the PO as checked and opens the next one. POs with a warning (the sizes do not add up to the PO's Total quantity, and the like) come first. A PO that is changed afterwards is no longer counted as checked. Approval does not require every PO to be checked this way.

### Second reading (user asked, 2026-12-19; built)

Opening **Check one by one** has each PO's screenshot read again by a second model from another company (Gemini 3.8 Flash on OpenRouter, so the PO pictures also go to Google). It is not told what the first model read. The screen compares the two line by line: contract, color, each size and the PO's total. A line that differs is red and shows Gemini's value, which one click takes over; the person decides which is right by looking at the picture. A PO cannot be marked checked while Gemini is still reading it, and Enter goes through the red lines before it confirms. A PO the two read differently is listed as needing attention until someone has checked it. The result is kept with the job, so a PO is not read (and paid for) twice. It runs only from this screen, not at upload.

**No Approve button on the PO step** (user asked, 2026-12-19). The table is approved by checking: every PO is gone
through on the Check screen (a large popup over the blurred page), and the last one approves the table. **Next step** and the Excel download stay
off until then. Warnings that are left must be accepted on the last page; a row with no contract, color or quantity
cannot be. Changing the table means checking the changed POs again. Opening the screen for a checked table shows the
PO pictures again, not the last page (user asked, 2026-12-19).

**Settings for checking** (user asked, 2026-12-19). Settings page, tab **Checking**, administrators only, the same for
everyone:
- **PO check: Manual or Auto** (Manual is the start).
- **BOM checking: On or Off** (On is the start).
- **Pattern details checking: On or Off** (On is the start).

With a step's checking **Off**, nobody has to approve it: it passes as soon as it has what it needs (every PO color
found in a BOM; the pattern details read and the questions answered). The log says it went on without checking. Turning
it On again asks for approval on the jobs that passed that way. The PO table is always checked.

In **Auto**, a PO is ticked by itself only when Gemini and the table agree on every line, the sizes add up to the
total printed on the PO, and there is no warning. The others wait for the person. When anything was ticked this way, the
table is approved only after **Confirm table** on the last page. Auto trusts two AI readings: a number both read wrong,
with the total still matching, would pass without being seen.

**Hint button** (user asked, 2026-12-19). In the top bar, floating at the bottom right of each marker sheet tab, and in
the corner of the questions on a sheet (Auto plan, sheet done, Finish job). It was first built to point at the next step
only; the user then asked (2026-12-21) for **everything on the page**, first as all rings at once (tried, user: "this is
not good") and then as an **animated tour**: on a page (Dashboard, Create job, each of the four steps, User management,
AI spend, Logs, User guide, each Settings list, a marker sheet tab), pressing it blurs the page and lights up the first
part that can be used, with a note ("Step 1 of 5"). **Next** glides the light to the second part, and so on; Back, Skip,
the arrow keys and Done work too; Escape or a click on the dark area closes it. The part the person should do now is
tagged "Start here". A part that is off the screen is scrolled into view; an empty part is left out.
The lists are in `frontend/src/hints.ts`, one per page or step; only parts that are on the screen are included. The
questions on a sheet (Auto plan, sheet done, Finish job) keep a single note. When there is nothing to point out, or
something is still being read or planned, it says so in one line. There is no automatic guide: an earlier version that
showed it after 5 quiet seconds was taken out on 2026-12-19 (user: the Hint is enough).

The values on the screen are locked until **Edit** is pressed, with no selected box or blinking cursor until then, and the checking is shown as it happens: a scan over the picture while Gemini reads, then the comparison line by line (user asked, 2026-12-19). The line-by-line part is a showing of the finished comparison; Gemini does not report which line it is on.

Gemini also says **where** each value is printed, and a box is drawn there on the PO picture: blue for the line being
compared, green for the same, red for a difference; clicking a line shows its box (user asked, 2026-12-19). The boxes
are only a help for the eye: the positions can be slightly off, and a value without one is still compared. A PO read
before the boxes existed is read once more.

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
