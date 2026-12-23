import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

// One idea: the square. A space in a shop, a letter of a code, a price on the map, a photo. Everything else stays quiet.
const ink = Color(0xFF14231C), soft = Color(0xFFEDF1EE), line = Color(0xFFD3DBD6), muted = Color(0xFF55645C);
const red = Color(0xFFC8321F), green = Color(0xFF0F5B46), bad = Color(0xFFA5231A);

/// Four lockers, one of them carrying a bag handle. Also the source of the app icon.
class LogoPainter extends CustomPainter {
  const LogoPainter({this.color = ink});
  final Color color;
  @override
  void paint(Canvas c, Size s) {
    final u = s.width / 56, p = Paint()..color = color, r = Paint()..color = red;
    for (final o in const [Offset(0, 0), Offset(0, 30), Offset(30, 30)]) {
      c.drawRect(Rect.fromLTWH(o.dx * u, o.dy * u, 26 * u, 26 * u), p);
    }
    c.drawRect(Rect.fromLTWH(30 * u, 8 * u, 26 * u, 18 * u), r);
    c.drawPath(
        Path()
          ..moveTo(37 * u, 9 * u)
          ..lineTo(37 * u, 2 * u)
          ..lineTo(49 * u, 2 * u)
          ..lineTo(49 * u, 9 * u),
        Paint()
          ..color = red
          ..style = PaintingStyle.stroke
          ..strokeWidth = 4 * u);
  }

  @override
  bool shouldRepaint(LogoPainter o) => o.color != color;
}

/// A cabin bag (wide) or a suitcase (tall), drawn in one line weight on a 48 grid.
class BagPainter extends CustomPainter {
  const BagPainter(this.color, this.large, this.weight);
  final Color color;
  final bool large;
  final double weight;
  @override
  void paint(Canvas c, Size s) {
    c.scale(s.width / 48);
    final p = Path();
    if (large) {
      p
        ..addPolygon(const [Offset(17, 12), Offset(17, 4), Offset(31, 4), Offset(31, 12)], false)
        ..addRect(const Rect.fromLTRB(10, 12, 38, 42));
      for (final x in [19.0, 29.0]) {
        p.addPolygon([Offset(x, 12), Offset(x, 42)], false);
      }
      for (final x in [15.0, 33.0]) {
        p.addPolygon([Offset(x, 42), Offset(x, 45)], false);
      }
    } else {
      p
        ..addPolygon(const [Offset(17, 20), Offset(17, 13), Offset(31, 13), Offset(31, 20)], false)
        ..addRect(const Rect.fromLTRB(6, 20, 42, 40))
        ..addPolygon(const [Offset(6, 28), Offset(42, 28)], false);
    }
    c.drawPath(
        p,
        Paint()
          ..color = color
          ..style = PaintingStyle.stroke
          ..strokeWidth = weight
          ..strokeJoin = StrokeJoin.round);
  }

  @override
  bool shouldRepaint(BagPainter o) => o.color != color || o.large != large;
}

class Bag extends StatelessWidget {
  const Bag(this.size, {super.key, this.large = false, this.color = ink, this.weight = 2.5});
  final double size, weight;
  final bool large;
  final Color color;
  @override
  Widget build(BuildContext context) => CustomPaint(size: Size.square(size), painter: BagPainter(color, large, weight));
}

/// Letters in squares: booking codes and PINs. Read aloud as one word.
class Boxes extends StatelessWidget {
  const Boxes(this.text, {super.key, this.color = ink});
  final String text;
  final Color color;
  @override
  Widget build(BuildContext context) => Semantics(
      label: text,
      excludeSemantics: true,
      child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 440),
          child: Row(children: [
            // Always six columns, so a PIN has the same square size as a code.
            for (var i = 0; i < 6; i++) ...[
              if (i > 0) const SizedBox(width: 7),
              Expanded(child: i < text.length ? AspectRatio(aspectRatio: 1, child: ColoredBox(color: color, child: Padding(padding: const EdgeInsets.all(6), child: FittedBox(child: Text(text[i], style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w700, height: 1.1)))))) : const SizedBox()),
            ],
          ])));
}

class TopBar extends StatelessWidget implements PreferredSizeWidget {
  const TopBar(this.title, {super.key, this.actions = const []});
  final String title;
  final List<Widget> actions;
  @override
  Size get preferredSize => const Size.fromHeight(kToolbarHeight + 1);
  @override
  Widget build(BuildContext context) => AppBar(
      backgroundColor: Colors.white,
      foregroundColor: ink,
      scrolledUnderElevation: 0,
      systemOverlayStyle: SystemUiOverlayStyle.dark,
      centerTitle: false,
      shape: const Border(bottom: BorderSide(color: line)),
      title: Text(title, style: const TextStyle(fontFamily: 'Asap', fontSize: 21, fontWeight: FontWeight.w700, color: ink)),
      actions: actions);
}

ThemeData theme() {
  const size = Size(56, 54), label = TextStyle(fontFamily: 'Asap', fontSize: 17, fontWeight: FontWeight.w700);
  const shape = RoundedRectangleBorder();
  const head = TextStyle(fontWeight: FontWeight.w700, height: 1.15);
  const field = OutlineInputBorder(borderRadius: BorderRadius.zero, borderSide: BorderSide(color: Color(0xFF84928A), width: 1.5));
  return ThemeData(
    fontFamily: 'Asap',
    colorScheme: ColorScheme.fromSeed(seedColor: green, primary: ink, onPrimary: Colors.white, secondary: red, surface: Colors.white, onSurface: ink, error: bad),
    scaffoldBackgroundColor: Colors.white,
    filledButtonTheme: FilledButtonThemeData(style: FilledButton.styleFrom(minimumSize: size, shape: shape, backgroundColor: red, foregroundColor: Colors.white, disabledBackgroundColor: line, disabledForegroundColor: muted, textStyle: label.copyWith(fontSize: 18))),
    outlinedButtonTheme: OutlinedButtonThemeData(style: OutlinedButton.styleFrom(minimumSize: size, shape: shape, foregroundColor: ink, side: const BorderSide(color: ink, width: 1.5), textStyle: label)),
    textButtonTheme: TextButtonThemeData(style: TextButton.styleFrom(foregroundColor: ink, shape: shape, padding: EdgeInsets.zero, minimumSize: const Size(48, 48), textStyle: label.copyWith(fontSize: 16, decoration: TextDecoration.underline))),
    iconButtonTheme: IconButtonThemeData(style: IconButton.styleFrom(minimumSize: const Size(48, 48), shape: shape)),
    checkboxTheme: const CheckboxThemeData(side: BorderSide(color: ink, width: 1.5), shape: shape),
    snackBarTheme: const SnackBarThemeData(backgroundColor: ink, contentTextStyle: TextStyle(fontFamily: 'Asap', color: Colors.white, fontSize: 16), behavior: SnackBarBehavior.floating, shape: shape),
    inputDecorationTheme: const InputDecorationTheme(filled: true, fillColor: Colors.white, labelStyle: TextStyle(color: muted), border: field, enabledBorder: field, focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.zero, borderSide: BorderSide(color: ink, width: 2.5))),
    chipTheme: const ChipThemeData(shape: shape, selectedColor: ink, checkmarkColor: Colors.white, backgroundColor: soft, side: BorderSide.none, secondaryLabelStyle: TextStyle(fontFamily: 'Asap', color: Colors.white)),
    dialogTheme: const DialogThemeData(shape: shape, backgroundColor: Colors.white),
    textTheme: TextTheme(headlineMedium: head.copyWith(fontSize: 28), titleMedium: head.copyWith(fontSize: 19), bodyMedium: const TextStyle(fontSize: 16.5, height: 1.4), bodyLarge: const TextStyle(fontSize: 18)).apply(bodyColor: ink, displayColor: ink),
  );
}
