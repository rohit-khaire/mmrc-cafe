# MMRC Café
Install Node.js (LTS) and PostgreSQL 18 first. Then open Command Prompt in this folder:

    npm install
    npm run setup     # asks your PostgreSQL password, prints the admin password
    npm start         # then open http://localhost:3000

Checks: `npm test`, and `npm run loadtest -- admin YourPassword` while the app is running.
