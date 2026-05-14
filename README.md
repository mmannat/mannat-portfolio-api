# mannat-portfolio-api
REST API for portfolio: contact form + **Typing PRO** leaderboard (MongoDB).

This repo is usually cloned **next to** `mannat-portfolio` (same parent folder), not inside it. From the portfolio folder use `npm run api:start` (see that repo’s README), or `cd ../mannat-portfolio-api` then `npm start`.

## Quick start (MongoDB Atlas)

1. Copy **`.env.example`** to **`.env`** (`.env` is gitignored).
2. Set **`MONGODB_URI`** to your Atlas SRV string. Use your real DB user password in place of `YOUR_DB_PASSWORD`.  
   - If the password contains `@ # : / ?` etc., [URL-encode it](https://www.mongodb.com/docs/manual/reference/connection-string/) in the URI.  
   - Keep a **database name** in the path (e.g. `...mongodb.net/portfolio?...`) so data is stored in that database.
3. In Atlas: **Network Access** → allow your IP (or `0.0.0.0/0` for testing). **Database Access** → user must have read/write on that database.
4. Set **`CORS_ORIGINS`** (comma-separated). For local + GitHub Pages, use:  
   `https://mmannat.github.io,http://localhost:5173,http://127.0.0.1:5173`  
   Any **`http://localhost:*`** or **`http://127.0.0.1:*`** origin is also allowed in code for development.
5. Run: `npm install` then `npm start`.

Use your real Atlas URI from the Atlas UI (do not commit it). Shape:

`mongodb+srv://USER:PASSWORD@YOUR_CLUSTER.mongodb.net/portfolio?retryWrites=true&w=majority`

## Env
| Variable | Required | Description |
|----------|----------|-------------|
| `MONGODB_URI` | yes | Atlas connection string |
| `CORS_ORIGINS` | no | Comma-separated allowed origins (defaults include GitHub Pages + local Vite) |
| `PORT` | no | Defaults to `3001` locally; **Render sets `PORT` automatically** |
| `LISTEN_HOST` | no | Defaults to `0.0.0.0` (needed for Render/Docker-style hosts) |

## Deploy to production (Render)

See **[DEPLOY-RENDER.md](./DEPLOY-RENDER.md)** for step-by-step Render setup and how to point the **`mannat-portfolio`** frontend at the live API (`VITE_API_BASE`).

## Typing PRO leaderboard
- `GET /api/typing-scores?duration=30` — top 5
- `POST /api/typing-scores` — body: `{ name, duration: 30, netWpm, grossWpm, accuracy }`

Scores are stored in the **`typingscores`** collection (Mongoose model `TypingScore`).

