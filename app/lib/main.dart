// FX Desk app: a native shell (tabs on phones, a side rail on tablets and iPads, loading bar, offline screen, back button)
// around the live desk, so every change to the desk reaches the app at once, with no reinstall.
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:webview_flutter/webview_flutter.dart';

const deskUrl = 'https://joebaba123.github.io/fx-desk/index.html?app=1';
const bg = Color(0xFF0A0D12), card = Color(0xFF131923), green = Color(0xFF22C55E), muted = Color(0xFF8B95A5);

class Dest {
  final String view, label;
  final IconData icon, iconOn;
  const Dest(this.view, this.label, this.icon, this.iconOn);
}

const dests = [
  Dest('predict', 'Predict', Icons.show_chart_outlined, Icons.show_chart),
  Dest('rewind', 'Rewind', Icons.history_outlined, Icons.history),
  Dest('board', 'Board', Icons.leaderboard_outlined, Icons.leaderboard),
  Dest('tests', 'Tests', Icons.science_outlined, Icons.science),
  Dest('news', 'News', Icons.newspaper_outlined, Icons.newspaper),
  Dest('tools', 'Tools', Icons.build_outlined, Icons.build),
];

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  SystemChrome.setSystemUIOverlayStyle(const SystemUiOverlayStyle(
      statusBarColor: bg, statusBarIconBrightness: Brightness.light, systemNavigationBarColor: card, systemNavigationBarIconBrightness: Brightness.light));
  runApp(const FxDeskApp());
}

class FxDeskApp extends StatelessWidget {
  const FxDeskApp({super.key});
  @override
  Widget build(BuildContext context) => MaterialApp(
        title: 'FX Desk',
        debugShowCheckedModeBanner: false,
        theme: ThemeData(
          useMaterial3: true,
          brightness: Brightness.dark,
          scaffoldBackgroundColor: bg,
          colorScheme: ColorScheme.fromSeed(seedColor: green, brightness: Brightness.dark, surface: card),
          navigationBarTheme: NavigationBarThemeData(
            backgroundColor: card,
            indicatorColor: green.withValues(alpha: 0.18),
            labelTextStyle: WidgetStateProperty.resolveWith((s) => TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: s.contains(WidgetState.selected) ? green : muted)),
            iconTheme: WidgetStateProperty.resolveWith((s) => IconThemeData(color: s.contains(WidgetState.selected) ? green : muted)),
          ),
        ),
        home: const DeskPage(),
      );
}

class DeskPage extends StatefulWidget {
  const DeskPage({super.key});
  @override
  State<DeskPage> createState() => _DeskPageState();
}

class _DeskPageState extends State<DeskPage> {
  late final WebViewController web;
  int sel = 0, progress = 0;
  bool offline = false, firstLoad = true;

  @override
  void initState() {
    super.initState();
    web = WebViewController()
      ..setJavaScriptMode(JavaScriptMode.unrestricted)
      ..setBackgroundColor(bg)
      ..addJavaScriptChannel('FXApp', onMessageReceived: (m) {
        final i = dests.indexWhere((d) => d.view == m.message);
        if (i >= 0 && i != sel) setState(() => sel = i);
      })
      ..setNavigationDelegate(NavigationDelegate(
        onProgress: (p) => setState(() => progress = p),
        onPageStarted: (_) => setState(() => offline = false),
        onPageFinished: (_) => setState(() { progress = 100; firstLoad = false; }),
        onWebResourceError: (e) { if (e.isForMainFrame ?? true) setState(() => offline = true); },
        onNavigationRequest: (r) {
          final u = Uri.tryParse(r.url);
          // the desk stays in the app; other sites (TradingView, Discord, ForexFactory...) open in the browser
          if (u == null || !r.isMainFrame || u.host == 'joebaba123.github.io' || u.scheme == 'about' || u.scheme == 'data') return NavigationDecision.navigate;
          launchUrl(u, mode: LaunchMode.externalApplication);
          return NavigationDecision.prevent;
        },
      ))
      ..loadRequest(Uri.parse('$deskUrl#predict'));
  }

  void go(int i) {
    setState(() => sel = i);
    web.runJavaScript("location.hash='${dests[i].view}'");
  }

  void reload() { setState(() { offline = false; progress = 0; }); web.reload(); }

  @override
  Widget build(BuildContext context) {
    final wide = MediaQuery.sizeOf(context).width >= 700; // tablets, iPads, phones in landscape
    final body = Stack(children: [
      WebViewWidget(controller: web),
      if (firstLoad && !offline) const _Splash(),
      if (progress < 100 && !offline) Positioned(top: 0, left: 0, right: 0, child: LinearProgressIndicator(value: progress / 100, minHeight: 2, color: green, backgroundColor: Colors.transparent)),
      if (offline) _Offline(onRetry: reload),
    ]);
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) async {
        if (didPop) return;
        if (await web.canGoBack()) { web.goBack(); } else if (sel != 0) { go(0); } else { SystemNavigator.pop(); }
      },
      child: Scaffold(
        body: SafeArea(
          bottom: false,
          child: wide
              ? Row(children: [
                  NavigationRail(
                    backgroundColor: card,
                    selectedIndex: sel,
                    onDestinationSelected: go,
                    labelType: NavigationRailLabelType.all,
                    indicatorColor: green.withValues(alpha: 0.18),
                    selectedIconTheme: const IconThemeData(color: green),
                    unselectedIconTheme: const IconThemeData(color: muted),
                    selectedLabelTextStyle: const TextStyle(color: green, fontWeight: FontWeight.w600, fontSize: 12),
                    unselectedLabelTextStyle: const TextStyle(color: muted, fontSize: 12),
                    leading: Padding(padding: const EdgeInsets.symmetric(vertical: 12), child: ClipRRect(borderRadius: BorderRadius.circular(10), child: Image.asset('assets/icon.png', width: 40))),
                    trailing: Expanded(child: Align(alignment: Alignment.bottomCenter, child: Padding(padding: const EdgeInsets.only(bottom: 16), child: IconButton(tooltip: 'Refresh', onPressed: reload, icon: const Icon(Icons.refresh, color: muted))))),
                    destinations: [for (final d in dests) NavigationRailDestination(icon: Icon(d.icon), selectedIcon: Icon(d.iconOn), label: Text(d.label))],
                  ),
                  Expanded(child: body),
                ])
              : body,
        ),
        bottomNavigationBar: wide
            ? null
            : NavigationBar(
                height: 64,
                selectedIndex: sel,
                onDestinationSelected: go,
                labelBehavior: NavigationDestinationLabelBehavior.alwaysShow,
                destinations: [for (final d in dests) NavigationDestination(icon: Icon(d.icon), selectedIcon: Icon(d.iconOn), label: d.label)],
              ),
      ),
    );
  }
}

class _Splash extends StatelessWidget {
  const _Splash();
  @override
  Widget build(BuildContext context) => Container(
        color: bg,
        alignment: Alignment.center,
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          ClipRRect(borderRadius: BorderRadius.circular(24), child: Image.asset('assets/icon.png', width: 112)),
          const SizedBox(height: 20),
          const SizedBox(width: 120, child: LinearProgressIndicator(color: green, backgroundColor: card, minHeight: 3)),
          const SizedBox(height: 12),
          const Text('Loading live prices…', style: TextStyle(color: muted, fontSize: 13)),
        ]),
      );
}

class _Offline extends StatelessWidget {
  final VoidCallback onRetry;
  const _Offline({required this.onRetry});
  @override
  Widget build(BuildContext context) => Container(
        color: bg,
        alignment: Alignment.center,
        padding: const EdgeInsets.all(32),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          const Icon(Icons.wifi_off_rounded, size: 56, color: muted),
          const SizedBox(height: 16),
          const Text('No connection', style: TextStyle(fontSize: 20, fontWeight: FontWeight.w700)),
          const SizedBox(height: 8),
          const Text('The desk needs the internet for live prices. Your journal is kept on this device.', textAlign: TextAlign.center, style: TextStyle(color: muted)),
          const SizedBox(height: 20),
          FilledButton.icon(onPressed: onRetry, icon: const Icon(Icons.refresh), label: const Text('Retry'), style: FilledButton.styleFrom(backgroundColor: green, foregroundColor: Colors.black)),
        ]),
      );
}
