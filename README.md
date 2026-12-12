# CrowdGuard AI

**Less Waiting. Smarter Queues.**

Digital token, counter recommendation, operator console, live admin dashboard, hourly crowd forecast, policy simulation, and public TV display built from [PRD.md](file:///c:/Users/Aakash/OneDrive/Desktop/crowdgaurdai/PRD.md), [SCREEN_SPECS.md](file:///c:/Users/Aakash/OneDrive/Desktop/crowdgaurdai/SCREEN_SPECS.md), [UI_UX_DESIGN.md](file:///c:/Users/Aakash/OneDrive/Desktop/crowdgaurdai/UI_UX_DESIGN.md), and [USER_FLOWS.md](file:///c:/Users/Aakash/OneDrive/Desktop/crowdgaurdai/USER_FLOWS.md).

## Running Locally

### 1. Backend (FastAPI)

```powershell
cd backend
python -m uvicorn app.main:app --reload --port 8000
```

- Uses SQLite (`backend/crowdguard.db`) by default, or set `DATABASE_URL` to a PostgreSQL connection string.
- Automatically seeds the 4 demo services (`D`, `W`, `A`, `V`), 4 counters (`C1`–`C4`), and sample branch activity on startup.

### 2. Frontend (React + Vite + Tailwind CSS)

```powershell
cd frontend
npm.cmd run dev
```

Vite proxies `/api/*` to `http://127.0.0.1:8000`.

### Screens

- `/` — Portal Home (Customer Join & Operations Portal)
- `/join` — Customer Service Selection (mobile-first, no login required)
- `/token/:id` — Live Customer Token Status (with full-screen "Your turn" alert)
- `/login` — Operations Portal Sign In
- **Operations Portal (all-in-one sidebar):**
  - `/admin` — Live Admin Dashboard
  - `/operator` — Counter Operator Console (`N` call next, `S` start, `C` complete, `R` recall)
  - `/display` — Public TV Display Board (dark theme, chime, QR code, Fullscreen toggle)
  - `/admin/forecast` — Hourly Crowd Forecast (simulated data)
  - `/admin/simulation` — Baseline vs CrowdGuard AI Comparison
  - `/admin/settings` — Counters & Services Configuration

### Demo Credentials

- **Operations Portal (Admin, Operator & TV Display):** `admin` / `admin123`

## Running Tests

```powershell
cd backend
python -m pytest -v
```
