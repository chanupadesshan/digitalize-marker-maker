# Knowledge

How marker making works in our cutting room, written down so the software can follow it.
Plain language first; the rules the code must follow are marked **Rule**.

| File | What it covers |
|---|---|
| [workflow.md](workflow.md) | The steps from PO screenshots to sheets, and where each number comes from |
| [marker-plan.md](marker-plan.md) | The marker plan table (SHELL-INT sheet): every column and how the cells are calculated |
| [marker-making-process.md](marker-making-process.md) | How our marker makers build a plan by hand: to be automated later |
| [glossary.md](glossary.md) | Words used in the sheets |
| [chatbot.md](chatbot.md) | What the chatbot may read from the database, and who may ask what |

Status: the marker plan calculations are built (`frontend/src/job/marker-plan.ts`). Automatic marker creation, stage 1 (the
search), is built (`backend/marker_planner.py`, the "⚙ Auto plan" button). It follows
[marker-making-process.md](marker-making-process.md). Stages 2 and 3 (local search, CP-SAT) are not built yet.


## Project layout

- `frontend/`: TypeScript (Vite). Sources are in `frontend/src/`. After changing them, run `npm run build`
  in `frontend/`; the server serves the built `frontend/dist/`. `start.bat` builds it on first run.
- `backend/`: Python (Flask). `python backend/app.py` serves the app and the `/api` routes on port 3000.
  Settings and the OpenRouter key go in `backend/.env`.
- Users live in PostgreSQL (`users` table, created on start). The first administrator is made from `APP_USER` /
  `APP_PASSWORD` in `backend/.env` when the table is empty; after that, manage users on the User management page.
  Start the database with `docker compose up -d db` (password in the root `.env`, `DATABASE_URL` in `backend/.env`).
