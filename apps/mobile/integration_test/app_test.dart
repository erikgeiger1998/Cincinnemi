// Drives the real app against a running server:
//
//   flutter test integration_test -d <device> \
//     --dart-define=SERVER=127.0.0.1 --dart-define=USER=name --dart-define=PASSWORD=secret
import 'package:cincinnemi/main.dart';
import 'package:cincinnemi/screens/collection.dart';
import 'package:cincinnemi/screens/player.dart';
import 'package:cincinnemi/session.dart';
import 'package:cincinnemi/widgets.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:video_player/video_player.dart';

const server = String.fromEnvironment('SERVER', defaultValue: '127.0.0.1');
const user = String.fromEnvironment('USER');
const password = String.fromEnvironment('PASSWORD');

class MemoryVault implements Vault {
  final values = <String, String>{};

  @override
  Future<String?> read(String key) async => values[key];

  @override
  Future<void> write(String key, String? value) async =>
      value == null ? values.remove(key) : values[key] = value;
}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  /// Waits for something to appear; the app talks to a real server.
  Future<void> until(
    WidgetTester tester,
    Finder finder, [
    int seconds = 30,
  ]) async {
    for (var i = 0; i < seconds * 10; i++) {
      await tester.pump(const Duration(milliseconds: 100));
      if (finder.evaluate().isNotEmpty) return;
    }
    fail('Never appeared: $finder');
  }

  /// Keeps the screen for a moment, so that it can be looked at.
  Future<void> show(WidgetTester tester, String step) async {
    // ignore: avoid_print
    print('STEP $step');
    for (var i = 0; i < 30; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
  }

  testWidgets('connect, sign in, browse, play and resume', (tester) async {
    final vault = MemoryVault();
    final session = Session(vault);
    await session.restore();
    await tester.pumpWidget(CincinnemiApp(session: session));

    final address = find.byKey(const ValueKey('address'));
    final connect = find.byKey(const ValueKey('connect'));
    await until(tester, connect);
    await show(tester, 'connect');
    await tester.enterText(address, 'http://example.com');
    // The system's own paste menu opens over the field.
    await tester.pump(const Duration(milliseconds: 300));
    tester.state<EditableTextState>(find.byType(EditableText)).showToolbar();
    await show(tester, 'paste menu');
    tester.state<EditableTextState>(find.byType(EditableText)).hideToolbar();
    await tester.tap(connect);
    await until(tester, find.textContaining('must use https'));
    await tester.enterText(address, server);
    await tester.tap(connect);

    final name = find.byKey(const ValueKey('username'));
    final secret = find.byKey(const ValueKey('password'));
    final signIn = find.byKey(const ValueKey('sign-in'));
    await until(tester, signIn);
    await tester.enterText(name, user);
    await tester.enterText(secret, 'wrong password');
    await tester.ensureVisible(signIn);
    await tester.tap(signIn);
    await until(tester, find.textContaining('Wrong username or password'));
    await show(tester, 'sign in');
    await tester.enterText(secret, password);
    await tester.ensureVisible(signIn);
    await tester.tap(signIn);

    await until(tester, find.byType(PosterTile));
    await show(tester, 'home');
    // The large picture starts moving once the server has prepared its preview.
    await until(tester, find.byType(VideoPlayer), 60);
    await show(tester, 'preview');

    // A long press opens the larger card.
    final first = find.byType(PosterTile).first;
    await tester.ensureVisible(first);
    await tester.pump(const Duration(milliseconds: 600));
    await tester.longPress(first);
    await until(tester, find.byType(SoundButton));
    await until(
      tester,
      find.descendant(
        of: find.byType(BottomSheet),
        matching: find.byType(VideoPlayer),
      ),
      60,
    );
    await show(tester, 'card');
    await tester.binding.handlePopRoute();
    await tester.pump(const Duration(seconds: 1));
    await tester.pump(const Duration(seconds: 1));
    expect(vault.values['server'], startsWith('http://'));
    expect(vault.values['cookies'], contains('cincinnemi_session'));

    // A film in an MKV file: the server converts it for this device where needed.
    final api = session.api!;
    final found = await api.get('/api/search?q=Colour') as List;
    final id = found.first['id'] as int;
    await tester.tap(find.byKey(const ValueKey('tab-1')));
    await tester.pump(const Duration(milliseconds: 400));
    await tester.enterText(find.byKey(const ValueKey('search')), 'Colour');
    await until(tester, find.byType(PosterTile));
    await tester.tap(find.byType(PosterTile).first);
    await until(tester, find.byKey(const ValueKey('play')));
    await show(tester, 'title');
    await tester.tap(find.byKey(const ValueKey('play')));

    await until(tester, find.byType(PlayerScreen));
    await until(tester, find.byType(Slider), 40);
    Future<double> saved() async =>
        ((await api.get('/api/items/$id') as Map)['position'] as num)
            .toDouble();
    await show(tester, 'playing');
    Slider slider() => tester.widget<Slider>(find.byType(Slider));
    // Bring the controls back and jump forward.
    if (find.byType(Slider).evaluate().isEmpty) {
      await tester.tapAt(const Offset(200, 100));
      await tester.pump(const Duration(milliseconds: 300));
    }
    slider().onChangeEnd!(70);
    for (var i = 0; i < 60; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
    await show(tester, 'sought');
    for (var i = 0; i < 90; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
    await tester.binding.handlePopRoute();
    for (var i = 0; i < 20; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
    final place = await saved();
    // ignore: avoid_print
    print('SAVED $place');
    expect(place, greaterThan(65), reason: 'the place reached is saved');
    expect(place, lessThan(100));
    await until(tester, find.textContaining('RESUME'));
    await show(tester, 'resume offered');

    await tester.binding.handlePopRoute();
    await show(tester, 'back to search');
    await tester.tap(find.byKey(const ValueKey('tab-0')));
    await until(tester, find.byType(PosterTile));
    await show(tester, 'home again');
    await tester.tap(find.byKey(const ValueKey('tab-3')));
    await show(tester, 'profile');
    // A collection folder opens its list of films, in order.
    await tester.tap(find.byKey(const ValueKey('tab-0')));
    await until(tester, find.byType(PosterTile));
    final folder = find.byWidgetPredicate(
      (w) => w is PosterTile && w.item.isCollection,
    );
    await tester.scrollUntilVisible(
      folder,
      200,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pump(const Duration(milliseconds: 600));
    await tester.ensureVisible(folder.first);
    await tester.pump(const Duration(milliseconds: 600));
    await tester.tap(folder.first);
    await until(tester, find.byType(CollectionScreen));
    await until(tester, find.byKey(const ValueKey('play')));
    await show(tester, 'collection');
  });
}
