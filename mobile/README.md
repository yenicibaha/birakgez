# BirakGez mobile app
Flutter app (Android and iOS) for customers and shops. Uses the same server as the web app; administration stays on the web.

    flutter run                                              # live server
    flutter run --dart-define=API_URL=http://localhost:4041  # local server (iOS simulator)
    flutter test
    flutter test --dart-define=TEST_URL=http://localhost:4041  # adds a round trip against a local server started with DEMO=1 DEMO_PASSWORD=local-demo-pass

Never put secrets in a `.env` here: the local `flutter` wrapper compiles `.env` into the app.

Texts are generated from the web app: `node tool/gen_strings.mjs ../web/public/i18n.js`.

## Release
1. Own domain: build with `--dart-define=API_URL=https://...` or change the default in `lib/api.dart`.
2. Android: create an upload key (once, keep a copy off this computer), then `android/key.properties` with `storeFile`, `storePassword`, `keyAlias`, `keyPassword`. Both are ignored by Git. `flutter build appbundle --release`.
3. iOS: choose the team in Xcode (`ios/Runner.xcworkspace`), then `flutter build ipa`.


## Design
One idea, the square: a space in a shop, a letter of a code, a price on the map, a photo. `lib/look.dart` holds the colours, the logo, the bag icons and the letter boxes. Red marks the one action or the thing that needs attention. Font: Asap; Sansita only in the wordmark (SIL Open Font License, texts in `fonts/`).

Promotional images and the icon are drawn with the same code: `flutter test --dart-define=PROMO_DIR=/output/folder test/promo_test.dart`.
