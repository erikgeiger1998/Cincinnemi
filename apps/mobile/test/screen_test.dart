import 'package:cincinnemi/models.dart';
import 'package:cincinnemi/scrub.dart';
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

  test('only a television gets larger text', () {
    expect(isTelevision(const Size(960, 540), TargetPlatform.android), isTrue);
    expect(isTelevision(const Size(412, 915), TargetPlatform.android), isFalse);
    expect(isTelevision(const Size(915, 412), TargetPlatform.android), isFalse);
    expect(
      isTelevision(const Size(1280, 800), TargetPlatform.android),
      isFalse,
    );
    expect(isTelevision(const Size(960, 540), TargetPlatform.iOS), isFalse);
  });

  test('holding an arrow winds faster the longer it is held', () {
    expect([0, 7, 8, 19, 20, 100].map(scrubStep), [10, 10, 30, 30, 60, 60]);
  });

  test('a collection stands among titles as a folder of films', () {
    final film = {'id': 4, 'kind': 'movie', 'title': 'One'};
    final collection = Collection({
      'id': 50,
      'title': 'Set',
      'count': 2,
      'upNext': film,
      'films': [film, film],
    });
    final folder = collection.asItem;
    expect(folder.isCollection, isTrue);
    expect(folder.id, 50);
    expect(folder.previewId, 4);
    expect(folder.count, 2);
  });
}
