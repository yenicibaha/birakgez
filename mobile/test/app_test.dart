import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:birakgez/api.dart';
import 'package:birakgez/main.dart';
import 'package:birakgez/widgets.dart';
import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:geolocator/geolocator.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:image/image.dart' as img;

final shop = {'id': 1, 'name': 'Test Kafe', 'district': 'Taksim', 'address': 'Test Sokak 1', 'lat': 41.0, 'lng': 28.9, 'open': '09:00', 'close': '21:00', 'closed_days': [0], 'price_small': 100, 'price_large': 150, 'deposit': 200, 'note': '', 'is_demo': false, 'free': 5, 'phone': '+905320000000'};
Json booking(String status) => {'code': 'ABC234', 'name': 'Ali', 'phone': '+905321112233', 'small': 1, 'large': 1, 'start': '2026-12-22', 'end': '2026-12-22', 'daily': 250, 'price': 250, 'deposit': 200, 'declared': 0, 'status': status, 'tag': status == 'stored' ? 'A1' : '', 'extra': 0, 'deposit_taken': status == 'stored' ? 200 : 0, 'deposit_returned': 0, 'withhold_reason': '', 'release_note': '', 'photos': <Json>[], 'claims': <Json>[], 'erasable': status == 'returned'};

class _FakeLocation extends GeolocatorPlatform {
  @override
  Future<LocationPermission> checkPermission() async => LocationPermission.whileInUse;
  @override
  Future<Position> getCurrentPosition({LocationSettings? locationSettings}) async =>
      Position(latitude: 41.001, longitude: 28.9, timestamp: DateTime(2026), accuracy: 5, altitude: 0, altitudeAccuracy: 0, heading: 0, headingAccuracy: 0, speed: 0, speedAccuracy: 0);
}

void main() {
  late List<http.Request> sent;
  var status = 'booked', loggedIn = false, far = false, verify = false;

  Future<AppState> start(WidgetTester t, {double scale = 1}) async {
    FlutterSecureStorage.setMockInitialValues({'lang': '0'});
    sent = [];
    t.view.physicalSize = const Size(360, 740);
    t.view.devicePixelRatio = 1;
    t.platformDispatcher.textScaleFactorTestValue = scale;
    addTearDown(t.view.reset);
    addTearDown(t.platformDispatcher.clearAllTestValues);
    final state = AppState(
        mapStyle: '',
        now: () => DateTime.utc(2026, 12, 22, 9),
        client: MockClient((r) async {
      sent.add(r);
      final p = r.url.path;
      http.Response ok(Object v, [Map<String, String> h = const {}]) => http.Response.bytes(utf8.encode(jsonEncode(v)), 200, headers: h);
      if (p == '/api/config') return ok({'today': '2026-12-22', 'verify': verify});
      if (p == '/api/shops') return ok([{...shop, 'id': 2, 'name': 'Uzak Büfe', 'district': 'Levent', 'lat': 41.2}, shop].skip(far ? 0 : 1).toList());
      if (p == '/api/bookings') return ok({'token': 'tok', 'code': 'ABC234'});
      if (p == '/api/booking') return ok({...booking(status), 'pin': status == 'stored' ? '4321' : null, 'shop': shop});
      if (p == '/api/login') {
        loggedIn = true;
        return ok({'ok': true}, {'set-cookie': 'sid=secret; Path=/; HttpOnly'});
      }
      if (p == '/api/shop') return loggedIn ? ok({'shop': {...shop, 'status': 'active', 'owner': 'X', 'capacity': 5}, 'month': {'count': 1, 'total': 1250, 'commission': 188}, 'bookings': [booking(status)]}) : http.Response('{"error":"login"}', 401);
      if (p == '/api/email/code' || p == '/api/shop/password' || p == '/api/booking/erase') return ok({'ok': true});
      if (p == '/api/shop/delete') {
        loggedIn = false;
        return ok({'ok': true});
      }
      if (p == '/api/shop/booking/ABC234') return ok(booking(status));
      if (p == '/api/shop/booking/ABC234/out') return http.Response('{"error":"bad_pin"}', 403);
      return http.Response('{"error":"not_found"}', 404);
    }));
    await state.restore();
    await t.pumpWidget(BirakGezApp(state));
    await t.pumpAndSettle();
    return state;
  }

  Finder boxes(String s) => find.byWidgetPredicate((w) => w is Boxes && w.text == s);

  Future<void> press(WidgetTester t, Finder f) async {
    await t.ensureVisible(f);
    await t.pumpAndSettle();
    await t.tap(f);
    await t.pumpAndSettle();
  }

  /// For buttons that ask first: their spinner keeps turning behind the question, so the page never settles.
  Future<void> ask(WidgetTester t, Finder f) async {
    await t.ensureVisible(f);
    await t.pumpAndSettle();
    await t.tap(f);
    await t.pump();
    await t.pump(const Duration(milliseconds: 400));
  }

  Future<void> yes(WidgetTester t) async {
    await t.tap(find.text('Evet'));
    await t.pumpAndSettle();
  }

  testWidgets('customer reserves; PIN stays hidden until bags are stored', (t) async {
    status = 'booked';
    final state = await start(t);
    await press(t, find.text('Yer ayır'));
    await press(t, find.byTooltip('Büyük bavul +1'));
    expect(find.text('250 TL'), findsOneWidget);
    await t.enterText(find.byType(TextFormField).at(0), 'Ali Veli');
    await t.enterText(find.byType(TextFormField).at(1), '05321112233');
    await press(t, find.text('Yer ayır'));
    expect(sent.where((r) => r.url.path == '/api/bookings'), isEmpty, reason: 'consent is required');
    ScaffoldMessenger.of(t.element(find.byType(Form))).clearSnackBars();
    await press(t, find.byType(Checkbox));
    await press(t, find.text('Yer ayır'));
    expect(jsonDecode(sent.firstWhere((r) => r.url.path == '/api/bookings').body), containsPair('large', 1));
    expect(boxes('ABC234'), findsOneWidget);
    expect(boxes('4321'), findsNothing);
    expect(find.text('Bavulunun fotoğrafını çek'), findsOneWidget);
    expect(sent.last.headers['X-Booking'], 'tok');
    expect(state.bookings.single.code, 'ABC234');
    status = 'stored';
    await t.fling(find.byType(SingleChildScrollView).last, const Offset(0, 500), 1000);
    await t.pumpAndSettle();
    expect(boxes('4321'), findsOneWidget);
  });

  testWidgets('map opens on the shop nearest to the user', (t) async {
    GeolocatorPlatform.instance = _FakeLocation();
    addTearDown(() => far = false);
    far = true;
    await start(t);
    expect(find.text('Sana en yakın'), findsOneWidget);
    expect(find.text('Test Kafe'), findsOneWidget);
    await press(t, find.text('Levent'));
    expect(find.text('Uzak Büfe'), findsOneWidget);
    expect(find.text('Test Kafe'), findsNothing);
  });

  testWidgets('shop logs in, session is sent, wrong PIN is explained', (t) async {
    status = 'stored';
    loggedIn = false;
    await start(t);
    await press(t, find.text('Esnaf'));
    await t.enterText(find.byType(TextFormField).at(0), '05320000000');
    await t.enterText(find.byType(TextFormField).at(1), 'test-only');
    await press(t, find.widgetWithText(FilledButton, 'Giriş yap'));
    expect(sent.last.headers['Cookie'], 'sid=secret');
    expect(find.text('1.250 TL'), findsOneWidget);
    expect(find.text('2/5'), findsOneWidget);
    await press(t, find.text('ABC234').first);
    await t.enterText(find.byType(TextFormField).first, '0000');
    await press(t, find.text('Teslim ettim'));
    expect(find.text('PIN yanlış.'), findsOneWidget);
  });

  testWidgets('shop changes the password and deletes the account; customer erases a finished booking', (t) async {
    status = 'stored';
    loggedIn = true;
    final state = await start(t);
    await press(t, find.text('Esnaf'));
    await press(t, find.text('Hesap'));
    await t.enterText(find.byType(TextFormField).at(0), 'old-password');
    await t.enterText(find.byType(TextFormField).at(1), 'short');
    await press(t, find.text('Kaydet'));
    expect(sent.where((r) => r.url.path == '/api/shop/password'), isEmpty);
    await t.enterText(find.byType(TextFormField).at(1), 'new-password');
    await press(t, find.text('Kaydet'));
    expect(jsonDecode(sent.last.body), {'current': 'old-password', 'password': 'new-password'});
    ScaffoldMessenger.of(t.element(find.byType(Form).first)).clearSnackBars();
    await t.enterText(find.byType(TextFormField).at(2), 'new-password');
    await ask(t, find.widgetWithText(OutlinedButton, 'Hesabı sil'));
    expect(sent.where((r) => r.url.path == '/api/shop/delete'), isEmpty, reason: 'asks first');
    await yes(t);
    expect(sent.where((r) => r.url.path == '/api/shop/delete'), hasLength(1));
    expect(find.text('Giriş yap'), findsWidgets);

    status = 'returned';
    await state.remember(const SavedBooking('tok', 'ABC234', 'Test Kafe', '2026-12-22'));
    await press(t, find.text('Rezervasyonlarım'));
    await press(t, find.text('ABC234'));
    await ask(t, find.text('Bilgilerimi sil'));
    await yes(t);
    expect(state.bookings, isEmpty);
    expect(sent.any((r) => r.url.path == '/api/booking/erase' && r.headers['X-Booking'] == 'tok'), isTrue);
  });

  testWidgets('with verification on, a booking needs the e-mailed code', (t) async {
    verify = true;
    addTearDown(() => verify = false);
    status = 'booked';
    await start(t, scale: 1.6);
    await press(t, find.text('Yer ayır'));
    await t.enterText(find.byType(TextFormField).at(0), 'Ali Veli');
    await t.enterText(find.byType(TextFormField).at(1), '05321112233');
    await t.enterText(find.byType(TextFormField).at(2), 'ali@example.com');
    await press(t, find.text('Doğrulama kodu gönder'));
    expect(jsonDecode(sent.last.body), {'email': 'ali@example.com', 'lang': 'tr'});
    expect(find.textContaining('Kod gönderildi'), findsOneWidget);
    await press(t, find.byType(Checkbox));
    await press(t, find.text('Yer ayır'));
    expect(sent.where((r) => r.url.path == '/api/bookings'), isEmpty, reason: 'the code is required');
    await t.enterText(find.byType(TextFormField).at(3), '123456');
    await t.pumpAndSettle();
    await press(t, find.text('Yer ayır'));
    expect(jsonDecode(sent.firstWhere((r) => r.url.path == '/api/bookings').body), allOf(containsPair('email', 'ali@example.com'), containsPair('code', '123456')));
    expect(t.takeException(), isNull);
  });

  testWidgets('no overflow on a small screen with large text', (t) async {
    status = 'stored';
    loggedIn = true;
    await start(t, scale: 1.6);
    await press(t, find.text('Yer ayır'));
    await t.tap(find.byType(BackButton));
    await t.pumpAndSettle();
    await press(t, find.byIcon(Icons.storefront_outlined));
    await press(t, find.text('ABC234').first);
    final e = t.takeException();
    expect(e, isNull, reason: e is FlutterError ? e.toStringDeep() : null);
  });

  test('photos become small JPEGs without metadata', () {
    final p = img.Image(width: 3000, height: 1500)..exif.imageIfd['Make'] = 'SecretCam';
    final out = base64Decode(toJpegDataUrl(Uint8List.fromList(img.encodeJpg(p)))!.substring(23));
    final back = img.decodeJpg(out)!;
    expect([back.width, back.height], [1280, 640]);
    expect(latin1.decode(out).contains('SecretCam'), isFalse);
    expect(toJpegDataUrl(Uint8List.fromList(img.encodePng(p))), startsWith('data:image/jpeg'));
    expect(toJpegDataUrl(Uint8List.fromList([1, 2, 3])), isNull);
  });

  test('money', () => expect([money(5), money(1250), money(1000000)], ['5 TL', '1.250 TL', '1.000.000 TL']));

  // Full round trip against a local server started with DEMO=1: flutter test --dart-define=TEST_URL=http://localhost:4041
  const url = String.fromEnvironment('TEST_URL');
  test('real server round trip', () async {
    TestWidgetsFlutterBinding.ensureInitialized();
    HttpOverrides.global = null;
    FlutterSecureStorage.setMockInitialValues({});
    final a = AppState(base: url), photo = toJpegDataUrl(Uint8List.fromList(img.encodePng(img.Image(width: 1600, height: 1200))))!;
    final today = (await a.call('config'))['today'];
    final r = await a.call('bookings', body: {'shop': 2, 'start': today, 'end': today, 'small': 1, 'large': 0, 'name': 'Flutter Test', 'phone': '+90500${DateTime.now().millisecondsSinceEpoch % 10000000}', 'consent': true});
    await a.call('login', body: {'phone': '05000000002', 'password': 'local-demo-pass'});
    final p = 'shop/booking/${r['code']}';
    await expectLater(a.call('$p/in', body: {'tag': '1', 'deposit': 200, 'paid': true, 'photos': [photo]}), throwsA(isA<ApiError>().having((e) => e.code, 'code', 'customer_photo')));
    await a.call('booking/photos', token: r['token'], body: {'photos': [photo]});
    await a.call('$p/in', body: {'tag': '1', 'deposit': 200, 'paid': true, 'photos': [photo]});
    final b = await a.call('booking', token: r['token']);
    final pic = await http.get(Uri.parse('$url/api/booking/photo/${b['photos'][0]['id']}'), headers: a.headers(r['token']));
    expect([for (final x in b['photos']) x['by']], ['customer', 'shop']);
    expect(img.decodeJpg(pic.bodyBytes)!.width, 1280);
    final done = await a.call('$p/out', body: {'pin': b['pin'], 'extra': 0, 'deposit_returned': 150, 'reason': 'Broken lock', 'photos': []});
    expect(done['status'], 'returned');
  }, skip: url.isEmpty);
}
