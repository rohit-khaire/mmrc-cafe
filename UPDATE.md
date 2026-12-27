# MMRC Café update

Standalone source copy based on main 3f98082. No database migration is required.
Follow README.md for setup with Node 24 and Docker. Use npm ci to install locked dependencies.
Test with a separate database before deploying the client and server together.

## HR import

Under Employees, choose Import employees and download the template.
Use UTF-8 comma-separated CSV or the first worksheet in XLSX. Keep all eight headers.
Set Has Sodexo to Yes or No. Store IDs and passwords as text. Use unique temporary passwords.
Keep the spreadsheet private and remove it securely once credentials have been distributed.
Only use trusted files. Each upload accepts up to 500 employees and 2 MB.

Review rows before confirming. Keep the page open until the results appear.
Each successful row immediately creates an account and credits its wallet under the current rules.
There is no batch rollback. The first valid occurrence of a duplicate ID or login wins.
Existing usernames and conflicting employee IDs are checked by the server during creation.
Correct failed rows and retry only those. If interrupted, check the employee list first.

## Live updates and orders

Active screens refresh on events, reconnection, focus and return to the tab.
Visible online screens also check active live queries every ten seconds.
Finished shows the latest 50 delivered or cancelled online cabin orders for the caterer.
Counter retains its separate daily view.

Before release, open HR and caterer in different sessions. Submit and approve a food request.
Confirm both views update without refresh. In a separate test employee session, make a cabin order,
dispatch and deliver it, then make a counter payment. Check the delivery in Finished and the counter payment only in Counter and History.
Repeat while temporarily disconnecting one session and confirm it catches up on reconnect.
