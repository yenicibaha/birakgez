<p align="center"><img src="docs/images/cover.png" alt="BırakGez: map of partner shops, two photos of every bag, hand-over with a code and PIN"></p>

<p align="center"><b>Leave your bags at a local shop and explore the city hands-free.</b></p>

<p align="center"><a href="https://baha.is-a.dev/birakgez/">Live demo</a> · <a href="#what-it-does">What it does</a> · <a href="#mobile-app">Mobile app</a> · <a href="#how-it-is-built">How it is built</a> · <a href="#run-it">Run it</a></p>

A luggage storage marketplace for Turkey: a map-based web app, a Flutter app and the server behind both. In Turkish and English. The demo has demo shops only, please do not bring real bags.

![Map of partner shops with prices per day](docs/images/web-home.png)

## What it does

A traveller finds the nearest shop on the map, reserves a space and pays at the counter. The shop checks the bags in with a code and hands them back with a PIN.

| Reserve | Booking with PIN | Shop panel |
|---|---|---|
| ![Choosing bags](docs/images/web-mobile-reserve.png) | ![Booking code, PIN and photos](docs/images/web-mobile-booking.png) | ![Bag spaces in the shop](docs/images/web-mobile-shop.png) |

- **Two photos of every bag.** Customer and shop each photograph the bags at drop-off, so a damage claim has evidence from both sides.
- **Deposits with a reason.** A shop can hold a deposit, but keeping any of it requires a written reason the customer can dispute.
- **Shop panel.** Every space is one square: full, expected or free. Shops set their own price, hours, capacity and deposit.
- **Admin panel.** Approve shops, compare both photos, decide claims and read the monthly commission report.
- **No money in the app.** Payments happen at the counter; the app only keeps the record.

![Admin view with the photos of both sides](docs/images/web-admin-photos.png)

## Mobile app

The Flutter app (iOS and Android) covers the customer and shop sides and uses the same server.

| Nearest shop | Reserve | Shop panel |
|---|---|---|
| ![App map with the nearest shop](docs/images/app-home.png) | ![Choosing bags in the app](docs/images/app-reserve.png) | ![Bag spaces in the app](docs/images/app-shop.png) |

## Design

Black, with one idea: the square. A space in a shop, a letter of a code, a price on the map and a photo are all squares. White squares carry information, red marks the single main action, green marks what is stored. The map uses a black style made for this project ([`web/tools/map-style.mjs`](web/tools/map-style.mjs)), so prices are the brightest thing on it. Logo, bag icons and posters are drawn in code; the posters keep a light version for print.

<p><img src="docs/images/poster-tr.png" width="32%" alt="Poster in Turkish"> <img src="docs/images/poster-photos.png" width="32%" alt="Poster about the two photos"> <img src="docs/images/poster-en.png" width="32%" alt="Poster in English"></p>

## How it is built

```
Browser (vanilla JS, MapLibre) ─┐
                                ├─ HTTPS ─ Caddy ─ Node 24 server ─ SQLite
Flutter app (iOS, Android) ─────┘
```

| Part | Choice | Why |
|---|---|---|
| Server | Node 24, `node:sqlite`, no npm packages | One small process, nothing to patch in a dependency tree |
| Web | Vanilla JavaScript, one stylesheet | No build step; the page is built from text nodes, so user content cannot become markup |
| Mobile | Flutter | One codebase; texts are generated from the web app's translations |
| Map | MapLibre with OpenFreeMap vector tiles and an own black style | Sharp on phones, no API key, the same map on web and mobile |
| Hosting | Docker on an Oracle Cloud VM | Read-only container, all capabilities dropped, non-root user |

## Security and privacy

- Passwords use scrypt; session and booking tokens are stored only as hashes.
- Logins, PINs and e-mail codes are rate limited per address and per account.
- Photos are re-encoded on the device, and the server strips EXIF, GPS and comments again.
- Strict Content Security Policy, HSTS and JSON-only, same-site requests.
- Optional e-mail verification refuses about 12,700 throwaway domains. It is off in the demo.
- Personal details and photos are erased 90 days after a booking ends. Shops can delete their account, customers their finished booking.
- The public demo runs in portfolio mode (`PORTFOLIO=1`): a notice on every page, and all bookings with their photos and claims are deleted every night.
- The location used for "nearest to me" never leaves the device for this server.

Tests cover the business rules, access between shops and customers, malformed input, uploads, limits and account deletion. The project has not had an independent security audit.

## Run it

Web and server (Node 24 or later):

```bash
cd web
ADMIN_PASSWORD=choose-a-long-one DEMO=1 DEMO_PASSWORD=choose-another node server.js   # http://localhost:4041
npm test
```

Mobile:

```bash
cd mobile
flutter run --dart-define=API_URL=http://localhost:4041   # iOS simulator
flutter test
```

More detail: [web/README.md](web/README.md) and [mobile/README.md](mobile/README.md).

## Status

A non-commercial portfolio project. Everything works end to end, but the shops are demos and no real bags or payments are accepted.

## Credits

Map: [OpenFreeMap](https://openfreemap.org) © [OpenMapTiles](https://openmaptiles.org), data from [OpenStreetMap](https://www.openstreetmap.org/copyright). [MapLibre](https://maplibre.org) (BSD-3-Clause), [Leaflet](https://leafletjs.com) (BSD-2-Clause), Asap and Sansita fonts (SIL Open Font License), [disposable-email-domains](https://github.com/disposable-email-domains/disposable-email-domains) (CC0). The photos in the screenshots are drawn sample images.

No license is granted for the project's own code; it is published as a portfolio piece.
