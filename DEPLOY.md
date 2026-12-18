# Deploying TECH ARENA 2.0 (CYBERXCAPE) to Cloud Run

## Why single-instance configuration is required

The Express server holds live competition state in memory and coordinates real-time phase changes, timers, anti-cheat strikes, and Server-Sent Events (`/api/participant/stream`, `/api/admin/stream`) from a single process. Running more than one container instance causes SSE disconnects and split-brain state, so Cloud Run **must** be pinned to **min = 1, max = 1** with **CPU always allocated**.

---

## Required Cloud Run service settings

| Setting | Value | Reason |
|---|---|---|
| Minimum instances | `1` | Eliminates cold starts mid-event and keeps in-memory state + timers warm |
| Maximum instances | `1` | Prevents split-brain SSE streams and conflicting writes across containers |
| Concurrency | `1000` | Allows 200+ concurrent SSE streams + API bursts on the single instance |
| Request timeout | `3600` seconds | Prevents Cloud Run from closing long-lived SSE connections early |
| CPU allocation | **CPU is always allocated** (`--no-cpu-throttling`) | Keeps background Stage 2 grading, Supabase write-behind flush, and timers responsive between HTTP requests |
| Resources | `2 vCPU`, `1 GiB` RAM | Smoothly handles 60–120 concurrent participants and Stage 2 child-process sandboxes |

---

## Required environment variables & secrets

Set these on your Cloud Run service (or Secret Manager bindings):

- `NODE_ENV=production`
- `ADMIN_ID` (e.g., `ADMIN`)
- `ADMIN_PASSWORD` (**required** in production — server refuses to start without a real password)
- `CYBERXCAPE_HMAC_SECRET` (**required** in production — long random string for session & leaderboard HMAC proofs)
- `SUPABASE_URL` (e.g., `https://your-project.supabase.co`)
- `SUPABASE_SERVICE_ROLE_KEY` (Supabase `service_role` / secret key; server-only)
- `GEMINI_API_KEY` (optional — enables Gemini AI extraction for scanned/complex PDFs in **Import from PDF**)
- `GEMINI_MODEL` (optional — defaults to `gemini-4-hydrogen`; set this to any supported Gemini model ID from your API key's model list if you want to override the PDF extraction model)

> **Note:** Before deploying with Supabase, run [`supabase/schema.sql`](supabase/schema.sql) in the Supabase SQL Editor (or run the `alter table ... add column if not exists` statements if upgrading an existing database).

---

## One-command Cloud Run update (`gcloud`)

Replace `SERVICE_NAME` and `REGION` with your Cloud Run service name and region:

```bash
gcloud run services update SERVICE_NAME \
  --region=REGION \
  --min-instances=1 \
  --max-instances=1 \
  --concurrency=1000 \
  --timeout=3600 \
  --no-cpu-throttling \
  --cpu=2 \
  --memory=1Gi
```

And to verify the deployed settings:

```bash
gcloud run services describe SERVICE_NAME --region=REGION \
  --format="table(spec.template.metadata.annotations['autoscaling.knative.dev/minScale'],spec.template.metadata.annotations['autoscaling.knative.dev/maxScale'],spec.template.spec.containerConcurrency,spec.template.spec.timeoutSeconds,spec.template.spec.containers[0].resources.limits)"
```

## Health & multi-instance check

After deploying, verify `GET /api/health`:

- `ok: true`
- `storage: "supabase"`
- `dbStatus.lastError: null`
- `multiInstanceConflict.active: false`
