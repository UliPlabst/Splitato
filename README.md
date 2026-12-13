# Splitato
<p align="center">
  <img width="180" src="splitato-frontend/public/logo.png" alt="Splitato logo">
</p>

Splitato is a minimalistic progressive web app (PWA) to split expenses with friends - and nothing else.
No receipts, no categories, no ads, no premium: add people, add expenses, see who owes whom, settle up.
Group data is end-to-end encrypted with the master key stored only on user devices, so the server (SQLite) never sees names, amounts or descriptions.
The app works offline and syncs changes when back online.
Potential merge conflicts from offline editing are resolved automatically by the server.

Splitato has no user accounts - users are identified only by a chosen pseudonym that must not be unique.
The app also features no access control - anyone who knows the group ID (and has the key) can edit the group.

It is the sibling of MisterLister and shares its architecture: Angular PWA + service worker + ASP.NET Core + SQLite.

# How it works
- **Groups** hold **people** and **expenses**. People are just names - add friends that do not use the app too.
  When you open a group you pick who you are (or join as a new person using your pseudonym). This is stored on your device only.
- An **expense** has a description, an amount, a date, one payer and a split between the people involved:
  *equally*, by *shares*, by *percent* or by *exact amounts*. Cents are never lost: rounding remainders are distributed deterministically.
- **Balances** show for each person how much they are owed (+) or owe (-). **Settle up** suggests the fewest payments that clear all balances;
  recording a payment simply adds a transfer between two people.
- Expenses are never hard deleted, they move to *Deleted expenses* and can be restored.
- If the same expense is edited by two people while offline, the change that is synced last wins. Everything else merges (three way merge).

Amounts are stored as integer cents (two decimals), the currency is a free text symbol per group.

# Backup
If you regularly use Splitato make sure to install it (instructions vary by browser).
This will ensure that the browser does not randomly clear the app data when storage space is needed. Also **make sure to back up your group keys** (there is a button on the home screen) - if you lose them I cannot help you recover your data as I do not have access to it.

If you clear your browser data you will lose access to your groups. With a key backup use *import master keyfile* on the home screen.
Otherwise ask another member to export the group key or share the invite link/QR code again.

# Notifications
Splitato can notify you when a group on your device is changed by someone else (Chrome, Firefox, Edge and Safari via standard Web Push).
Enable it in the menu. On iPhone/iPad the app has to be added to the home screen first.
Notifications only contain the group name (decrypted locally on your device), never expenses or amounts.

# Development
```bash
# backend (needs resources/config.json, see splitato-backend/README.md)
cd resources && dotnet run --project ../splitato-backend/Splitato
# frontend
cd splitato-frontend && npm install && npm start     # http://localhost:4300
```
