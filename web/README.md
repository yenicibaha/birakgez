# BirakGez
Luggage storage at partner shops in Turkey. Turkish and English web app, installable on phones. Node 24, SQLite, no npm dependencies.

## Flow
1. A shop registers (`#/esnaf`) and sets price, capacity and an optional deposit. The administrator (`#/yonetim`) approves it.
2. A customer reserves and gets a code. At drop-off the shop enters the code, takes photos and records the fee and deposit.
3. The customer then sees a PIN. The shop needs it to hand the bags back, or must record how identity was verified.
4. Keeping any deposit requires a reason. Both sides can report damage with photos for 7 days; the administrator records a decision.

The app never holds or moves money: decisions and commission are records only.

## Run
    ADMIN_PASSWORD=... DEMO=1 node server.js    # http://localhost:4041
    npm test                                      # includes test/security.test.js and test/accounts.test.js

## Settings
See `.env.example`. Set `OPERATOR_NAME` and `OPERATOR_CONTACT` before real use: they appear in the privacy notice. `DEMO=1` seeds three demo shops into an empty database; they are hidden once a real shop is live (phones 05000000001-3, password `DEMO_PASSWORD`).

## Deploy
Copy this folder to `~/apps/birakgez` on the server and run `docker compose up -d --build`. `birakgez.caddy` goes in `~/apps/proxy/sites`. Run one instance only.

## Data
SQLite in the `data` volume, with seven rotating daily copies in the same volume. Names, phones, claim texts and photos are erased 90 days after a booking ends, unless a claim is open.

`ops/pull-backup.sh` copies a verified snapshot to the operator's Mac (`~/Library/Application Support/BirakGez/backups`), scheduled daily by the LaunchAgent `com.birakgez.backup`. To restore: stop the container, replace `birakgez.sqlite` in the volume, delete its `-wal` and `-shm` files, start again.

## Security
- Sessions and booking tokens are stored hashed; passwords use scrypt (N=2^14, r=8, p=5) off the main thread.
- Login is limited per address (IPv6 per /64) and per account; the pick-up PIN to 5 tries per 15 minutes.
- Photos are checked as JPEG and stripped of EXIF, GPS and comments on the server too.
- An approved shop that changes its name, address, location or photo is flagged for review in the admin page.
- Shops can delete their account and customers their finished booking. `/gizlilik` and `/hesap-silme` are plain pages for the app stores.
- Customers and shops prove their e-mail with a 6-digit code (15 minutes, single use, 5 guesses). `mail.js` refuses throwaway domains (`disposable.txt`, refresh with `ops/update-disposable.sh`), domains that share a listed mail server, and domains that cannot receive mail. At most 3 open bookings per mailbox and per phone.
- Verification needs `SMTP_HOST`, `SMTP_USER` and `SMTP_PASS`. **While they are empty it is off** and the forms do not ask for an e-mail. `MAIL_LOG=1` prints codes to the log for local testing.
- Phone numbers are contact details only and are not verified.

## Map and photos
- The home page is a Leaflet map over OpenFreeMap vector tiles drawn by MapLibre GL (all served from `public/`, licences in `MAP_LICENSES.txt`). OpenFreeMap needs no key and allows commercial use; it has no uptime guarantee. Browsers without WebGL fall back to OpenStreetMap pictures. The CSP in `server.js` names both hosts.
- Distances are calculated on the device. The user's location is never sent to this server.
- Shops must add a photo when they register; it stays private until an administrator approves the shop.
- At drop-off both sides photograph the bags. The shop cannot check bags in until the customer's photo exists, unless it ticks "customer cannot take a photo", which is recorded.
- Photos are stored in the SQLite database and listed under Admin > Drop-off photos. They are erased with the booking after `retentionDays` (90), unless a claim is open.
