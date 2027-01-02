### 1. How to test the full Docker setup on your PC

1. Open **Docker Desktop** and wait until it shows **Engine running**.
2. In `.env`, make sure these are set for local testing:
   ```env
   PUBLIC_URL=http://localhost:4000
   DB_PASSWORD=ChooseALongLocalPassword123
   APP_ADDRESS=127.0.0.1:4000
   TRUST_PROXY=0
   ```
   *(Use `TRUST_PROXY=0` when testing directly without Nginx; IT will use `TRUST_PROXY=1` on the real server with Nginx.)*
3. Build and start everything:
   ```powershell
   docker compose -f docker-compose.prod.yml up -d --build
   ```
4. Check health and test:
   ```powershell
   docker compose -f docker-compose.prod.yml ps
   ```
   Wait until `db` and `app` show **`healthy`**, then open **http://localhost:4000** (and verify **http://localhost:4000/api/health** returns `{"ok":true}`).
5. Optional quick checks:
   ```powershell
   docker compose -f docker-compose.prod.yml logs -f app
   docker compose -f docker-compose.prod.yml exec backup sh /scripts/backup.sh now
   ```
   You should see a `.dump` file appear in your `backups/` folder.
6. When done testing:
   ```powershell
   docker compose -f docker-compose.prod.yml down
   ```
   *(Data stays saved. Only use `down -v` if you specifically want to delete the local test database.)*

> Remember: when you go back to normal local dev (`npm run dev`), change `PUBLIC_URL` back to `http://localhost:5173`. And keep `.env` private - never share it.

---

### 2. How to give it to someone else

#### **Option A — Recommended: Give the repo code + commands**
Best if their Linux server has internet access.
- Give IT the repository (via Git, or a zip **excluding** `.env`, `node_modules`, `dist`, `backups`, and `*.dump`).
- On the Linux server, IT runs:
  ```bash
  cp .env.example .env
  # Edit .env with real PUBLIC_URL (https://...), DB_PASSWORD, SMTP_URL, MAIL_FROM,
  # BACKUP_FOLDER, TRUST_PROXY=1, and optional MICROSOFT_* settings
  docker compose -f docker-compose.prod.yml up -d --build
  docker compose -f docker-compose.prod.yml ps
  ```
- Point Nginx (HTTPS) to `http://127.0.0.1:4000` with `proxy_read_timeout 1h;`, then log in as `admin` and change the default password.

#### **Option B — Pre-built Docker image (`.tar`)**
Best if the Linux server has **no internet** or IT does **not** want source code on the server.
1. On your PC (after building and testing in Step 1):
   ```powershell
   docker save -o mmrc-cafe-image.tar mmrc-cafe
   # Also export Postgres if the target Linux server has no internet:
   docker save -o postgres-18-alpine.tar postgres:18-alpine
   ```
2. Share these files with IT:
   - `mmrc-cafe-image.tar` (and `postgres-18-alpine.tar` if offline)
   - docker-compose.prod.yml (remove the `build: .` line so it uses the loaded `image: mmrc-cafe` instead of trying to rebuild)
   - `scripts/` folder (`backup.sh` and `restore.sh`)
   - .env.example
3. On their Linux server, IT runs:
   ```bash
   docker load -i mmrc-cafe-image.tar
   # docker load -i postgres-18-alpine.tar   # only if offline
   cp .env.example .env                      # fill in production values
   docker compose -f docker-compose.prod.yml up -d
   ```
*(Note: images built on a standard Windows PC are `linux/amd64`, which matches normal x86_64 Linux servers. If IT uses an ARM64 server, Option A is easier since it builds natively for their CPU.)*