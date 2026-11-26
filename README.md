# mannat-portfolio-api
REST API for the portfolio: contact form, guestbook (The Guest Wall), and visit counters (MongoDB).

This repo is usually cloned **next to** `mannat-portfolio` (same parent folder), not inside it. From the portfolio folder use `npm run api:start` (see that repo’s README), or `cd ../mannat-portfolio-api` then `npm start`.

## Quick start (MongoDB Atlas)

1. Copy **`.env.example`** to **`.env`** (`.env` is gitignored).
2. Set **`MONGODB_URI`** to your Atlas SRV string. Use your real DB user password in place of `YOUR_DB_PASSWORD`.  
   - If the password contains `@ # : / ?` etc., [URL-encode it](https://www.mongodb.com/docs/manual/reference/connection-string/) in the URI.  
   - Keep a **database name** in the path (e.g. `...mongodb.net/portfolio?...`) so data is stored in that database.
3. In Atlas: **Network Access** → allow your IP (or `0.0.0.0/0` for testing). **Database Access** → user must have read/write on that database.
4. Set **`ALLOWED_ORIGIN`** to the exact browser origin (one value), e.g. `http://localhost:5173` locally or `https://mmannat.github.io` in production.
5. Set **`SALT`** (random secret for hashing visitor IPs) and **`ADMIN_TOKEN`** (moderation).
6. Run: `npm install` then `npm start`.

Use your real Atlas URI from the Atlas UI (do not commit it). Shape:

`mongodb+srv://USER:PASSWORD@YOUR_CLUSTER.mongodb.net/portfolio?retryWrites=true&w=majority`

## Env
| Variable | Required | Description |
|----------|----------|-------------|
| `MONGODB_URI` | yes | Atlas connection string |
| `ALLOWED_ORIGIN` | yes | Exact allowed CORS origin (scheme + host + port) |
| `SALT` | yes | Secret used to HMAC-hash visitor IPs |
| `ADMIN_TOKEN` | yes* | Secret for Guest Wall Admin login only (`POST /api/admin/login`). Use 32+ random chars. Never in frontend/URLs. |
| `RESEND_API_KEY` | yes* | Resend API key for contact-form email alerts |
| `NOTIFY_EMAIL` | yes* | Inbox that receives contact notifications |
| `PORT` | no | Defaults to `3001` locally; **Render sets `PORT` automatically** |
| `LISTEN_HOST` | no | Defaults to `0.0.0.0` (needed for Render/Docker-style hosts) |

## Deploy to production (Render)

See **[DEPLOY-RENDER.md](./DEPLOY-RENDER.md)** for step-by-step Render setup and how to point the **`mannat-portfolio`** frontend at the live API (`VITE_API_BASE`).

## Guestbook / Admin
- `GET /api/guestbook` — approved entries only
- `POST /api/guestbook` — submit doodle (starts **pending**; honeypot field `website`)
- `POST /api/admin/login` — exchange `ADMIN_TOKEN` for a short-lived Bearer session
- `POST /api/admin/logout` — revoke that session
- `GET /api/admin/session` — check Bearer session
- `GET /api/guestbook/pending` — admin list (`Authorization: Bearer <session>`)
- `GET /api/guestbook/approved` — admin list
- `POST /api/guestbook/:id/approve` — admin approve
- `PATCH /api/guestbook/:id` — admin edit `name` and/or `message` (API only; Bearer session required)
- `DELETE /api/guestbook/:id` — admin delete

