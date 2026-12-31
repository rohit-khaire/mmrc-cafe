# MMRC Café

This is my project for the Internship of MMRCL (Mumbai Metro Rail Corp). Currently the cafeteria of MMRC works on Physical Fake currency, in which each Employee gets ₹1600 on 1st day of each month, except the employee who has Sodexo, as Sodexo Employee gets ₹600 only.

This ₹1600 is bifercated as ₹1000 for Food (Only for Normal/Non-Sodexo Employee), and ₹600 for Tea (For all the Employees). Hence the Sodexo Employee gets ₹600 only for Tea, and other normal employee gets ₹1600 in each month.

The super admin (HR) can select if a employee is Sodexo Employee or not, while logged in as Super Admin and in the section of Employee Management section. Let's currently consider there is only 1 super admin with username admin and password admin.

We need to replace this Traditional Physical Paper based payments with the digital virtual money payments. Here we will be creating a system named as MMRC Café, where we will maintain virtual money for each employee.

So there are basically 2 wallets, wallet1 for Food and wallet2 for Tea. On 1st day of each month, each normal employee gets ₹1600 and Sodexo employee gets ₹600.

Will will also manage one outstanding balance, this will be used if wallets are completely used, so when wallet1 (Food) and wallet2(Tea) becomes zero, the orders done after it gets added in this outstanding balance section, which is to be paid by the Employee as after the wallets are used, the further Food and Tea are charged by the Employee. 

This system is more focused on the tracking of actual cost to be paid to the caterer, as physical virtual money is difficult to maintain track of it. Using this system, MMRC can pay to the caterer for only the amount of Food and Tea consumed by the Employee.

Super Admin is for HR, and HR will have 2 different logins, One is as of Super Admin and other is as Employee.

The main goal of the system is to track the exact amount of consumption for Food and Tea, so that MMRC can pay only that much of money to the Caterer.

We need to make this system considering mobile and laptop users, so all the things should be properly visible in Laptop and in Mobile Screen.

We need to follow the theme of MMRC, so you can refer to it.

Here in MMRC, there is Breakfast and Lunch and Evening Snacks. Considering Tea is Available whole day.

# Techstack

So we will be using Typescript, React, Node, Express, PostgreSQL

We will have 3 login categories: Employee, Caterer, Super Admin

# Super Admin 

Super Admin will have username as admin and password as admin currently.
Super Admin can manage Employee and Vendor.

- Employee Management: So Super Admin can perform CRUD operations for the Employee. Keep it minimal, do not take useless details of Employee. Do not make Employee ID Mandatory, as the Peons are also the Employee but they don't get any Employee ID.
Have a simple selection for Sodexo, so that while creating an Employee, the Super Admin can just click on it to make it as the Employee who has Sodexo. So on the 1st day of each month, accordingly the Virtual Money should get credited in Each Employee's Wallets.
Do not take unnecessary details of Employee like his photo or something which isn't useful.

- Vendor Management: Can perform CRUD operations on vendor or caterer ( Managing the details of Caterer).

- Food Requests: So whenever the caterer wants to add something new item in this system, it should get firstly approved by the Super Admin. So the caterer creates a request for a new item with it's price and this request is sent to the Super Admin. If Super Admin approves it then the Caterer gets the permission to add that item in the Today's Menu.

- Reports: Most important part of the system. The main goal of the whole system is this. The Super Admin should get reliable reports.

> Note: For Normal Employee, the MMRC provides ₹1600 to the Each Employee. But the expenses done on above it is to be paid by the Employee by his own pocket. Same for Sodexo Employee but the amount is ₹600 for them.
> Note: The wallets are maintaining virtual money, and outstanding balance is just a number which is to be shown to the caterer, which will be paid by the Employee by his own pocket and MMRC will not pay for it. Also it's the caterer's responsibility to collect this outstanding balance, we will just show him the amount to be collected from Employee and a option for Mark as Paid.

# Employee

Employee will get username and password from the Super Admin. While creating the Employee by Super admin, the Super Admin will also get an option to input the password for the Employee. Don't make it complex as later this login will be shifted to the Microsoft 365 login, later the Real Employee will be using Microsoft 365 for logging (Which is not to be done currently, we can implement it later). 
On the login portal, the Employee selects the Employee section to Login as Employee, and then inputs a username and password and captcha and then if record is there in database then the Employee logs in.
On the Homepage, The Employee can see Today's Menu. On the top right corner the Employee can see virtual currency available balance to it. Green Background for Wallet1 which is for Food and Wallet2 has Brown Background which is for Tea. So the available balance in the Wallets are clearly seen on the top right of screen with their appropriate color background.
On the Home Screen, as the Today's Menu is there, from which the user can select the food like Poha, Upama,etc. and Tea and just add to cart when selected, and with a option to plus or minus the quantity, and just proceed to pay. As the Employee selects the Food like Pohoa,Upama, we can auto direct it into the category of Food or Tea and just debit the Virtual Money from the appropriate Wallet. This category will be provided by the caterer when he requests the HR to add an item, so at that time Item and it's Virtual Amount/Price and Category as Food or Tea should be there. As the category is provided by the caterer, the appropriate wallet money deduction can happen.
Refer the Pay Section below to get to know what happens when you click on Pay.
Request goes to the Caterer and then the caterer can select the Out for Delivery Button. Which is updated in the Employee's Order tracking section. Then the caterer or the Employee both can have the option to mark the order as Delivered. Then this order can be considered as Done. 
This is for the Employee who orders the food from his cabin.

Notification: This section is important for the Employee, when he sends a peon to grab food or tea from the counter. In this scenario, the Employee orders his peon to bring the food from the Cafeteria. So the Employee doesn't order's anything from the website, but sends a peon to the cafeteria to bring food or tea for him. So the Peon goes to the Cafeteria and verbally tells the Caterer the Name and Designation or Department of the Employee, and then the Caterer opens a section which is to open a request to the Employee. In this, the caterer sends a request to the Employee by selecting him from the all the available list of Employees. The caterer then add the food and tea ordered by him from the Today's Menu, and then a Request is sent to the Employee and the serves the order to the peon. The Employee has the time till 7PM of that day to either approve this request or decline it with reason or modify it with reason. If the Employee doesn't do anything to this pending request before 7PM, then the request should be auto-accepted at 7PM and a mail about it should get sent to the Employee. Auto-accept is applied at 7PM on each day for all the pending requests.

History: The Employee should get the history of his transactions.

Scan & Pay: One of the most important part of this System. So this is for the Employee who wants to order the food on the counter. The counter will have one QR Code on the desk.
The Employee will scan this QR Code and then get a option to select : Food or Tea or Both
The Employee will select the category as per his needs. 
Then the Employee get the option to input the amount. The Employee Enters a amount and clicks on pay. The order gets completed and the payment is shown in color. For food part the amount is shown in green background and for the Tea part the amount is shown in brown background so that the Caterer can easily differentiate the payment category when it's in hurry to serve on the counter. So this is just like using Google Pay or UPI. Don't include any password or pin for payments, as this is virtual ₹ currency.

> Note: Maintain the currency in ₹ format everywhere, and this is virtual money but with the symbol of ₹

Handle these transactions properly using PostgreSQL. Use ACID properties and in worst case the number of users can be maximum 50 transactions at a second which is very rare. 
Our system can face concurrent requests at a time so be prepared for it.
Also a should not be able to move on any route by changing URL or without logging.

# Caterer

Caterer should select login as Caterer and should enter the login and password created by the Super Admin. Super Admin should have option to create username and password for the Caterer and then caterer can use to login on the website.

- Notification: All the online orders or the orders from the Cabin are visible and managed here
- Dashboard: Show the Outstanding Amount to be collected from the Employees (It's caterer's responsibility to collect the outstanding money from the Employees), it should also have mark as collected button to mark as collected when collected
- History: All the transactions should be visible here. Just like history feature of UPI Applications
- Change Menu: CRUD operations on the Master Menu, this requires permission from the HR.
- Select Today's Menu: Here the Caterer can see the whole Master Menu with a checkbox option in front of it, to select the food and all for the Today's Menu, the caterer just need to select the Breakfast, Lunch and Evening Snacks and it gets updated to the all the screens of Employee. So caterer sees the Master Menu and selects the Today's Menu and opens the Cafe for all.
- My QR: This is the QR Code which will be used for Virtual Money Payments. This QR Code will be scanned by the Employees and the Employee can pay on the counter using Virtual Money and Wallets. The Caterer can take a print of it and stick it on the wall of cafeteria and receive virtual money payments on it easily.
- Send request to Employee: This is used when the Employee sends a peon for to take the order without ordering it from the website. So at that time, the Peon says the name and Designation or Department of the EMployee and the caterer can find the employee from all the available list of Employees and can select the employee and can create a bill and send it to the Employee and serves the order to the peon. The Employee receives this request on it's Notification section and can choose either accept or decline with reason or modify with reason. Till then this request will be pending. The Employee has the time till 7 PM to select the option or else this request will be auto approved and appropriate balance will be deducted. If employee selects Accept, the virual money gets debited appropriatly. If the Employee declines with the reason, nothing happens and they can solve this case later offline or physically. If the Employee selects modify with reason then the modifcation should get happened and then the new amount is shown and now Employee can accept it.

Main things is Auto-accept at 7PM with mail in all the cases.

## Pay

This to know what happens when you Click on Pay.
Calculate the Food & Tea amount separately, and then check food wallet balance, is that balance enough? If yes then simply deduct from the Wallet1, but if it's not then deduct the available wallet 1 balance and then add the remaining food amount to outstanding balance.
Check Tea Wallet, does it have enough tea balance? If yes then simply deduct the full tea amount, but if not then just deduct the available tea balance and add remaining tea amount to outstanding balance.
Process payment and Update both the wallet balances and the update the outstanding balance and then Payment is Successful.


