# Deploy `mannat-portfolio-api` on Render (Node + MongoDB Atlas)

Your GitHub Pages site (`https://mmannat.github.io/mannat-portfolio/`) sends API requests to whatever URL is baked in at **build time** as `VITE_API_BASE` in the **portfolio** repo. This API must be reachable over **HTTPS** and must allow that origin in **CORS**.

## Prerequisites

- MongoDB Atlas cluster and a database user (password stored only in Atlas / Render, never in git).
- Atlas **Network Access**: allow Render (often easiest to allow **`0.0.0.0/0`** for a small public API; tighten later if you prefer).
- Connection string in the form  
  `mongodb+srv://USER:PASSWORD@cluster...mongodb.net/DATABASE?retryWrites=true&w=majority`  
  URL-encode special characters in the password.

## Environment variables (Render → Web Service → Environment)

| Name | Value | Notes |
|------|--------|--------|
| `MONGODB_URI` | *(paste from Atlas)* | Required. Do not commit to git. |
| `ALLOWED_ORIGIN` | `https://mmannat.github.io` | Exact origin only (no path). Required for the live Guest Wall. |
| `SALT` | *(long random secret)* | Required. Used to hash visitor IPs. Never commit. |
| `ADMIN_TOKEN` | *(long random secret)* | Required for approve/delete moderation. Never commit. |
| `RESEND_API_KEY` | *(from Resend dashboard)* | Contact form email notifications. Never commit. |
| `NOTIFY_EMAIL` | *(your inbox)* | Where contact alerts are sent. |
| `PORT` | *(optional)* | Render sets `PORT` automatically; you usually **do not** need to set it. |

## Create the Web Service (click-by-click)

1. Sign in at [render.com](https://render.com) and open the **Dashboard**.
2. Click **New +** → **Web Service**.
3. Connect your **GitHub** account if prompted, then select the **`mmannat/mannat-portfolio-api`** repository (push the repo to GitHub first if it is not listed).
4. Configure the service:
   - **Name:** e.g. `mannat-portfolio-api` (this affects your URL: `https://mannat-portfolio-api.onrender.com`).
   - **Region:** choose closest to you.
   - **Branch:** `main`.
   - **Runtime:** **Node**.
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
5. Under **Environment**, add **`MONGODB_URI`**, **`ALLOWED_ORIGIN`**, **`SALT`**, and **`ADMIN_TOKEN`**.
6. Click **Create Web Service** and wait for the first deploy to finish.
7. Open Render’s **URL** for the service and test:
   - `GET https://YOUR-SERVICE.onrender.com/api/health` → `{ "ok": true, ... }`.

## Connect the portfolio (GitHub Pages)

1. In **`mannat-portfolio`**, set **`VITE_API_BASE`** to your Render URL **with no trailing slash**, e.g.  
   `https://mannat-portfolio-api.onrender.com`
2. Rebuild and publish the static site (env vars are inlined at build time in Vite).

## Free tier note

Render free web services **spin down** after idle time; the first request after sleep can take **30–60+ seconds**.

## Troubleshooting

- **CORS errors in the browser:** Ensure `ALLOWED_ORIGIN` is exactly `https://mmannat.github.io` (no path; origin has no `/mannat-portfolio` suffix).
- **502 / connection errors:** Check Render **Logs** and Atlas **Network Access**.
- **Guestbook submissions rejected:** Drawings must be webp/png/jpeg base64 under 100 KB; body limit is 200 KB.
