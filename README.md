# Digitalize Marker Maker

A web app that semi-automates apparel marker making: from PO screenshots to a marker plan in Excel.

## Workflow

1. **Sign in** and create a job: Single PO or Multiple POs
2. **POs**: upload the PO screenshots, check the sizes and quantities, approve
3. **BOM**: upload the BOM screenshots, check the fabrics and colors, approve
4. **Pattern details**: upload them, answer the questions (interlining, Cordura), approve
5. **Marker sheets**: open a sheet (Shell, Contrast, Interlining), type the cutting table length, use **Auto plan** or **Manual**
6. **Download** the Excel file

## Tech

| Part | Technology |
| --- | --- |
| Reading the screenshots | Qwen3-VL 235B, through OpenRouter |
| Marker planning | Branch and bound search (Python) |
| Backend | Python 3.12, Flask |
| Frontend | TypeScript, Vite |
| Database | PostgreSQL 16 |
| Excel files | openpyxl |

## Setup

Create two files. They hold passwords and keys, so they are in `.gitignore`. Never commit them.

**`.env`** (next to `docker-compose.yml`)

```ini
POSTGRES_PASSWORD=choose-a-database-password
```

**`backend/.env`**

```ini
OPENROUTER_API_KEY=your-openrouter-key
APP_USER=admin
APP_PASSWORD=choose-an-admin-password
SECRET_KEY=any-long-random-text

# Only needed when running without Docker
DATABASE_URL=postgresql://markerplan:choose-a-database-password@127.0.0.1:5433/markerplan
```

`APP_USER` and `APP_PASSWORD` are the first admin account, made on the first start. There is no default password: without `APP_PASSWORD` no admin is made. After that, change passwords on the User management page.

## Run with Docker

Open Docker Desktop, then:

```powershell
docker compose up --build -d
```

Open http://localhost:5173

To stop:

```powershell
docker compose down
```

## Run without Docker (Windows)

You need Python 3.12, Node.js and PostgreSQL. The database can be the Docker one: `docker compose up -d db`.

First time only:

```powershell
python -m venv .venv
```

```powershell
.venv\Scripts\pip install -r backend\requirements.txt
```

Then:

```powershell
.\start.bat
```

Open http://localhost:3000

`start.bat` builds the frontend only if it was never built. After changing the frontend, run `npm run build` in `frontend`.

## Where the jobs are saved

Jobs save by themselves and are listed on the Create job page.

| Data | Where |
| --- | --- |
| Job details, marker plans, users | PostgreSQL (Docker volume `pgdata`) |
| PO, BOM and pattern screenshots | The folder `MarkerPlanData`, next to the project folder |

To keep the screenshots somewhere else with Docker, add a line like `MARKERPLAN_DATA_DIR=D:/MarkerPlanData` to the `.env` next to `docker-compose.yml`. Without Docker, set `DATA_DIR` in `backend/.env`.

Back up both: the database and the `MarkerPlanData` folder. `docker compose down` keeps the data. **Never run `docker compose down -v`: it deletes the database.**

## Folders

| Folder | What is in it |
| --- | --- |
| `backend/` | Flask API, AI reading, Auto plan, Excel export |
| `frontend/` | The web pages |
| `knowledge/` | The marker making rules, written down. Read these before changing the logic |

## Notes

- PO, BOM and pattern screenshots are sent to OpenRouter to be read.
- Auto plan never cuts more pieces than were ordered.
- A person checks and approves every step.
