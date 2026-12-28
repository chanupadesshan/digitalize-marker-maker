# Saved jobs (user, 2026-12-16; built)

Until now a job lived only in the browser tab, and starting a new job deleted the old one. A dashboard needs the jobs
kept, so the user asked for: jobs in **PostgreSQL** (the database that already has the users) and the screenshots in a
**folder outside the codebase**. No MinIO for now.

## What is kept

| Data | Where |
| --- | --- |
| PO quantities, BOM, pattern details, answers, approvals, sheets, marker plans | PostgreSQL, table `jobs` |
| PO, BOM and pattern screenshots | `MarkerPlanData/jobs/<job id>/`, next to the project folder (`DATA_DIR`) |
| Excel files | Not kept: they are made again from the job |

## How it works

- A job is saved **by itself**, about a second after a change. There is no Save button; the job page says
  "Saved" or why it could not be saved.
- A job is made when its first PO is in the table. An empty job is not saved.
- Starting a new job, **Remove all**, opening another job and signing out save the open job first.
- **Create job** lists the jobs, newest change first: POs, pieces, status, who made it, factory, last change,
  with search and In progress / Done filters. **Edit** continues a job where it was left, **Mark done** closes it,
  **Delete** removes the job and its screenshots. The Dashboard does not list the jobs (user, 2026-12-16).
- Status is the step the job is on (Checking POs, BOM, Pattern details, Marker sheets), or Done once a person marks it.

## Who sees what

| Role | Sees | Can open, change, delete |
| --- | --- | --- |
| Administrator | **My jobs** tab (opens first): their own. **All jobs** tab: everyone's | Every job, but the app asks first when it is someone else's |
| Marker creator | Their own jobs | Their own jobs |
| Dashboard viewer | Every job, as a list | Nothing |

## Two people on one job

Each save carries the number of the version it started from. If the job was changed somewhere else in the meantime,
the save is refused and the person is told to open the job again, so nobody's work is silently overwritten.

## Finishing a job (user, 2026-12-16; built)

- Every marker sheet has a **Done** button (top and bottom of the sheet). A finished sheet shows a tick; **Undo** takes it back.
- After Done, the app offers the next sheet that is not done. When all sheets are done it offers **Finish job**.
- **Finish job** marks the job Done, closes the sheets and goes back to Create job.
- Before it finishes, the app asks: **Download all sheets and finish** or **Finish without downloading** (or Not yet),
  for Single PO and Multiple POs alike. If the Excel file cannot be made, the job is not finished. (User, 2026-12-17.)
- **Create job** shows the saved jobs as a table under the two job types, with **Edit** (opens the job again) and **Delete**.

## Dashboard (user, 2026-12-16; built)

Numbers and charts over the saved jobs, no list of jobs:

- The user wants it colorful and detailed (a first plain version in one color was turned down).
- Numbers: jobs, purchase orders, pieces planned, done, in progress, active factories.
- Charts: jobs created over time (done and in progress), where the jobs are now (step), pieces by factory,
  jobs by country, top marker creators, single or multiple POs, top styles by pieces, a factory details table.
- Filters for all of them at once: period (by the day the job was created), country, factory, person.
- Administrator and Dashboard viewer count every job. A marker creator counts only their own jobs.
- The factory and country of a job are those of the person who made it, as they are set now.

### Two tabs: Overview and Insights (user, 2026-12-28; built)

The user found the page had too many cards and charts to give an insight. **Overview** keeps the numbers and charts as
they were. **Insights** answers three questions in one sentence each, with only what is behind the answer: what needs
attention (jobs with a problem first, then those to check), are we using fabric well (over the BOM, lowest efficiency),
and how much work is done (done, and at which step the rest waits). Drawn as the trade knows them: hang tags, a measuring tape with a pin at the BOM, a sewing line with a station for each step (user asked for a more creative look, 2026-12-28). Nothing on it moves. The filters apply to both tabs. Where MARKER EFF or
MARKER LENGTH is not typed, it says so and does not guess.

### Less on the Overview tab (user, 2026-12-28; built)

The user asked to remove what is not needed. Overview now has 4 job numbers (jobs, pieces planned, done, in progress),
marker efficiency and fabric against the BOM (number and chart of each: the user asked to keep them), jobs
created over time, top marker creators, top styles and the factory details table. Removed, because Insights says it or
it only repeats another number: not planned yet, markers made, can we start cutting, jobs by status, where
the jobs are now, plies and markers by style, pieces by factory, jobs by country, single or multiple POs, and the
purchase order and factory cards. The two sections below say what the Dashboard showed before.

### Markers and fabric on the Dashboard (user, 2026-12-17; built)

The user asked for the columns of the marker sheets (MARKER EFF and the others) on the Dashboard, as numbers that help
with the next decision. With every save the page works out a short summary of the job's marker sheets (the same
calculations as the sheets) and the server keeps it in `jobs.metrics`. Per fabric-color of each sheet:

- Markers = marker rows with TOTL PLIS for it. Plies = sum of TOTL PLIS. Cut = sum of PCS x TOTL PLIS.
- Not planned = order minus planned, added over the sizes that are short. Over cut = the same for sizes with too many.
- Marker efficiency = average of the typed MARKER EFF, weighted by the pieces each marker cuts.
- Used per piece = USED FABRIC / CUT QTY. It is compared with the BOM Qty **only when every marker of the fabric has
  a MARKER LENGTH**; a part of the markers would give a wrong answer.

Shown as charts, not as tables or lists of text (user, 2026-12-17): can we start cutting (one bar per job, a click shows
why not), jobs by status, efficiency by fabric, BOM against marker fabric per piece, plies and markers by style.

The reasons of a job are: a fabric that would not be cut, pieces with no marker yet, over cutting, a fabric that uses
more per piece than the BOM (with the extra meters for the order), and marker length or efficiency not typed.

- Finish job: if a fabric or a PO color is in no sheet (or in two), the sheets being done is not enough.
  The app lists what is wrong and asks first (Not yet / Finish anyway). Found 2026-12-17 with manual sheets.
