import 'dart:async';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../api.dart';
import '../i18n.dart';
import '../icons.dart';
import '../models.dart';
import '../preview.dart';
import '../screen.dart';
import '../session.dart';
import '../theme.dart';
import '../tv_keyboard.dart';
import '../ui.dart';
import '../widgets.dart';
import 'collection.dart';
import 'discover.dart';
import 'player.dart';
import 'title.dart';

/// The signed-in app: home, search, my list and the viewer's profile.
class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key, required this.session});
  final Session session;

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

typedef _Open = Future<void> Function(Item item, {bool play});

class _HomeScreenState extends State<HomeScreen> {
  int _tab = 0;

  /// Whether the server has Radarr, which adds the Discover page, or Sonarr,
  /// which adds it with the requests only.
  bool _radarr = false;
  bool _sonarr = false;

  @override
  void initState() {
    super.initState();
    api.get('/api/radarr/requests').then((answer) {
      if (mounted && answer is Map && answer['enabled'] == true) setState(() => _radarr = true);
    }, onError: (_) {});
    api.get('/api/sonarr/requests').then((answer) {
      if (mounted && answer is Map && answer['enabled'] == true) setState(() => _sonarr = true);
    }, onError: (_) {});
  }

  /// Raised after watching something, so that lists are loaded again.
  int _version = 0;

  Session get session => widget.session;
  Api get api => session.api!;

  Future<void> _open(Item item, {bool play = false}) async {
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => item.isCollection
            ? CollectionScreen(session: session, collectionId: item.id)
            : play && !item.isShow
            ? PlayerScreen(session: session, itemId: item.id)
            : TitleScreen(
                session: session,
                itemId: item.isEpisode ? item.showId! : item.id,
              ),
      ),
    );
    if (mounted) setState(() => _version++);
  }

  Widget _heading(String title, Widget child) => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      Padding(
        padding: const EdgeInsets.fromLTRB(22, 18, 22, 8),
        child: Text(title.toUpperCase(), style: marquee(38, weight: 900)),
      ),
      Expanded(child: child),
    ],
  );

  @override
  Widget build(BuildContext context) {
    final user = session.user!;
    final page = switch (_tab) {
      0 => _Feed(
        key: ValueKey('home$_version'),
        api: api,
        user: user,
        onOpen: _open,
        onProfile: () => setState(() => _tab = 3),
      ),
      1 => _heading(
        tr('Search'),
        _Search(key: const ValueKey('searching'), api: api, onOpen: _open),
      ),
      2 => _heading(
        tr('My list'),
        Loader<List<Item>>(
          key: ValueKey('list$_version'),
          load: () async => Item.list(await api.get('/api/my-list')),
          builder: (_, items, _) => items.isEmpty
              ? Notice(
                  tr(
                    'Add movies and shows with the My list button, and find them here.',
                  ),
                )
              : PosterGrid(api: api, items: items, onOpen: _open),
        ),
      ),
      4 => DiscoverScreen(key: ValueKey(_radarr), api: api, browse: _radarr),
      _ => _ProfilePage(session: session),
    };
    final wide = MediaQuery.sizeOf(context).width >= 700;
    // The pages by number, and the order the dock shows them in.
    final everyEntry = {
      0: DockEntry(label: tr('Home'), glyph: Glyph.home),
      1: DockEntry(label: tr('Search'), glyph: Glyph.search),
      2: DockEntry(label: tr('My list'), glyph: Glyph.list),
      3: DockEntry(label: user.name, picture: Avatar(user.avatar, size: 25)),
      4: DockEntry(label: tr(_radarr ? 'Discover' : 'Requests'), glyph: Glyph.down),
    };
    final requesting = _radarr || _sonarr;
    final order = [0, 1, if (requesting) 4, 2, 3];
    final dock = Dock(
      vertical: wide,
      selected: order.indexOf(_tab),
      onSelect: (i) => setState(() => _tab = order[i]),
      entries: [for (final i in order) everyEntry[i]!],
    );
    // The dock floats above the page. Pictures run beneath it; text stays clear of it.
    final tv = isTelevision(MediaQuery.sizeOf(context), defaultTargetPlatform);
    final inset = tv
        ? Rail.closed
        : (wide ? 100.0 + MediaQuery.paddingOf(context).left : 0.0);
    final content = _tab == 0
        ? page
        : Padding(
            padding: EdgeInsets.only(left: inset),
            child: SafeArea(left: !wide, bottom: false, child: page),
          );
    return Scaffold(
      body: _Inset(
        inset,
        child: Stack(
          children: [
            Positioned.fill(child: content),
            if (tv)
              // A television has a menu that opens when the remote reaches it.
              Positioned(
                left: 0,
                top: 0,
                bottom: 0,
                child: Rail(
                  // The menu gains an entry once the server answers; start it afresh then.
                  key: ValueKey(requesting),
                  selected: _tab,
                  onSelect: (i) => setState(() => _tab = i),
                  entries: [
                    for (final i in [3, 1, 0, if (requesting) 4, 2]) (i, everyEntry[i]!),
                  ],
                ),
              )
            else
              wide
                  ? Positioned(
                      left: 12,
                      top: 0,
                      bottom: 0,
                      child: SafeArea(right: false, child: Center(child: dock)),
                    )
                  : Positioned(
                      left: 16,
                      right: 16,
                      bottom: 0,
                      child: SafeArea(
                        minimum: const EdgeInsets.only(bottom: 14),
                        child: dock,
                      ),
                    ),
          ],
        ),
      ),
    );
  }
}

/// How far text keeps from the left edge, so that the side dock does not cover it.
class _Inset extends InheritedWidget {
  const _Inset(this.left, {required super.child});
  final double left;

  static double of(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<_Inset>()?.left ?? 0;

  @override
  bool updateShouldNotify(_Inset old) => old.left != left;
}

class _Feed extends StatelessWidget {
  const _Feed({
    super.key,
    required this.api,
    required this.user,
    required this.onOpen,
    required this.onProfile,
  });
  final Api api;
  final User user;
  final _Open onOpen;
  final VoidCallback onProfile;

  @override
  Widget build(BuildContext context) => Loader<(List<Item>, List<HomeRow>)>(
    load: () async {
      final json = await api.get('/api/home') as Json;
      final rows = [
        for (final row in json['rows'] as List) HomeRow(row as Json),
      ];
      final folders = [
        for (final c in Collection.list(json['collections'])) c.asItem,
      ];
      if (folders.isNotEmpty) {
        // Collections follow the viewer's own rows.
        final at = rows.indexWhere(
          (r) => r.key != 'continue' && r.key != 'list',
        );
        rows.insert(
          at < 0 ? rows.length : at,
          HomeRow.of('collections', 'Collections', folders),
        );
      }
      return (Item.list(json['hero']), rows);
    },
    builder: (context, data, reload) {
      final (hero, rows) = data;
      if (rows.isEmpty)
        return Notice(
          tr('Your library is empty'),
          children: [
            TicketButton(
              label: tr('Try again'),
              glyph: Glyph.retry,
              onTap: reload,
            ),
          ],
        );
      final below = MediaQuery.paddingOf(context).top + PinnedBar.height;
      return PinnedBar(
        left: 22 + _Inset.of(context),
        bar: Row(
          children: [
            // A swipe that starts on the name still scrolls the page.
            const IgnorePointer(child: Logo()),
            const Spacer(),
            Framed(
              onTap: onProfile,
              label: user.name,
              child: Avatar(user.avatar, size: 36),
            ),
          ],
        ),
        child: RefreshIndicator(
          color: amber,
          backgroundColor: panel,
          edgeOffset: below,
          onRefresh: reload,
          child: ListView(
            padding: const EdgeInsets.only(bottom: 120),
            children: [
              if (hero.isNotEmpty)
                _Billboard(api: api, items: hero, onOpen: onOpen)
              else
                SizedBox(height: below),
              for (final row in rows)
                Padding(
                  padding: EdgeInsets.only(left: _Inset.of(context)),
                  child: PosterRow(
                    api: api,
                    // Category names arrive already in the viewer's language.
                    title: row.key == 'genre'
                        ? row.title
                        : tr(row.title, row.values),
                    items: row.items,
                    wide: row.key == 'continue',
                    ranked: row.key == 'top',
                    onOpen: (item) => onOpen(item, play: row.key == 'continue'),
                  ),
                ),
            ],
          ),
        ),
      );
    },
  );
}

/// The featured titles at the top, one at a time.
class _Billboard extends StatefulWidget {
  const _Billboard({
    required this.api,
    required this.items,
    required this.onOpen,
  });
  final Api api;
  final List<Item> items;
  final _Open onOpen;

  @override
  State<_Billboard> createState() => _BillboardState();
}

class _BillboardState extends State<_Billboard> {
  final _pages = PageController();
  int _page = 0;
  bool _playing = false;

  /// False once the page has been scrolled past the picture.
  bool _inView = true;
  ScrollPosition? _scroll;

  void _scrolled() {
    final inView = _scroll!.pixels < context.size!.height * 0.55;
    if (inView != _inView) setState(() => _inView = inView);
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final scroll = Scrollable.maybeOf(context)?.position;
    if (scroll == _scroll) return;
    _scroll?.removeListener(_scrolled);
    _scroll = scroll?..addListener(_scrolled);
  }

  /// When a preview ends, the next title takes its place.
  void _next() {
    if (!_pages.hasClients || widget.items.length < 2) return;
    _pages.animateToPage(
      (_page + 1) % widget.items.length,
      duration: const Duration(milliseconds: 500),
      curve: Curves.ease,
    );
  }

  @override
  void dispose() {
    _scroll?.removeListener(_scrolled);
    _pages.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final screen = MediaQuery.sizeOf(context).height;
    // Most of the screen, but always leaving a glimpse of the first row below.
    final height = max(
      310.0,
      min((screen * 0.64).clamp(360.0, 660.0), screen * 0.76),
    );
    // Another screen on top, such as the player, frees the preview.
    final onTop = ModalRoute.isCurrentOf(context) ?? true;
    return SizedBox(
      height: height,
      child: Stack(
        children: [
          PageView.builder(
            controller: _pages,
            itemCount: widget.items.length,
            onPageChanged: (page) => setState(() {
              _page = page;
              _playing = false;
            }),
            itemBuilder: (context, i) {
              final item = widget.items[i];
              return Stack(
                fit: StackFit.expand,
                children: [
                  Artwork(
                    api: widget.api,
                    path: item.backdrop,
                    title: '',
                    alignment: Alignment.topCenter,
                  ),
                  if (i == _page)
                    ValueListenableBuilder<int>(
                      valueListenable: previewCovers,
                      builder: (_, covers, _) => PreviewVideo(
                        api: widget.api,
                        itemId: item.id,
                        delay: const Duration(milliseconds: 1800),
                        active: onTop && _inView && covers == 0,
                        alignment: const Alignment(0, -0.4),
                        onPlaying: (playing) {
                          if (mounted) setState(() => _playing = playing);
                        },
                        onEnded: _next,
                      ),
                    ),
                  const DecoratedBox(
                    decoration: BoxDecoration(
                      gradient: LinearGradient(
                        begin: Alignment.topCenter,
                        end: Alignment.bottomCenter,
                        colors: [
                          Color(0xD9121014),
                          Color(0x00121014),
                          Color(0x00121014),
                          ink,
                        ],
                        stops: [0, 0.24, 0.42, 0.97],
                      ),
                    ),
                  ),
                  Positioned(
                    left: 22 + _Inset.of(context),
                    right: 22,
                    bottom: 28,
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        TitleArt(
                          api: widget.api,
                          item: item,
                          size: screen < 640 ? 40 : 60,
                        ),
                        const SizedBox(height: 10),
                        Facts(item),
                        const SizedBox(height: 16),
                        ConstrainedBox(
                          constraints: const BoxConstraints(maxWidth: 440),
                          child: Row(
                            children: [
                              Expanded(
                                child: TicketButton(
                                  expand: true,
                                  autofocus: i == 0,
                                  glyph: item.isShow ? Glyph.list : Glyph.play,
                                  label: tr(
                                    item.isShow
                                        ? 'See episodes'
                                        : (item.position > 0
                                              ? 'Resume'
                                              : 'Play'),
                                  ),
                                  onTap: () =>
                                      widget.onOpen(item, play: !item.isShow),
                                ),
                              ),
                              const SizedBox(width: 10),
                              FrameButton(
                                glyph: Glyph.info,
                                tooltip: tr('More info'),
                                onTap: () => widget.onOpen(item),
                              ),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              );
            },
          ),
          if (_playing)
            Positioned(
              right: 18,
              top: MediaQuery.paddingOf(context).top + 64,
              child: const SoundButton(),
            ),
          if (widget.items.length > 1)
            Positioned(
              left: 0,
              right: 0,
              bottom: 6,
              child: Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  for (var i = 0; i < widget.items.length; i++)
                    AnimatedContainer(
                      duration: const Duration(milliseconds: 200),
                      margin: const EdgeInsets.symmetric(horizontal: 4),
                      width: 6,
                      height: 6,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        color: amber.withValues(alpha: i == _page ? 1 : 0.3),
                      ),
                    ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

class _Search extends StatefulWidget {
  const _Search({super.key, required this.api, required this.onOpen});
  final Api api;
  final _Open onOpen;

  @override
  State<_Search> createState() => _SearchState();
}

class _SearchState extends State<_Search> {
  final _box = TextEditingController();
  Timer? _timer;
  List<Item>? _found;
  List<RequestMovie> _more = [];
  List<String> _languages = [];
  List<RequestMovie> _series = [];
  List<String> _seriesLanguages = [];
  String _query = '';
  String? _error;

  void _changed(String text) {
    _timer?.cancel();
    _query = text.trim();
    _timer = Timer(const Duration(milliseconds: 350), () async {
      final asked = _query;
      try {
        final found = asked.isEmpty
            ? null
            : Item.list(
                await widget.api.get(
                  '/api/search?q=${Uri.encodeQueryComponent(asked)}',
                ),
              );
        // Movies from the whole world, if the server has Radarr. A failure there is not shown.
        var more = <RequestMovie>[];
        var languages = <String>[];
        if (asked.isNotEmpty) {
          try {
            final radarr =
                await widget.api.get('/api/radarr/search?q=${Uri.encodeQueryComponent(asked)}')
                    as Map<String, dynamic>;
            languages = [for (final l in radarr['languages'] as List) l as String];
            more = [
              for (final m in radarr['movies'] as List)
                if ((m as Map)['inLibrary'] != true) RequestMovie(Map<String, dynamic>.from(m)),
            ];
          } on ApiError {
            // Radarr is optional.
          }
        }
        // Series likewise, if it has Sonarr.
        var series = <RequestMovie>[];
        var seriesLanguages = <String>[];
        if (asked.isNotEmpty) {
          try {
            final sonarr =
                await widget.api.get('/api/sonarr/search?q=${Uri.encodeQueryComponent(asked)}')
                    as Map<String, dynamic>;
            seriesLanguages = [for (final l in sonarr['languages'] as List) l as String];
            series = [
              for (final s in sonarr['series'] as List)
                if ((s as Map)['inLibrary'] != true)
                  RequestMovie(Map<String, dynamic>.from(s), series: true),
            ];
          } on ApiError {
            // Sonarr is optional.
          }
        }
        if (!mounted || asked != _query) return;
        setState(() {
          _series = series;
          _seriesLanguages = seriesLanguages;
          _found = found;
          _more = more;
          _languages = languages;
          _error = null;
        });
      } on ApiError catch (error) {
        if (mounted) setState(() => _error = error.message);
      }
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    _box.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Column(
    children: [
      Padding(
        padding: const EdgeInsets.fromLTRB(18, 4, 18, 8),
        child: ArrowsLeave(
          child: RemoteTextField(
            fieldKey: const ValueKey('search'),
            controller: _box,
            label: tr('Search your library'),
            hintText: tr('Search your library'),
            prefix: const Padding(
              padding: EdgeInsets.all(12),
              child: CIcon(Glyph.search, size: 22, color: amber),
            ),
            onChanged: _changed,
          ),
        ),
      ),
      Expanded(
        child: _error != null
            ? Notice(_error!)
            : _found == null
            ? const SizedBox()
            : _found!.isEmpty && _more.isEmpty && _series.isEmpty
            ? Notice(tr('No matches.'))
            : CustomScrollView(
                slivers: [
                  SliverPadding(
                    padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
                    sliver: SliverGrid.builder(
                      gridDelegate: SliverGridDelegateWithMaxCrossAxisExtent(
                        maxCrossAxisExtent: 170,
                        childAspectRatio: MediaQuery.textScalerOf(context).scale(1) > 1 ? 0.5 : 0.54,
                        crossAxisSpacing: 6,
                        mainAxisSpacing: 12,
                      ),
                      itemCount: _found!.length,
                      itemBuilder: (_, i) => PosterTile(
                        api: widget.api,
                        item: _found![i],
                        onTap: () => widget.onOpen(_found![i]),
                      ),
                    ),
                  ),
                  if (_more.isNotEmpty) ...[
                    SliverToBoxAdapter(
                      child: Padding(
                        padding: const EdgeInsets.fromLTRB(22, 22, 22, 6),
                        child: Text(tr('Get more movies').toUpperCase(), style: marquee(26, weight: 900)),
                      ),
                    ),
                    SliverList.builder(
                      itemCount: _more.length,
                      itemBuilder: (_, i) => RequestTile(
                        key: ValueKey(_more[i].id),
                        api: widget.api,
                        movie: _more[i],
                        languages: _languages,
                      ),
                    ),
                  ],
                  if (_series.isNotEmpty) ...[
                    SliverToBoxAdapter(
                      child: Padding(
                        padding: const EdgeInsets.fromLTRB(22, 22, 22, 6),
                        child: Text(tr('Get more series').toUpperCase(), style: marquee(26, weight: 900)),
                      ),
                    ),
                    SliverList.builder(
                      itemCount: _series.length,
                      itemBuilder: (_, i) => RequestTile(
                        key: ValueKey('series-${_series[i].id}'),
                        api: widget.api,
                        movie: _series[i],
                        languages: _seriesLanguages,
                      ),
                    ),
                  ],
                  const SliverToBoxAdapter(child: SizedBox(height: 110)),
                ],
              ),
      ),
    ],
  );
}

class _ProfilePage extends StatelessWidget {
  const _ProfilePage({required this.session});
  final Session session;

  Future<void> _try(
    BuildContext context,
    Future<void> Function() action,
  ) async {
    try {
      await action();
    } on ApiError catch (error) {
      if (context.mounted)
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(error.message)));
    }
  }

  @override
  Widget build(BuildContext context) {
    final user = session.user!;
    Widget choice(
      String label,
      String value,
      Map<String, String> options,
      String preference,
      Glyph glyph,
    ) => ActionRow(
      glyph: glyph,
      label: label,
      value: options[value] ?? options[''],
      onTap: () => showChoices(context, label, [
        for (final option in options.entries)
          (
            option.value,
            option.key == value,
            () => _try(
              context,
              () => session.savePreferences({preference: option.key}),
            ),
          ),
      ]),
    );
    const languages = {
      'hu': 'Magyar',
      'en': 'English',
      'ro': 'Română',
      'de': 'Deutsch',
    };
    return Center(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 560),
        child: ListView(
          padding: const EdgeInsets.fromLTRB(18, 24, 18, 120),
          children: [
            Center(child: Avatar(user.avatar)),
            const SizedBox(height: 12),
            Center(
              child: Text(
                user.name.toUpperCase(),
                style: marquee(36, weight: 900),
              ),
            ),
            const SizedBox(height: 22),
            choice(
              tr('App language'),
              user.preferences.appLanguage,
              {
                '': tr('Server default'),
                'en': 'English',
                'hu': 'Magyar',
                'ro': 'Română',
              },
              'appLanguage',
              Glyph.info,
            ),
            choice(
              tr('Subtitles'),
              user.preferences.subtitleLanguage,
              {'': tr('Off'), ...languages},
              'subtitleLanguage',
              Glyph.subtitles,
            ),
            choice(
              tr('Preferred audio'),
              user.preferences.audioLanguage,
              {'': tr('The file’s default'), ...languages},
              'audioLanguage',
              Glyph.audio,
            ),
            choice(
              tr('Subtitle size'),
              user.preferences.subtitleSize,
              {
                'small': tr('Small'),
                'medium': tr('Medium'),
                'large': tr('Large'),
                'huge': tr('Huge'),
              },
              'subtitleSize',
              Glyph.subtitles,
            ),
            choice(
              tr('Subtitle height'),
              user.preferences.subtitleHeight,
              {
                'low': tr('Low'),
                'normal': tr('Normal'),
                'high': tr('High'),
                'highest': tr('Highest'),
              },
              'subtitleHeight',
              Glyph.subtitles,
            ),
            choice(
              tr('Subtitle color'),
              user.preferences.subtitleColor,
              {
                'white': tr('White'),
                'yellow': tr('Yellow'),
                'cyan': tr('Cyan'),
                'green': tr('Green'),
              },
              'subtitleColor',
              Glyph.subtitles,
            ),
            const SizedBox(height: 14),
            ActionRow(
              glyph: Glyph.play,
              label: tr('Play previews automatically'),
              value: tr(user.preferences.autoplayPreviews ? 'On' : 'Off'),
              onTap: () => _try(
                context,
                () => session.savePreferences({
                  'autoplayPreviews': !user.preferences.autoplayPreviews,
                }),
              ),
            ),
            const SizedBox(height: 14),
            ActionRow(
              glyph: Glyph.people,
              label: tr('Switch or add profile'),
              onTap: () => _try(context, session.leave),
            ),
            ActionRow(
              glyph: Glyph.door,
              label: tr('Sign out'),
              onTap: () => _try(context, session.signOut),
            ),
            ActionRow(
              glyph: Glyph.server,
              label: tr('Change server'),
              value: session.api!.base.host,
              onTap: session.disconnect,
            ),
          ],
        ),
      ),
    );
  }
}
