import 'dart:math';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'api.dart';
import 'i18n.dart';
import 'icons.dart';
import 'models.dart';
import 'preview.dart';
import 'theme.dart';
import 'ui.dart';

/// The name with the two tickets before it. Where someone arrives, [stacked] puts the
/// whole logo, on its red velvet, above the name instead.
class Logo extends StatelessWidget {
  const Logo({
    super.key,
    this.size = 30,
    this.stacked = false,
    this.align = CrossAxisAlignment.center,
  });
  final double size;
  final bool stacked;
  final CrossAxisAlignment align;

  @override
  Widget build(BuildContext context) {
    final name = Text.rich(
      const TextSpan(
        children: [
          TextSpan(text: 'CINCI'),
          TextSpan(
            text: 'NNEMI',
            style: TextStyle(color: amber),
          ),
        ],
      ),
      style: marquee(size, weight: 900, spacing: size * 0.02),
    );
    if (stacked) {
      return Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: align,
        children: [
          Image.asset(
            'assets/brand/logo.png',
            width: size * 2.4,
            height: size * 2.4,
            excludeFromSemantics: true,
          ),
          SizedBox(height: size * 0.3),
          name,
        ],
      );
    }
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Image.asset(
          'assets/brand/mark.png',
          height: size * 1.15,
          excludeFromSemantics: true,
        ),
        SizedBox(width: size * 0.3),
        name,
      ],
    );
  }
}

/// A bar that stays at the top while the page scrolls beneath it. It is clear over
/// the opening picture and darkens once the page moves under it.
class PinnedBar extends StatefulWidget {
  const PinnedBar({
    super.key,
    required this.bar,
    required this.child,
    this.left = 22,
  });
  final Widget bar;

  /// The page, which scrolls up and down.
  final Widget child;
  final double left;

  /// How far the bar reaches below the status bar.
  static const height = 58.0;

  @override
  State<PinnedBar> createState() => _PinnedBarState();
}

class _PinnedBarState extends State<PinnedBar> {
  final _shade = ValueNotifier<double>(0);

  bool _follow(ScrollNotification scroll) {
    // Rows that scroll sideways inside the page do not count.
    if (scroll.depth == 0 && scroll.metrics.axis == Axis.vertical) {
      _shade.value = (scroll.metrics.pixels / 80).clamp(0.0, 1.0);
    }
    return false;
  }

  @override
  void dispose() {
    _shade.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) =>
      NotificationListener<ScrollNotification>(
        onNotification: _follow,
        child: Stack(
          fit: StackFit.expand,
          children: [
            widget.child,
            Positioned(
              left: 0,
              right: 0,
              top: 0,
              child: Stack(
                children: [
                  Positioned.fill(
                    child: ValueListenableBuilder<double>(
                      valueListenable: _shade,
                      // While clear, touches reach the page underneath.
                      builder: (_, shade, _) => IgnorePointer(
                        ignoring: shade < 0.5,
                        child: Opacity(
                          opacity: shade,
                          child: const DecoratedBox(
                            decoration: BoxDecoration(
                              gradient: LinearGradient(
                                begin: Alignment.topCenter,
                                end: Alignment.bottomCenter,
                                colors: [
                                  ink,
                                  Color(0xF2121014),
                                  Color(0x00121014),
                                ],
                                stops: [0, 0.78, 1],
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                  Padding(
                    padding: EdgeInsets.fromLTRB(
                      widget.left,
                      MediaQuery.paddingOf(context).top + 8,
                      20,
                      14,
                    ),
                    child: widget.bar,
                  ),
                ],
              ),
            ),
          ],
        ),
      );
}

String lengthText(double seconds) {
  final minutes = (seconds / 60).round().clamp(1, 100000);
  return minutes >= 60
      ? tr('{h} h {m} min', {'h': minutes ~/ 60, 'm': minutes % 60})
      : tr('{m} min', {'m': minutes});
}

String clock(double seconds) {
  final total = seconds.isFinite && seconds > 0 ? seconds.floor() : 0;
  final h = total ~/ 3600,
      m = (total ~/ 60) % 60,
      s = (total % 60).toString().padLeft(2, '0');
  return h > 0 ? '$h:${m.toString().padLeft(2, '0')}:$s' : '$m:$s';
}

/// Artwork from the server, with a title card when there is none.
class Artwork extends StatelessWidget {
  const Artwork({
    super.key,
    required this.api,
    required this.path,
    required this.title,
    this.alignment = Alignment.center,
  });
  final Api api;
  final String? path;
  final String title;
  final Alignment alignment;

  Widget _card() => DecoratedBox(
    decoration: const BoxDecoration(
      gradient: LinearGradient(
        begin: Alignment.topLeft,
        end: Alignment.bottomRight,
        colors: [Color(0xFF332A3A), panel],
      ),
    ),
    child: Center(
      child: Padding(
        padding: const EdgeInsets.all(8),
        child: Text(
          title.toUpperCase(),
          textAlign: TextAlign.center,
          maxLines: 4,
          overflow: TextOverflow.ellipsis,
          style: marquee(19, color: sand),
        ),
      ),
    ),
  );

  @override
  Widget build(BuildContext context) {
    final source = path;
    if (source == null) return _card();
    return Image.network(
      api.url(source).toString(),
      headers: api.headers,
      fit: BoxFit.cover,
      alignment: alignment,
      width: double.infinity,
      height: double.infinity,
      // Pictures fade in instead of appearing all at once.
      frameBuilder: (_, child, frame, immediately) => immediately
          ? child
          : AnimatedOpacity(
              opacity: frame == null ? 0 : 1,
              duration: const Duration(milliseconds: 260),
              child: child,
            ),
      errorBuilder: (_, _, _) => _card(),
    );
  }
}

/// The official title logo, or the name in signboard lettering.
class TitleArt extends StatelessWidget {
  const TitleArt({
    super.key,
    required this.api,
    required this.item,
    this.size = 52,
  });
  final Api api;
  final Item item;
  final double size;

  @override
  Widget build(BuildContext context) {
    final text = Text(
      item.title.toUpperCase(),
      maxLines: 3,
      overflow: TextOverflow.ellipsis,
      style: marquee(size, weight: 900, height: 0.94),
    );
    if (item.logo == null) return text;
    return ConstrainedBox(
      // Smaller on short screens, such as a TV, so the buttons below stay in view.
      constraints: BoxConstraints(
        maxWidth: 360,
        maxHeight: min(130, MediaQuery.sizeOf(context).height * 0.17),
      ),
      child: Image.network(
        api.url(item.logo!).toString(),
        headers: api.headers,
        fit: BoxFit.contain,
        alignment: Alignment.bottomLeft,
        semanticLabel: item.title,
        errorBuilder: (_, _, _) => text,
      ),
    );
  }
}

/// Rating, year, length and categories on one line.
class Facts extends StatelessWidget {
  const Facts(this.item, {super.key});
  final Item item;

  @override
  Widget build(BuildContext context) => Text.rich(
    TextSpan(
      children: [
        if (item.rating != null)
          TextSpan(
            text: '★ ${item.rating!.toStringAsFixed(1)}    ',
            style: body(13, weight: 700, color: amber),
          ),
        TextSpan(
          text: [
            if (item.year != null) '${item.year}',
            if (!item.isShow && item.duration > 0) lengthText(item.duration),
            ...item.genres.take(2),
          ].join('    '),
        ),
      ],
    ),
    style: body(13, color: sand),
  );
}

class ProgressLine extends StatelessWidget {
  const ProgressLine(this.value, {super.key});
  final double value;

  @override
  Widget build(BuildContext context) => Container(
    height: 3,
    color: cream.withValues(alpha: 0.18),
    alignment: Alignment.centerLeft,
    child: FractionallySizedBox(
      widthFactor: value.clamp(0.0, 1.0),
      child: const ColoredBox(color: amber, child: SizedBox.expand()),
    ),
  );
}

/// A picture that can be chosen, framed in cream while it has the focus.
class Framed extends StatelessWidget {
  const Framed({
    super.key,
    required this.onTap,
    required this.child,
    required this.label,
    this.autofocus = false,
    this.onLongPress,
    this.onHighlight,
  });
  final VoidCallback onTap;
  final Widget child;
  final String label;
  final bool autofocus;
  final VoidCallback? onLongPress;
  final ValueChanged<bool>? onHighlight;

  @override
  Widget build(BuildContext context) => Pressable(
    onTap: onTap,
    onLongPress: onLongPress,
    onHighlight: onHighlight,
    label: label,
    autofocus: autofocus,
    builder: (_, lit) => AnimatedContainer(
      duration: const Duration(milliseconds: 130),
      padding: const EdgeInsets.all(2),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(corner + 3),
        border: Border.all(color: lit ? cream : Colors.transparent, width: 2),
      ),
      child: child,
    ),
  );
}

class PosterTile extends StatelessWidget {
  const PosterTile({
    super.key,
    required this.api,
    required this.item,
    required this.onTap,
    this.wide = false,
    this.chosen = false,
    this.onHighlight,
  });
  final Api api;
  final Item item;
  final VoidCallback onTap;
  final bool wide;

  /// Selected with a remote: shown as a wide picture with a moving preview.
  final bool chosen;
  final ValueChanged<bool>? onHighlight;

  @override
  Widget build(BuildContext context) {
    final name = item.isEpisode ? (item.showTitle ?? item.title) : item.title;
    final facts = [
      if (item.count != null) tr('{n} films', {'n': item.count!}),
      if (item.rating != null) '★ ${item.rating!.toStringAsFixed(1)}',
      if (item.year != null) '${item.year}',
      if (!item.isShow && item.duration > 0) lengthText(item.duration),
      ...item.genres.take(2),
    ].join('  ·  ');
    final detail = item.isEpisode
        ? '${item.code} · ${item.title}'
        : (chosen ? facts : '${item.year ?? ''}');
    return Framed(
      onTap: onTap,
      onLongPress: item.isCollection
          ? null
          : () => showPreviewSheet(context, api, item, onOpen: onTap),
      onHighlight: onHighlight,
      label: name,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            child: ClipRRect(
              borderRadius: BorderRadius.circular(corner),
              child: Stack(
                fit: StackFit.expand,
                children: [
                  Artwork(
                    api: api,
                    path: wide || chosen
                        ? (item.thumb ?? item.backdrop ?? item.poster)
                        : (item.poster ?? item.thumb ?? item.backdrop),
                    title: name,
                  ),
                  if (chosen) ...[
                    PreviewCover(
                      child: PreviewVideo(
                        api: api,
                        itemId: item.previewId ?? item.id,
                      ),
                    ),
                    Shaded(api: api, item: item, name: name),
                  ],
                  if (item.isCollection)
                    Positioned(
                      top: 6,
                      left: 6,
                      child: Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 6,
                          vertical: 1,
                        ),
                        decoration: BoxDecoration(
                          color: ink.withValues(alpha: 0.85),
                          borderRadius: BorderRadius.circular(3),
                          border: Border.all(color: amber),
                        ),
                        child: Text(
                          tr('{n} films', {'n': item.count ?? 0}).toUpperCase(),
                          style: marquee(13, spacing: 1),
                        ),
                      ),
                    ),
                  if (item.isNew &&
                      !item.watched &&
                      item.progress == 0 &&
                      !item.isEpisode)
                    Positioned(
                      top: 6,
                      left: 6,
                      child: Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 6,
                          vertical: 1,
                        ),
                        decoration: BoxDecoration(
                          color: amber,
                          borderRadius: BorderRadius.circular(3),
                        ),
                        child: Text(
                          tr('New').toUpperCase(),
                          style: marquee(13, color: onAmber, spacing: 1),
                        ),
                      ),
                    ),
                  if (item.watched && item.progress == 0)
                    Positioned(
                      top: 6,
                      right: 6,
                      child: Container(
                        padding: const EdgeInsets.all(3),
                        decoration: BoxDecoration(
                          color: amber,
                          borderRadius: BorderRadius.circular(4),
                        ),
                        child: const CIcon(
                          Glyph.check,
                          size: 15,
                          color: onAmber,
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ),
          if (item.progress > 0)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: ProgressLine(item.progress),
            ),
          const SizedBox(height: 6),
          Text(
            name,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: body(13, weight: 600, height: 1.25),
          ),
          Text(
            detail,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: body(12, color: chosen ? sand : dim, height: 1.25),
          ),
        ],
      ),
    );
  }
}

/// The title's logo or name over the foot of a wide picture.
class Shaded extends StatelessWidget {
  const Shaded({
    super.key,
    required this.api,
    required this.item,
    required this.name,
  });
  final Api api;
  final Item item;
  final String name;

  @override
  Widget build(BuildContext context) {
    final words = Text(
      name.toUpperCase(),
      maxLines: 2,
      overflow: TextOverflow.ellipsis,
      style: marquee(22),
    );
    return Align(
      alignment: Alignment.bottomLeft,
      child: Container(
        width: double.infinity,
        padding: const EdgeInsets.fromLTRB(12, 26, 12, 8),
        alignment: Alignment.bottomLeft,
        decoration: const BoxDecoration(
          gradient: LinearGradient(
            begin: Alignment.topCenter,
            end: Alignment.bottomCenter,
            colors: [Color(0x00121014), Color(0xCC121014)],
          ),
        ),
        child: item.logo == null
            ? words
            : ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 150, maxHeight: 44),
                child: Image.network(
                  api.url(item.logo!).toString(),
                  headers: api.headers,
                  fit: BoxFit.contain,
                  alignment: Alignment.bottomLeft,
                  errorBuilder: (_, _, _) => words,
                ),
              ),
      ),
    );
  }
}

/// A larger card rising from the bottom after a long press, with the preview playing.
Future<void> showPreviewSheet(
  BuildContext context,
  Api api,
  Item item, {
  required VoidCallback onOpen,
}) {
  final name = item.isEpisode ? (item.showTitle ?? item.title) : item.title;
  var listed = item.inList;
  return showModalBottomSheet<void>(
    context: context,
    backgroundColor: panel,
    isScrollControlled: true,
    clipBehavior: Clip.antiAlias,
    constraints: const BoxConstraints(maxWidth: 560),
    shape: const RoundedRectangleBorder(
      borderRadius: BorderRadius.vertical(top: Radius.circular(14)),
      side: BorderSide(color: line),
    ),
    builder: (sheet) => PreviewCover(
      child: SafeArea(
        child: ConstrainedBox(
          constraints: BoxConstraints(
            maxHeight: MediaQuery.sizeOf(sheet).height * 0.9,
          ),
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                AspectRatio(
                  aspectRatio: 16 / 9,
                  child: Stack(
                    fit: StackFit.expand,
                    children: [
                      Artwork(
                        api: api,
                        path: item.backdrop ?? item.poster,
                        title: name,
                      ),
                      PreviewVideo(
                        api: api,
                        itemId: item.id,
                        delay: const Duration(milliseconds: 250),
                      ),
                      Shaded(api: api, item: item, name: name),
                      const Positioned(
                        right: 8,
                        bottom: 8,
                        child: SoundButton(),
                      ),
                    ],
                  ),
                ),
                if (item.progress > 0) ProgressLine(item.progress),
                Padding(
                  padding: const EdgeInsets.fromLTRB(18, 14, 18, 18),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      TicketButton(
                        expand: true,
                        autofocus: true,
                        glyph: item.isShow ? Glyph.list : Glyph.info,
                        label: tr(item.isShow ? 'See episodes' : 'More info'),
                        onTap: () {
                          Navigator.pop(sheet);
                          onOpen();
                        },
                      ),
                      if (!item.isEpisode)
                        Padding(
                          padding: const EdgeInsets.only(top: 10),
                          child: StatefulBuilder(
                            builder: (_, redraw) => FrameButton(
                              glyph: listed ? Glyph.check : Glyph.plus,
                              label: tr('My list'),
                              active: listed,
                              onTap: () async {
                                final want = !listed;
                                redraw(() => listed = want);
                                try {
                                  await api.post('/api/items/${item.id}/list', {
                                    'listed': want,
                                  });
                                } on ApiError {
                                  redraw(() => listed = !want);
                                }
                              },
                            ),
                          ),
                        ),
                      const SizedBox(height: 12),
                      Facts(item),
                      if (item.overview != null)
                        Padding(
                          padding: const EdgeInsets.only(top: 8),
                          child: Text(
                            item.overview!,
                            maxLines: 4,
                            overflow: TextOverflow.ellipsis,
                            style: body(14, color: sand, height: 1.5),
                          ),
                        ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    ),
  );
}

/// Turns the sound of previews on and off.
class SoundButton extends StatelessWidget {
  const SoundButton({super.key});

  @override
  Widget build(BuildContext context) => ValueListenableBuilder<bool>(
    valueListenable: previewSound,
    builder: (_, on, _) => DecoratedBox(
      decoration: BoxDecoration(
        color: ink.withValues(alpha: 0.6),
        borderRadius: BorderRadius.circular(corner),
      ),
      child: FrameButton(
        glyph: on ? Glyph.audio : Glyph.muted,
        tooltip: tr(on ? 'Turn sound off' : 'Turn sound on'),
        size: 44,
        onTap: () => previewSound.value = !on,
      ),
    ),
  );
}

class PosterRow extends StatefulWidget {
  const PosterRow({
    super.key,
    required this.api,
    required this.title,
    required this.items,
    required this.onOpen,
    this.wide = false,
    this.ranked = false,
  });
  final Api api;
  final String title;
  final List<Item> items;
  final void Function(Item) onOpen;
  final bool wide;

  /// Numbers the titles, for a chart.
  final bool ranked;

  @override
  State<PosterRow> createState() => _PosterRowState();
}

class _PosterRowState extends State<PosterRow> {
  final _scroll = ScrollController();
  int? _chosen;

  /// The chosen poster slides to the start of the row while it grows.
  void _choose(int index, bool selected, double step) {
    if (!selected) {
      if (_chosen == index) setState(() => _chosen = null);
      return;
    }
    setState(() => _chosen = index);
    void reveal() {
      if (!mounted || _chosen != index || !_scroll.hasClients) return;
      final to = (index * step).clamp(0.0, _scroll.position.maxScrollExtent);
      _scroll.animateTo(
        to,
        duration: const Duration(milliseconds: 240),
        curve: Curves.ease,
      );
    }

    WidgetsBinding.instance.addPostFrameCallback((_) => reveal());
    // Again once it has grown, when the end of the row has moved far enough.
    Future<void>.delayed(const Duration(milliseconds: 280), reveal);
  }

  @override
  void dispose() {
    _scroll.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final large = MediaQuery.sizeOf(context).width >= 700;
    final width = widget.wide
        ? (large ? 284.0 : 214.0)
        : (large ? 160.0 : 124.0);
    final picture = widget.wide ? width * 9 / 16 : width * 1.5;
    // A portrait poster opens into a landscape picture of the same height.
    final expanded = widget.wide ? width * 1.18 : picture * 16 / 9;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        SectionTitle(widget.title),
        SizedBox(
          // Room above and below, so the chosen poster can grow without being cut.
          height: picture + 16 + MediaQuery.textScalerOf(context).scale(56),
          child: ListView.separated(
            controller: _scroll,
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 8),
            itemCount: widget.items.length,
            separatorBuilder: (_, _) => const SizedBox(width: 8),
            itemBuilder: (_, i) {
              final chosen = _chosen == i;
              Widget tile = AnimatedContainer(
                duration: const Duration(milliseconds: 240),
                curve: Curves.ease,
                width: chosen && !widget.ranked ? expanded : width,
                child: PosterTile(
                  api: widget.api,
                  item: widget.items[i],
                  wide: widget.wide,
                  chosen: chosen,
                  onHighlight: (selected) => _choose(i, selected, width + 8),
                  onTap: () => widget.onOpen(widget.items[i]),
                ),
              );
              // Pressing right on the last poster stays there instead of jumping to another row.
              if (i == widget.items.length - 1) tile = _RowEnd(child: tile);
              if (!widget.ranked) return tile;
              return Row(
                crossAxisAlignment: CrossAxisAlignment.center,
                children: [
                  Padding(
                    padding: const EdgeInsets.only(right: 6),
                    child: Text(
                      '${i + 1}',
                      style: marquee(
                        large ? 110 : 84,
                        weight: 900,
                        color: amber,
                        spacing: -2,
                      ),
                    ),
                  ),
                  tile,
                ],
              );
            },
          ),
        ),
      ],
    );
  }
}

class _RowEnd extends StatelessWidget {
  const _RowEnd({required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) => Focus(
    canRequestFocus: false,
    skipTraversal: true,
    onKeyEvent: (_, event) => event.logicalKey == LogicalKeyboardKey.arrowRight
        ? KeyEventResult.handled
        : KeyEventResult.ignored,
    child: child,
  );
}

class PosterGrid extends StatelessWidget {
  const PosterGrid({
    super.key,
    required this.api,
    required this.items,
    required this.onOpen,
  });
  final Api api;
  final List<Item> items;
  final void Function(Item) onOpen;

  @override
  Widget build(BuildContext context) => GridView.builder(
    padding: const EdgeInsets.fromLTRB(16, 8, 16, 110),
    gridDelegate: SliverGridDelegateWithMaxCrossAxisExtent(
      maxCrossAxisExtent: 170,
      // A little taller where text is shown larger, as on a TV.
      childAspectRatio: MediaQuery.textScalerOf(context).scale(1) > 1
          ? 0.5
          : 0.54,
      crossAxisSpacing: 6,
      mainAxisSpacing: 12,
    ),
    itemCount: items.length,
    itemBuilder: (_, i) =>
        PosterTile(api: api, item: items[i], onTap: () => onOpen(items[i])),
  );
}

/// A short message in the middle of an otherwise empty page.
class Notice extends StatelessWidget {
  const Notice(this.text, {super.key, this.children = const []});
  final String text;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) => Center(
    child: SingleChildScrollView(
      padding: const EdgeInsets.all(28),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(
            text,
            textAlign: TextAlign.center,
            style: body(15, color: sand),
          ),
          const SizedBox(height: 18),
          ...children,
        ],
      ),
    ),
  );
}

/// Loads something from the server and offers to try again when that fails.
class Loader<T> extends StatefulWidget {
  const Loader({super.key, required this.load, required this.builder});
  final Future<T> Function() load;
  final Widget Function(
    BuildContext context,
    T data,
    Future<void> Function() reload,
  )
  builder;

  @override
  State<Loader<T>> createState() => LoaderState<T>();
}

class LoaderState<T> extends State<Loader<T>> {
  T? _data;
  String? _error;

  @override
  void initState() {
    super.initState();
    reload();
  }

  Future<void> reload() async {
    try {
      final data = await widget.load();
      if (!mounted) return;
      setState(() {
        _data = data;
        _error = null;
      });
    } on ApiError catch (error) {
      if (mounted) setState(() => _error = error.message);
    }
  }

  @override
  Widget build(BuildContext context) {
    final data = _data;
    if (data != null) return widget.builder(context, data, reload);
    if (_error == null) return const BulbLoader();
    return Notice(
      _error!,
      children: [
        TicketButton(
          label: tr('Try again'),
          glyph: Glyph.retry,
          autofocus: true,
          onTap: reload,
        ),
      ],
    );
  }
}

const _avatarColours = [
  (0xFFFFCB52, 0xFFFF7B02),
  (0xFF4FD1FF, 0xFF2253D6),
  (0xFFFF7A9C, 0xFFB3175F),
  (0xFF6EE7A8, 0xFF0F7D5C),
  (0xFFB79BFF, 0xFF5A2FC4),
  (0xFFFF9B6A, 0xFFC0321F),
  (0xFF7CE8E0, 0xFF12778A),
  (0xFFF7A6FF, 0xFF8522A8),
  (0xFFD5EE6D, 0xFF4F8A12),
  (0xFF9FB4FF, 0xFF2F3A8F),
  (0xFFFFD7A1, 0xFFA4602A),
  (0xFFC9D2E3, 0xFF4A556B),
];

/// The same drawn faces as the web interface.
class Avatar extends StatelessWidget {
  const Avatar(this.id, {super.key, this.size = 96});
  final int id;
  final double size;

  @override
  Widget build(BuildContext context) => CustomPaint(
    size: Size.square(size),
    painter: _FacePainter(id % _avatarColours.length),
  );
}

class _FacePainter extends CustomPainter {
  _FacePainter(this.index);
  final int index;

  @override
  void paint(Canvas canvas, Size size) {
    canvas.scale(size.width / 100);
    final (light, dark) = _avatarColours[index];
    const square = Rect.fromLTWH(0, 0, 100, 100);
    canvas.drawRRect(
      RRect.fromRectAndRadius(square, const Radius.circular(14)),
      Paint()
        ..shader = LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [Color(light), Color(dark)],
        ).createShader(square),
    );
    final fill = Paint()..color = const Color(0xFF10131F);
    final stroke = Paint()
      ..color = fill.color
      ..style = PaintingStyle.stroke
      ..strokeCap = StrokeCap.round
      ..strokeWidth = 6;
    switch (index % 3) {
      case 0:
        canvas.drawCircle(const Offset(35, 42), 6, fill);
        canvas.drawCircle(const Offset(65, 42), 6, fill);
      case 1:
        for (final x in [28.0, 57.0]) {
          canvas.drawRRect(
            RRect.fromRectAndRadius(
              Rect.fromLTWH(x, 38, 15, 7),
              const Radius.circular(3.5),
            ),
            fill,
          );
        }
      default:
        canvas.drawCircle(const Offset(35, 42), 7, fill);
        canvas.drawPath(
          Path()
            ..moveTo(57, 44)
            ..quadraticBezierTo(65, 34, 73, 44),
          stroke..strokeWidth = 5,
        );
        stroke.strokeWidth = 6;
    }
    switch (index % 4) {
      case 0:
        canvas.drawPath(
          Path()
            ..moveTo(32, 62)
            ..quadraticBezierTo(50, 80, 68, 62),
          stroke,
        );
      case 1:
        canvas.drawArc(
          const Rect.fromLTWH(32, 44, 36, 32),
          0,
          3.14159,
          true,
          fill,
        );
      case 2:
        canvas.drawPath(
          Path()
            ..moveTo(36, 68)
            ..quadraticBezierTo(54, 74, 66, 60),
          stroke,
        );
      default:
        canvas.drawCircle(const Offset(50, 67), 8, fill);
    }
  }

  @override
  bool shouldRepaint(_FacePainter old) => old.index != index;
}
