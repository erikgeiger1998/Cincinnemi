import 'package:cincinnemi/screen.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets('only phones are held upright', (tester) async {
    final asked = <List<dynamic>>[];
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
      SystemChannels.platform,
      (call) async {
        if (call.method == 'SystemChrome.setPreferredOrientations')
          asked.add(call.arguments as List);
        return null;
      },
    );
    addTearDown(tester.view.reset);
    tester.view.devicePixelRatio = 2;

    // Right after starting, the size can still be unknown: nothing is decided then.
    tester.view.physicalSize = Size.zero;
    expect(browsingOrientation(), isFalse);
    expect(asked, isEmpty);

    tester.view.physicalSize = const Size(780, 1688);
    expect(browsingOrientation(), isTrue);
    expect(asked.last, ['DeviceOrientation.portraitUp']);

    // A television.
    tester.view.physicalSize = const Size(1920, 1080);
    browsingOrientation();
    expect(asked.last, hasLength(4));
  });
}
