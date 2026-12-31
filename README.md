# MMRC Café

A digital wallet and ordering system for the MMRC cafeteria. It replaces the paper currency. Employees order to their cabin or scan a QR code at the counter, the caterer delivers, and HR pays the caterer only for what was actually consumed.

- What it does and why: [details.md](details.md) and [the design](docs/superpowers/specs/2026-12-25-mmrc-cafe-design.md)
- Built with TypeScript, React, Node, Express and PostgreSQL

## Try it on your computer

You need [Node.js 24](https://nodejs.org) or newer and [Docker](https://www.docker.com).

```
npm install
npm run db:up
npm run dev
```

Open http://localhost:5173 and log in as **Super Admin** with `admin` / `admin`. Then:

1. Add an employee (Employees) and a caterer (Vendors).
2. Log in as the caterer in a private window. Send menu items to HR (Change menu).
3. Approve them as HR (Food requests).
4. As the caterer, tick today's items and open the café (Today's menu).
5. Log in as the employee, order something, or pay with the caterer's QR code (My QR).

Phones open the camera only on an https address or on `localhost`, so Scan & Pay needs the real server to be tried on a phone.

## Microsoft 365 sign-in

Employees and HR press **Sign in with Microsoft**. Username and password stay as the second option. Caterers are outside vendors, so they use only those.

### Show the demo (no Microsoft settings needed)

```
npm install
npm run db:up
npm run demo
```

Open http://localhost:5173, then:

1. Choose **Super Admin**, **Use username and password instead**, and log in with `admin` / `admin`.
2. Add an employee with an email. To show HR's sign-in too, add your email in the account window.
3. Log out, choose **Employee**, press **Sign in with Microsoft** and pick the employee.

The demo page stands in for Microsoft and asks for **no password**. It works only on this computer and must never be used for real.

### What to ask MMRC IT for

Send them this:

> Please register an app in Microsoft Entra ID for "MMRC Café".
> 1. App registrations, New registration. Supported accounts: **this organizational directory only** (single tenant).
> 2. Redirect URI, platform **Web**: `https://<cafe address>/api/auth/microsoft/callback`
> 3. Certificates & secrets, New client secret.
> 4. Token configuration, add the optional claim `email` to the ID token.
> 5. The app only signs people in (`openid`, `profile`, `email`). If users are not allowed to consent themselves, please grant admin consent.
>
> Then send us, securely: the **Directory (tenant) ID**, the **Application (client) ID**, the **client secret value** and the date it expires.

### Switch on the real sign-in

Put the three values in `.env` as `MS_TENANT_ID`, `MS_CLIENT_ID` and `MS_CLIENT_SECRET`, then start the app again. The redirect URI must be exactly `PUBLIC_URL` followed by `/api/auth/microsoft/callback`.

To try it on your computer first, ask IT to also add `http://localhost:5173/api/auth/microsoft/callback`, set `PUBLIC_URL=http://localhost:5173` in `.env`, and run `npm run dev`.

Microsoft has rules for how its sign-in button looks. To add their logo, download it from Microsoft's branding guidelines.

### How people are matched

- The email on the record in the café must be the person's Microsoft sign-in name or email address.
- The first sign-in links the two. Changing the email on a record removes the link and signs that person out.
- HR chooses **Super Admin** before pressing the button, after adding the email to that account.
- If someone's Microsoft account was deleted and made again, change their email, save, and change it back.
- Disabling someone in Microsoft 365 does not end a café login that is already open (employees stay in for 30 days). Delete them under Employees too.
- The client secret expires, in 24 months at most. Note the date and ask IT for a new one before then, or the button stops working. Passwords keep working.

## Run it for real

You need a server with Docker, an https address that employees' phones can reach, and a reverse proxy that provides the https.

1. Copy `.env.example` to `.env` and fill it in. Each setting is explained there.
2. Start everything: `docker compose -f docker-compose.prod.yml up -d --build`
3. Point the reverse proxy at `http://127.0.0.1:4000`. For nginx:

   ```nginx
   location / {
     proxy_pass http://127.0.0.1:4000;
     proxy_set_header Host $host;
     proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
     proxy_set_header X-Forwarded-Proto $scheme;
     proxy_read_timeout 1h; # keeps the live updates connected
   }
   ```

4. Check that `https://your-address/api/health` answers `{"ok":true}`. IT can watch this address.

Run only one copy of the app. A second one would not send live updates to people connected to the first. The money would still be right.

### Installing as an app

The website can be installed on phones and computers. It needs the https address.

- Android (Chrome): menu, then **Install app** or **Add to Home screen**.
- iPhone (Safari): Share, then **Add to Home Screen**.
- Laptop (Chrome or Edge): the install icon in the address bar.

Without a connection, opening the app shows an offline page. Balances, orders and payments are never stored on the device, so nothing can be ordered or paid offline. On iPhone, the installed app has its own login, separate from Safari.

The files are in `client/public` (`manifest.webmanifest`, `sw.js`, `offline.html`, `icons`). If you change `offline.html`, change the cache number in `sw.js` too.

### Before going live

- [ ] Log in as `admin` and change the password. The site reminds you until you do.
- [ ] `PUBLIC_URL` is the final https address. **It is printed inside the QR code**, so changing it later means printing again.
- [ ] Microsoft 365 sign-in is set up and tried with a real account, on a laptop, a phone browser and the installed app (see above).
- [ ] `SMTP_URL` is set. Without it, employees don't get email reminders or the email about 7 PM auto-debits, though the debit still happens.
- [ ] `BACKUP_FOLDER` is on another disk or a network folder, and a backup has been restored once as a trial (see below).
- [ ] Employees are added with their email and the Sodexo tick box checked with care. A change to Sodexo takes effect from next month.
- [ ] The caterer has printed the QR code from **My QR**.
- [ ] Only the reverse proxy can reach port 4000, and nobody can reach the database from outside.

### Sending actual email with Gmail

The app uses Gmail's SMTP server. Before starting it for real:

1. Sign in to your Gmail account, enable **2-Step Verification**, then create an **App Password** in your Google Account's Security settings. If Google Workspace policies disable App Passwords, ask the administrator to allow an SMTP relay instead.
2. Copy `.env.example` to `.env`. Replace `your-account` and `APP_PASSWORD` in `SMTP_URL` with your Gmail username and App Password (remove any spaces Google displays). Set `MAIL_FROM` to the same Gmail address. If your password has URL-reserved characters, percent-encode them.
3. Keep `.env` private and out of version control; never use your regular Gmail password. Restart the app after editing: `docker compose -f docker-compose.prod.yml up -d --build`.
4. Check `docker compose -f docker-compose.prod.yml logs app` for SMTP configuration errors. Test by sending an outstanding-balance reminder from the caterer Dashboard; employee emails must also be filled in.

The app checks pending requests every minute and queues a reminder at 5 PM India time for requests still awaiting an employee's response. The caterer's Dashboard button sends a balance reminder only when pressed. Emails are retried automatically if Gmail is temporarily unavailable.

### Updating

Take a backup, get the new version, then run the start command again. Database changes are applied by themselves at start.

```
docker compose -f docker-compose.prod.yml exec backup sh /scripts/backup.sh now
docker compose -f docker-compose.prod.yml up -d --build
```

### Backups

A backup is saved every night at 2 AM in `BACKUP_FOLDER` and kept for 35 days. `docker compose -f docker-compose.prod.yml logs backup` shows each one, or `BACKUP FAILED`.

### Restoring a backup

A restore always goes into a **new** database, so a mistake can't damage the current one.

```
docker compose -f docker-compose.prod.yml exec backup sh /scripts/restore.sh mmrc-cafe-2027-01-15-020000.dump mmrc_cafe_restored
docker compose -f docker-compose.prod.yml exec -e DATABASE_URL=postgres://mmrc@db/mmrc_cafe_restored app node dist/check.js
```

The second command compares every balance with its transactions and must say `OK`. Then set `DB_NAME=mmrc_cafe_restored` in `.env` and run `docker compose -f docker-compose.prod.yml up -d`. Payments made after the backup was taken are not in it.

### If HR sees a red warning on the Reports page

A stored balance differs from its transactions. This should never happen, and it usually means that someone changed the database by hand. Don't pay the caterer from the reports until it is explained. The transactions can't be edited or deleted, so they are the record to trust.

## How the money works

- Each wallet has a stored balance, and every change is also written to a permanent ledger. Both are saved together or not at all. A daily check compares them.
- Payments for one employee wait for each other, so two at the same moment can't spend the same money.
- Each payment carries a one-time key, so a double tap or a lost connection never charges twice. If someone leaves the page before the answer arrives, the website tells them about that payment before it lets them pay again.
- Amounts are whole paise, and days and months follow Indian time.
- On the 1st, unused money lapses and the new month's money is credited. HR can change the amounts from a future month (Employees, Monthly amounts). If the server was off at that moment, or at 7 PM, it catches up when it starts.

## Meeting refreshment accounts

HR ticks **Meeting refreshment account** when adding it. It gets no wallet money, every order needs a meeting name, and MMRC pays. The charges are part of **Caterer payable** and listed under **Meeting refreshments**. Caterers never collect them. The tick can't be changed later.

## Working on the code

| Folder | What's in it |
|---|---|
| `shared` | Rules both sides use: money, dates, validation, types |
| `server` | API, timed jobs, reports, database migrations |
| `client` | The website |
| `e2e` | Browser checks at phone and laptop size |

| Command | What it does |
|---|---|
| `npm test` | All unit and API tests, against real throwaway databases (needs `npm run db:up`) |
| `npm run test:e2e` | A full café day in a real browser. Uses Microsoft Edge, or Chrome with `E2E_BROWSER=chrome` |
| `npm run load -w server` | 50 payments a second for one minute |
| `npm run typecheck` | Type checks |

To change the database, add a new numbered file to `server/migrations`. Never edit one that has already run.
