import 'dart:io';
import 'dart:ui' as ui;

import 'package:birakgez/look.dart' hide green, ink, line, red, soft;
import 'package:birakgez/look.dart' as app show ink;
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

// Renders the promotional images and the app icon: flutter test --dart-define=PROMO_DIR=/output/folder test/promo_test.dart
// Posters are made for paper, so they keep dark ink on light squares.
const ink = Color(0xFF14231C), soft = Color(0xFFEDF1EE), line = Color(0xFFD3DBD6), red = Color(0xFFC8321F), green = Color(0xFF0F5B46);
const dir = String.fromEnvironment('PROMO_DIR');
TextStyle head(double s, [Color c = ink]) => TextStyle(fontFamily: 'Asap', fontWeight: FontWeight.w700, fontSize: s, height: 1.06, color: c);
TextStyle body(double s, [Color c = ink]) => TextStyle(fontFamily: 'Asap', fontWeight: FontWeight.w600, fontSize: s, height: 1.35, color: c);
Widget brand(double s, [Color c = ink]) => Row(mainAxisSize: MainAxisSize.min, children: [CustomPaint(size: Size.square(s), painter: LogoPainter(color: c)), SizedBox(width: s * .36), Text('BırakGez', style: TextStyle(fontFamily: 'Sansita', fontWeight: FontWeight.w800, fontSize: s * .95, height: 1, color: c))]);

/// Rows of squares. s = suitcase, c = cabin bag, S and C = the same in red, . = free space.
Widget grid(List<String> rows, {Color free = soft, Color full = ink}) => Column(mainAxisSize: MainAxisSize.min, children: [
      for (final (y, r) in rows.indexed) ...[
        if (y > 0) const SizedBox(height: 6),
        Row(children: [
          for (final (x, k) in r.split('').indexed) ...[
            if (x > 0) const SizedBox(width: 6),
            Expanded(child: AspectRatio(aspectRatio: 1, child: ColoredBox(color: k == '.' ? free : 'SC'.contains(k) ? red : full, child: k == '.' ? null : FractionallySizedBox(widthFactor: .58, heightFactor: .58, child: FittedBox(child: Bag(48, large: 'sS'.contains(k), color: Colors.white)))))),
          ],
        ]),
      ],
    ]);
Widget sheet(Color c, List<Widget> kids, [double pad = 24]) => ColoredBox(color: c, child: Padding(padding: EdgeInsets.all(pad), child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: kids)));
Widget half(String who, Color wall) => Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [AspectRatio(aspectRatio: 1, child: ColoredBox(color: wall, child: const FractionallySizedBox(widthFactor: .66, heightFactor: .66, child: FittedBox(child: Bag(48, large: true, weight: 1.8, color: ink))))), const SizedBox(height: 10), Text(who, style: body(16, Colors.white))]));

final intro = sheet(Colors.white, [Text('Otelden çıktın.\nBavulun ne olacak?', style: head(35)), const Spacer(), grid(const ['..c..', 's...c', '..S..']), const Spacer(), Text('Yakındaki dükkâna bırak, elin boş gez.', style: body(16.5)), const SizedBox(height: 14), brand(25)]);
final photos = sheet(green, [Text('Aynı bavul,\niki fotoğraf.', style: head(43, Colors.white)), const Spacer(), Row(crossAxisAlignment: CrossAxisAlignment.start, children: [half('Müşteri çekti', soft), const SizedBox(width: 12), half('Esnaf çekti', line)]), const Spacer(), brand(25, Colors.white)]);
final english = sheet(red, [Text('Checked out at noon.\nFlying at nine?', style: head(34, Colors.white)), const Spacer(), Row(children: [for (final x in 'BAGS'.split('')) ...[Expanded(child: AspectRatio(aspectRatio: 1, child: ColoredBox(color: Colors.white, child: Center(child: Text(x, style: head(46)))))), if (x != 'S') const SizedBox(width: 7)]]), const Spacer(), Text('Leave them at a local shop and see\nthe city with free hands.\nPilot coming soon.', style: body(17, Colors.white)), const SizedBox(height: 14), Align(alignment: Alignment.centerLeft, child: ColoredBox(color: Colors.white, child: Padding(padding: const EdgeInsets.all(9), child: brand(23))))]);
final shop = sheet(soft, [Text('Boş köşen\npara kazansın.', style: head(42)), const Spacer(), grid(const ['scs..', 'c....'], free: Colors.white, full: green), const Spacer(), Text('Fiyatı sen belirle,\nparayı kasada sen al.', style: body(17)), const SizedBox(height: 14), brand(25)]);
final poster = sheet(Colors.white, [
  Text('Bavulunu\nburaya bırak.', style: head(56)),
  const SizedBox(height: 10),
  Text('Leave your bags here.', style: head(27, green)),
  const Spacer(),
  grid(const ['c.s.', '.S.c']),
  const Spacer(),
  Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
    Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text('Günlük / per day', style: body(15)), const SizedBox(height: 6), Row(crossAxisAlignment: CrossAxisAlignment.end, children: [Container(width: 104, height: 52, decoration: BoxDecoration(border: Border.all(color: ink, width: 1.5))), const SizedBox(width: 8), Text('TL', style: head(23))])]),
    const Spacer(),
    brand(31),
  ]),
], 30);
const icon = ColoredBox(color: paper, child: Center(child: CustomPaint(size: Size(148, 148), painter: LogoPainter())));

/// Android crops adaptive icons to a circle, so the mark stays inside the safe zone.
const adaptive = Center(child: CustomPaint(size: Size(112, 112), painter: LogoPainter()));
const banner = ColoredBox(color: paper, child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [CustomPaint(size: Size(150, 150), painter: LogoPainter()), SizedBox(width: 40), Text('BırakGez', style: TextStyle(fontFamily: 'Sansita', fontWeight: FontWeight.w800, fontSize: 120, color: app.ink))]));

void main() {
  testWidgets('promo images', (t) async {
    await t.runAsync(() async {
      for (final (f, files) in [('Asap', ['Asap-400', 'Asap-600', 'Asap-700']), ('Sansita', ['Sansita-Bold', 'Sansita-ExtraBold'])]) {
        final l = FontLoader(f);
        for (final x in files) {
          l.addFont(File('fonts/$x.ttf').readAsBytes().then(ByteData.sublistView));
        }
        await l.load();
      }
    });
    addTearDown(t.view.reset);
    t.view.devicePixelRatio = 1;
    for (final (name, w, size, ratio) in [
      ('1-tanitim', intro, const Size(360, 450), 3.0),
      ('2-cift-fotograf', photos, const Size(360, 450), 3.0),
      ('3-english', english, const Size(360, 450), 3.0),
      ('4-esnaf', shop, const Size(360, 450), 3.0),
      ('5-vitrin-afisi-A5', poster, const Size(437, 620), 4.0),
      ('7-google-play-1024x500', banner, const Size(1024, 500), 1.0),
      ('icon', icon, const Size(256, 256), 4.0),
      ('adaptive', adaptive, const Size(256, 256), 1.6875),
    ]) {
      t.view.physicalSize = size;
      final key = GlobalKey();
      await t.pumpWidget(MaterialApp(debugShowCheckedModeBanner: false, home: RepaintBoundary(key: key, child: Material(type: MaterialType.transparency, child: w))));
      expect(t.takeException(), isNull, reason: name);
      await t.runAsync(() async {
        final i = await (key.currentContext!.findRenderObject()! as RenderRepaintBoundary).toImage(pixelRatio: ratio);
        File('$dir/$name.png').writeAsBytesSync((await i.toByteData(format: ui.ImageByteFormat.png))!.buffer.asUint8List());
      });
    }
  }, skip: dir.isEmpty);
}
