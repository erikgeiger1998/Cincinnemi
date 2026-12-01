import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  test('screens use the custom design, not stock icons and buttons', () {
    final banned = RegExp(
      r'\b(Icons\.|FilledButton|ElevatedButton|OutlinedButton|TextButton|IconButton|NavigationBar|NavigationRail|CircularProgressIndicator|ListTile|DropdownButton|ChoiceChip|AppBar\()',
    );
    final found = [
      for (final file in Directory(
        'lib',
      ).listSync(recursive: true).whereType<File>())
        for (final (i, line) in file.readAsLinesSync().indexed)
          if (banned.hasMatch(line)) '${file.path}:${i + 1}: ${line.trim()}',
    ];
    expect(found, isEmpty);
  });
}
