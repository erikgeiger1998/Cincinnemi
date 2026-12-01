/// The building blocks of the Marquee design: buttons, headings, panels and the dock.
library;

import 'dart:math';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'icons.dart';
import 'theme.dart';

/// Makes anything usable with a finger, a mouse, a keyboard or a TV remote.
class Pressable extends StatefulWidget {
  const Pressable({
    super.key,
    required this.onTap,
    required this.builder,
    this.autofocus = false,
    this.label,
    this.focusNode,
    this.onLongPress,
    this.onHighlight,
  });
  final FocusNode? focusNode;

  /// Held down with a finger.
  final VoidCallback? onLongPress;

  /// Told when a remote or the keyboard selects this control, and when it leaves.
  final ValueChanged<bool>? onHighlight;
  final VoidCallback? onTap;

  /// Draws the control; [lit] is true while it has the focus or is being pressed.
  final Widget Function(BuildContext context, bool lit) builder;
  final bool autofocus;
  final String? label;

  @override
  State<Pressable> createState() => _PressableState();
}

class _PressableState extends State<Pressable> {
  bool _focused = false;
  bool _down = false;

  void _activate() => widget.onTap?.call();

  /// Scrolls to the selected control. One that fits on the first screen of a page
  /// brings back the very top, so that its picture and heading are seen whole.
  void _reveal() {
    const duration = Duration(milliseconds: 220);
    Scrollable.ensureVisible(context, alignment: 0.5, duration: duration);
    var page = Scrollable.maybeOf(context);
    while (page != null && page.position.axis != Axis.vertical) {
      page = Scrollable.maybeOf(page.context);
    }
    final box = context.findRenderObject();
    if (page == null || box is! RenderBox || !box.hasSize) return;
    final top =
        box
            .localToGlobal(
              Offset.zero,
              ancestor: page.context.findRenderObject(),
            )
            .dy +
        page.position.pixels;
    if (top + box.size.height <= page.position.viewportDimension) {
      page.position.animateTo(0, duration: duration, curve: Curves.ease);
    }
  }

  @override
  Widget build(BuildContext context) => Semantics(
    button: true,
    enabled: widget.onTap != null,
    label: widget.label,
    child: FocusableActionDetector(
      autofocus: widget.autofocus,
      focusNode: widget.focusNode,
      enabled: widget.onTap != null,
      mouseCursor: SystemMouseCursors.click,
      actions: {
        ActivateIntent: CallbackAction<ActivateIntent>(
          onInvoke: (_) => _activate(),
        ),
        ButtonActivateIntent: CallbackAction<ButtonActivateIntent>(
          onInvoke: (_) => _activate(),
        ),
      },
      onFocusChange: (focused) {
        if (focused &&
            FocusManager.instance.highlightMode ==
                FocusHighlightMode.traditional)
          _reveal();
      },
      onShowFocusHighlight: (shown) {
        setState(() => _focused = shown);
        widget.onHighlight?.call(shown);
      },
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: widget.onTap == null ? null : _activate,
        onTapDown: (_) => setState(() => _down = true),
        onTapUp: (_) => setState(() => _down = false),
        onLongPress: widget.onLongPress == null
            ? null
            : () {
                setState(() => _down = false);
                widget.onLongPress!();
              },
        onTapCancel: () => setState(() => _down = false),
        child: AnimatedScale(
          scale: _down ? 0.96 : (_focused ? 1.04 : 1),
          duration: const Duration(milliseconds: 130),
          child: widget.builder(context, _focused),
        ),
      ),
    ),
  );
}

/// A cinema ticket: a half circle is punched out of each side.
class TicketClipper extends CustomClipper<Path> {
  const TicketClipper({this.notch = 9});
  final double notch;

  @override
  Path getClip(Size size) {
    final ticket = Path()
      ..addRRect(
        RRect.fromRectAndRadius(
          Offset.zero & size,
          const Radius.circular(corner),
        ),
      );
    final holes = Path()
      ..addOval(
        Rect.fromCircle(center: Offset(0, size.height / 2), radius: notch),
      )
      ..addOval(
        Rect.fromCircle(
          center: Offset(size.width, size.height / 2),
          radius: notch,
        ),
      );
    return Path.combine(PathOperation.difference, ticket, holes);
  }

  @override
  bool shouldReclip(TicketClipper old) => old.notch != notch;
}

/// The main action on a screen.
class TicketButton extends StatelessWidget {
  const TicketButton({
    super.key,
    required this.label,
    required this.onTap,
    this.glyph,
    this.autofocus = false,
    this.expand = false,
  });
  final String label;
  final VoidCallback? onTap;
  final Glyph? glyph;
  final bool autofocus;
  final bool expand;

  @override
  Widget build(BuildContext context) => Pressable(
    onTap: onTap,
    autofocus: autofocus,
    label: label,
    builder: (context, lit) => ClipPath(
      clipper: const TicketClipper(),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 130),
        height: 54,
        width: expand ? double.infinity : null,
        padding: const EdgeInsets.symmetric(horizontal: 30),
        color: onTap == null ? line : (lit ? cream : amber),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            if (glyph != null) ...[
              CIcon(glyph!, size: 18, color: onAmber),
              const SizedBox(width: 10),
            ],
            Flexible(
              child: Text(
                label.toUpperCase(),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: marquee(
                  23,
                  color: onTap == null ? dim : onAmber,
                  spacing: 1.5,
                ),
              ),
            ),
          ],
        ),
      ),
    ),
  );
}

/// A secondary action: an outlined square, with words when there is room for them.
class FrameButton extends StatelessWidget {
  const FrameButton({
    super.key,
    this.glyph,
    this.label,
    required this.onTap,
    this.tooltip,
    this.autofocus = false,
    this.active = false,
    this.size = 54,
    this.bare = false,
    this.focusNode,
  });
  final FocusNode? focusNode;
  final Glyph? glyph;
  final String? label;
  final VoidCallback? onTap;
  final String? tooltip;
  final bool autofocus;
  final bool active;
  final double size;

  /// Without an outline, for controls on top of a video.
  final bool bare;

  @override
  Widget build(BuildContext context) => Pressable(
    onTap: onTap,
    autofocus: autofocus,
    focusNode: focusNode,
    label: tooltip ?? label,
    builder: (context, lit) => Container(
      height: size,
      constraints: BoxConstraints(minWidth: size),
      padding: EdgeInsets.symmetric(horizontal: label == null ? 0 : 18),
      decoration: BoxDecoration(
        color: lit ? cream.withValues(alpha: 0.16) : Colors.transparent,
        borderRadius: BorderRadius.circular(corner),
        border: Border.all(
          color: lit
              ? cream
              : (bare ? Colors.transparent : cream.withValues(alpha: 0.3)),
          width: lit ? 2 : 1.4,
        ),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          if (glyph != null)
            CIcon(glyph!, size: size * 0.45, color: active ? amber : cream),
          if (glyph != null && label != null) const SizedBox(width: 9),
          if (label != null)
            Text(
              label!.toUpperCase(),
              style: marquee(18, color: active ? amber : cream, spacing: 1),
            ),
        ],
      ),
    ),
  );
}

class _Bulbs extends CustomPainter {
  const _Bulbs({this.phase = -1});

  /// Which third of the bulbs is bright; -1 lights them evenly.
  final int phase;

  @override
  void paint(Canvas canvas, Size size) {
    const gap = 13.0;
    final count = (size.width / gap).floor();
    for (var i = 0; i < count; i++) {
      final bright = phase < 0 ? 0.5 : (i % 3 == phase ? 1.0 : 0.22);
      canvas.drawCircle(
        Offset(i * gap + 3, size.height / 2),
        2.1,
        Paint()..color = amber.withValues(alpha: bright),
      );
    }
  }

  @override
  bool shouldRepaint(_Bulbs old) => old.phase != phase;
}

/// A heading followed by a string of signboard bulbs.
class SectionTitle extends StatelessWidget {
  const SectionTitle(
    this.text, {
    super.key,
    this.padding = const EdgeInsets.fromLTRB(22, 22, 22, 10),
  });
  final String text;
  final EdgeInsets padding;

  @override
  Widget build(BuildContext context) => Padding(
    padding: padding,
    child: Semantics(
      header: true,
      child: Row(
        children: [
          ConstrainedBox(
            constraints: BoxConstraints(
              maxWidth: MediaQuery.sizeOf(context).width * 0.75,
            ),
            child: Text(
              text.toUpperCase(),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: marquee(24, spacing: 1),
            ),
          ),
          const SizedBox(width: 12),
          const Expanded(
            child: SizedBox(height: 6, child: CustomPaint(painter: _Bulbs())),
          ),
        ],
      ),
    ),
  );
}

/// Waiting is shown as a chase of bulbs.
class BulbLoader extends StatefulWidget {
  const BulbLoader({super.key});

  @override
  State<BulbLoader> createState() => _BulbLoaderState();
}

class _BulbLoaderState extends State<BulbLoader>
    with SingleTickerProviderStateMixin {
  late final _turn = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 720),
  )..repeat();

  @override
  void dispose() {
    _turn.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Center(
    child: SizedBox(
      width: 113,
      height: 8,
      child: AnimatedBuilder(
        animation: _turn,
        builder: (_, _) => CustomPaint(
          painter: _Bulbs(phase: min(2, (_turn.value * 3).floor())),
        ),
      ),
    ),
  );
}

class DockEntry {
  const DockEntry({required this.label, this.glyph, this.picture});
  final String label;
  final Glyph? glyph;
  final Widget? picture;
}

/// The floating navigation bar; on wide screens it stands at the side.
class Dock extends StatelessWidget {
  const Dock({
    super.key,
    required this.entries,
    required this.selected,
    required this.onSelect,
    required this.vertical,
  });
  final List<DockEntry> entries;
  final int selected;
  final ValueChanged<int> onSelect;
  final bool vertical;

  @override
  Widget build(BuildContext context) {
    final items = [
      for (final (i, entry) in entries.indexed)
        Pressable(
          key: ValueKey('tab-$i'),
          label: entry.label,
          onTap: () => onSelect(i),
          builder: (context, lit) => Container(
            width: vertical ? 76 : 62,
            height: vertical ? 70 : 54,
            decoration: BoxDecoration(
              color: lit ? cream.withValues(alpha: 0.14) : Colors.transparent,
              borderRadius: BorderRadius.circular(corner),
            ),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                entry.picture ??
                    CIcon(
                      entry.glyph!,
                      size: 25,
                      color: i == selected ? amber : dim,
                    ),
                if (vertical)
                  Padding(
                    padding: const EdgeInsets.only(top: 4),
                    child: Text(
                      entry.label,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: body(11, color: i == selected ? amber : dim),
                    ),
                  ),
                const SizedBox(height: 5),
                AnimatedContainer(
                  duration: const Duration(milliseconds: 180),
                  height: 3,
                  width: i == selected ? 18 : 0,
                  decoration: BoxDecoration(
                    color: amber,
                    borderRadius: BorderRadius.circular(2),
                  ),
                ),
              ],
            ),
          ),
        ),
    ];
    return Container(
      padding: const EdgeInsets.all(6),
      decoration: BoxDecoration(
        color: panel,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: line),
        boxShadow: const [
          BoxShadow(
            color: Colors.black54,
            blurRadius: 22,
            offset: Offset(0, 10),
          ),
        ],
      ),
      child: vertical
          ? Column(mainAxisSize: MainAxisSize.min, children: items)
          : Row(
              mainAxisAlignment: MainAxisAlignment.spaceAround,
              children: items,
            ),
    );
  }
}

/// The menu on a television: a narrow column of icons down the left edge, which
/// opens over the page while the remote is on it.
class Rail extends StatefulWidget {
  const Rail({
    super.key,
    required this.entries,
    required this.selected,
    required this.onSelect,
  });

  /// Each entry with the number of the page it opens, in the order shown.
  final List<(int, DockEntry)> entries;
  final int selected;
  final ValueChanged<int> onSelect;

  /// The room the closed menu takes.
  static const closed = 72.0;

  @override
  State<Rail> createState() => _RailState();
}

class _RailState extends State<Rail> {
  late final _nodes = [for (final _ in widget.entries) FocusNode()];
  bool _open = false;

  void _focusChanged(bool inside) {
    if (inside == _open) return;
    setState(() => _open = inside);
    if (!inside) return;
    // Coming from the page, the remote lands on the page being shown.
    final at = widget.entries.indexWhere((e) => e.$1 == widget.selected);
    if (at >= 0)
      WidgetsBinding.instance.addPostFrameCallback(
        (_) => _nodes[at].requestFocus(),
      );
  }

  /// Up and down stay inside the menu; it is left to the right.
  KeyEventResult _key(FocusNode _, KeyEvent event) {
    final down = event.logicalKey == LogicalKeyboardKey.arrowDown;
    final up = event.logicalKey == LogicalKeyboardKey.arrowUp;
    if (!down && !up) {
      return event.logicalKey == LogicalKeyboardKey.arrowLeft
          ? KeyEventResult.handled
          : KeyEventResult.ignored;
    }
    if (event is KeyUpEvent) return KeyEventResult.handled;
    final next = _nodes.indexWhere((node) => node.hasFocus) + (down ? 1 : -1);
    if (next >= 0 && next < _nodes.length) _nodes[next].requestFocus();
    return KeyEventResult.handled;
  }

  void _choose(int index, FocusNode node) {
    widget.onSelect(index);
    // Hand the remote to the page once it is there.
    WidgetsBinding.instance.addPostFrameCallback(
      (_) => node.focusInDirection(TraversalDirection.right),
    );
  }

  @override
  void dispose() {
    for (final node in _nodes) {
      node.dispose();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Focus(
    canRequestFocus: false,
    skipTraversal: true,
    onFocusChange: _focusChanged,
    onKeyEvent: _key,
    child: AnimatedContainer(
      duration: const Duration(milliseconds: 150),
      width: _open ? 330 : Rail.closed,
      padding: const EdgeInsets.only(left: 12),
      decoration: BoxDecoration(
        gradient: LinearGradient(
          colors: [
            ink,
            ink.withValues(alpha: _open ? 0.9 : 0.6),
            ink.withValues(alpha: 0),
          ],
          stops: [0, _open ? 0.7 : 0.5, 1],
        ),
      ),
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          for (final (i, (index, entry)) in widget.entries.indexed)
            Padding(
              padding: const EdgeInsets.only(bottom: 4),
              child: Pressable(
                key: ValueKey('tab-$index'),
                focusNode: _nodes[i],
                label: entry.label,
                onTap: () => _choose(index, _nodes[i]),
                builder: (context, lit) {
                  final color = lit
                      ? onAmber
                      : (index == widget.selected ? amber : dim);
                  return Container(
                    width: _open ? 200 : 48,
                    height: 46,
                    padding: const EdgeInsets.symmetric(horizontal: 12),
                    clipBehavior: Clip.hardEdge,
                    decoration: BoxDecoration(
                      color: lit
                          ? cream
                          : (index == widget.selected
                                ? amber.withValues(alpha: 0.16)
                                : Colors.transparent),
                      borderRadius: BorderRadius.circular(corner),
                    ),
                    child: Row(
                      children: [
                        SizedBox(
                          width: 24,
                          child: Center(
                            child:
                                entry.picture ??
                                CIcon(entry.glyph!, size: 23, color: color),
                          ),
                        ),
                        if (_open)
                          Expanded(
                            child: Padding(
                              padding: const EdgeInsets.only(left: 14),
                              child: Text(
                                entry.label,
                                maxLines: 1,
                                softWrap: false,
                                overflow: TextOverflow.fade,
                                style: body(
                                  15,
                                  weight: 600,
                                  color: lit ? onAmber : cream,
                                ),
                              ),
                            ),
                          ),
                      ],
                    ),
                  );
                },
              ),
            ),
        ],
      ),
    ),
  );
}

/// Choices that sit side by side, the chosen one underlined.
class Tabs extends StatelessWidget {
  const Tabs({
    super.key,
    required this.labels,
    required this.selected,
    required this.onSelect,
  });
  final List<String> labels;
  final int selected;
  final ValueChanged<int> onSelect;

  @override
  Widget build(BuildContext context) => SingleChildScrollView(
    scrollDirection: Axis.horizontal,
    padding: const EdgeInsets.fromLTRB(18, 22, 18, 10),
    child: Row(
      children: [
        for (final (i, label) in labels.indexed)
          Pressable(
            onTap: () => onSelect(i),
            label: label,
            builder: (context, lit) => Container(
              padding: const EdgeInsets.fromLTRB(8, 6, 8, 8),
              margin: const EdgeInsets.only(right: 12),
              decoration: BoxDecoration(
                color: lit ? cream.withValues(alpha: 0.14) : Colors.transparent,
                border: Border(
                  bottom: BorderSide(
                    color: i == selected ? amber : Colors.transparent,
                    width: 3,
                  ),
                ),
              ),
              child: Text(
                label.toUpperCase(),
                style: marquee(
                  21,
                  color: i == selected ? cream : dim,
                  spacing: 1,
                ),
              ),
            ),
          ),
      ],
    ),
  );
}

/// A labelled row that opens something.
class ActionRow extends StatelessWidget {
  const ActionRow({
    super.key,
    required this.label,
    required this.onTap,
    this.glyph,
    this.value,
    this.selected = false,
    this.autofocus = false,
  });
  final String label;
  final VoidCallback onTap;
  final Glyph? glyph;
  final String? value;
  final bool selected;
  final bool autofocus;

  @override
  Widget build(BuildContext context) => Pressable(
    onTap: onTap,
    autofocus: autofocus,
    label: label,
    builder: (context, lit) => Container(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 15),
      margin: const EdgeInsets.only(bottom: 8),
      decoration: BoxDecoration(
        color: panel,
        borderRadius: BorderRadius.circular(corner),
        border: Border.all(color: lit ? cream : line, width: lit ? 2 : 1),
      ),
      child: Row(
        children: [
          if (glyph != null) ...[
            CIcon(glyph!, size: 22, color: amber),
            const SizedBox(width: 14),
          ],
          Expanded(child: Text(label, style: body(15, weight: 600))),
          if (value != null)
            Flexible(
              child: Text(
                value!,
                textAlign: TextAlign.right,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: body(14, color: sand),
              ),
            ),
          if (selected) const CIcon(Glyph.check, size: 20, color: amber),
        ],
      ),
    ),
  );
}

/// A list of choices that rises from the bottom of the screen.
Future<void> showChoices(
  BuildContext context,
  String title,
  List<(String, bool, VoidCallback)> choices,
) => showModalBottomSheet<void>(
  context: context,
  backgroundColor: ink,
  isScrollControlled: true,
  constraints: const BoxConstraints(maxWidth: 520),
  shape: const RoundedRectangleBorder(
    borderRadius: BorderRadius.vertical(top: Radius.circular(12)),
    side: BorderSide(color: line),
  ),
  builder: (sheet) => SafeArea(
    child: ConstrainedBox(
      constraints: BoxConstraints(
        maxHeight: MediaQuery.sizeOf(sheet).height * 0.85,
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          SectionTitle(title),
          Flexible(
            child: ListView(
              shrinkWrap: true,
              padding: const EdgeInsets.fromLTRB(18, 4, 18, 12),
              children: [
                for (final (i, (label, selected, choose)) in choices.indexed)
                  ActionRow(
                    label: label,
                    selected: selected,
                    autofocus:
                        selected || (i == 0 && !choices.any((c) => c.$2)),
                    onTap: () {
                      Navigator.pop(sheet);
                      choose();
                    },
                  ),
              ],
            ),
          ),
        ],
      ),
    ),
  ),
);

/// A text field would keep the up and down arrows to itself, which traps a TV
/// remote. This lets them move on to the next control.
class ArrowsLeave extends StatelessWidget {
  const ArrowsLeave({super.key, required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) => Focus(
    canRequestFocus: false,
    skipTraversal: true,
    onKeyEvent: (_, event) {
      final down = event.logicalKey == LogicalKeyboardKey.arrowDown;
      if (event is! KeyDownEvent ||
          (!down && event.logicalKey != LogicalKeyboardKey.arrowUp))
        return KeyEventResult.ignored;
      final from = FocusManager.instance.primaryFocus;
      if (from == null) return KeyEventResult.ignored;
      if (!from.focusInDirection(
        down ? TraversalDirection.down : TraversalDirection.up,
      )) {
        down ? from.nextFocus() : from.previousFocus();
      }
      return KeyEventResult.handled;
    },
    child: child,
  );
}

/// A label above a text field.
class Field extends StatelessWidget {
  const Field({super.key, required this.label, required this.child});
  final String label;
  final Widget child;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      Padding(
        padding: const EdgeInsets.only(bottom: 6),
        child: Text(
          label.toUpperCase(),
          style: marquee(16, color: sand, spacing: 1.5),
        ),
      ),
      ArrowsLeave(child: child),
    ],
  );
}
