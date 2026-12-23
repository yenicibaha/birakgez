import 'dart:async';
import 'dart:convert';

import 'package:flutter/widgets.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;

import 'strings.dart';

typedef Json = Map<String, dynamic>;

const apiBase = String.fromEnvironment('API_URL', defaultValue: 'https://birakgez.92-5-50-141.sslip.io');

class ApiError implements Exception {
  const ApiError(this.code, [this.status = 0]);
  final String code;
  final int status;
}

class SavedBooking {
  const SavedBooking(this.token, this.code, this.shop, this.start);
  SavedBooking.fromJson(Json j) : this(j['token'], j['code'], j['shop'], j['start']);
  final String token, code, shop, start;
  Json toJson() => {'token': token, 'code': code, 'shop': shop, 'start': start};
}

/// Server access plus the few things kept on the device: language, shop session and booking tokens.
class AppState extends ChangeNotifier {
  AppState({http.Client? client, this.base = apiBase, this.mapStyle = 'https://tiles.openfreemap.org/styles/liberty', this.storage = const FlutterSecureStorage(), this.now = DateTime.now}) : _http = client ?? http.Client();

  final http.Client _http;
  final String base, mapStyle;
  final FlutterSecureStorage storage;
  final DateTime Function() now;
  String? _session;
  List<SavedBooking> bookings = [];
  int lang = WidgetsBinding.instance.platformDispatcher.locale.languageCode == 'tr' ? 0 : 1;

  Future<void> restore() async {
    try {
      _session = await storage.read(key: 'session');
      final l = await storage.read(key: 'lang');
      if (l != null) lang = l == '0' ? 0 : 1;
      final b = await storage.read(key: 'bookings');
      if (b != null) bookings = [for (final x in jsonDecode(b) as List) SavedBooking.fromJson(x)];
    } catch (e) {
      debugPrint('Stored data could not be read: $e'); // e.g. the keystore was reset
    }
  }

  void toggleLang() {
    lang = 1 - lang;
    storage.write(key: 'lang', value: '$lang');
    notifyListeners();
  }

  Future<void> remember(SavedBooking b) async {
    bookings = [b, ...bookings].take(50).toList();
    notifyListeners();
    await storage.write(key: 'bookings', value: jsonEncode(bookings));
  }

  Future<void> forget(String token) async {
    bookings = [for (final b in bookings) if (b.token != token) b];
    notifyListeners();
    await storage.write(key: 'bookings', value: jsonEncode(bookings));
  }

  String t(String key, [Map<String, Object> values = const {}]) {
    var s = strings[key]?[lang] ?? _extra[key]?[lang] ?? key;
    values.forEach((k, v) => s = s.replaceAll('{$k}', '$v'));
    return s;
  }

  String error(Object e) => e is ApiError && strings.containsKey('e_${e.code}') ? t('e_${e.code}') : t('e_other');

  Map<String, String> headers([String? token]) => {'X-Booking': ?token, if (token == null && _session != null) 'Cookie': 'sid=$_session'};

  Future<dynamic> call(String path, {Json? body, String? token}) async {
    final uri = Uri.parse('$base/api/$path');
    final http.Response r;
    try {
      r = await (body == null
              ? _http.get(uri, headers: headers(token))
              : _http.post(uri, headers: {...headers(token), 'Content-Type': 'application/json'}, body: jsonEncode(body)))
          .timeout(const Duration(seconds: 45));
    } on Exception {
      throw const ApiError('network');
    }
    dynamic data;
    try {
      data = jsonDecode(utf8.decode(r.bodyBytes));
    } on FormatException {
      throw ApiError('server', r.statusCode);
    }
    if (r.statusCode != 200) throw ApiError(data is Map ? '${data['error']}' : 'server', r.statusCode);
    final sid = RegExp(r'sid=([\w-]*)').firstMatch(r.headers['set-cookie'] ?? '')?.group(1);
    if (sid != null) {
      _session = sid.isEmpty ? null : sid;
      await storage.write(key: 'session', value: _session);
    }
    return data;
  }
}

const _extra = {
  'when': ['Ne zaman?', 'When?'],
  'nav_find': ['Dükkân bul', 'Find a shop'],
  'gallery': ['Galeriden seç', 'Choose from library'],
  'retry': ['Tekrar dene', 'Try again'],
  'refresh': ['Aşağı çekerek yenileyebilirsin.', 'Pull down to refresh.'],
  'copyCode': ['Kodu kopyala', 'Copy code'],
  'keepHere': ['Rezervasyon bu telefonda saklanır. Uygulamayı silmeden önce kodunu not et.', 'This booking is stored on this phone. Note your code before removing the app.'],
  'account': ['Hesap', 'Account'],
  'yes': ['Evet', 'Yes'],
  'no': ['Hayır', 'No'],
  'required': ['Zorunlu', 'Required'],
  'range': ['{a} ile {b} arasında olmalı', 'Must be between {a} and {b}'],
};

class AppScope extends InheritedNotifier<AppState> {
  const AppScope({super.key, required AppState state, required super.child}) : super(notifier: state);
  static AppState of(BuildContext c) => c.dependOnInheritedWidgetOfExactType<AppScope>()!.notifier!;
}
