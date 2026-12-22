# Details of the System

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
      - Pay
      - Request to caterer
    - Peon orders in behalf of Employee ( As any officer or senior officer instructs the peon or someone to bring food for him):
      - The peon goes to counter
      - Verbally tells the Name and food order
      - caterer serves the food & sends a request to that employee/officer
      - Approval & Currency deduction from that employee account, this request can be in pending status till the 7PM of today, and if the owner of that account doesn't accepts the request it will get auto debit

## Caterer
