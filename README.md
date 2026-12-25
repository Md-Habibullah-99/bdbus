# BD Bus

A bus app for Dhaka: passenger app, driver app and an authority (admin) console. React front end, Node + Express API, SQLite database.

## Run it
Needs Node 22.13 or newer.

    npm install
    npm run build
    npm start

Open http://localhost:3000. Data is kept in `./data`. Delete that folder to start fresh.

Demo accounts, password `Demo123` (never created in production):

| Who | Mobile number |
|---|---|
| Authority (admin) | 01700000001 |
| Driver, bus 121 / 171 / 36 | 01700000002 / 01700000003 / 01700000004 |
| Student | 01700000005 |
| Passenger | 01700000006 |

`npm test` runs the API tests. `npm run dev` runs the API and a hot-reloading front end.

## Settings (environment variables)
| Name | Use |
|---|---|
| `PORT`, `DATA_DIR` | Port (3000) and data folder (`./data`) |
| `NODE_ENV=production` | No demo accounts. First start needs `ADMIN_PHONE` and `ADMIN_PASSWORD` |
| `TRUST_PROXY=1` | Set when behind one HTTPS proxy, so login cookies are marked secure |
| `PUBLIC_URL` with `GOOGLE_CLIENT_ID/SECRET`, `FACEBOOK_CLIENT_ID/SECRET` | Turns on Google and Facebook login. Callback: `PUBLIC_URL/auth/google/callback` |
| `VITE_TILE_URL`, `VITE_TILE_CREDIT` | Another map provider (set when building) |

Use HTTPS in production: phones allow location and camera only on HTTPS (or localhost).

## Before real passengers use it
- **Payments are a test gateway.** Nothing is charged. Connect the merchant API in `charge()` in `server/index.js`, and confirm payments from the provider's server callback.
- **Password reset codes go to the server log.** Connect an SMS provider in `sendCode()` in `server/index.js`.
- **Routes, times, fares and stop positions are sample data.** Edit them in the admin console.
- **Terms and privacy texts are drafts** (`src/auth.jsx`).
- OpenStreetMap's public map server is for light use. Pick a paid provider for many users.
- One server process with SQLite. Back up `DATA_DIR`.

## Rules in the code
- Fare = km x rate, rounded to 5 tk, with a lowest fare. Students get the discount on one trip a day.
- An unpaid online booking holds a seat for 10 minutes. A cash reservation ends 5 minutes after the bus leaves the stop.
- A ticket is valid until 30 minutes after the bus is due at the stop. Driver delays move that time.
- Bus position: driver GPS when it is fresh, else an estimate from the trip start, else the timetable. The app says which one it is.
