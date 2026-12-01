import 'package:cincinnemi/widgets.dart';
import 'package:cincinnemi/preview.dart';
import 'package:cincinnemi/models.dart';
import 'package:cincinnemi/api.dart';
import 'package:cincinnemi/theme.dart';
import 'package:cincinnemi/ui.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets('a TV remote can leave a text field and press the button below', (
    tester,
  ) async {
    var pressed = 0;
    await tester.pumpWidget(
      MaterialApp(
        theme: appTheme(),
        home: Scaffold(
          body: Column(
            children: [
              const Field(label: 'Address', child: TextField(autofocus: true)),
              TicketButton(label: 'Connect', onTap: () => pressed++),
            ],
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.sendKeyEvent(LogicalKeyboardKey.arrowDown);
    await tester.pumpAndSettle();
    // The button that has the focus is shown in cream.
    final box = tester.widget<AnimatedContainer>(
      find.descendant(
        of: find.byType(TicketButton),
        matching: find.byType(AnimatedContainer),
      ),
    );
    expect((box.decoration as BoxDecoration).color, cream);
    await tester.sendKeyEvent(LogicalKeyboardKey.enter);
    await tester.pumpAndSettle();
    expect(pressed, 1);
  });

  testWidgets(
    'selecting something on the first screen shows the top of the page',
    (tester) async {
      FocusManager.instance.highlightStrategy =
          FocusHighlightStrategy.alwaysTraditional;
      addTearDown(
        () => FocusManager.instance.highlightStrategy =
            FocusHighlightStrategy.automatic,
      );
      final page = ScrollController();
      await tester.pumpWidget(
        MaterialApp(
          theme: appTheme(),
          home: Scaffold(
            body: ListView(
              controller: page,
              children: [
                const SizedBox(height: 360),
                TicketButton(label: 'Play', autofocus: true, onTap: () {}),
                const SizedBox(height: 200),
                TicketButton(label: 'Further down', onTap: () {}),
                const SizedBox(height: 600),
              ],
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(page.offset, 0);
      await tester.sendKeyEvent(LogicalKeyboardKey.arrowDown);
      await tester.pumpAndSettle();
      expect(page.offset, greaterThan(100));
      await tester.sendKeyEvent(LogicalKeyboardKey.arrowUp);
      await tester.pumpAndSettle();
      expect(page.offset, 0);
    },
  );

  testWidgets(
    'a row of posters grows the chosen one and keeps the remote in the row',
    (tester) async {
      FocusManager.instance.highlightStrategy =
          FocusHighlightStrategy.alwaysTraditional;
      addTearDown(
        () => FocusManager.instance.highlightStrategy =
            FocusHighlightStrategy.automatic,
      );
      autoplayPreviews = false;
      addTearDown(() => autoplayPreviews = true);
      final api = Api(Uri.parse('http://192.168.1.2'));
      final items = [
        for (var i = 1; i <= 2; i++)
          Item({'id': i, 'kind': 'movie', 'title': 'Film $i'}),
      ];
      await tester.pumpWidget(
        MaterialApp(
          theme: appTheme(),
          home: Scaffold(
            body: ListView(
              children: [
                PosterRow(api: api, title: 'Row', items: items, onOpen: (_) {}),
                TicketButton(label: 'Below', onTap: () {}),
              ],
            ),
          ),
        ),
      );
      double width(int i) =>
          tester.getSize(find.byType(PosterTile).at(i)).width;
      final usual = width(0);
      await tester.sendKeyEvent(LogicalKeyboardKey.tab);
      await tester.pumpAndSettle();
      expect(width(0), greaterThan(usual * 2));
      expect(width(1), usual);
      await tester.sendKeyEvent(LogicalKeyboardKey.arrowRight);
      await tester.pumpAndSettle();
      expect(width(1), greaterThan(usual * 2));
      expect(width(0), usual);
      await tester.sendKeyEvent(LogicalKeyboardKey.arrowRight);
      await tester.pumpAndSettle();
      expect(
        width(1),
        greaterThan(usual * 2),
        reason: 'still on the last poster',
      );
    },
  );
}
