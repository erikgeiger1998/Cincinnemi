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

/// Films that belong together, listed in order like the episodes of a season.
class CollectionScreen extends StatefulWidget {
  const CollectionScreen({
    super.key,
    required this.session,
    required this.collectionId,
  });
  final Session session;
  final int collectionId;

  @override
  State<CollectionScreen> createState() => _CollectionScreenState();
}

class _CollectionScreenState extends State<CollectionScreen> {
  final _loader = GlobalKey<LoaderState<Collection>>();

  Api get api => widget.session.api!;

  Future<void> _play(int id) async {
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => PlayerScreen(session: widget.session, itemId: id),
      ),
    );
    await _loader.currentState?.reload();
  }

  Future<void> _mark(Item film) async {
    try {
      await api.post('/api/items/${film.id}/watched', {
        'watched': !film.watched,
      });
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
        Loader<Collection>(
          key: _loader,
          load: () async => Collection(
            await api.get('/api/collections/${widget.collectionId}') as Json,
          ),
          builder: (context, collection, _) {
            final target = collection.upNext;
            final first = collection.films.first.year,
                last = collection.films.last.year;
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
                        path: collection.backdrop,
                        title: '',
                        alignment: Alignment.topCenter,
                      ),
                      Builder(
                        builder: (context) => PreviewVideo(
                          api: api,
                          itemId: target.id,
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
                            stops: [0.4, 0.98],
                          ),
                        ),
                      ),
                      Positioned(
                        left: 22,
                        right: 22,
                        bottom: 0,
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Text(
                              tr('Collection').toUpperCase(),
                              style: marquee(16, color: amber, spacing: 2),
                            ),
                            Text(
                              collection.title.toUpperCase(),
                              maxLines: 2,
                              overflow: TextOverflow.ellipsis,
                              style: marquee(44, weight: 900, height: 0.96),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(22, 12, 22, 14),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        [
                          tr('{n} films', {'n': collection.films.length}),
                          if (first != null && last != null) '$first–$last',
                        ].join('    '),
                        style: body(13, color: sand),
                      ),
                      const SizedBox(height: 14),
                      ConstrainedBox(
                        constraints: const BoxConstraints(maxWidth: 440),
                        child: TicketButton(
                          key: const ValueKey('play'),
                          expand: true,
                          autofocus: true,
                          glyph: Glyph.play,
                          label:
                              '${tr(target.position > 0 ? 'Resume' : 'Play')}: ${target.title}',
                          onTap: () => _play(target.id),
                        ),
                      ),
                      if (collection.overview != null)
                        Padding(
                          padding: const EdgeInsets.only(top: 16),
                          child: Text(
                            collection.overview!,
                            style: body(15, color: sand, height: 1.6),
                          ),
                        ),
                    ],
                  ),
                ),
                for (final (i, film) in collection.films.indexed)
                  Padding(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 16,
                      vertical: 4,
                    ),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Expanded(
                          child: Framed(
                            onTap: () => _play(film.id),
                            label: film.title,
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
                                            path: film.thumb ?? film.poster,
                                            title: film.title,
                                          ),
                                        ),
                                      ),
                                      if (film.progress > 0)
                                        Padding(
                                          padding: const EdgeInsets.only(
                                            top: 5,
                                          ),
                                          child: ProgressLine(film.progress),
                                        ),
                                    ],
                                  ),
                                ),
                                const SizedBox(width: 12),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Row(
                                        crossAxisAlignment:
                                            CrossAxisAlignment.start,
                                        children: [
                                          Text(
                                            '${i + 1}',
                                            style: marquee(
                                              26,
                                              weight: 900,
                                              color: amber,
                                            ),
                                          ),
                                          const SizedBox(width: 10),
                                          Expanded(
                                            child: Text(
                                              film.title,
                                              maxLines: 2,
                                              overflow: TextOverflow.ellipsis,
                                              style: body(
                                                15,
                                                weight: 600,
                                                height: 1.25,
                                              ),
                                            ),
                                          ),
                                        ],
                                      ),
                                      Text(
                                        [
                                          if (film.year != null) '${film.year}',
                                          if (film.duration > 0)
                                            lengthText(film.duration),
                                        ].join('  ·  '),
                                        style: body(12, color: dim),
                                      ),
                                      if (film.overview != null)
                                        Text(
                                          film.overview!,
                                          maxLines: 2,
                                          overflow: TextOverflow.ellipsis,
                                          style: body(
                                            12,
                                            color: dim,
                                            height: 1.4,
                                          ),
                                        ),
                                    ],
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ),
                        const SizedBox(width: 8),
                        FrameButton(
                          glyph: film.watched ? Glyph.seen : Glyph.unseen,
                          tooltip: tr(
                            film.watched
                                ? 'Mark as unwatched'
                                : 'Mark as watched',
                          ),
                          active: film.watched,
                          size: 44,
                          onTap: () => _mark(film),
                        ),
                      ],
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
