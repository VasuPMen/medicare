# MediCare

Healthcare platform for patients, doctors, pharmacies and administrators.

- **client/**: React (JavaScript), Vite, React Router, Tailwind CSS
- **server/**: Node.js, Express, MongoDB with Mongoose, Socket.IO

## Setup

1. Install Node.js 20.19 or newer, then run `npm install` in this folder.
2. Copy `server/.env.example` to `server/.env` and fill in `MONGODB_URI`, `JWT_SECRET` and `ADMIN_PASSWORD`.
   Use MongoDB Atlas (or any replica set): stock and checkout updates use transactions.
3. `npm run seed` creates the settings, medicine catalog and first admin.
   `npm run seed:demo` also creates demo accounts, for local testing only.
4. `npm run dev`, then open http://localhost:5173

To try it with demo data: `npm run demo`. It uses `TEST_MONGODB_URI` (erased on each start), or a temporary
local MongoDB downloaded on first use if that is not set.

## Demo accounts

Password for all of them: `Demo@12345`

| Role | Email |
|---|---|
| Patient | patient@medicare.test |
| Doctor | doctor@medicare.test, cardio@medicare.test |
| Pharmacy | pharmacy@medicare.test |
| Admin | admin@medicare.test (demo mode only; after `seed` it uses `ADMIN_PASSWORD`) |

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | API on port 5000 and web app on port 5173 |
| `npm test` | API tests. Uses `TEST_MONGODB_URI` if set (database name must end in `_test`; it is erased), otherwise a temporary MongoDB |
| `npm run build` | Production build of the web app |
| `npm start` | Serves the API and the built web app (set `NODE_ENV=production`, needs HTTPS) |

## How the rules work

- Sessions are signed tokens in an HttpOnly cookie. The server checks role and ownership on every request.
- Patients can register themselves. Only the administrator creates doctor and pharmacy accounts, and can also add or remove patients.
- Removing an account blocks sign-in and cancels its open work; past records are kept.
- Money is stored in paise; prices, tax and totals are always calculated on the server.
- Orders: placed, processing, ready, in transit (delivery only), delivered or cancelled. Stock is reserved on accept.
- Administrators cannot see prescriptions, medical history, visit notes or messages.

## Not included yet

- Password reset emails need the mail settings in `server/.env.example`. Without them, development prints the link in the server window.
- Online payment: payments are recorded, not processed.
- Video calls and file attachments.

This has not had a legal or security review. Do not use it with real patient data until it has.

## Lab tests and demo payments

- The admin creates laboratory accounts and the test catalog with prices. The demo laboratory is `lab@medicare.test`, with the same password as the other demo accounts.
- A doctor orders tests, the patient sends the order to a laboratory, the laboratory collects the sample and uploads the result, and the patient and doctor see it.
- **Pay now** is a demo: no money moves. It is switched off on a production server unless `DEMO_PAYMENTS=true`.

## Email, fees and files

- New patients confirm their email before signing in. A production server without email settings skips this step.
- Patients and doctors are emailed when an appointment is booked, moved or cancelled. Demo addresses ending in `.test` are never emailed.
- A doctor's consultation fee is set by the admin. A completed visit gets a bill, which the doctor marks as paid.
- Reports and scans (PDF, JPG or PNG, up to 5 MB) are stored in MongoDB and visible only to the patient and their doctors.

## Starting catalog

`npm run setup:catalog` fills the database in `MONGODB_URI` with medicines by category, specialties and doctors, pharmacies with stock, laboratories and lab tests. It only adds what is missing. New account passwords are written to `accounts.local.txt`, which Git ignores. The people, businesses, licence numbers and prices are placeholders: replace them with checked details before real use.
