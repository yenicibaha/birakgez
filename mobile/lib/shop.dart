import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'api.dart';
import 'customer.dart' show BookingRow, locate;
import 'widgets.dart';

class ShopHome extends StatelessWidget {
  const ShopHome({super.key});
  @override
  Widget build(BuildContext context) {
    final a = AppScope.of(context), text = Theme.of(context).textTheme;
    return Loader<Json>(
        load: () async => await a.call('shop') as Json,
        onError: (e, reload) => e.status == 401 ? [_Welcome(reload)] : null,
        builder: (context, d, reload) {
          final shop = d['shop'] as Json, m = d['month'] as Json, all = (d['bookings'] as List).cast<Json>();
          Future<void> open(String code) async {
            await Navigator.push(context, MaterialPageRoute<void>(builder: (_) => ShopBookingPage(code)));
            await reload();
          }

          final inside = all.where((b) => b['status'] == 'stored').toList(), waiting = all.where((b) => b['status'] == 'booked').toList();
          final now = isoDate(a.now().toUtc().add(const Duration(hours: 3)));
          List<Widget> group(String title, Iterable<Json> rows) => [
                Padding(padding: const EdgeInsets.only(top: 26, bottom: 4), child: Text('$title (${rows.length})', style: text.titleMedium)),
                if (rows.isEmpty) Text(a.t('none'), style: const TextStyle(color: muted)),
                for (final b in rows)
                  BookingRow(
                      code: b['code'],
                      title: b['name'],
                      line: b['extra'] > 0 && b['status'] == 'stored' ? a.t('late', {'n': b['extra']}) : '${a.t('bagsN', {'s': b['small'], 'l': b['large']})}, ${day(context, b['start'])}',
                      alert: b['extra'] > 0 && b['status'] == 'stored' || (b['claims'] as List).any((c) => c['status'] == 'open'),
                      tap: () => open(b['code'])),
              ];
          return [
            Wrap(alignment: WrapAlignment.spaceBetween, crossAxisAlignment: WrapCrossAlignment.center, spacing: 8, children: [Text(shop['name'], style: text.headlineMedium), StatusPill(shop['status'])]),
            if (shop['status'] == 'pending') Note(a.t('pendingNote')),
            if (shop['status'] == 'suspended') Note(a.t('suspendedNote'), warn: true),
            const SizedBox(height: 12),
            _CodeEntry(open),
            const SizedBox(height: 26),
            Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
              Expanded(child: Text(a.t('room'), style: text.titleMedium)),
              Text('${bags(inside)}/${shop['capacity']}', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 21)),
            ]),
            const SizedBox(height: 8),
            _Room(inside, [for (final b in waiting) if ((b['start'] as String).compareTo(now) <= 0) b], shop['capacity'], open),
            ...group(a.t('inside'), inside),
            ...group(a.t('waiting'), waiting),
            Panel([
              Text(a.t('monthShort'), style: const TextStyle(color: muted)),
              Text(money(m['total']), style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 32, height: 1.2)),
              Text(a.t('monthLine', {'c': m['count'], 't': money(m['total']), 'k': money(m['commission'])})),
            ]),
            ...group(a.t('past'), all.where((b) => !['stored', 'booked'].contains(b['status']))),
            const SizedBox(height: 24),
            Wrap(spacing: 8, runSpacing: 8, children: [
              OutlinedButton(
                  onPressed: () async {
                    await Navigator.push(context, MaterialPageRoute<void>(builder: (_) => ShopFormPage(shop: shop)));
                    await reload();
                  },
                  child: Text(a.t('settings'))),
              OutlinedButton(
                  onPressed: () async {
                    await Navigator.push(context, MaterialPageRoute<void>(builder: (_) => const AccountPage()));
                    await reload();
                  },
                  child: Text(a.t('account'))),
              BusyButton(a.t('logout'), () async {
                await a.call('logout', body: {});
                await reload();
              }),
            ]),
          ];
        });
  }
}

int bags(Iterable<Json> rows) => rows.fold(0, (n, b) => n + (b['small'] as int) + (b['large'] as int));

/// The back room as a grid: one square per bag space. Filled squares open their booking.
class _Room extends StatelessWidget {
  const _Room(this.inside, this.due, this.capacity, this.open);
  final List<Json> inside, due;
  final int capacity;
  final Future<void> Function(String) open;
  @override
  Widget build(BuildContext context) {
    final a = AppScope.of(context);
    Iterable<Widget> spots(List<Json> rows, bool stored) sync* {
      for (final b in rows) {
        final small = b['small'] as int, n = small + (b['large'] as int), late = stored && b['extra'] > 0, c = stored ? Colors.white : ink;
        for (var i = 0; i < n; i++) {
          yield Semantics(
              button: true,
              child: Material(
                  color: !stored ? Colors.white : late ? red : green,
                  shape: stored ? const RoundedRectangleBorder() : const RoundedRectangleBorder(side: BorderSide(color: ink, width: 1.5)),
                  child: InkWell(
                      onTap: () => open(b['code']),
                      child: Padding(padding: const EdgeInsets.all(5), child: FittedBox(child: Column(children: [Bag(30, large: i >= small, color: c, weight: 3), Text(b['code'], style: TextStyle(color: c, fontSize: 13, fontWeight: FontWeight.w700))]))))));
        }
      }
    }

    final taken = [...spots(inside, true), ...spots(due, false)], free = (capacity - taken.length).clamp(0, 500);
    final drawn = free < 5 ? free : (20 - taken.length).clamp(5, free);
    Widget key(Color c, String label, {bool edge = false}) => Row(mainAxisSize: MainAxisSize.min, children: [Container(width: 14, height: 14, decoration: BoxDecoration(color: c, border: edge ? Border.all(color: ink, width: 1.5) : null)), const SizedBox(width: 6), Text(label, style: const TextStyle(color: muted, fontSize: 15))]);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      GridView.count(crossAxisCount: 5, mainAxisSpacing: 6, crossAxisSpacing: 6, shrinkWrap: true, padding: EdgeInsets.zero, physics: const NeverScrollableScrollPhysics(), children: [
        ...taken,
        for (var i = 0; i < drawn; i++) ColoredBox(color: soft, child: i == drawn - 1 && free > drawn ? Padding(padding: const EdgeInsets.all(6), child: FittedBox(child: Text(a.t('freeN', {'n': free - drawn + 1}), style: const TextStyle(color: muted, fontWeight: FontWeight.w700)))) : null),
      ]),
      const SizedBox(height: 10),
      Wrap(spacing: 16, runSpacing: 4, children: [key(green, a.t('full1')), key(Colors.white, a.t('due1'), edge: true), key(line, a.t('free1'))]),
    ]);
  }
}

class _CodeEntry extends StatefulWidget {
  const _CodeEntry(this.open);
  final Future<void> Function(String) open;
  @override
  State<_CodeEntry> createState() => _CodeEntryState();
}

class _CodeEntryState extends State<_CodeEntry> {
  final code = TextEditingController(), focus = FocusNode();
  @override
  void dispose() {
    focus.dispose();
    code.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final a = AppScope.of(context);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(a.t('enterCode'), style: Theme.of(context).textTheme.titleMedium),
      const SizedBox(height: 8),
      // Six boxes drawn over one ordinary text field, so pasting and screen readers keep working.
      AspectRatio(
          aspectRatio: 6.4,
          child: Stack(children: [
            ListenableBuilder(
                listenable: Listenable.merge([code, focus]),
                builder: (_, _) => Row(children: [
                      for (var i = 0; i < 6; i++) ...[
                        if (i > 0) const SizedBox(width: 7),
                        Expanded(
                            child: Container(
                                height: double.infinity,
                                padding: const EdgeInsets.all(5),
                                decoration: BoxDecoration(border: Border.all(color: focus.hasFocus && i == code.text.length.clamp(0, 5) ? red : ink, width: focus.hasFocus ? 2.5 : 1.5)),
                                child: FittedBox(child: Text(i < code.text.length ? code.text[i].toUpperCase() : ' ', style: const TextStyle(fontWeight: FontWeight.w700, height: 1.1))))),
                      ],
                    ])),
            Positioned.fill(
                child: Semantics(
                    label: a.t('enterCode'),
                    child: TextField(
                        controller: code,
                        focusNode: focus,
                        expands: true,
                        maxLines: null,
                        showCursor: false,
                        autocorrect: false,
                        enableSuggestions: false,
                        keyboardType: TextInputType.visiblePassword,
                        textCapitalization: TextCapitalization.characters,
                        inputFormatters: [FilteringTextInputFormatter.allow(RegExp('[A-Za-z0-9]')), LengthLimitingTextInputFormatter(6)],
                        style: const TextStyle(color: Colors.transparent, fontSize: 20),
                        decoration: const InputDecoration(filled: false, border: InputBorder.none, enabledBorder: InputBorder.none, focusedBorder: InputBorder.none)))),
          ])),
      BusyButton(a.t('openCode'), () async {
        final c = code.text.trim().toUpperCase();
        if (!RegExp(r'^[A-Z0-9]{6}$').hasMatch(c)) throw const ApiError('not_found');
        await a.call('shop/booking/$c');
        code.clear();
        await widget.open(c);
      }, primary: true),
    ]);
  }
}

class _Welcome extends StatefulWidget {
  const _Welcome(this.reload);
  final Future<void> Function() reload;
  @override
  State<_Welcome> createState() => _WelcomeState();
}

class _WelcomeState extends State<_Welcome> {
  final form = GlobalKey<FormState>(), phone = TextEditingController(), password = TextEditingController();
  @override
  void dispose() {
    phone.dispose();
    password.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final a = AppScope.of(context), text = Theme.of(context).textTheme;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(a.t('shopTitle'), style: text.headlineMedium),
      const SizedBox(height: 6),
      Text(a.t('shopLead', {'n': 15})),
      Panel([
        Text(a.t('login'), style: text.titleMedium),
        Form(
            key: form,
            child: AutofillGroup(
                child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Field(a.t('shopPhone'), phone, max: 25, keyboard: TextInputType.phone, autofill: AutofillHints.username),
              Field(a.t('passwordLogin'), password, max: 100, secret: true, hint: a.t('forgot'), autofill: AutofillHints.password),
              BusyButton(a.t('login'), () async {
                if (!form.currentState!.validate()) return;
                await a.call('login', body: {'phone': phone.text, 'password': password.text});
                await widget.reload();
              }, primary: true),
            ]))),
      ]),
      const SizedBox(height: 8),
      OutlinedButton(
          onPressed: () async {
            await Navigator.push(context, MaterialPageRoute<void>(builder: (_) => const ShopFormPage()));
            await widget.reload();
          },
          child: Text(a.t('register'))),
    ]);
  }
}

/// Registration when [shop] is null, otherwise the shop's settings.
class ShopFormPage extends StatefulWidget {
  const ShopFormPage({super.key, this.shop});
  final Json? shop;
  @override
  State<ShopFormPage> createState() => _ShopFormPageState();
}

class _ShopFormPageState extends State<ShopFormPage> {
  static const texts = ['name', 'owner', 'district', 'address', 'note', 'phone', 'email', 'code', 'password'], numbers = ['price_small', 'price_large', 'capacity', 'deposit'];
  final form = GlobalKey<FormState>();
  late final Map<String, TextEditingController> c = {for (final k in [...texts, ...numbers]) k: TextEditingController(text: '${widget.shop?[k] ?? (k == 'deposit' ? 0 : '')}')};
  late String open = widget.shop?['open'] ?? '09:00', close = widget.shop?['close'] ?? '20:00';
  late final Set<int> closed = {...?(widget.shop?['closed_days'] as List?)?.cast<int>()};
  late num? lat = widget.shop?['lat'], lng = widget.shop?['lng'];
  final photos = <String>[];
  bool consent = false;

  @override
  void dispose() {
    for (final x in c.values) {
      x.dispose();
    }
    super.dispose();
  }

  Future<void> submit() async {
    final a = AppScope.of(context), nav = Navigator.of(context), isNew = widget.shop == null;
    if (!form.currentState!.validate()) return;
    if (isNew && photos.isEmpty) throw const ApiError('bad_photos');
    if (isNew && !consent) throw const ApiError('consent');
    await a.call(isNew ? 'shop/register' : 'shop', body: {
      for (final k in ['name', 'owner', 'district', 'address', 'note', if (isNew) ...['phone', 'email', 'code', 'password']]) k: c[k]!.text,
      for (final k in numbers) k: intOf(c[k]!),
      'open': open, 'close': close, 'closed_days': closed.toList(), 'lat': lat, 'lng': lng, 'consent': consent, 'photos': photos,
    });
    nav.pop();
  }

  Widget time(String label, String value, ValueChanged<String> set) => Expanded(
      child: OutlinedButton(
          onPressed: () async {
            final p = value.split(':').map(int.parse).toList();
            final t = await showTimePicker(context: context, initialTime: TimeOfDay(hour: p[0], minute: p[1]));
            if (t != null) setState(() => set('${'${t.hour}'.padLeft(2, '0')}:${'${t.minute}'.padLeft(2, '0')}'));
          },
          child: Text('$label $value')));

  @override
  Widget build(BuildContext context) {
    final a = AppScope.of(context), isNew = widget.shop == null;
    const days = [['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'], ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']];
    return Scaffold(
        appBar: TopBar(a.t(isNew ? 'register' : 'settings')),
        body: SafeArea(
            child: SingleChildScrollView(
                padding: const EdgeInsets.all(16),
                child: Form(
                    key: form,
                    child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                      if (isNew) ...[Field(a.t('shopPhone'), c['phone']!, max: 25, keyboard: TextInputType.phone), EmailProof(c['email']!, c['code']!), Field(a.t('password'), c['password']!, min: 8, max: 100, secret: true, autofill: AutofillHints.newPassword)],
                      Field(a.t('shopName'), c['name']!, min: 2, caps: TextCapitalization.words),
                      Field(a.t('owner'), c['owner']!, min: 2, caps: TextCapitalization.words),
                      Field(a.t('district'), c['district']!, min: 2, max: 40, caps: TextCapitalization.words),
                      Field(a.t('address'), c['address']!, min: 5, max: 200, lines: 2),
                      const SizedBox(height: 14),
                      BusyButton(a.t(lat == null ? 'useLoc' : 'locOk'), () async {
                        try {
                          final p = await locate();
                          setState(() {
                            lat = p.latitude;
                            lng = p.longitude;
                          });
                        } on ApiError {
                          if (context.mounted) toast(context, a.t('locFail'));
                        }
                      }),
                      const SizedBox(height: 14),
                      Row(children: [time(a.t('open'), open, (v) => open = v), const SizedBox(width: 8), time(a.t('close'), close, (v) => close = v)]),
                      const SizedBox(height: 14),
                      Text(a.t('closedDays'), style: const TextStyle(fontWeight: FontWeight.w600)),
                      const SizedBox(height: 6),
                      Wrap(spacing: 6, runSpacing: 6, children: [for (final d in [1, 2, 3, 4, 5, 6, 0]) FilterChip(label: Text(days[a.lang][d]), selected: closed.contains(d), onSelected: (v) => setState(() => v ? closed.add(d) : closed.remove(d)))]),
                      NumField(a.t('priceS'), c['price_small']!, 1, 10000),
                      NumField(a.t('priceL'), c['price_large']!, 1, 10000),
                      NumField(a.t('capacity'), c['capacity']!, 1, 500),
                      NumField(a.t('depositSet'), c['deposit']!, 0, 20000),
                      Field(a.t('shopNote'), c['note']!, min: 0, max: 200),
                      if (widget.shop?['has_photo'] == true) Padding(padding: const EdgeInsets.only(top: 14), child: ShopPhoto(widget.shop!, height: 160)),
                      PhotoPicker(a.t(isNew ? 'shopPhoto' : 'shopPhotoNew'), photos, most: 1, gallery: true),
                      if (isNew) ...[
                        const SizedBox(height: 8),
                        Tick(a.t('shopConsent'), consent, (v) => setState(() => consent = v)),
                        Align(alignment: Alignment.centerLeft, child: TextButton(onPressed: () => openUrl(context, '${a.base}/gizlilik'), child: Text(a.t('readTerms')))),
                      ],
                      BusyButton(a.t(isNew ? 'register' : 'save'), submit, primary: true),
                    ])))));
  }
}

class ShopBookingPage extends StatelessWidget {
  const ShopBookingPage(this.code, {super.key});
  final String code;
  @override
  Widget build(BuildContext context) {
    final a = AppScope.of(context), path = 'shop/booking/$code';
    return Scaffold(
        appBar: TopBar(code),
        body: SafeArea(
            child: Loader<Json>(
                load: () async => await a.call(path) as Json,
                builder: (context, b, reload) {
                  Future<void> send(String action, Json body) async {
                    await a.call('$path/$action', body: body);
                    await reload();
                  }

                  return [
                    Panel([
                      Facts([(a.t('customer'), b['name']), ...bookingFacts(context, b), if (b['declared'] > 0) (a.t('value'), money(b['declared']))]),
                      BothPhotos(b, '$path/photo'),
                      const SizedBox(height: 8),
                      OutlinedButton.icon(onPressed: () => openUrl(context, 'tel:${b['phone']}'), icon: const Icon(Icons.phone, size: 18), label: Text(b['phone'])),
                    ]),
                    if (b['status'] == 'booked') Panel([_CheckIn(b, send)]),
                    if (b['status'] == 'stored') Panel([_CheckOut(b, send)]),
                    Claims(b, 'shop', send),
                  ];
                })));
  }
}

class _CheckIn extends StatefulWidget {
  const _CheckIn(this.b, this.send);
  final Json b;
  final Send send;
  @override
  State<_CheckIn> createState() => _CheckInState();
}

class _CheckInState extends State<_CheckIn> {
  final form = GlobalKey<FormState>(), tag = TextEditingController(), photos = <String>[];
  late final deposit = TextEditingController(text: '${widget.b['deposit']}');
  bool paid = false, noPhoto = false;
  @override
  void dispose() {
    tag.dispose();
    deposit.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final a = AppScope.of(context), b = widget.b, max = b['deposit'] as int, missing = (b['photos'] as List).isEmpty;
    return Form(
        key: form,
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text(a.t('checkin'), style: Theme.of(context).textTheme.titleMedium),
          PhotoPicker(a.t('bagPhotos'), photos),
          Field(a.t('tagNo'), tag, max: 40, hint: a.t('tagHint')),
          if (max > 0) NumField(a.t('depNow', {'n': max}), deposit, 0, max),
          const SizedBox(height: 8),
          Tick(a.t('paid', {'n': money(b['price'])}), paid, (v) => setState(() => paid = v)),
          if (missing) Note(a.t('e_customer_photo')),
          if (missing) Tick(a.t('noCustPhoto'), noPhoto, (v) => setState(() => noPhoto = v)),
          BusyButton(a.t('checkinDo'), () async {
            if (!form.currentState!.validate()) return;
            if (photos.isEmpty) throw const ApiError('bad_photos');
            if (missing && !noPhoto) throw const ApiError('customer_photo');
            if (!paid) throw const ApiError('fee_required');
            await widget.send('in', {'tag': tag.text, 'deposit': max > 0 ? intOf(deposit) : 0, 'paid': true, 'no_customer_photo': noPhoto, 'photos': photos});
          }, primary: true),
          const SizedBox(height: 8),
          BusyButton(a.t('reject'), () async {
            if (await confirm(context)) await widget.send('reject', {});
          }),
        ]));
  }
}

class _CheckOut extends StatefulWidget {
  const _CheckOut(this.b, this.send);
  final Json b;
  final Send send;
  @override
  State<_CheckOut> createState() => _CheckOutState();
}

class _CheckOutState extends State<_CheckOut> {
  final form = GlobalKey<FormState>(), pin = TextEditingController(), note = TextEditingController(), reason = TextEditingController(), photos = <String>[];
  late final extra = TextEditingController(text: '${widget.b['extra']}'), back = TextEditingController(text: '${widget.b['deposit_taken']}');
  bool noPin = false;
  @override
  void dispose() {
    for (final c in [pin, note, reason, extra, back]) {
      c.dispose();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final a = AppScope.of(context), late = widget.b['extra'] as int, taken = widget.b['deposit_taken'] as int;
    return Form(
        key: form,
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text(a.t('checkout'), style: Theme.of(context).textTheme.titleMedium),
          if (!noPin) Field(a.t('pinAsk'), pin, min: 4, max: 4, keyboard: TextInputType.number),
          Tick(a.t('noPin'), noPin, (v) => setState(() => noPin = v)),
          if (noPin) Field(a.t('noPinWhy'), note, max: 300, lines: 2),
          if (late > 0) NumField(a.t('extraNow', {'n': late}), extra, 0, late),
          if (taken > 0) ...[NumField(a.t('depReturn', {'n': taken}), back, 0, taken), Field(a.t('why'), reason, min: 0, max: 300)],
          PhotoPicker(a.t('outPhotos'), photos),
          BusyButton(a.t('checkoutDo'), () async {
            if (!form.currentState!.validate()) return;
            await widget.send('out', {'pin': noPin ? '' : pin.text, 'release_note': noPin ? note.text : '', 'extra': late > 0 ? intOf(extra) : 0, 'deposit_returned': taken > 0 ? intOf(back) : 0, 'reason': reason.text, 'photos': photos});
          }, primary: true),
        ]));
  }
}

/// Password change and account deletion (the app stores require deletion inside the app).
class AccountPage extends StatefulWidget {
  const AccountPage({super.key});
  @override
  State<AccountPage> createState() => _AccountPageState();
}

class _AccountPageState extends State<AccountPage> {
  final change = GlobalKey<FormState>(), remove = GlobalKey<FormState>(), current = TextEditingController(), next = TextEditingController(), last = TextEditingController();
  @override
  void dispose() {
    for (final c in [current, next, last]) {
      c.dispose();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final a = AppScope.of(context), text = Theme.of(context).textTheme;
    return Scaffold(
        appBar: TopBar(a.t('account')),
        body: SafeArea(
            child: SingleChildScrollView(
                padding: const EdgeInsets.all(16),
                child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  Form(
                      key: change,
                      child: Panel([
                        Text(a.t('passChange'), style: text.titleMedium),
                        Field(a.t('passNow'), current, max: 100, secret: true, autofill: AutofillHints.password),
                        Field(a.t('passNew'), next, min: 8, max: 100, secret: true, autofill: AutofillHints.newPassword),
                        BusyButton(a.t('save'), () async {
                          if (!change.currentState!.validate()) return;
                          await a.call('shop/password', body: {'current': current.text, 'password': next.text});
                          current.clear();
                          next.clear();
                          if (context.mounted) toast(context, a.t('saved'));
                        }, primary: true),
                      ])),
                  Form(
                      key: remove,
                      child: Panel([
                        Text(a.t('delAccount'), style: text.titleMedium),
                        const SizedBox(height: 6),
                        Text(a.t('delAccountHint')),
                        Field(a.t('passNow'), last, max: 100, secret: true),
                        const SizedBox(height: 16),
                        BusyButton(a.t('delAccount'), () async {
                          final nav = Navigator.of(context);
                          if (!remove.currentState!.validate() || !await confirm(context)) return;
                          await a.call('shop/delete', body: {'password': last.text});
                          nav.pop();
                        }),
                      ])),
                ]))));
  }
}
