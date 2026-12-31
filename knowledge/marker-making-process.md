# How marker makers build a marker plan

Status: **waiting for the user's description.** Nothing here is implemented yet.

Goal: create the marker plan automatically (marker ratios and TOTL PLIS per fabric-color), the way our
marker makers do it by hand. The user can still edit the result.

## The process, step by step

Explained by the user on 2026-12-11 (with screenshots of an empty marker plan, then 70 plies typed,
then the ratio typed).

1. **Start from what is left to cut.** With an empty marker plan, the marker maker looks at the
   "left to cut" rows under the plan (one row per fabric-color, quantity per size).
2. **Goal:** make every value in those rows 0, **with as few markers as possible**.
3. **One fabric-color at a time, in the order of the rows.** The main focus is the first fabric-color
   (in the example 1812-5300, the first row). While solving it, the marker maker also tries to reduce
   the other fabric-colors with the same markers (a marker is shared, each fabric-color with its own plies).
   The order of the rows is the order set with ▲ / ▼ in the shell fabrics table.
4. **Choose the plies first.** Looking at the left-to-cut quantities, the marker maker decides a number of
   plies for the fabric-color, for example **70** for 1812-5300. This is a judgement: it can differ from
   person to person.
5. **Then choose the ratio to fit the plies.** The marker ratio breakdown is typed so that it matches the
   chosen plies: plies × ratio of each size should not go over what is left of that size.
   Example: left 1812-5300 = 48:140, 50:190, 52:100, 54:190, 56:110. With 70 plies the ratio
   48:2, 50:2, 52:1, 54:2, 56:1 (PCS 8) cuts 140, 140, 70, 140, 70, leaving 48:0, 50:50, 52:30, 54:50, 56:40.
   Note: 70 fits exactly into several sizes (140 = 70 × 2), so 48 is finished in one marker.
   **Rule (confirmed by the user):** with the plies chosen, the marker takes everything those plies can cut:
   the ratio of each size = floor(left of that size ÷ plies). After the marker, every size left is smaller
   than the plies, so the same plies cannot cut anything more.
   Example: 140÷70 = 2, 190÷70 = 2.7 → 2, 100÷70 = 1.4 → 1, 190÷70 → 2, 110÷70 = 1.6 → 1.
   **When this ratio has more PCS than the table allows** (built 2026-12-16, to be confirmed by the user): a smaller
   ratio from other plies is used if there is one. If no plies give a ratio that fits (for example 7 sizes with 98
   left each and at most 4 PCS), the marker takes only as many PCS as fit, sizes with the most left first, and the
   other sizes go into the next markers (98 × 4 sizes, then 98 × 3 sizes). Before this, Auto plan gave 0 markers.
6. **Use the same marker for the other fabric-colors.** The marker maker looks only at the sizes that have
   a ratio in this marker (in the example 48, 50, 52, 54, 56) and goes down the other fabric-color rows.
   **Rule (confirmed by the user):** if any of those sizes has 0 left for a fabric-color, the marker cannot be
   used for that fabric-color.
   Otherwise the marker maker types plies for that fabric-color. In the example:
   - 1811-3300 left 48:440, 50:940, 52:1090, 54:760, 56:500 → **220** plies → cuts 440, 440, 220, 440, 220,
     leaves 0, 500, 870, 320, 280.
   - 1812-5500 left 48:100, 50:80, 52:180, 54:140, 56:70 → **40** plies → cuts 80, 80, 40, 80, 40,
     leaves 20, 0, 140, 60, 30.
   **Rule (confirmed by the user): no over-cut.** A "left to cut" value can go down to 0 but never below 0
   (440 left → at most 440 cut). So plies × ratio ≤ left for every size, for every fabric-color.
   The largest plies that keep this rule: plies = min over the marker's sizes of floor(left ÷ ratio).
   The plies in the example are exactly this largest number (whether the marker maker always takes the
   largest is not confirmed yet).
   1811-3300: min(440÷2, 940÷2, 1090÷1, 760÷2, 500÷1) = min(220, 470, 1090, 380, 500) = 220.
   1812-5500: min(100÷2, 80÷2, 180÷1, 140÷2, 70÷1) = min(50, 40, 180, 70, 70) = 40.
   A size with 0 left gives 0, which is the rule above.
7. **Repeat until every left-to-cut value is 0.** Each marker is one row of the marker plan.
   **Goal (confirmed by the user): the fewest markers (rows) in the end.**

_More to come from the user._

## Example: a plan made by hand

Given by the user as an idea of how it is done, **not as the best plan** (the automatic plan should do as
well or better, that is with 9 markers or fewer). Order from the merged table (Last 2 digits): 1812-5300 730,
1811-3300 4410, 1812-5500 660. Table 8 m, Qty 0.55 m → at most 14 PCS.

| Marker | Ratio | PCS | 1812-5300 | 1811-3300 | 1812-5500 |
|---|---|---|---|---|---|
| 1 | 48:2, 50:2, 52:1, 54:2, 56:1 | 8 | 70 | 220 | 40 |
| 2 | 50:1, 52:1, 54:1, 56:1 | 4 | 30 | 280 | |
| 3 | 50:2, 54:2, 56:1 | 5 | 10 | | |
| 4 | 46:1, 50:1, 52:3, 58:1 | 6 | | 190 | |
| 5 | 44:1, 46:2, 54:1, 60:1, 62:1, 64:1 | 7 | | 40 | |
| 6 | 44:3, 46:2, 50:3, 52:2, 60:1 | 11 | | 10 | |
| 7 | 52:3, 54:1, 58:1 | 5 | | | 40 |
| 8 | 48:1, 52:1, 54:1, 56:1, 60:1 | 5 | | | 20 |
| 9 | 56:1, 58:1, 60:1, 64:1 | 4 | | | 10 |

9 markers; every left-to-cut value ends at 0. 1812-5300 (the first fabric-color) is finished in markers 1–3,
following the rules above: 70 plies → ratio floor(left ÷ 70); then 30 plies → 50:1, 52:1, 54:1, 56:1; then
10 plies → 50:2, 54:2, 56:1. Markers 1 and 2 are also used for 1811-3300 and 1812-5500 where no size is 0.

## Rules and limits

Known so far:
- Every size of every fabric-color must be cut: the "left to cut" rows reach 0 (see [marker-plan.md](marker-plan.md)).
- `PCS × Qty (BOM) ≤ table length` for every marker.
- One marker (ratio) can be shared by several fabric-colors, each with its own number of plies.

Still to learn from the user:
1. ~~Most plies in one lay?~~ **Answered: no limit in the plan.** The plan may use the largest plies
   (for example 280); at cutting, the cutter divides a big lay into heights they can handle.
2. Fewest plies in one lay.
3. ~~Over-cut allowed?~~ **Answered: no.** Left to cut never goes below 0. The goal is exactly 0.
4. Limit per size inside one marker (for example at most 3 of one size)?
5. Is sharing one marker between fabric-colors always wanted, or can each color have its own markers?
6. What matters most, in order: fewest markers, least fabric, fewest lays, least over-cut?
7. MARKER LENGTH: from the CAD system (Gerber, Lectra…) after planning, or estimated (for example PCS × Qty)?
8. Marker names (355346-1, -2 …): where does the number come from?

## Chosen approach (agreed with the user, 2026-12-11)

The user's idea: the first plies (70) were only a judgement, so let the computer put a value, build the full
plan, go back, change values, rebuild, and keep the best (fewest markers): optimize by trying, like
"backpropagation". Plies and ratios are whole numbers, so the matching methods are search methods, not
gradients:
1. **Search (backtracking, branch and bound):** follow the rules above to build a full plan for a plies value;
   go back and try other plies at each marker (values that bring sizes to exactly 0 first); stop a branch as
   soon as it needs more markers than the best plan found so far.
2. **Local search:** take the best plan, change one marker's plies, rebuild the rest, keep it if it needs
   fewer markers.
3. **CP-SAT (OR-Tools):** with all ratios found as candidates, choose the fewest markers and their plies
   exactly (linear once ratios are fixed), and prove no better choice exists among them.
First test: the hand-made 9-marker plan above.

**Built (2026-12-11): stage 1, the search** (`marker_planner.py`, server route `/api/plan`, button
"⚙ Auto plan" above the marker plan). It follows rules 1–7 above. At each marker it tries the plies that
bring a size of the focus fabric-color to exactly 0 (left ÷ 1 … left ÷ max PCS), keeping the largest plies for
each ratio. It goes back and tries the others, and stops a branch that cannot beat the best plan found. Best =
fewest markers, then fewest lays. Time limit 10 seconds. The most PCS = floor(table length ÷ the largest
Qty of the fabric-colors). The button replaces the typed ratios and plies (after asking); names, lengths and
colors stay.

Result on the order above (table 8 m → 14 PCS): **8 markers** (hand plan 9), 15 lays, all left-to-cut 0,
found in 1.5 s, and the whole search was finished. So no plan with fewer markers exists under these rules.
Trying every plies value (not only the exact ones) also gave 8.

Seen in the result: some markers have very few plies (1, 2, 5 or 6), for example 1812-5300 = 5 plies on a
1-PCS marker. **Answered by the user: that is fine.** The main requirement for one marker is
`PCS × Qty (BOM) ≤ table length`; there is no minimum plies or minimum PCS.
Stage 2 (local search) and stage 3 (CP-SAT) are not built yet.

**Built (2026-12-11): "✎ Manual" button** next to Auto plan. The user decided that manual means
**100% manual**: no help from the tool. The marker maker types the whole plan by hand. The calculations, the
left-to-cut rows and the red table-length check still work as usual.
(A "fill the row from the plies" helper was tried and removed at the user's request.)

**Rule (user, 2026-12-11): switching between Auto plan and Manual resets the marker plan.** Auto plan and
Manual are a switch; the active mode is lit and remembered (Manual by default). Changing the mode, after asking,
clears everything in the marker plan: every typed value (names, widths, lengths, ratios, TOTL PLIS…), every
fill color, and added, deleted or hidden rows and columns. Going to Auto plan resets only after the plan was
made, so a failed Auto plan changes nothing. Running Auto plan again while in Auto mode replaces only the
ratios and TOTL PLIS. Clicking Manual while in Manual mode does nothing.

## The fabric-color order changes the Auto plan (found by the user, 2026-12-14; not implemented)

The planner takes the ratios of each marker from the first fabric-color in the user's order that still has pieces
left, so a different order gives a different plan. **Requirement (user): the tool must find the best order too.**

Measured on 1812-5300 (730 pcs), 1811-3300 (4410), 1812-5500 (660), 14 PCS per marker:

| Order | Markers | Lays |
| --- | --- | --- |
| 5300, 3300, 5500 | 8 | 15 |
| 5300, 5500, 3300 | 7 | 14 |
| 5500 first (both orders) | 7 | 12 |
| 3300 first (both orders) | 7 | 11 |
| no fixed order: any color in focus at each marker (test script only) | 7 | 9 |

The last one was found within 10 seconds; its search did not finish, so 6 markers is not ruled out.

Open choice for the user: (A) try every order and keep the best, rules unchanged; or (B) let the planner choose
the color in focus at each marker (changes rule 1).

**The user's idea (2026-12-15): finish the fabric-color with the highest cut quantity first.** Tested (test
script only). On the user's numbers it gives the best single order (3300 first: 7 markers, 11 lays). On 60
made-up order sets of 3 colors (14 PCS per marker) it was **not reliable**: it had the fewest markers of all 6
orders in only 32 cases, and on average needed as many markers as a random order (8.03 against 8.02). Trying
all 6 orders averaged 7.57; also choosing the color at each marker averaged 7.53.

## Auto plan has 3 methods (user, 2026-12-15; built)

Clicking "Auto plan" asks which method to use:

1. **My colour order**: the rules above, with the order set by the ▲ ▼ arrows (how Auto plan worked before).
2. **Compare all colour orders**: one plan per order, the best is kept (fewest markers, then fewest lays). The
   message names the best order. With many colors only as many orders as fit in the time are tried.
3. **Choose the colour at each marker** (default): at every marker any fabric-color with pieces left can be the
   one the marker is built from (changes rule 1). It starts from the result of method 2, so it is never worse.

## Full markers: few plies (marker maker's complaint, 2026-12-31; built)

"The current ratio planning is not at the expected level." On the CON6 sheet (5 fabric-colors, 28 sizes, 6,636 pcs,
8 PCS on the table) one marker had **1 piece** and was laid 798 times. The fewest markers was the only real goal, so
such markers were accepted.

After the plan of the chosen method is made, a second method builds **full** markers: one piece at a time, choosing
sizes that several fabric-colors still need. Many plans are tried (some markers of the best one are taken out and made
again). It replaces the first plan when it has fewer plies; **every marker more than the first plan must save another
tenth of the plies** (`EXTRA_MARKER` in `marker_planner.py`). Nothing is cut beyond the order. Not used with "in my row
order" for several fabric-colors: that keeps the user's order.

| | Before | With full markers |
| --- | --- | --- |
| The CON6 order: markers | 20 | 19 to 21 |
| plies | 2,149 | 847 |
| plies in markers of 1 to 3 pieces | 1,253 | 14 |

On 44 orders (14 saved jobs, 30 made up) the new plan was used 34 times; plies 40,905 -> 21,524 (47% fewer), markers
465 -> 515, lays 817 -> 747. So it often asks for a few more markers. **To be confirmed by the marker maker.**

## Shell: split a marker, then fewest plies (user's manual plan for PO 355800, 2026-12-17; built)

When the plies could cut more pieces than fit on the table, the marker maker **splits the sizes over two markers**
instead of choosing other plies. PO 355800, shell 1845-8600, table 8 m (8 PCS per marker), sizes 44 to 62 =
30, 90, 210, 240, 330, 270, 150, 30, 30, 30:

| | By hand | Auto plan before |
| --- | --- | --- |
| Marker 1 | 120 plies: 48:1, 50:2, 52:2, 54:2, 56:1 (8 PCS) | the same |
| Marker 2 | 30 plies: 46, 48, 52, 54, 56, 58, 60, 62, one each (8 PCS) | 90 plies: 46, 48, 52 (3 PCS) |
| Marker 3 | 30 plies: 44:1, 46:2, 48:2, 52:2 (7 PCS) | 30 plies: 44, 54, 56, 58, 60, 62 (6 PCS) |
| Plies | **180** | 240 |

After marker 1, 30 plies would take 15 PCS. They are cut as 8 + 7 at the same 30 plies.

So for the shell, Auto plan first makes the plan as before, then searches again for a better one that may split a
marker like this. **Order of what is better: fewest markers, then fewest lays, then fewest plies** (all colors added).
If nothing better is found, the first plan stays. Other fabrics are planned as before: for stretch and interlining
the hand plans use shorter markers than Auto plan, and it is not known yet whether that is a rule.

## Implementation idea (for later)

This is the *cut order planning* (lay planning) problem. Planned approach: Google OR-Tools **CP-SAT**
(free, runs on this computer, no data leaves it).
- Chosen by the solver: the size ratios of each marker and the plies of each marker per fabric-color.
- Constraints: for every fabric-color and size, Σ plies × ratio = order quantity (or within the allowed
  over-cut); PCS ≤ floor(table length ÷ Qty); ply limits; ratio limits.
- Objective: the user's priorities above.
- Result written into the marker plan cells (names, ratios, TOTL PLIS); everything else is already calculated.

## POs copied from Excel (marker maker, 2026-12-18)

Marker makers often have all the PO pictures of a job in one Excel sheet. They copy them together and paste once. One picture can therefore hold several POs: the app cuts it at the white space into one screenshot per PO, and each becomes its own row in the PO table (Multiple POs jobs only), and a person checks that none is missing.

BOMs can be copied together the same way (2026-12-18): each bordered table becomes its own BOM. The "Wovens" and "Knits" section rows stay inside their BOM. Ctrl+V adds to the step that is open.

## Marker names (marker maker asked, 2026-12-18)

The team has no format for marker names, so the app makes one from the pattern details. A typed name always wins.

`style - fabric article - fabric - color - M number`

| Sheet | Example | Parts |
| --- | --- | --- |
| SHELL | `1541-1811-SHELL-M01` | BULK STY, shell article. No color: the shell colors share the markers |
| CON | `1541-1648-CON3-9904-M01` | article, CON + the fabric number in the pattern details, the fabric's color |
| CORDURA | `1541-1948-COR8-9904-M01` | |
| INTER | `1541-7902-INTF-9900-M01` | F or I from the pattern details |

Markers are numbered from 01 for each fabric, in row order. This format is the app's own suggestion: **confirm it with the marker maker.**

## Table length is per fabric (marker makers asked, 2026-12-18)

The cutting table length is **not the same for every fabric** (it is not always 8 m), so it is typed for each fabric-color of each sheet, in the sheet's fabric table. There is **no** shared table length and **no** "Auto plan all sheets" button any more (the team does not need it): Auto plan is run inside each sheet.

- A marker must fit the table of every fabric it has plies for. Markers shared by several fabrics (SHELL) are therefore limited by the fabric with the least room.
- The marker plan of a sheet opens when every fabric of that sheet has a table length.
- Jobs saved before this change had one length for the job: it is shown for each fabric until another is typed.

**The app remembers the lengths (user asked, 2026-12-18).** The length last typed for a fabric-color is saved in the database (table `fabric_table_lengths`), shared by all users **and all factories** (user, 2026-12-18: not one list per factory). A later sheet with the same fabric-color has it filled in, shown in green, for the marker maker to check; typing another replaces what is remembered. A job keeps the lengths it has: a later change does not alter it. Nothing is learned from the old one-length-per-job values. An administrator sees, corrects and deletes the remembered lengths under Settings → Table lengths (user asked, 2026-12-18).
