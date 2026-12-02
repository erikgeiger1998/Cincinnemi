import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_localizations/flutter_localizations.dart';

import 'i18n.dart';
import 'icons.dart';
import 'screens/accounts.dart';
import 'screens/connect.dart';
import 'preview.dart';
import 'screen.dart';
import 'screens/home.dart';
import 'session.dart';
import 'theme.dart';
import 'ui.dart';
import 'widgets.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await detectTelevision();
  runApp(CincinnemiApp(session: Session(SecureVault())..restore()));
}

class CincinnemiApp extends StatefulWidget {
  const CincinnemiApp({super.key, required this.session});
  final Session session;

  @override
  State<CincinnemiApp> createState() => _CincinnemiAppState();
}

class _CincinnemiAppState extends State<CincinnemiApp>
    with WidgetsBindingObserver {
  bool _oriented = false;
  final _navigator = GlobalKey<NavigatorState>();
  String _who = '';

  Session get session => widget.session;

  @override
  void initState() {
    super.initState();
    session.addListener(_changed);
    WidgetsBinding.instance.addObserver(this);
    HardwareKeyboard.instance.addHandler(showSelectionForRemotes);
    WidgetsBinding.instance.addPostFrameCallback((_) => _orient());
  }

  void _orient() => _oriented = _oriented || browsingOrientation();

  @override
  void didChangeMetrics() => _orient();

  /// Screens opened by one person are closed when someone else takes over.
  void _changed() {
    final who = '${session.api?.base}/${session.user?.id}';
    if (who != _who) {
      _who = who;
      _navigator.currentState?.popUntil((route) => route.isFirst);
    }
    setState(() {});
  }

  @override
  void dispose() {
    session.removeListener(_changed);
    WidgetsBinding.instance.removeObserver(this);
    HardwareKeyboard.instance.removeHandler(showSelectionForRemotes);
    super.dispose();
  }

  Widget _first() {
    if (session.loading)
      return const Scaffold(body: Center(child: Logo(size: 44, stacked: true)));
    if (session.api == null) return ConnectScreen(session: session);
    if (session.status == null) {
      return Scaffold(
        body: Notice(
          session.problem ?? '',
          children: [
            TicketButton(
              label: tr('Try again'),
              glyph: Glyph.retry,
              autofocus: true,
              onTap: session.refresh,
            ),
            const SizedBox(height: 12),
            FrameButton(
              glyph: Glyph.server,
              label: tr('Change server'),
              onTap: session.disconnect,
            ),
          ],
        ),
      );
    }
    if (session.user == null) return AccountScreen(session: session);
    autoplayPreviews = session.user!.preferences.autoplayPreviews;
    // A new key starts every page afresh for another profile or language.
    return HomeScreen(
      key: ValueKey('${session.user!.id}-${language()}'),
      session: session,
    );
  }

  @override
  Widget build(BuildContext context) => MaterialApp(
    title: 'Cincinnemi',
    debugShowCheckedModeBanner: false,
    navigatorKey: _navigator,
    theme: appTheme(),
    locale: Locale(language()),
    supportedLocales: const [Locale('en'), Locale('hu'), Locale('ro')],
    localizationsDelegates: GlobalMaterialLocalizations.delegates,
    // The centre button of a TV remote activates the selected control.
    shortcuts: {
      ...WidgetsApp.defaultShortcuts,
      const SingleActivator(LogicalKeyboardKey.select): const ActivateIntent(),
    },
    home: _first(),
    // A touch goes back to showing no selection.
    builder: (context, child) {
      final screen = MediaQuery.of(context);
      final touch = Listener(
        onPointerDown: (_) => FocusManager.instance.highlightStrategy =
            FocusHighlightStrategy.automatic,
        child: child,
      );
      if (!isTelevision(screen.size, defaultTargetPlatform)) return touch;
      // A television is drawn as if it were 1920 wide and scaled to the screen,
      // so it looks the same on a 1080p and a 4K television.
      final scale = televisionDevice
          ? screen.size.width / televisionWidth
          : 1.0;
      final inner = MediaQuery(
        data: screen.copyWith(
          size: screen.size / scale,
          textScaler: const TextScaler.linear(1.22),
          padding: screen.padding / scale,
          viewPadding: screen.viewPadding / scale,
          viewInsets: screen.viewInsets / scale,
        ),
        child: touch,
      );
      if (scale == 1.0) return inner;
      return FittedBox(
        fit: BoxFit.fill,
        child: SizedBox(
          width: screen.size.width / scale,
          height: screen.size.height / scale,
          child: inner,
        ),
      );
    },
  );
}
