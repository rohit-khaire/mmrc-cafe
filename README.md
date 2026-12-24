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
