# Activity log (the Logs page)

Only an Administrator can open the Logs page or read `/api/logs`. User guide is open to every role;
User management and Settings are for Administrators only.

What is recorded, with the person and the time:

| Type | Activities |
| --- | --- |
| Sign in | signed in, signed out, wrong password |
| Jobs | started a job, opened a job, finished a job, put a job back in progress, deleted a job, marked a marker sheet done |
| Uploads | uploaded or removed a PO, BOM or pattern details screenshot |
| Approvals | approved or withdrew the approval of the PO table, the BOMs, the pattern details |
| Downloads | downloaded the PO Excel file or a marker sheets Excel file |
| Users | added, changed (what changed, never a password itself) or deleted a user |
| Settings | added, renamed or deleted a country or factory |

A failed sign-in keeps the username only when that user exists (people sometimes type their password
into the username box). Writing the log never stops the action itself: if it fails, the action still works.
Name and username are copied into the row, so the log stays readable after a user is deleted.

**Keeping it small** (user asked, 2026-12-21): lines older than 12 months are deleted by the app itself, when it
starts and then about once a day (`KEEP_MONTHS` in `backend/activity.py`). At the real pace (about 80 lines a day,
200 bytes each) the table stays around 10 MB. The Logs page filters only go back 90 days, so nothing visible is lost.
Old lines are not saved anywhere; if they should be kept, export them before they are deleted.
