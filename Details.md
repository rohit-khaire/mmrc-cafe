# Details of the System

<img width="1600" height="1494" alt="Photo from Rohit Khaire (1)" src="https://github.com/user-attachments/assets/a7e06587-f816-48d3-b53f-96764c30cde0" />
<img width="1600" height="1372" alt="Photo from Rohit Khaire (2)" src="https://github.com/user-attachments/assets/7b163612-e1c3-4f0e-8057-beda3b4528bc" />
<img width="3396" height="3260" alt="Photo from Rohit Khaire (3)" src="https://github.com/user-attachments/assets/385d6b72-1881-4beb-a453-c0d861040715" />


## Employee

- Login: Sign in using username & password
- Notification: The food & beverages requests are visible here, which the user can Accept or Decline; Also one mail at 7PM and notification goes to the user for pending requests (which are neither accepted nor declined) and Auto debit happens from the Wallet
- Wallet: Keeps track for the balance available to the user (Virtual Currency: ₹) (Keep virtual currency in the form or ₹ only)
- History: To keep track, also we can limit it for the history of current month only ( As wallet is refilled on 1st day of Each Month)
- Food Delivery:
  - On-ground (counter collect):
    - The user opens the website and opens the camera to scan the scanner of the Caterer
    - After scanning the QR a option shows to fill the amount (Enter amount)
    - If balance is available then payment successful and proper balance deduction and update it to the required database so that caterer can also have track of amount of food he selled
    - The timestamp of this payment can help us know the category of this food (breakfast, lunch, evening tea) which can be later used in analytics part
  - On Desk/Cabin (online, without counter visit):
    - For Self:
      - Display Menu
      - Add to cart
      - Pay (No QR scanning Needed)
      - Request to caterer
    - Peon orders in behalf of Employee ( As any officer or senior officer instructs the peon or someone to bring food for him):
      - The peon goes to counter
      - Verbally tells the Name and food order
      - caterer serves the food & sends a request to that employee/officer
      - Approval & Currency deduction from that employee account, this request can be in pending status till the 7PM of today, and if the owner of that account doesn't accepts the request it will get auto debit

## Caterer

- Login
- Today's Menu with Price (The caterer only needs to select the available food for today's day from the foods which he previously added) (So he can also perform CRUD operations for Food, where he can provide food and it's price, which will be visible to employees who order online)
- History
- Dashboard for analytics (As this is optional, don't focus on it, main focus should be on functionality)
- Most important: My QR Code (Which will be scanned by employees to pay)
- Notification: Here the caterer recieves the online orders
- A system to select the employee who ordered the food (via someone like peon) and send a payment request to him

## Super Admin

- login
- Virtual Money Distribution:
   - Can set amount to be disbursed ( Same for everyone, but the employee who attempts for Sodexo coupon don't get food benefits, it is recorded in the employee management part) (Currently the virtual money is ₹1600 for each employee, where ₹1000 is strictly for food and it cannot be used for tea, and ₹600 is for tea, where the employee who has active Sodexo subscription don't get ₹1000 for food benefit in his wallet)
- CRUD operations:
  - Employee Management (Keep it restricted to only the information we need for this system, don't take unecessary details)
  - Vendor Management
  - Dashboards and Report Generation
