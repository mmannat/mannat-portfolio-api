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
| `CORS_ORIGINS` | `https://mmannat.github.io,http://localhost:5173,http://127.0.0.1:5173` | Comma-separated, **no spaces** unless trimmed in dashboard (spaces after commas are OK; server trims). |
| `PORT` | *(optional)* | Render sets `PORT` automatically; you usually **do not** need to set it. |

If you omit `CORS_ORIGINS` on Render, the server still defaults to GitHub Pages + local Vite origins (see `server.js`).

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
5. Under **Environment**, click **Add Environment Variable** and add **`MONGODB_URI`** with your Atlas URI.
6. Add **`CORS_ORIGINS`** with exactly:
   ```text
   https://mmannat.github.io,http://localhost:5173,http://127.0.0.1:5173
   ```
7. Click **Create Web Service** and wait for the first deploy to finish.
8. Open Render’s **URL** for the service (e.g. `https://mannat-portfolio-api.onrender.com`) and test in a browser or terminal:
   - `GET https://YOUR-SERVICE.onrender.com/api/health` → should return JSON `{ "ok": true, ... }`.
   - `GET https://YOUR-SERVICE.onrender.com/api/typing-scores?duration=30` → should return `{ "top": [...] }` (maybe empty).

## Connect the portfolio (GitHub Pages)

1. In **`mannat-portfolio`**, set **`VITE_API_BASE`** to your Render URL **with no trailing slash**, e.g.  
   `https://mannat-portfolio-api.onrender.com`
2. Rebuild and publish the static site (env vars are inlined at build time in Vite), for example:
   ```bash
   cd mannat-portfolio
   VITE_API_BASE=https://YOUR-SERVICE.onrender.com npm run build
   npm run deploy
   ```
   Or create a **local** `.env.production` (do not commit secrets; the API URL is public) containing that line and run `npm run build` then `npm run deploy`.

3. On the live site, open **Interactive Lab**, confirm the leaderboard loads, run a test, and confirm the score appears after refresh.

## Free tier note

Render free web services **spin down** after idle time; the first request after sleep can take **30–60+ seconds**. Upgrade or use a keep-alive ping if you need instant responses.

## Troubleshooting

- **CORS errors in the browser:** Ensure `https://mmannat.github.io` is in `CORS_ORIGINS` (no path; origin has no `/mannat-portfolio` suffix).
- **502 / connection errors:** Check Render **Logs** and Atlas **Network Access**.
- **Leaderboard still localhost:** Rebuild the frontend with `VITE_API_BASE` set; old `dist` on `gh-pages` will still point at localhost.
