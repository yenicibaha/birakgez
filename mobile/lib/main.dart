import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_localizations/flutter_localizations.dart';

import 'api.dart';
import 'customer.dart';
import 'shop.dart';
import 'widgets.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final state = AppState();
  await state.restore();
  runApp(BirakGezApp(state));
}

class BirakGezApp extends StatelessWidget {
  const BirakGezApp(this.state, {super.key});
  final AppState state;
  @override
  Widget build(BuildContext context) => AppScope(
      state: state,
      child: Builder(
          builder: (context) => MaterialApp(
                title: 'BırakGez',
                debugShowCheckedModeBanner: false,
                locale: AppScope.of(context).lang == 0 ? const Locale('tr') : const Locale('en', 'GB'),
                supportedLocales: const [Locale('tr'), Locale('en', 'GB')],
                localizationsDelegates: GlobalMaterialLocalizations.delegates,
                theme: theme(),
                home: const Home(),
              )));
}

class Home extends StatefulWidget {
  const Home({super.key});
  @override
  State<Home> createState() => _HomeState();
}

class _HomeState extends State<Home> {
  int tab = 0;
  @override
  Widget build(BuildContext context) {
    final a = AppScope.of(context);
    final actions = [
      IconButton(tooltip: a.t('info'), onPressed: () => openUrl(context, '${a.base}/gizlilik'), icon: const Icon(Icons.info_outline)),
      TextButton(onPressed: a.toggleLang, child: Text(a.lang == 0 ? 'EN' : 'TR', semanticsLabel: a.lang == 0 ? 'English' : 'Türkçe', style: const TextStyle(decoration: TextDecoration.none))),
      const SizedBox(width: 8),
    ];
    return Scaffold(
      appBar: tab == 0 ? null : TopBar(a.t(tab == 1 ? 'my' : 'forShops'), actions: actions),
      body: switch (tab) { 0 => const AnnotatedRegion(value: SystemUiOverlayStyle.dark, child: FindPage()), 1 => const MyBookingsPage(), _ => const ShopHome() },
      bottomNavigationBar: _Nav(tab, (i) => setState(() => tab = i)),
    );
  }
}

class _Nav extends StatelessWidget {
  const _Nav(this.tab, this.go);
  final int tab;
  final ValueChanged<int> go;
  @override
  Widget build(BuildContext context) {
    final a = AppScope.of(context), items = [(Icons.luggage_outlined, a.t('nav_find')), (Icons.confirmation_number_outlined, a.t('my')), (Icons.storefront_outlined, a.t('forShops'))];
    return Material(
        color: Colors.white,
        child: SafeArea(
            top: false,
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              for (final (i, (icon, label)) in items.indexed)
                Expanded(
                    child: Semantics(
                        selected: i == tab,
                        button: true,
                        child: InkWell(
                            onTap: () => go(i),
                            child: Column(mainAxisSize: MainAxisSize.min, children: [
                              Container(height: 4, margin: const EdgeInsets.only(bottom: 10), color: i == tab ? ink : line),
                              Icon(icon, color: i == tab ? ink : muted),
                              Padding(padding: const EdgeInsets.fromLTRB(4, 2, 4, 8), child: Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 13.5, color: i == tab ? ink : muted, fontWeight: i == tab ? FontWeight.w700 : FontWeight.w400))),
                            ])))),
            ])));
  }
}
