# EarlyLearn Hub Report Service (`services/reports`)

FastAPI service that fills official MSWDO `.docx` templates (`templates/reports/`) using live Supabase data under the caller's verified JWT/RLS and logs exports via `log_event`.

## 1. Environment Variables (`.env`)

Copy `services/reports/.env.example` to `services/reports/.env`:

```env
SUPABASE_URL=https://YOUR-PROJECT.supabase.co
SUPABASE_ANON_KEY=your-anon-key
SUPABASE_JWT_SECRET=your-supabase-jwt-secret
APP_ORIGIN=https://your-app.vercel.app,http://localhost:5173
RATE_LIMIT_PER_MIN=60
```

## 2. Run Locally (Windows PowerShell)

```powershell
cd services\reports
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
uvicorn main:app --host 0.0.0.0 --port 8001 --reload
```

Verify health endpoint:
```powershell
curl http://localhost:8001/health
# {"status":"ok"}
```

## 3. Run with Docker

```powershell
docker build -f services/reports/Dockerfile -t earlylearn-reports .
docker run --rm -p 8001:8001 --env-file services/reports/.env earlylearn-reports
```

Or with Docker Compose from `services/reports/`:
```powershell
docker compose up --build
```

## 4. Recommended Simple Container Hosting (Render / Railway / Fly.io)

1. Deploy `services/reports/Dockerfile` (build context: repository root so `templates/reports/` is copied).
2. Set the 5 environment variables above in the host dashboard (set `APP_ORIGIN` to your exact Vercel `https://...` URL).
3. Copy the resulting HTTPS URL (e.g. `https://earlylearn-reports.onrender.com`) into **Vercel → Project Settings → Environment Variables** as:
   - `VITE_REPORT_SERVICE_URL=https://earlylearn-reports.onrender.com`
4. Redeploy the Vercel frontend so `import.meta.env.VITE_REPORT_SERVICE_URL` is baked into the Vite bundle.
