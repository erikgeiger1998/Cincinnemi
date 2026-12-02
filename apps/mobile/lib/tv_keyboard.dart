/// Typing with a TV remote. A television's own keyboard often cannot be reached with the
/// arrow keys from inside an app, so on a television a text field opens this keyboard,
/// which is made of ordinary buttons that the remote can select.
library;

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'i18n.dart';
import 'screen.dart';
import 'theme.dart';
import 'ui.dart';

/// A text field. On a television it shows the typed text and opens [showRemoteKeyboard]
/// when selected; everywhere else it is an ordinary text field.
class RemoteTextField extends StatelessWidget {
  const RemoteTextField({
    super.key,
    required this.controller,
    this.fieldKey,
    this.label,
    this.hintText,
    this.prefix,
    this.autofocus = false,
    this.obscureText = false,
    this.url = false,
    this.autocorrect = false,
    this.textInputAction,
    this.autofillHints,
    this.onChanged,
    this.onSubmitted,
    this.onDone,
  });

  final TextEditingController controller;

  /// The key of the text field itself, used by tests.
  final Key? fieldKey;
  final String? label;
  final String? hintText;
  final Widget? prefix;
  final bool autofocus;
  final bool obscureText;

  /// Offers "https://" and a phone-style URL keyboard.
  final bool url;
  final bool autocorrect;
  final TextInputAction? textInputAction;
  final Iterable<String>? autofillHints;
  final ValueChanged<String>? onChanged;
  final ValueChanged<String>? onSubmitted;

  /// Called on a television after the keyboard's Done button.
  final VoidCallback? onDone;

  @override
  Widget build(BuildContext context) {
    if (!isTelevision(MediaQuery.sizeOf(context), defaultTargetPlatform)) {
      return TextField(
        key: fieldKey,
        controller: controller,
        autofocus: autofocus,
        autocorrect: autocorrect,
        enableSuggestions: autocorrect,
        obscureText: obscureText,
        keyboardType: url ? TextInputType.url : null,
        textInputAction: textInputAction,
        autofillHints: autofillHints,
        onChanged: onChanged,
        onSubmitted: onSubmitted,
        style: body(17),
        decoration: InputDecoration(hintText: hintText, prefixIcon: prefix),
      );
    }
    return Pressable(
      key: fieldKey,
      autofocus: autofocus,
      label: label ?? hintText,
      onTap: () async {
        final typed = await showRemoteKeyboard(
          context,
          initial: controller.text,
          title: label ?? hintText ?? '',
          obscure: obscureText,
          url: url,
        );
        if (typed == null) return;
        controller.text = typed;
        onChanged?.call(typed);
        onSubmitted?.call(typed);
        onDone?.call();
      },
      builder: (context, lit) => Container(
        constraints: const BoxConstraints(minHeight: 56),
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
        decoration: BoxDecoration(
          color: panel,
          borderRadius: BorderRadius.circular(corner),
          border: Border.all(color: lit ? amber : line, width: lit ? 2 : 1),
        ),
        child: Row(
          children: [
            if (prefix != null) ...[prefix!, const SizedBox(width: 4)],
            Expanded(
              child: ListenableBuilder(
                listenable: controller,
                builder: (context, _) {
                  final text = controller.text;
                  return Text(
                    text.isEmpty
                        ? (hintText ?? '')
                        : obscureText
                        ? '•' * text.length
                        : text,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: body(17, color: text.isEmpty ? dim : cream),
                  );
                },
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Opens the keyboard and returns what was typed, or null when it was closed with Back.
Future<String?> showRemoteKeyboard(
  BuildContext context, {
  String initial = '',
  String title = '',
  bool obscure = false,
  bool url = false,
}) => Navigator.of(context).push<String>(
  PageRouteBuilder<String>(
    opaque: true,
    transitionDuration: const Duration(milliseconds: 120),
    reverseTransitionDuration: const Duration(milliseconds: 90),
    pageBuilder: (_, _, _) => _RemoteKeyboard(
      initial: initial,
      title: title,
      obscure: obscure,
      url: url,
    ),
    transitionsBuilder: (_, animation, _, child) =>
        FadeTransition(opacity: animation, child: child),
  ),
);

enum _Keys { lower, upper, symbols }

class _RemoteKeyboard extends StatefulWidget {
  const _RemoteKeyboard({
    required this.initial,
    required this.title,
    required this.obscure,
    required this.url,
  });
  final String initial;
  final String title;
  final bool obscure;
  final bool url;

  @override
  State<_RemoteKeyboard> createState() => _RemoteKeyboardState();
}

class _RemoteKeyboardState extends State<_RemoteKeyboard> {
  late String _text = widget.initial;
  var _mode = _Keys.lower;
  late bool _hidden = widget.obscure;

  static const _lower = [
    '1234567890',
    'qwertyuiop',
    'asdfghjkl-',
    'zxcvbnm./:',
  ];
  static const _upper = [
    '1234567890',
    'QWERTYUIOP',
    'ASDFGHJKL_',
    'ZXCVBNM./:',
  ];
  static const _symbols = [
    '!@#\$%^&*()',
    '-_=+[]{}|~',
    ';:\'",<>?`\\',
    '.@/:#&?!%*',
  ];

  List<String> get _rows => switch (_mode) {
    _Keys.lower => _lower,
    _Keys.upper => _upper,
    _Keys.symbols => _symbols,
  };

  void _add(String text) => setState(() => _text += text);
  void _delete() {
    if (_text.isEmpty) return;
    setState(() => _text = _text.substring(0, _text.length - 1));
  }

  void _done() => Navigator.of(context).pop(_text);

  /// A physical or phone-app keyboard works as well.
  KeyEventResult _typed(FocusNode _, KeyEvent event) {
    if (event is KeyUpEvent) return KeyEventResult.ignored;
    if (event.logicalKey == LogicalKeyboardKey.backspace) {
      _delete();
      return KeyEventResult.handled;
    }
    final character = event.character;
    if (character != null &&
        character.length == 1 &&
        character.codeUnitAt(0) >= 32 &&
        character.codeUnitAt(0) != 127) {
      _add(character);
      return KeyEventResult.handled;
    }
    return KeyEventResult.ignored;
  }

  @override
  Widget build(BuildContext context) {
    final width = MediaQuery.sizeOf(context).width;
    final gap = 8.0;
    final key = ((width - 96 - gap * 9) / 10).clamp(36.0, 74.0);
    final shown = _hidden ? '•' * _text.length : _text;
    return Scaffold(
      backgroundColor: ink,
      body: Focus(
        // Only listens for typing; it must never take the selection itself.
        skipTraversal: true,
        canRequestFocus: false,
        onKeyEvent: _typed,
        child: SafeArea(
          child: Center(
            child: SingleChildScrollView(
              padding: const EdgeInsets.symmetric(horizontal: 48, vertical: 16),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(
                    widget.title.toUpperCase(),
                    style: marquee(20, color: sand, spacing: 1.5),
                  ),
                  const SizedBox(height: 8),
                  Container(
                    height: 56,
                    alignment: Alignment.centerLeft,
                    padding: const EdgeInsets.symmetric(horizontal: 16),
                    decoration: BoxDecoration(
                      color: panel,
                      borderRadius: BorderRadius.circular(corner),
                      border: Border.all(color: amber, width: 2),
                    ),
                    child: Row(
                      children: [
                        Flexible(
                          child: Text(
                            shown,
                            maxLines: 1,
                            softWrap: false,
                            overflow: TextOverflow.fade,
                            style: body(20),
                          ),
                        ),
                        Container(
                          width: 2,
                          height: 26,
                          margin: const EdgeInsets.only(left: 2),
                          color: amber,
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 14),
                  for (var r = 0; r < _rows.length; r++)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 8),
                      child: Row(
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          for (var c = 0; c < _rows[r].length; c++)
                            Padding(
                              padding: EdgeInsets.only(left: c == 0 ? 0 : gap),
                              child: _KeyButton(
                                key: ValueKey('key-$r-$c'),
                                width: key,
                                label: _rows[r][c],
                                autofocus: r == 1 && c == 0,
                                onTap: () => _add(_rows[r][c]),
                              ),
                            ),
                        ],
                      ),
                    ),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      _KeyButton(
                        key: const ValueKey('key-shift'),
                        width: key * 1.6,
                        label: _mode == _Keys.lower ? 'ABC' : 'abc',
                        onTap: () => setState(
                          () => _mode = _mode == _Keys.lower
                              ? _Keys.upper
                              : _Keys.lower,
                        ),
                      ),
                      SizedBox(width: gap),
                      _KeyButton(
                        key: const ValueKey('key-symbols'),
                        width: key * 1.6,
                        label: _mode == _Keys.symbols ? 'abc' : '#+=',
                        onTap: () => setState(
                          () => _mode = _mode == _Keys.symbols
                              ? _Keys.lower
                              : _Keys.symbols,
                        ),
                      ),
                      if (widget.url) ...[
                        SizedBox(width: gap),
                        _KeyButton(
                          key: const ValueKey('key-https'),
                          width: key * 2.4,
                          label: 'https://',
                          onTap: () => _add('https://'),
                        ),
                      ],
                      SizedBox(width: gap),
                      _KeyButton(
                        key: const ValueKey('key-space'),
                        width: key * (widget.url ? 2.2 : 4.2),
                        label: tr('Space'),
                        onTap: () => _add(' '),
                      ),
                      SizedBox(width: gap),
                      _KeyButton(
                        key: const ValueKey('key-delete'),
                        width: key * 1.8,
                        label: tr('Delete'),
                        onTap: _delete,
                      ),
                      if (widget.obscure) ...[
                        SizedBox(width: gap),
                        _KeyButton(
                          key: const ValueKey('key-show'),
                          width: key * 1.6,
                          label: tr(_hidden ? 'Show' : 'Hide'),
                          onTap: () => setState(() => _hidden = !_hidden),
                        ),
                      ],
                      SizedBox(width: gap),
                      _KeyButton(
                        key: const ValueKey('key-done'),
                        width: key * 1.8,
                        label: tr('Done'),
                        strong: true,
                        onTap: _done,
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _KeyButton extends StatelessWidget {
  const _KeyButton({
    super.key,
    required this.width,
    required this.label,
    required this.onTap,
    this.autofocus = false,
    this.strong = false,
  });
  final double width;
  final String label;
  final VoidCallback onTap;
  final bool autofocus;
  final bool strong;

  @override
  Widget build(BuildContext context) => Pressable(
    autofocus: autofocus,
    label: label,
    onTap: onTap,
    builder: (context, lit) => Container(
      width: width,
      height: 52,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        color: lit ? amber : (strong ? line : panel),
        borderRadius: BorderRadius.circular(corner),
        border: Border.all(color: lit ? amber : line),
      ),
      child: Text(
        label,
        maxLines: 1,
        style: label.length > 1
            ? marquee(18, color: lit ? onAmber : cream, spacing: 1)
            : body(22, weight: 600, color: lit ? onAmber : cream, height: 1),
      ),
    ),
  );
}
