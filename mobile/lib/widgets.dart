import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:image/image.dart' as img;
import 'package:image_picker/image_picker.dart';
import 'package:url_launcher/url_launcher.dart';

import 'api.dart';
import 'look.dart';

export 'look.dart';


String money(num n) => '${n.toString().replaceAllMapped(RegExp(r'\B(?=(\d{3})+$)'), (_) => '.')} TL';
String day(BuildContext c, String iso) => MaterialLocalizations.of(c).formatMediumDate(DateTime.parse(iso));
String isoDate(DateTime d) => '${d.year}-${'${d.month}'.padLeft(2, '0')}-${'${d.day}'.padLeft(2, '0')}';
void toast(BuildContext c, String m) => ScaffoldMessenger.of(c)..clearSnackBars()..showSnackBar(SnackBar(content: Text(m)));
Future<void> openUrl(BuildContext c, String url) async {
  final failed = AppScope.of(c).t('e_other');
  final m = ScaffoldMessenger.of(c);
  if (!await launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication).catchError((_) => false)) m.showSnackBar(SnackBar(content: Text(failed)));
}

/// Loads data, shows progress or an error with a retry, and supports pull to refresh.
class Loader<T> extends StatefulWidget {
  const Loader({super.key, required this.load, required this.builder, this.onError});
  final Future<T> Function() load;
  final List<Widget> Function(BuildContext, T, Future<void> Function() reload) builder;
  final List<Widget>? Function(ApiError, Future<void> Function() reload)? onError;
  @override
  State<Loader<T>> createState() => LoaderState<T>();
}

class LoaderState<T> extends State<Loader<T>> {
  T? data;
  Object? error;
  int _run = 0;

  @override
  void initState() {
    super.initState();
    reload();
  }

  Future<void> reload() async {
    final run = ++_run;
    T? d;
    Object? e;
    try {
      d = await widget.load();
    } catch (x) {
      e = x;
    }
    if (mounted && run == _run) {
      setState(() {
        data = d;
        error = e;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = AppScope.of(context), e = error, d = data;
    List<Widget> kids;
    if (e != null) {
      kids = (e is ApiError ? widget.onError?.call(e, reload) : null) ??
          [const SizedBox(height: 80), Text(s.error(e), textAlign: TextAlign.center), const SizedBox(height: 16), Center(child: OutlinedButton(onPressed: reload, child: Text(s.t('retry'))))];
    } else if (d == null) {
      return const Center(child: CircularProgressIndicator());
    } else {
      kids = widget.builder(context, d, reload);
    }
    return RefreshIndicator(
      onRefresh: reload,
      child: SingleChildScrollView(
        physics: const AlwaysScrollableScrollPhysics(),
        keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
        padding: const EdgeInsets.fromLTRB(16, 16, 16, 40),
        child: Center(child: ConstrainedBox(constraints: const BoxConstraints(maxWidth: 640), child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: kids))),
      ),
    );
  }
}

class Panel extends StatelessWidget {
  const Panel(this.children, {super.key});
  final List<Widget> children;
  @override
  Widget build(BuildContext context) => Padding(
      padding: const EdgeInsets.symmetric(vertical: 8),
      child: Material(color: soft, child: Padding(padding: const EdgeInsets.all(16), child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: children))));
}

class Note extends StatelessWidget {
  const Note(this.text, {super.key, this.warn = false});
  final String text;
  final bool warn;
  @override
  Widget build(BuildContext context) => Padding(
      padding: const EdgeInsets.symmetric(vertical: 8),
      child: Text(text, style: TextStyle(color: warn ? bad : ink, fontWeight: warn ? FontWeight.w700 : FontWeight.w600)));
}

class StatusPill extends StatelessWidget {
  const StatusPill(this.status, {super.key});
  final String status;
  @override
  Widget build(BuildContext context) {
    final c = switch (status) {
      'active' || 'returned' || 'resolved' => green,
      'suspended' || 'cancelled' || 'expired' || 'rejected' => stop,
      _ => ink,
    };
    return Container(
        color: c,
        padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
        child: Text(AppScope.of(context).t('s_$status'), style: TextStyle(color: c == ink ? onInk : Colors.white, fontWeight: FontWeight.w700, fontSize: 15)));
  }
}

class Facts extends StatelessWidget {
  const Facts(this.rows, {super.key});
  final List<(String, Object)> rows;
  @override
  Widget build(BuildContext context) => Column(children: [
        for (final (k, v) in rows)
          Padding(
              padding: const EdgeInsets.symmetric(vertical: 4),
              child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Expanded(child: Text(k, style: const TextStyle(color: muted))),
                const SizedBox(width: 12),
                Expanded(child: v is Widget ? v : Text('$v', textAlign: TextAlign.end, style: const TextStyle(fontWeight: FontWeight.w600))),
              ])),
      ]);
}

/// Button that blocks repeated taps while its action runs and shows server errors.
class BusyButton extends StatefulWidget {
  const BusyButton(this.label, this.action, {super.key, this.primary = false});
  final String label;
  final Future<void> Function() action;
  final bool primary;
  @override
  State<BusyButton> createState() => _BusyButtonState();
}

class _BusyButtonState extends State<BusyButton> {
  bool busy = false;
  Future<void> run() async {
    setState(() => busy = true);
    try {
      await widget.action();
    } catch (e) {
      if (mounted) toast(context, AppScope.of(context).error(e));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final child = busy ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2.5)) : Text(widget.label, textAlign: TextAlign.center);
    return widget.primary
        ? Padding(padding: const EdgeInsets.only(top: 16), child: FilledButton(onPressed: busy ? null : run, child: child))
        : OutlinedButton(onPressed: busy ? null : run, child: child);
  }
}

class Field extends StatelessWidget {
  const Field(this.label, this.controller, {super.key, this.min = 1, this.max = 60, this.lines = 1, this.keyboard, this.secret = false, this.hint, this.caps = TextCapitalization.none, this.autofill});
  final String label;
  final TextEditingController controller;
  final int min, max, lines;
  final TextInputType? keyboard;
  final bool secret;
  final String? hint, autofill;
  final TextCapitalization caps;
  @override
  Widget build(BuildContext context) => Padding(
      padding: const EdgeInsets.only(top: 14),
      child: TextFormField(
          controller: controller,
          maxLines: lines,
          keyboardType: keyboard,
          obscureText: secret,
          autocorrect: !secret && keyboard == null,
          textCapitalization: caps,
          autofillHints: autofill == null ? null : [autofill!],
          inputFormatters: [LengthLimitingTextInputFormatter(max)],
          decoration: InputDecoration(labelText: label, helperText: hint, helperMaxLines: 3, labelStyle: const TextStyle(overflow: TextOverflow.ellipsis)),
          validator: (v) => (v ?? '').trim().length < min ? AppScope.of(context).t('required') : null));
}

/// E-mail plus the code sent to it. Shows nothing while the server has verification switched off.
class EmailProof extends StatefulWidget {
  const EmailProof(this.email, this.code, {super.key});
  final TextEditingController email, code;
  @override
  State<EmailProof> createState() => _EmailProofState();
}

class _EmailProofState extends State<EmailProof> {
  Future<dynamic>? config;
  bool sent = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    config ??= AppScope.of(context).call('config');
  }

  Future<void> send() async {
    final a = AppScope.of(context);
    setState(() => sent = false);
    await a.call('email/code', body: {'email': widget.email.text, 'lang': a.lang == 0 ? 'tr' : 'en'});
    if (mounted) setState(() => sent = true);
  }

  @override
  Widget build(BuildContext context) {
    final a = AppScope.of(context);
    return FutureBuilder(
        future: config,
        builder: (_, r) => r.data?['verify'] != true
            ? const SizedBox.shrink()
            : Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                Field(a.t('email'), widget.email, min: 5, max: 100, keyboard: TextInputType.emailAddress, autofill: AutofillHints.email),
                const SizedBox(height: 10),
                BusyButton(a.t('codeSend'), send),
                if (sent) Padding(padding: const EdgeInsets.only(top: 8), child: Text(a.t('codeSent'), style: const TextStyle(color: muted))),
                Field(a.t('mailCode'), widget.code, min: 6, max: 6, keyboard: TextInputType.number, autofill: AutofillHints.oneTimeCode),
              ]));
  }
}

class NumField extends StatelessWidget {
  const NumField(this.label, this.controller, this.min, this.max, {super.key, this.optional = false});
  final String label;
  final TextEditingController controller;
  final int min, max;
  final bool optional;
  @override
  Widget build(BuildContext context) => Padding(
      padding: const EdgeInsets.only(top: 14),
      child: TextFormField(
          controller: controller,
          keyboardType: TextInputType.number,
          inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(7)],
          decoration: InputDecoration(labelText: label, errorMaxLines: 2),
          validator: (v) {
            if (optional && (v ?? '').isEmpty) return null;
            final n = int.tryParse(v ?? '');
            return n == null || n < min || n > max ? AppScope.of(context).t('range', {'a': min, 'b': max}) : null;
          }));
}

int intOf(TextEditingController c) => int.tryParse(c.text) ?? 0;

class Tick extends StatelessWidget {
  const Tick(this.label, this.value, this.onChanged, {super.key});
  final String label;
  final bool value;
  final ValueChanged<bool> onChanged;
  @override
  Widget build(BuildContext context) => CheckboxListTile(value: value, onChanged: (v) => onChanged(v!), title: Text(label, style: const TextStyle(fontSize: 15)), controlAffinity: ListTileControlAffinity.leading, contentPadding: EdgeInsets.zero);
}

/// Decodes and re-encodes as JPEG, which also removes GPS and other metadata.
String? toJpegDataUrl(Uint8List raw) {
  img.Image? p;
  try {
    p = img.decodeImage(raw);
  } catch (_) {
    return null;
  }
  if (p == null) return null;
  p = img.bakeOrientation(p);
  if (p.width > 1280 || p.height > 1280) p = p.width >= p.height ? img.copyResize(p, width: 1280) : img.copyResize(p, height: 1280);
  p.exif.clear();
  for (var q = 75; q > 10; q -= 15) {
    final out = img.encodeJpg(p, quality: q);
    if (out.length < 650000) return 'data:image/jpeg;base64,${base64Encode(out)}';
  }
  return null;
}

class PhotoPicker extends StatefulWidget {
  const PhotoPicker(this.label, this.photos, {super.key, this.most = 4, this.gallery = false});
  final String label;
  final int most;

  /// Off for bag photos: they are evidence and must be taken on the spot.
  final bool gallery;
  final List<String> photos;
  @override
  State<PhotoPicker> createState() => _PhotoPickerState();
}

class _PhotoPickerState extends State<PhotoPicker> {
  Future<void> pick(ImageSource source) async {
    final XFile? f;
    try {
      f = await ImagePicker().pickImage(source: source, maxWidth: 1600, maxHeight: 1600, imageQuality: 90, requestFullMetadata: false);
    } on PlatformException {
      throw const ApiError('bad_photos');
    }
    if (f == null) return;
    final url = await compute(toJpegDataUrl, await f.readAsBytes());
    if (url == null) throw const ApiError('bad_photos');
    if (mounted) setState(() => widget.photos.add(url));
  }

  @override
  Widget build(BuildContext context) {
    final s = AppScope.of(context), p = widget.photos;
    return Padding(
        padding: const EdgeInsets.only(top: 14),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text(widget.label, style: const TextStyle(fontWeight: FontWeight.w600)),
          const SizedBox(height: 8),
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final u in p)
              Stack(children: [
                Image.memory(base64Decode(u.substring(23)), width: 120, height: 120, fit: BoxFit.cover, gaplessPlayback: true),
                Positioned(right: 0, top: 0, child: IconButton.filled(tooltip: s.t('clearPhotos'), onPressed: () => setState(() => p.remove(u)), icon: const Icon(Icons.close, size: 18))),
              ]),
          ]),
          if (p.length < widget.most) Padding(padding: const EdgeInsets.only(top: 8), child: BusyButton(s.t(p.isEmpty ? 'takePhoto' : 'retake'), () => pick(ImageSource.camera))),
          if (widget.gallery && p.length < widget.most) Padding(padding: const EdgeInsets.only(top: 8), child: BusyButton(s.t('gallery'), () => pick(ImageSource.gallery))),
        ]));
  }
}

class ShopPhoto extends StatelessWidget {
  const ShopPhoto(this.shop, {super.key, this.size, this.height});
  final Json shop;
  final double? size, height;
  @override
  Widget build(BuildContext context) {
    final s = AppScope.of(context);
    return Image.network('${s.base}/api/shops/${shop['id']}/photo', headers: s.headers(), width: size, height: size ?? height, fit: BoxFit.cover, semanticLabel: shop['name'], errorBuilder: (_, _, _) => SizedBox(width: size, height: size ?? height, child: const ColoredBox(color: line, child: Icon(Icons.storefront_outlined))));
  }
}

/// Customer and shop photos from drop-off side by side, then any later photos.
class BothPhotos extends StatelessWidget {
  const BothPhotos(this.booking, this.path, {super.key, this.token});
  final Json booking;
  final String path;
  final String? token;
  @override
  Widget build(BuildContext context) {
    final s = AppScope.of(context), all = (booking['photos'] as List).cast<Json>();
    Widget side(String by, String title) {
      final mine = all.where((p) => p['stage'] == 'in' && p['by'] == by).toList();
      return Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(s.t(title), style: const TextStyle(fontWeight: FontWeight.w700)),
        if (mine.isEmpty) Text(s.t(by == 'customer' && booking['no_customer_photo'] == true ? 'noCustPhotoNote' : 'photoNone'), style: const TextStyle(color: muted)) else PhotoRow(mine, path, token: token, lead: true),
      ]));
    }

    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      const SizedBox(height: 16),
      Row(crossAxisAlignment: CrossAxisAlignment.start, children: [side('customer', 'photoMine'), const SizedBox(width: 12), side('shop', 'photoShop')]),
      PhotoRow(all.where((p) => p['stage'] != 'in').toList(), path, token: token),
    ]);
  }
}

class PhotoRow extends StatelessWidget {
  const PhotoRow(this.photos, this.path, {super.key, this.token, this.lead = false});

  /// Shows the first photo as wide as the space allows.
  final bool lead;
  final List photos;
  final String path;
  final String? token;
  @override
  Widget build(BuildContext context) {
    final s = AppScope.of(context);
    if (photos.isEmpty) return const SizedBox.shrink();
    Widget image(Json p, BoxFit fit) => Image.network('${s.base}/api/$path/${p['id']}', headers: s.headers(token), fit: fit, semanticLabel: s.t('photos'), errorBuilder: (_, _, _) => const Center(child: Icon(Icons.broken_image_outlined)));
    return Padding(
        padding: const EdgeInsets.symmetric(vertical: 8),
        child: LayoutBuilder(builder: (context, box) => Wrap(spacing: 8, runSpacing: 8, children: [
          for (final (i, p) in photos.indexed)
            GestureDetector(
                onTap: () => showDialog<void>(context: context, builder: (c) => Dialog.fullscreen(child: Stack(children: [Positioned.fill(child: InteractiveViewer(child: image(p, BoxFit.contain))), const SafeArea(child: CloseButton())]))),
                child: SizedBox.square(dimension: lead && i == 0 ? box.maxWidth.clamp(92, 260) : 92, child: image(p, BoxFit.cover))),
        ])));
  }
}

Future<bool> confirm(BuildContext c) async {
  final s = AppScope.of(c);
  return await showDialog<bool>(
          context: c,
          builder: (d) => AlertDialog(title: Text(s.t('sure')), actions: [TextButton(onPressed: () => Navigator.pop(d, false), child: Text(s.t('no'))), TextButton(onPressed: () => Navigator.pop(d, true), child: Text(s.t('yes')))])) ??
      false;
}

// ---------- shared by customer and shop ----------
List<(String, Object)> bookingFacts(BuildContext c, Json b) {
  final s = AppScope.of(c);
  return [
    (s.t('status'), Align(alignment: Alignment.centerRight, child: StatusPill(b['status']))),
    (s.t('dates'), b['start'] == b['end'] ? day(c, b['start']) : '${day(c, b['start'])} - ${day(c, b['end'])}'),
    (s.t('bags'), s.t('bagsN', {'s': b['small'], 'l': b['large']})),
    (s.t('fee'), money(b['price'])),
    if (b['status'] == 'booked' && b['deposit'] > 0) (s.t('depositShop'), money(b['deposit'])),
    if (b['extra'] > 0) (s.t('extra'), money(b['extra'])),
    if (b['tag'] != '') (s.t('tagNo'), b['tag']),
    if (b['deposit_taken'] > 0) (s.t('depTaken'), money(b['deposit_taken'])),
    if (b['status'] == 'returned' && b['deposit_taken'] > 0) (s.t('depBack'), money(b['deposit_returned'])),
    if (b['withhold_reason'] != '') (s.t('withheld'), b['withhold_reason']),
    if (b['release_note'] != '') (s.t('released'), b['release_note']),
  ];
}

typedef Send = Future<void> Function(String action, Json body);

class Claims extends StatelessWidget {
  const Claims(this.booking, this.me, this.send, {super.key});
  final Json booking;
  final String me;
  final Send send;
  @override
  Widget build(BuildContext context) {
    final s = AppScope.of(context), claims = booking['claims'] as List;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      for (final c in claims)
        Panel([
          Wrap(alignment: WrapAlignment.spaceBetween, spacing: 8, runSpacing: 6, children: [Text(s.t('by_${c['by']}'), style: Theme.of(context).textTheme.titleMedium), StatusPill(c['status'])]),
          const SizedBox(height: 8),
          Text('${s.t('k_${c['kind']}')}, ${money(c['amount'])}'),
          Text(c['text']),
          if (c['response'] != '') Text('${s.t('reply')}: ${c['response']}'),
          if (c['decision'] != '') Text('${s.t('decision')}: ${c['decision']} (${money(c['decided'])})', style: const TextStyle(fontWeight: FontWeight.w700)),
          if (c['by'] != me && c['status'] == 'open' && c['response'] == '') _Reply(send),
        ]),
      if (['stored', 'returned'].contains(booking['status']) && !claims.any((c) => c['by'] == me))
        Material(color: soft, child: ExpansionTile(title: Text(s.t('damage'), style: Theme.of(context).textTheme.titleMedium), collapsedShape: const Border(), subtitle: Text(s.t('damageHint')), childrenPadding: const EdgeInsets.fromLTRB(16, 0, 16, 16), shape: const Border(), children: [_ClaimForm(send)])),
    ]);
  }
}

class _Reply extends StatefulWidget {
  const _Reply(this.send);
  final Send send;
  @override
  State<_Reply> createState() => _ReplyState();
}

class _ReplyState extends State<_Reply> {
  final text = TextEditingController();
  @override
  void dispose() {
    text.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final s = AppScope.of(context);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [Field(s.t('reply'), text, max: 1000, lines: 3), BusyButton(s.t('replyDo'), () => widget.send('respond', {'text': text.text}), primary: true)]);
  }
}

class _ClaimForm extends StatefulWidget {
  const _ClaimForm(this.send);
  final Send send;
  @override
  State<_ClaimForm> createState() => _ClaimFormState();
}

class _ClaimFormState extends State<_ClaimForm> {
  final form = GlobalKey<FormState>(), text = TextEditingController(), amount = TextEditingController(text: '0'), photos = <String>[];
  String kind = 'damage';
  @override
  void dispose() {
    text.dispose();
    amount.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final s = AppScope.of(context);
    return Form(
        key: form,
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          const SizedBox(height: 8),
          DropdownButtonFormField<String>(
              initialValue: kind,
              decoration: InputDecoration(labelText: s.t('kind')),
              items: [for (final k in ['damage', 'loss', 'deposit', 'other']) DropdownMenuItem(value: k, child: Text(s.t('k_$k')))],
              onChanged: (v) => kind = v!),
          Field(s.t('what'), text, max: 1000, lines: 4),
          NumField(s.t('amount'), amount, 0, 1000000),
          PhotoPicker(s.t('addPhotos'), photos),
          BusyButton(s.t('send'), () async {
            if (form.currentState!.validate()) await widget.send('claim', {'kind': kind, 'text': text.text, 'amount': intOf(amount), 'photos': photos});
          }, primary: true),
        ]));
  }
}
