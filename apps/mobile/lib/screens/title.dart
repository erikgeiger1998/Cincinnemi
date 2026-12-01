import 'package:flutter/material.dart';

import '../api.dart';
import '../i18n.dart';
import '../icons.dart';
import '../models.dart';
import '../preview.dart';
import '../session.dart';
import '../theme.dart';
import '../ui.dart';
import '../widgets.dart';
import 'player.dart';

class _Details {
  _Details(Json json)
    : item = Item(json),
      episodes = Item.list(json['episodes']),
      similar = Item.list(json['similar']),
      cast = [...(json['cast'] as List? ?? []).cast<String>()],
      upNext = json['upNext'] == null ? null : Item(json['upNext'] as Json);
  final Item item;
  final List<Item> episodes;
  final List<Item> similar;
  final List<String> cast;
  final Item? upNext;
}

class TitleScreen extends StatefulWidget {
  const TitleScreen({super.key, required this.session, required this.itemId});
  final Session session;
  final int itemId;

  @override
  State<TitleScreen> createState() => _TitleScreenState();
}

class _TitleScreenState extends State<TitleScreen> {
  final _loader = GlobalKey<LoaderState<_Details>>();
  int? _season;

  Api get api => widget.session.api!;

  Future<void> _push(Widget screen) async {
    await Navigator.of(context)
        .push(MaterialPageRoute<void>(builder: (_) => screen));
    await _loader.currentState?.reload();
  }

  void _play(int id, {double? from}) =>
      _push(PlayerScreen(session: widget.session, itemId: id, startAt: from));

  Future<void> _change(String path, Object body) async {
    try {
      await api.post(path, body);
      await _loader.currentState?.reload();
    } on ApiError catch (error) {
      if (mounted)
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(error.message)));
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    body: Stack(
      children: [
        Loader<_Details>(
          key: _loader,
          load: () async =>
              _Details(await api.get('/api/items/${widget.itemId}') as Json),
          builder: (context, details, _) {
            final item = details.item;
            final seasons =
                {for (final e in details.episodes) e.season!}.toList()..sort(
                  (a, b) => (a == 0 ? 999 : a).compareTo(b == 0 ? 999 : b),
                );
            final season = seasons.contains(_season)
                ? _season
                : (details.upNext?.season ?? seasons.firstOrNull);
            final target = item.isShow ? details.upNext : item;
            final watched = item.isShow
                ? details.episodes.every((e) => e.watched)
                : item.watched;
            return ListView(
              padding: const EdgeInsets.only(bottom: 40),
              children: [
                SizedBox(
                  height: (MediaQuery.sizeOf(context).height * 0.5).clamp(
                    260.0,
                    520.0,
                  ),
                  child: Stack(
                    fit: StackFit.expand,
                    children: [
                      Artwork(
                        api: api,
                        path: item.backdrop,
                        title: '',
                        alignment: Alignment.topCenter,
                      ),
                      Builder(
                        builder: (context) => PreviewVideo(
                          api: api,
                          itemId: item.id,
                          delay: const Duration(milliseconds: 2200),
                          active: ModalRoute.isCurrentOf(context) ?? true,
                        ),
                      ),
                      const DecoratedBox(
                        decoration: BoxDecoration(
                          gradient: LinearGradient(
                            begin: Alignment.topCenter,
                            end: Alignment.bottomCenter,
                            colors: [Color(0x00121014), ink],
                            stops: [0.45, 0.98],
                          ),
                        ),
                      ),
                      Positioned(
                        left: 22,
                        right: 22,
                        bottom: 0,
                        child: Align(
                          alignment: Alignment.bottomLeft,
                          child: TitleArt(api: api, item: item),
                        ),
                      ),
                    ],
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(22, 12, 22, 0),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Facts(item),
                      const SizedBox(height: 16),
                      if (target != null)
                        ConstrainedBox(
                          constraints: const BoxConstraints(maxWidth: 440),
                          child: TicketButton(
                            key: const ValueKey('play'),
                            expand: true,
                            autofocus: true,
                            glyph: Glyph.play,
                            label:
                                '${tr(target.position > 0 ? 'Resume' : 'Play')}${item.isShow ? ' ${target.code}' : ''}',
                            onTap: () => _play(target.id),
                          ),
                        ),
                      if (!item.isShow && item.progress > 0)
                        Padding(
                          padding: const EdgeInsets.only(top: 10),
                          child: ConstrainedBox(
                            constraints: const BoxConstraints(maxWidth: 440),
                            child: ProgressLine(item.progress),
                          ),
                        ),
                      const SizedBox(height: 12),
                      Wrap(
                        spacing: 10,
                        runSpacing: 10,
                        children: [
                          FrameButton(
                            glyph: item.inList ? Glyph.check : Glyph.plus,
                            label: tr('My list'),
                            active: item.inList,
                            onTap: () => _change('/api/items/${item.id}/list', {
                              'listed': !item.inList,
                            }),
                          ),
                          FrameButton(
                            glyph: watched ? Glyph.seen : Glyph.unseen,
                            tooltip: tr(
                              watched ? 'Mark as unwatched' : 'Mark as watched',
                            ),
                            active: watched,
                            onTap: () => _change(
                              '/api/items/${item.id}/watched',
                              {'watched': !watched},
                            ),
                          ),
                          if (!item.isShow && item.position > 0)
                            FrameButton(
                              glyph: Glyph.restart,
                              tooltip: tr('Start over'),
                              onTap: () => _play(item.id, from: 0),
                            ),
                        ],
                      ),
                      if (item.overview != null)
                        Padding(
                          padding: const EdgeInsets.only(top: 18),
                          child: Text(
                            item.overview!,
                            style: body(15, color: sand, height: 1.6),
                          ),
                        ),
                      if (details.cast.isNotEmpty)
                        Padding(
                          padding: const EdgeInsets.only(top: 12),
                          child: Text(
                            '${tr('Cast')}: ${details.cast.take(6).join(', ')}',
                            style: body(13, color: dim),
                          ),
                        ),
                    ],
                  ),
                ),
                if (item.isShow) ...[
                  Tabs(
                    labels: [
                      for (final number in seasons)
                        number == 0
                            ? tr('Specials')
                            : tr('Season {n}', {'n': number}),
                    ],
                    selected: season == null ? 0 : seasons.indexOf(season),
                    onSelect: (i) => setState(() => _season = seasons[i]),
                  ),
                  for (final e in details.episodes.where(
                    (e) => e.season == season,
                  ))
                    Padding(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 16,
                        vertical: 4,
                      ),
                      child: Framed(
                        onTap: () => _play(e.id),
                        label: e.title,
                        child: Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            SizedBox(
                              width: 136,
                              child: Column(
                                children: [
                                  AspectRatio(
                                    aspectRatio: 16 / 9,
                                    child: ClipRRect(
                                      borderRadius: BorderRadius.circular(
                                        corner,
                                      ),
                                      child: Artwork(
                                        api: api,
                                        path: e.backdrop,
                                        title: '${e.episode}',
                                      ),
                                    ),
                                  ),
                                  if (e.progress > 0)
                                    Padding(
                                      padding: const EdgeInsets.only(top: 5),
                                      child: ProgressLine(e.progress),
                                    ),
                                ],
                              ),
                            ),
                            const SizedBox(width: 12),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Row(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        '${e.episode}',
                                        style: marquee(
                                          26,
                                          weight: 900,
                                          color: amber,
                                        ),
                                      ),
                                      const SizedBox(width: 10),
                                      Expanded(
                                        child: Text(
                                          e.title,
                                          maxLines: 2,
                                          overflow: TextOverflow.ellipsis,
                                          style: body(
                                            15,
                                            weight: 600,
                                            height: 1.25,
                                          ),
                                        ),
                                      ),
                                      if (e.watched)
                                        const Padding(
                                          padding: EdgeInsets.only(left: 6),
                                          child: CIcon(
                                            Glyph.check,
                                            size: 18,
                                            color: amber,
                                          ),
                                        ),
                                    ],
                                  ),
                                  if (e.overview != null)
                                    Text(
                                      e.overview!,
                                      maxLines: 2,
                                      overflow: TextOverflow.ellipsis,
                                      style: body(12, color: dim, height: 1.4),
                                    ),
                                  Text(
                                    lengthText(e.duration),
                                    style: body(12, color: dim),
                                  ),
                                ],
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                ],
                if (item.collectionId != null)
                  _SameCollection(
                    api: api,
                    id: item.collectionId!,
                    onOpen: (film) => _push(
                      TitleScreen(session: widget.session, itemId: film.id),
                    ),
                  ),
                if (details.similar.isNotEmpty)
                  PosterRow(
                    api: api,
                    title: tr('More like this'),
                    items: details.similar,
                    onOpen: (other) => _push(
                      TitleScreen(session: widget.session, itemId: other.id),
                    ),
                  ),
              ],
            );
          },
        ),
        Positioned(
          left: 12,
          top: 0,
          child: SafeArea(
            child: Padding(
              padding: const EdgeInsets.only(top: 8),
              child: DecoratedBox(
                decoration: BoxDecoration(
                  color: ink.withValues(alpha: 0.7),
                  borderRadius: BorderRadius.circular(corner),
                ),
                child: FrameButton(
                  glyph: Glyph.back,
                  tooltip: tr('Back'),
                  size: 46,
                  onTap: () => Navigator.of(context).pop(),
                ),
              ),
            ),
          ),
        ),
      ],
    ),
  );
}

/// On a film's own page: the other films of its collection.
class _SameCollection extends StatelessWidget {
  const _SameCollection({
    required this.api,
    required this.id,
    required this.onOpen,
  });
  final Api api;
  final int id;
  final void Function(Item) onOpen;

  @override
  Widget build(BuildContext context) => FutureBuilder<Object?>(
    future: api.get('/api/collections/$id'),
    builder: (_, answer) {
      // Nothing is shown for a collection with a single film here.
      if (answer.data == null) return const SizedBox.shrink();
      final collection = Collection(answer.data! as Json);
      return PosterRow(
        api: api,
        title: collection.title,
        items: collection.films,
        onOpen: onOpen,
      );
    },
  );
}
