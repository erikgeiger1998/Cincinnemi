import 'package:cincinnemi/theme.dart';
import 'package:cincinnemi/ui.dart';
import 'package:cincinnemi/widgets.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  Widget app({required VoidCallback onBar, required VoidCallback onPage}) =>
      MaterialApp(
        theme: appTheme(),
        home: Scaffold(
          body: PinnedBar(
            bar: Row(
              children: [
                const IgnorePointer(child: Logo()),
                const Spacer(),
                TicketButton(label: 'Profile', onTap: onBar),
              ],
            ),
            child: ListView(
              children: [
                const SizedBox(height: 360),
                TicketButton(label: 'Play', autofocus: true, onTap: onPage),
                const SizedBox(height: 1200),
              ],
            ),
          ),
        ),
      );

  testWidgets('the top bar stays in place while the page scrolls', (
    tester,
  ) async {
    var pressed = 0;
    await tester.pumpWidget(app(onBar: () => pressed++, onPage: () {}));
    await tester.pumpAndSettle();
    final logo = tester.getTopLeft(find.byType(Logo));
    final page = tester.state<ScrollableState>(find.byType(Scrollable));
    // A swipe that starts on the logo moves the page.
    await tester.drag(
      find.byType(Logo),
      const Offset(0, -500),
      warnIfMissed: false,
    );
    await tester.pumpAndSettle();
    expect(page.position.pixels, greaterThan(300));
    expect(tester.getTopLeft(find.byType(Logo)), logo);
    await tester.tap(find.text('PROFILE'));
    expect(pressed, 1);
  });

  testWidgets('a TV remote reaches the top bar from the first screen', (
    tester,
  ) async {
    FocusManager.instance.highlightStrategy =
        FocusHighlightStrategy.alwaysTraditional;
    addTearDown(
      () => FocusManager.instance.highlightStrategy =
          FocusHighlightStrategy.automatic,
    );
    var pressed = 0;
    await tester.pumpWidget(app(onBar: () => pressed++, onPage: () {}));
    await tester.pumpAndSettle();
    await tester.sendKeyEvent(LogicalKeyboardKey.arrowUp);
    await tester.pumpAndSettle();
    await tester.sendKeyEvent(LogicalKeyboardKey.enter);
    await tester.pumpAndSettle();
    expect(pressed, 1);
  });
}
