import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:geolocator/geolocator.dart';
import 'package:maplibre/maplibre.dart' show BearingLimit, CameraUpdate, Geographic, MapController, MapLibreMap, MapOptions, MapStyle, Marker, PitchLimit, WidgetLayer;

import 'api.dart';
import 'widgets.dart';

Future<Position> locate() async {
  try {
    var p = await Geolocator.checkPermission();
    if (p == LocationPermission.denied) p = await Geolocator.requestPermission();
    if (p == LocationPermission.denied || p == LocationPermission.deniedForever) throw const ApiError('location');
    return await Geolocator.getCurrentPosition(locationSettings: const LocationSettings(timeLimit: Duration(seconds: 15)));
  } catch (_) {
    throw const ApiError('location');
  }
}

String mapUrl(Json s) => Uri.https('www.google.com', '/maps/dir/', {'api': '1', 'destination': s['lat'] != null && s['lng'] != null ? '${s['lat']},${s['lng']}' : '${s['address']}, ${s['district']}'}).toString();

class ShopInfo extends StatelessWidget {
  const ShopInfo(this.s, {super.key});
  final Json s;
  @override
  Widget build(BuildContext context) {
    final a = AppScope.of(context), closed = s['closed_days'] as List, names = MaterialLocalizations.of(context);
    // 2026-02-01 was a Sunday, matching the server's day 0.
    String name(int d) => names.formatFullDate(DateTime(2026, 2, 1 + d)).split(RegExp(r'[ ,]')).firstWhere((w) => w.isNotEmpty && !RegExp(r'^\d').hasMatch(w));
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      if (s['is_demo']) Note(a.t('demo'), warn: true),
      Text('${s['address']}, ${s['district']}'),
      Text('${a.t('hours')}: ${s['open']}-${s['close']}', style: const TextStyle(color: muted)),
      if (closed.isNotEmpty) Text('${a.t('closedOn')}: ${closed.map((d) => a.lang == 0 ? const ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'][d] : name(d)).join(', ')}', style: const TextStyle(color: muted)),
      if (s['note'] != '') Text(s['note'], style: const TextStyle(color: muted)),
    ]);
  }
}

/// Full-screen map with the nearest shops as square tiles.
class FindPage extends StatefulWidget {
  const FindPage({super.key});
  @override
  State<FindPage> createState() => _FindPageState();
}

class _FindPageState extends State<FindPage> {
  static const istanbul = Geographic(lat: 41.015, lon: 29.0);
  final top = GlobalKey(), sheet = GlobalKey();
  MapController? map;
  final tiles = ScrollController();
  List<Json>? shops;
  Object? error;
  String? today, start, end;
  Position? here;
  int picked = 0, _run = 0;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      await load();
      // The app exists to show the nearest shop, so ask for the location once on opening.
      if (mounted) await findMe(quiet: true);
    });
  }

  @override
  void dispose() {
    tiles.dispose();
    super.dispose();
  }

  Geographic? at(Json s) => s['lat'] == null || s['lng'] == null ? null : Geographic(lat: (s['lat'] as num).toDouble(), lon: (s['lng'] as num).toDouble());

  void _sort(List<Json> list) {
    final p = here;
    if (p == null) return;
    for (final s in list) {
      final l = at(s);
      s['km'] = l == null ? double.infinity : Geolocator.distanceBetween(p.latitude, p.longitude, l.lat, l.lon) / 1000;
    }
    list.sort((a, b) => (a['km'] as double).compareTo(b['km'] as double));
  }

  Future<void> load() async {
    final api = AppScope.of(context), run = ++_run;
    List<Json>? list;
    Object? e;
    try {
      final t = (await api.call('config'))['today'] as String;
      today = t;
      if (start == null || start!.compareTo(t) < 0) start = end = t;
      list = (await api.call('shops?start=$start&end=$end') as List).cast<Json>();
      _sort(list);
    } catch (x) {
      e = x;
    }
    if (!mounted || run != _run) return;
    setState(() {
      shops = list;
      error = e;
      picked = 0;
    });
    _frame();
  }

  Future<void> findMe({bool quiet = false}) async {
    try {
      here = await locate();
    } on ApiError {
      if (mounted && !quiet) toast(context, AppScope.of(context).t('locFail'));
      return;
    }
    if (!mounted) return;
    setState(() {
      if (shops != null) _sort(shops!);
      picked = 0;
    });
    _frame();
  }

  /// The part of the map that the search bar and the sheet leave free, with room for a whole pin above its point.
  EdgeInsets get _free {
    double height(GlobalKey k) => k.currentContext?.size?.height ?? 0;
    final room = (context.size?.height ?? 0) - height(top) - height(sheet);
    // On a very short screen the map keeps a small area rather than none.
    return room < 160 ? EdgeInsets.only(top: height(top)) : EdgeInsets.fromLTRB(44, height(top) + 78, 44, height(sheet) + 20);
  }

  /// Shows the user together with the three nearest shops, or every shop when the location is unknown.
  void _frame() {
    if (tiles.hasClients) tiles.jumpTo(0);
    // Wait for the sheet to take its new height before measuring it.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || map == null || shops == null) return;
      final p = here, pts = [...shops!.map(at).nonNulls.take(p == null ? 50 : 3), if (p != null) Geographic(lat: p.latitude, lon: p.longitude)];
      if (pts.isNotEmpty) map!.moveCamera(CameraUpdate.points(pts, margin: _free, maxZoom: 14));
    });
  }

  void pick(int i) {
    if (i != picked) setState(() => picked = i);
    final l = at(shops![i]);
    if (l != null) map?.moveCamera(CameraUpdate.points([l], margin: _free, maxZoom: (map!.camera?.zoom ?? 0).clamp(12, 17).toDouble()));
    if (tiles.hasClients) tiles.animateTo((i * 114.0 - 100).clamp(0, tiles.position.maxScrollExtent), duration: Duration(milliseconds: MediaQuery.disableAnimationsOf(context) ? 1 : 250), curve: Curves.easeOut);
  }

  Future<void> pickDates() async {
    if (today == null) return;
    final first = DateTime.parse(today!);
    final r = await showDateRangePicker(context: context, firstDate: first, lastDate: DateTime(first.year, first.month, first.day + 90), initialDateRange: DateTimeRange(start: DateTime.parse(start!), end: DateTime.parse(end!)));
    if (r == null) return;
    final last = DateTime(r.start.year, r.start.month, r.start.day + 29);
    start = isoDate(r.start);
    end = isoDate(r.end.isAfter(last) ? last : r.end);
    await load();
  }

  Future<void> reserve(Json s) async {
    await Navigator.push(context, MaterialPageRoute<void>(builder: (_) => ReservePage(s, start!, end!)));
    if (mounted) await load();
  }

  @override
  Widget build(BuildContext context) {
    final a = AppScope.of(context), list = shops ?? const <Json>[], p = here;
    return Stack(children: [
      Positioned.fill(
          child: a.mapStyle.isEmpty
              ? const ColoredBox(color: Color(0xFF121416))
              : MapLibreMap(
                  options: MapOptions(style: MapStyle.asset(a.mapStyle), initCamera: const CameraUpdate.position(center: istanbul, zoom: 11), maxZoom: 19, maxPitch: const PitchLimit.fixed(0), bearingLimit: const BearingLimit.locked(), loadColor: const Color(0xFF121416)),
                  onMapCreated: (c) {
                    map = c;
                    _frame();
                  },
                  children: [
                      WidgetLayer(allowInteraction: true, markers: [
                        if (p != null) Marker(point: Geographic(lat: p.latitude, lon: p.longitude), size: const Size(24, 24), child: const _Me()),
                        // The selected pin is painted last so that it stays on top.
                        for (final i in [for (var i = 0; i < list.length; i++) if (i != picked) i, if (picked < list.length) picked])
                          if (at(list[i]) case final Geographic l) Marker(point: l, size: const Size(58, 66), alignment: Alignment.bottomCenter, child: _Pin(list[i], i == picked, () => pick(i))),
                      ]),
                    ])),
      Positioned(
          top: 0,
          left: 0,
          right: 0,
          child: Material(
              key: top,
              color: paper,
              child: SafeArea(
                  bottom: false,
                  child: Padding(
                      padding: const EdgeInsets.fromLTRB(16, 8, 16, 14),
                      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                        Row(children: [
                          const CustomPaint(size: Size(24, 24), painter: LogoPainter()),
                          const SizedBox(width: 9),
                          const Expanded(child: FittedBox(fit: BoxFit.scaleDown, alignment: Alignment.centerLeft, child: Text('BırakGez', style: TextStyle(fontFamily: 'Sansita', fontWeight: FontWeight.w800, fontSize: 21)))),
                          TextButton(onPressed: a.toggleLang, child: Text(a.lang == 0 ? 'EN' : 'TR', semanticsLabel: a.lang == 0 ? 'English' : 'Türkçe', style: const TextStyle(decoration: TextDecoration.none))),
                        ]),
                        Text(a.t('title'), style: Theme.of(context).textTheme.titleMedium),
                        const SizedBox(height: 10),
                        Row(children: [
                          Expanded(
                              child: OutlinedButton(
                                  onPressed: pickDates,
                                  child: Row(children: [
                                    Expanded(child: Text(start == null ? a.t('when') : start == end ? day(context, start!) : '${day(context, start!)} - ${day(context, end!)}', maxLines: 1, overflow: TextOverflow.ellipsis)),
                                    const Icon(Icons.edit_calendar_outlined),
                                  ]))),
                          const SizedBox(width: 8),
                          IconButton.filled(tooltip: a.t('near'), onPressed: findMe, style: IconButton.styleFrom(fixedSize: const Size(54, 54), backgroundColor: ink), icon: const Icon(Icons.my_location)),
                        ]),
                      ]))))),
      Positioned(left: 0, right: 0, bottom: 0, child: KeyedSubtree(key: sheet, child: _sheet(a, list))),
    ]);
  }

  Widget _sheet(AppState a, List<Json> list) {
    final scale = MediaQuery.textScalerOf(context), s = picked < list.length ? list[picked] : null;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: [
      Align(
          alignment: Alignment.centerLeft,
          child: ColoredBox(
              color: const Color(0xCC0F1113),
              child: Wrap(children: [
                for (final (name, url) in const [('OpenFreeMap', 'https://openfreemap.org'), ('© OpenMapTiles', 'https://openmaptiles.org'), ('© OpenStreetMap', 'https://www.openstreetmap.org/copyright')])
                  InkWell(onTap: () => openUrl(context, url), child: Padding(padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 3), child: Text(name, style: const TextStyle(fontSize: 11)))),
              ]))),
      if (list.isNotEmpty)
        Container(
            color: paper,
            height: 66 + scale.scale(54),
            child: ListView.separated(
                controller: tiles,
                scrollDirection: Axis.horizontal,
                padding: const EdgeInsets.fromLTRB(16, 14, 16, 0),
                itemCount: list.length,
                separatorBuilder: (_, _) => const SizedBox(width: 8),
                itemBuilder: (_, i) => _Tile(list[i], on: i == picked, nearest: here != null && i == 0, tap: () => pick(i)))),
      Container(
          color: paper,
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 14),
          child: error != null
              ? Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [Text(a.error(error!)), const SizedBox(height: 10), OutlinedButton(onPressed: load, child: Text(a.t('retry')))])
              : shops == null
                  ? const Center(child: Padding(padding: EdgeInsets.all(20), child: CircularProgressIndicator()))
                  : s == null
                      ? Text(a.t('noShops'), textAlign: TextAlign.center)
                      : _Chosen(s, shut: shutReason(a, s, start!, today!), reserve: () => reserve(s))),
    ]);
  }
}

/// Why bags cannot be brought right now, or null when they can.
String? shutReason(AppState a, Json s, String start, String today) {
  if (s['free'] <= 0) return a.t('full');
  if ((s['closed_days'] as List).contains(DateTime.parse(start).weekday % 7)) return a.t('shutDay');
  if (start != today) return null;
  final n = a.now().toUtc().add(const Duration(hours: 3)), hm = '${'${n.hour}'.padLeft(2, '0')}:${'${n.minute}'.padLeft(2, '0')}';
  final String open = s['open'], close = s['close'];
  final isOpen = open.compareTo(close) < 0 ? hm.compareTo(open) >= 0 && hm.compareTo(close) < 0 : hm.compareTo(open) >= 0 || hm.compareTo(close) < 0;
  return isOpen ? null : a.t('shutNow');
}

class _Chosen extends StatelessWidget {
  const _Chosen(this.s, {required this.shut, required this.reserve});
  final Json s;
  final String? shut;
  final VoidCallback reserve;
  @override
  Widget build(BuildContext context) {
    final a = AppScope.of(context), km = (s['km'] as double?) ?? double.infinity;
    // Streets are about a third longer than the straight line; people walk roughly 80 m a minute.
    final far = !km.isFinite ? '' : km < 3 ? ', ${a.t('walk', {'n': (km * 1300 / 80).ceil()})}' : ', ${km.toStringAsFixed(1)} km';
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(s['name'], style: Theme.of(context).textTheme.titleMedium),
      Text('${s['district']}$far'),
      Text.rich(TextSpan(children: [TextSpan(text: shut ?? a.t('openNow'), style: TextStyle(fontWeight: FontWeight.w700, color: shut == null ? ok : bad)), TextSpan(text: ' ${s['open']}-${s['close']}')])),
      if (s['is_demo']) Text(a.t('demo'), style: const TextStyle(color: bad, fontWeight: FontWeight.w600, fontSize: 15)),
      const SizedBox(height: 12),
      Row(children: [
        Expanded(child: FilledButton(onPressed: s['free'] > 0 ? reserve : null, child: Text(a.t('reserve')))),
        if (!s['is_demo']) ...[const SizedBox(width: 8), IconButton.outlined(tooltip: a.t('directions'), style: IconButton.styleFrom(fixedSize: const Size(54, 54), side: const BorderSide(color: ink, width: 1.5)), onPressed: () => openUrl(context, mapUrl(s)), icon: const Icon(Icons.directions_walk))],
      ]),
    ]);
  }
}

class _Tile extends StatelessWidget {
  const _Tile(this.s, {required this.on, required this.nearest, required this.tap});
  final Json s;
  final bool on, nearest;
  final VoidCallback tap;
  @override
  Widget build(BuildContext context) {
    final a = AppScope.of(context), c = on ? onInk : ink;
    return Semantics(
        button: true,
        selected: on,
        child: Material(
            color: on ? ink : soft,
            child: InkWell(
                onTap: tap,
                child: AspectRatio(
                    aspectRatio: 1,
                    child: Padding(
                        padding: const EdgeInsets.all(9),
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Expanded(child: Text(nearest ? a.t('nearest') : s['district'], maxLines: 2, overflow: TextOverflow.ellipsis, style: TextStyle(color: c, fontSize: 13.5, height: 1.15, fontWeight: FontWeight.w600))),
                          Expanded(child: FittedBox(alignment: Alignment.bottomLeft, child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text('${s['price_small']}', style: TextStyle(color: c, fontSize: 31, height: 1, fontWeight: FontWeight.w700)), Text('TL/${a.t('perDay')}', style: TextStyle(color: c, fontSize: 13.5, height: 1.2, fontWeight: FontWeight.w600))]))),
                        ]))))));
  }
}

class _Me extends StatelessWidget {
  const _Me();
  @override
  Widget build(BuildContext context) => Container(decoration: BoxDecoration(color: const Color(0xFF2B6FE0), shape: BoxShape.circle, border: Border.all(color: Colors.white, width: 3), boxShadow: const [BoxShadow(color: Color(0x402B6FE0), spreadRadius: 8)]));
}

class _Pin extends StatelessWidget {
  const _Pin(this.shop, this.on, this.tap);
  final Json shop;
  final bool on;
  final VoidCallback tap;
  @override
  Widget build(BuildContext context) => Semantics(
      button: true,
      selected: on,
      label: '${shop['name']}, ${money(shop['price_small'])}',
      excludeSemantics: true,
      child: GestureDetector(
          onTap: tap,
          behavior: HitTestBehavior.opaque,
          child: Column(children: [
            Container(
                width: 58,
                height: 58,
                padding: const EdgeInsets.all(8),
                decoration: BoxDecoration(color: on ? red : shop['free'] > 0 ? ink : line, border: Border.all(color: on ? red : ink, width: 1.5)),
                child: FittedBox(child: Column(children: [Text('${shop['price_small']}', style: TextStyle(color: on ? Colors.white : shop['free'] > 0 ? onInk : muted, fontWeight: FontWeight.w700, fontSize: 22, height: 1)), Text('TL', style: TextStyle(color: on ? Colors.white : shop['free'] > 0 ? onInk : muted, fontWeight: FontWeight.w600, fontSize: 12, height: 1.2))]))),
            CustomPaint(size: const Size(12, 7), painter: _Tip(on ? red : ink)),
          ])));
}

class _Tip extends CustomPainter {
  const _Tip(this.color);
  final Color color;
  @override
  void paint(Canvas c, Size s) => c.drawPath(Path()..lineTo(s.width, 0)..lineTo(s.width / 2, s.height)..close(), Paint()..color = color);
  @override
  bool shouldRepaint(_Tip old) => old.color != color;
}

class ReservePage extends StatefulWidget {
  const ReservePage(this.shop, this.start, this.end, {super.key});
  final Json shop;
  final String start, end;
  @override
  State<ReservePage> createState() => _ReservePageState();
}

class _ReservePageState extends State<ReservePage> {
  final form = GlobalKey<FormState>(), name = TextEditingController(), phone = TextEditingController(), email = TextEditingController(), code = TextEditingController(), declared = TextEditingController();
  int small = 1, large = 0;
  bool consent = false;

  @override
  void dispose() {
    for (final c in [name, phone, email, code, declared]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> submit() async {
    final a = AppScope.of(context), nav = Navigator.of(context);
    if (!form.currentState!.validate()) return;
    if (!consent) throw const ApiError('consent');
    final r = await a.call('bookings', body: {'shop': widget.shop['id'], 'start': widget.start, 'end': widget.end, 'small': small, 'large': large, 'name': name.text, 'phone': phone.text, 'email': email.text, 'code': code.text, 'declared': intOf(declared), 'consent': true});
    await a.remember(SavedBooking(r['token'], r['code'], widget.shop['name'], widget.start));
    await nav.pushReplacement(MaterialPageRoute<void>(builder: (_) => BookingPage(r['token'])));
  }

  Widget stepper(String label, String hint, int price, int value, bool big, ValueChanged<int> set) {
    final a = AppScope.of(context), most = (widget.shop['free'] as int).clamp(0, 10);
    Widget step(String tip, IconData icon, VoidCallback? go) => Expanded(child: IconButton.outlined(tooltip: '$label $tip', style: IconButton.styleFrom(side: const BorderSide(color: ink, width: 1.5), foregroundColor: ink), onPressed: go, icon: Icon(icon)));
    return Expanded(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      AspectRatio(
          aspectRatio: 1,
          child: ColoredBox(
              color: soft,
              child: Stack(children: [
                Center(child: FractionallySizedBox(widthFactor: .54, heightFactor: .54, child: FittedBox(child: Bag(80, large: big, weight: 2, color: value > 0 ? ink : const Color(0xFF77827E))))),
                Positioned(right: 0, top: 0, child: Container(width: 46, height: 46, padding: const EdgeInsets.all(8), color: value > 0 ? ink : null, child: FittedBox(child: Text('$value', style: TextStyle(fontSize: 24, fontWeight: FontWeight.w700, color: value > 0 ? onInk : muted))))),
              ]))),
      Row(children: [
        step('-1', Icons.remove, value > 0 && small + large > 1 ? () => setState(() => set(value - 1)) : null),
        step('+1', Icons.add, small + large < most ? () => setState(() => set(value + 1)) : null),
      ]),
      const SizedBox(height: 10),
      Text(label, style: Theme.of(context).textTheme.titleMedium),
      Text(hint, style: const TextStyle(color: muted, fontSize: 15)),
      Text('${money(price)}/${a.t('perDay')}', style: const TextStyle(fontWeight: FontWeight.w700)),
    ]));
  }

  @override
  Widget build(BuildContext context) {
    final a = AppScope.of(context), s = widget.shop;
    final days = (DateTime.parse('${widget.end}T00:00:00Z').difference(DateTime.parse('${widget.start}T00:00:00Z'))).inDays + 1;
    final total = (small * (s['price_small'] as int) + large * (s['price_large'] as int)) * days;
    return Scaffold(
        appBar: TopBar(s['name']),
        body: SafeArea(
            child: SingleChildScrollView(
                padding: const EdgeInsets.all(16),
                child: Form(
                    key: form,
                    child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                      if (s['has_photo'] == true) Padding(padding: const EdgeInsets.only(bottom: 12), child: ShopPhoto(s, height: 180)),
                      ShopInfo(s),
                      const SizedBox(height: 8),
                      Text(widget.start == widget.end ? day(context, widget.start) : '${day(context, widget.start)} - ${day(context, widget.end)}', style: Theme.of(context).textTheme.titleMedium),
                      const SizedBox(height: 16),
                      Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        stepper(a.t('small'), a.t('smallHint'), s['price_small'], small, false, (v) => small = v),
                        const SizedBox(width: 20),
                        stepper(a.t('large'), a.t('largeHint'), s['price_large'], large, true, (v) => large = v),
                      ]),
                      const SizedBox(height: 14),
                      Field(a.t('name'), name, min: 2, caps: TextCapitalization.words, autofill: AutofillHints.name),
                      Field(a.t('phone'), phone, min: 8, max: 25, keyboard: TextInputType.phone, autofill: AutofillHints.telephoneNumber),
                      EmailProof(email, code),
                      NumField(a.t('declared'), declared, 0, 1000000, optional: true),
                      const SizedBox(height: 8),
                      Tick(a.t('consent'), consent, (v) => setState(() => consent = v)),
                      Align(alignment: Alignment.centerLeft, child: TextButton(onPressed: () => openUrl(context, '${a.base}/gizlilik'), child: Text(a.t('readTerms')))),
                      Panel([
                        Text(a.t('total'), style: const TextStyle(color: muted)),
                        Text(money(total), style: const TextStyle(fontSize: 32, height: 1.2, fontWeight: FontWeight.w700)),
                        if (s['deposit'] > 0) Text('+ ${money(s['deposit'])} ${a.t('refundable')}'),
                      ]),
                      BusyButton(a.t('reserve'), submit, primary: true),
                    ])))));
  }
}

class MyBookingsPage extends StatelessWidget {
  const MyBookingsPage({super.key});
  @override
  Widget build(BuildContext context) {
    final a = AppScope.of(context);
    return ListView(padding: const EdgeInsets.all(16), children: [
      if (a.bookings.isEmpty)
        Padding(
            padding: const EdgeInsets.symmetric(vertical: 60),
            child: Column(children: [
              const Bag(84, large: true),
              const SizedBox(height: 16),
              Text(a.t('noBookings'), textAlign: TextAlign.center, style: const TextStyle(fontSize: 18)),
            ])),
      for (final b in a.bookings)
        BookingRow(code: b.code, title: b.shop, line: day(context, b.start), tap: () => Navigator.push(context, MaterialPageRoute<void>(builder: (_) => BookingPage(b.token)))),
    ]);
  }
}

class BookingPage extends StatelessWidget {
  const BookingPage(this.token, {super.key});
  final String token;
  @override
  Widget build(BuildContext context) {
    final a = AppScope.of(context);
    return Scaffold(
        appBar: TopBar(a.t('my')),
        body: SafeArea(
            child: Loader<Json>(
                load: () async => await a.call('booking', token: token) as Json,
                builder: (context, b, reload) {
                  final s = b['shop'] as Json, pin = b['pin'], live = ['booked', 'stored'].contains(b['status']);
                  Future<void> send(String action, Json body) async {
                    await a.call('booking/$action', body: body, token: token);
                    await reload();
                  }

                  return [
                    if (s['is_demo']) Note(a.t('demo'), warn: true),
                    if (live) ...[
                      Text(a.t('showCode'), style: Theme.of(context).textTheme.titleMedium),
                      const SizedBox(height: 10),
                      Boxes(b['code']),
                      if (pin != null) ...[const SizedBox(height: 20), Text(a.t('pin'), style: Theme.of(context).textTheme.titleMedium), const SizedBox(height: 10), Boxes(pin, color: red)],
                      const SizedBox(height: 6),
                      Note('${a.t(pin == null ? 'pinLater' : 'pinHint')} ${a.t('refresh')}'),
                    ],
                    Panel([
                      Text(s['name'], style: Theme.of(context).textTheme.titleMedium),
                      Text('${s['address']}, ${s['district']}'),
                      Text('${a.t('hours')}: ${s['open']}-${s['close']}', style: const TextStyle(color: muted)),
                      const SizedBox(height: 8),
                      Facts(bookingFacts(context, b)),
                      if (b['status'] != 'booked') BothPhotos(b, 'booking/photo', token: token),
                      const SizedBox(height: 8),
                      Wrap(spacing: 8, runSpacing: 8, children: [
                        if (!s['is_demo']) ...[
                          FilledButton(onPressed: () => openUrl(context, mapUrl(s)), child: Text(a.t('directions'))),
                          OutlinedButton(onPressed: () => openUrl(context, 'tel:${s['phone']}'), child: Text(s['phone'])),
                        ],
                        BusyButton(a.t('copyCode'), () async {
                          await Clipboard.setData(ClipboardData(text: b['code']));
                          if (context.mounted) toast(context, a.t('copied'));
                        }),
                        if (b['status'] == 'booked')
                          BusyButton(a.t('cancel'), () async {
                            if (await confirm(context)) await send('cancel', {});
                          }),
                        if (b['erasable'] == true)
                          BusyButton(a.t('eraseMine'), () async {
                            final nav = Navigator.of(context);
                            if (!await confirm(context)) return;
                            await a.call('booking/erase', body: {}, token: token);
                            nav.pop();
                            await a.forget(token);
                          }),
                      ]),
                    ]),
                    if (b['status'] == 'booked') Panel([_MyPhotos(b, token, send, key: ValueKey((b['photos'] as List).length))]),
                    Text(a.t('keepHere'), style: const TextStyle(color: muted)),
                    Claims(b, 'customer', send),
                  ];
                })));
  }
}

class BookingRow extends StatelessWidget {
  const BookingRow({super.key, required this.code, required this.title, required this.line, required this.tap, this.alert = false});
  final String code, title, line;
  final VoidCallback tap;
  final bool alert;
  @override
  Widget build(BuildContext context) => InkWell(
      onTap: tap,
      child: Container(
          padding: const EdgeInsets.symmetric(vertical: 14),
          decoration: const BoxDecoration(border: Border(bottom: BorderSide(color: Color(0xFF2D3236)))),
          child: Row(children: [
            SizedBox(width: 88, child: FittedBox(fit: BoxFit.scaleDown, alignment: Alignment.centerLeft, child: Text(code, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 18, letterSpacing: 1)))),
            const SizedBox(width: 12),
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(title, style: const TextStyle(fontWeight: FontWeight.w700)), Text(line, style: const TextStyle(color: muted))])),
            if (alert) Icon(Icons.warning_amber, color: bad, semanticLabel: AppScope.of(context).t('s_open')) else const Icon(Icons.arrow_forward),
          ])));
}

/// The customer's own proof of the bags' condition, taken before drop-off.
class _MyPhotos extends StatefulWidget {
  const _MyPhotos(this.b, this.token, this.send, {super.key});
  final Json b;
  final String token;
  final Send send;
  @override
  State<_MyPhotos> createState() => _MyPhotosState();
}

class _MyPhotosState extends State<_MyPhotos> {
  final photos = <String>[];
  @override
  Widget build(BuildContext context) {
    final a = AppScope.of(context), saved = widget.b['photos'] as List;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(a.t('myPhoto'), style: Theme.of(context).textTheme.titleMedium),
      Text(a.t('myPhotoHint'), style: const TextStyle(color: muted)),
      PhotoRow(saved, 'booking/photo', token: widget.token),
      if (saved.length < 4) ...[
        PhotoPicker(a.t('addPhotos'), photos, most: 4 - saved.length),
        BusyButton(a.t('myPhotoSave'), () async {
          if (photos.isEmpty) throw const ApiError('bad_photos');
          await widget.send('photos', {'photos': photos});
        }, primary: true),
      ],
    ]);
  }
}
