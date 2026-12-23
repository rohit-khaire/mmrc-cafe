# MMRC Café
Install Node.js (LTS) and PostgreSQL 18 first. Then open Command Prompt in this folder:

    npm install
    npm run setup     # asks your PostgreSQL password, prints the admin password
    npm start         # then open http://localhost:3000

Checks: `npm test`, and `npm run loadtest -- admin YourPassword` while the app is running.

## Upgrading from v5
Copy the old `.env` file into this folder first (without it, existing passwords and PINs stop working). Then run `npm install`, `npm run migrate`, `npm start`.
