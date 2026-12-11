import 'dart:async';

import 'package:flutter/material.dart';

import '../api.dart';
import '../i18n.dart';
import '../icons.dart';
import '../theme.dart';
import '../ui.dart';
import '../widgets.dart';

/// Movies to ask Radarr for, and how far each request (movie or series) has come.
class DiscoverScreen extends StatefulWidget {
  const DiscoverScreen({super.key, required this.api, this.browse = true});
  final Api api;

  /// Browsing needs Radarr. With only Sonarr, the page is just the requests.
  final bool browse;

  @override
  State<DiscoverScreen> createState() => _DiscoverScreenState();
}

class _DiscoverScreenState extends State<DiscoverScreen> {
  late bool _requests = !widget.browse;

  Widget _tab(String label, bool on, VoidCallback tap) => Expanded(
    child: Pressable(
      onTap: tap,
      label: label,
      builder: (_, lit) => Container(
        height: 42,
        alignment: Alignment.center,
        decoration: BoxDecoration(
          color: on ? amber : (lit ? line : panel),
          borderRadius: BorderRadius.circular(corner),
        ),
        child: Text(
          label.toUpperCase(),
          style: marquee(20, color: on ? onAmber : sand, spacing: 1.5),
        ),
      ),
    ),
  );

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.start,
    children: [
      Padding(
        padding: const EdgeInsets.fromLTRB(22, 18, 22, 8),
        child: Text(
          (_requests ? tr('Requests') : tr('Discover')).toUpperCase(),
          style: marquee(38, weight: 900),
        ),
      ),
      if (widget.browse)
      Padding(
        padding: const EdgeInsets.fromLTRB(18, 0, 18, 8),
        child: Row(
          spacing: 8,
          children: [
            _tab(tr('Discover'), !_requests, () => setState(() => _requests = false)),
            _tab(tr('Requests'), _requests, () => setState(() => _requests = true)),
          ],
        ),
      ),
      Expanded(
        child: _requests
            ? _RequestList(key: const ValueKey('requests'), api: widget.api)
            : _Browse(key: const ValueKey('browse'), api: widget.api),
      ),
    ],
  );
}

String _languageName(String code) => switch (code) {
  'hu' => 'Magyar',
  'en' => 'English',
  'ro' => 'Română',
  'de' => 'Deutsch',
  'fr' => 'Français',
  'es' => 'Español',
  'it' => 'Italiano',
  'pt' => 'Português',
  'pl' => 'Polski',
  'nl' => 'Nederlands',
  'ru' => 'Русский',
  'uk' => 'Українська',
  'cs' => 'Čeština',
  'sk' => 'Slovenčina',
  'ja' => '日本語',
  'ko' => '한국어',
  'zh' => '中文',
  _ => code,
};

/// The picture of a poster, or a card with the title when there is none.
Widget _poster(Api api, String? path, String title) => ClipRRect(
  borderRadius: BorderRadius.circular(corner),
  child: SizedBox(width: 84, height: 126, child: Artwork(api: api, path: path, title: title)),
);

Widget _pill(String label, VoidCallback tap, {bool on = false}) => Pressable(
  onTap: tap,
  label: label,
  builder: (_, lit) => Container(
    height: 38,
    padding: const EdgeInsets.symmetric(horizontal: 14),
    alignment: Alignment.center,
    decoration: BoxDecoration(
      color: lit ? line : panel,
      border: Border.all(color: on ? amber : line),
      borderRadius: BorderRadius.circular(corner),
    ),
    child: Text(label, style: body(13, color: on ? amber : sand)),
  ),
);

/// A movie that can be asked of Radarr, or a series that can be asked of Sonarr.
class RequestMovie {
  RequestMovie(Map<String, dynamic> json, {bool series = false})
    : series = series || json['series'] == true,
      // Browsing knows a series by its TMDB number; searching, by TheTVDB's.
      byTmdb = json['tvdbId'] == null,
      id = (json['tvdbId'] ?? json['tmdbId']) as int,
      title = json['title'] as String,
      year = json['year'] as int?,
      poster = json['poster'] as String?,
      requested = json['requested'] == true,
      downloaded = json['downloaded'] == true,
      inLibrary = json['inLibrary'] == true;
  final bool series;
  final bool byTmdb;
  final int id;
  final String title;
  final int? year;
  final String? poster;
  final bool requested;
  final bool downloaded;
  final bool inLibrary;
}

/// One movie or series to request: its poster, a language to download, and the button.
class RequestTile extends StatefulWidget {
  const RequestTile({super.key, required this.api, required this.movie, required this.languages});
  final Api api;
  final RequestMovie movie;
  final List<String> languages;

  @override
  State<RequestTile> createState() => _RequestTileState();
}

class _RequestTileState extends State<RequestTile> {
  String? _chosen;
  String? _state;

  Future<void> _fetch() async {
    final movie = widget.movie;
    setState(() => _state = 'busy');
    try {
      await widget.api.post(movie.series ? '/api/sonarr/add' : '/api/radarr/add', {
        movie.series && !movie.byTmdb ? 'tvdbId' : 'tmdbId': movie.id,
        'title': movie.title,
        'year': movie.year,
        'poster': movie.poster,
        'language': _chosen ?? (widget.languages.isEmpty ? '' : widget.languages.first),
      });
      if (mounted) setState(() => _state = 'done');
    } on ApiError catch (error) {
      if (mounted) setState(() => _state = error.message);
    }
  }

  @override
  Widget build(BuildContext context) {
    final movie = widget.movie;
    final languages = widget.languages;
    final state = movie.requested ? 'done' : _state;
    final locked = state == 'busy' || state == 'done';
    final language = _chosen ?? (languages.isEmpty ? null : languages.first);
    return Padding(
      padding: const EdgeInsets.fromLTRB(18, 8, 18, 8),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        spacing: 14,
        children: [
          _poster(widget.api, movie.poster, movie.title),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              spacing: 8,
              children: [
                Text(
                  '${movie.title}${movie.year == null ? '' : ' (${movie.year})'}',
                  style: body(16, color: cream),
                ),
                if (locked)
                  Text(
                    state == 'busy'
                        ? tr('Requesting…')
                        : tr(
                            movie.downloaded
                                ? 'Downloaded, adding soon'
                                : 'Requested. It will appear in your library when downloaded.',
                          ),
                    style: body(13, color: sand),
                  )
                else ...[
                  if (languages.isNotEmpty && language != null)
                    Align(
                      alignment: Alignment.centerLeft,
                      child: _pill(
                        '${tr('Language to download')}: ${_languageName(language)}',
                        () => showChoices(context, tr('Language to download'), [
                          for (final code in languages)
                            (_languageName(code), code == language, () => setState(() => _chosen = code)),
                        ]),
                      ),
                    ),
                  Align(
                    alignment: Alignment.centerLeft,
                    child: FrameButton(
                      glyph: Glyph.down,
                      label: tr(movie.series ? 'Fetch this series' : 'Fetch this movie'),
                      size: 44,
                      onTap: _fetch,
                    ),
                  ),
                  if (state != null) Text(state, style: body(13, color: alarm)),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _Browse extends StatefulWidget {
  const _Browse({super.key, required this.api});
  final Api api;

  @override
  State<_Browse> createState() => _BrowseState();
}

class _BrowseState extends State<_Browse> {
  static const _modes = [
    ('recommended', 'Recommended for you'),
    ('trending', 'Trending'),
    ('new', 'New releases'),
    ('popular', 'Most popular'),
    ('rating', 'Highest rated'),
  ];
  static const _originals = ['hu', 'en', 'ro', 'de', 'fr', 'es', 'it', 'pl', 'ja', 'ko'];

  final _scroll = ScrollController();
  final _movies = <RequestMovie>[];
  List<(int, String)> _genres = [];
  List<String> _languages = [];
  List<String> _seriesLanguages = [];
  List<String> _types = [];
  String? _type;
  String _mode = 'recommended';
  int? _genre;
  String? _original;
  String? _market;
  int? _from;
  int? _to;
  int _page = 0;
  bool _more = true;
  bool _loading = false;
  int _round = 0;
  String? _error;

  @override
  void initState() {
    super.initState();
    _scroll.addListener(() {
      if (_scroll.hasClients &&
          _scroll.position.pixels > _scroll.position.maxScrollExtent - 700) {
        _load();
      }
    });
    _load();
  }

  @override
  void dispose() {
    _scroll.dispose();
    super.dispose();
  }

  void _restart() {
    _round++;
    _movies.clear();
    _page = 0;
    _more = true;
    _loading = false;
    _error = null;
    _load();
  }

  Future<void> _load() async {
    if (_loading || !_more) return;
    _loading = true;
    final round = _round;
    setState(() {});
    try {
      final query = {
        'type': ?_type,
        'browse': _mode,
        'page': '${_page + 1}',
        if (_genre != null) 'genre': '$_genre',
        'original': ?_original,
        'market': ?_market,
        if (_from != null) 'from': '$_from',
        if (_to != null) 'to': '$_to',
      };
      final answer =
          await widget.api.get('/api/discover?${Uri(queryParameters: query).query}')
              as Map<String, dynamic>;
      if (!mounted || round != _round) return;
      final fresh = [
        for (final m in answer['movies'] as List) RequestMovie(m as Map<String, dynamic>),
      ];
      setState(() {
        _genres = [
          for (final g in answer['genres'] as List)
            ((g as Map)['id'] as int, g['name'] as String),
        ];
        _languages = [for (final l in answer['languages'] as List) l as String];
        _seriesLanguages = [for (final l in (answer['seriesLanguages'] ?? []) as List) l as String];
        _types = [for (final t in (answer['types'] ?? []) as List) t as String];
        _type ??= answer['type'] as String?;
        _movies.addAll(fresh.where((m) => !_movies.any((o) => o.id == m.id && o.series == m.series)));
        _more = answer['more'] == true;
        _page++;
        _error = null;
      });
    } on ApiError catch (error) {
      if (mounted && round == _round) setState(() => _error = error.message);
    } finally {
      if (round == _round) _loading = false;
      if (mounted) setState(() {});
      // A short page may not fill the screen, so ask again until it does.
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && _scroll.hasClients && _scroll.position.maxScrollExtent < 400) _load();
      });
    }
  }

  Widget _filters() => SizedBox(
    height: 46,
    child: ListView(
      scrollDirection: Axis.horizontal,
      padding: const EdgeInsets.symmetric(horizontal: 18),
      children: [
        if (_types.length > 1) ...[
          _pill(
            tr(switch (_type) {
              'movie' => 'Movies',
              'tv' => 'TV shows',
              _ => 'Movies and TV shows',
            }),
            () => showChoices(context, tr('Type'), [
              for (final (key, label) in [
                for (final t in _types)
                  (t, switch (t) { 'movie' => 'Movies', 'tv' => 'TV shows', _ => 'Movies and TV shows' }),
              ])
                (tr(label), key == _type, () {
                  _type = key;
                  // Genres differ between movies and TV shows.
                  _genre = null;
                  _restart();
                }),
            ]),
            on: true,
          ),
          const SizedBox(width: 8),
        ],
        _pill(
          tr(_modes.firstWhere((m) => m.$1 == _mode).$2),
          () => showChoices(context, tr('Show'), [
            for (final (key, label) in _modes)
              (tr(label), key == _mode, () {
                _mode = key;
                _restart();
              }),
          ]),
        ),
        const SizedBox(width: 8),
        _pill(
          _genre == null
              ? tr('All genres')
              : _genres.firstWhere((g) => g.$1 == _genre, orElse: () => (0, '')).$2,
          () => showChoices(context, tr('Genre'), [
            (tr('All genres'), _genre == null, () {
              _genre = null;
              _restart();
            }),
            for (final (id, name) in _genres)
              (name, id == _genre, () {
                _genre = id;
                _restart();
              }),
          ]),
          on: _genre != null,
        ),
        const SizedBox(width: 8),
        _pill(
          _original == null ? tr('Any original language') : _languageName(_original!),
          () => showChoices(context, tr('Original language'), [
            (tr('Any original language'), _original == null, () {
              _original = null;
              _restart();
            }),
            for (final code in _originals)
              (_languageName(code), code == _original, () {
                _original = code;
                _restart();
              }),
          ]),
          on: _original != null,
        ),
        const SizedBox(width: 8),
        _pill(
          _market == null
              ? tr('Released anywhere')
              : tr('Released for: {language}', {'language': _languageName(_market!)}),
          () => showChoices(context, tr('Released for'), [
            (tr('Released anywhere'), _market == null, () {
              _market = null;
              _restart();
            }),
            for (final code in _originals)
              (_languageName(code), code == _market, () {
                _market = code;
                _restart();
              }),
          ]),
          on: _market != null,
        ),
        const SizedBox(width: 8),
        _pill(
          _from == null ? tr('From year') : '${tr('From year')}: $_from',
          () => _pickYear(tr('From year'), _from, (y) => _from = y),
          on: _from != null,
        ),
        const SizedBox(width: 8),
        _pill(
          _to == null ? tr('To year') : '${tr('To year')}: $_to',
          () => _pickYear(tr('To year'), _to, (y) => _to = y),
          on: _to != null,
        ),
      ],
    ),
  );

  void _pickYear(String title, int? now, void Function(int?) set) {
    final latest = DateTime.now().year + 1;
    showChoices(context, title, [
      (tr('Any'), now == null, () {
        set(null);
        _restart();
      }),
      for (var year = latest; year >= 1950; year--)
        ('$year', year == now, () {
          set(year);
          _restart();
        }),
    ]);
  }

  @override
  Widget build(BuildContext context) => Column(
    children: [
      _filters(),
      Expanded(
        child: _error != null && _movies.isEmpty
            ? Notice(
                _error!,
                children: [TicketButton(label: tr('Try again'), glyph: Glyph.retry, onTap: _restart)],
              )
            : _movies.isEmpty && _loading
            ? const BulbLoader()
            : _movies.isEmpty
            ? Notice(tr('No matches.'))
            : ListView.builder(
                controller: _scroll,
                padding: const EdgeInsets.only(top: 8, bottom: 120),
                itemCount: _movies.length + (_loading ? 1 : 0),
                itemBuilder: (_, i) =>
                    i == _movies.length
                    ? const Padding(padding: EdgeInsets.all(20), child: BulbLoader())
                    : RequestTile(
                        key: ValueKey('${_movies[i].series ? 's' : 'm'}${_movies[i].id}'),
                        api: widget.api,
                        movie: _movies[i],
                        languages: _movies[i].series ? _seriesLanguages : _languages,
                      ),
              ),
      ),
    ],
  );
}

class _Request {
  _Request(Map<String, dynamic> json, {this.series = false})
    : id = json[series ? 'tvdbId' : 'tmdbId'] as int,
      requestedAt = (json['requestedAt'] as num?)?.toInt() ?? 0,
      have = (((json['progress'] as Map?)?['have']) as num?)?.toInt() ?? 0,
      total = (((json['progress'] as Map?)?['total']) as num?)?.toInt() ?? 0,
      title = json['title'] as String,
      year = json['year'] as int?,
      poster = json['poster'] as String?,
      language = json['language'] as String?,
      by = json['by'] as String?,
      warning = json['warning'] as String?,
      state = ((json['progress'] as Map?)?['state'] as String?) ?? 'unknown',
      percent = (((json['progress'] as Map?)?['percent']) as num?)?.toInt() ?? 0,
      timeLeft = (json['progress'] as Map?)?['timeLeft'] as String?,
      message = (json['progress'] as Map?)?['message'] as String?;
  final bool series;
  final int requestedAt;
  final int have;
  final int total;
  final int id;
  final String title;
  final int? year;
  final String? poster;
  final String? language;
  final String? by;
  final String? warning;
  final String state;
  final int percent;
  final String? timeLeft;
  final String? message;
}

class _RequestList extends StatefulWidget {
  const _RequestList({super.key, required this.api});
  final Api api;

  @override
  State<_RequestList> createState() => _RequestListState();
}

class _RequestListState extends State<_RequestList> {
  List<_Request>? _items;
  String? _problem;
  String? _note;
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    _refresh();
    _timer = Timer.periodic(const Duration(seconds: 10), (_) => _refresh());
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  Future<void> _refresh() async {
    final all = <_Request>[];
    String? problem;
    try {
      for (final series in [false, true]) {
        final Map<String, dynamic> answer;
        try {
          answer =
              await widget.api.get(series ? '/api/sonarr/requests' : '/api/radarr/requests')
                  as Map<String, dynamic>;
        } on ApiError {
          // A server from before Sonarr support has only the movies.
          if (series) continue;
          rethrow;
        }
        all.addAll([
          for (final r in answer['requests'] as List)
            _Request(r as Map<String, dynamic>, series: series),
        ]);
        problem ??= answer['problem'] as String?;
      }
      if (!mounted) return;
      all.sort((a, b) => b.requestedAt.compareTo(a.requestedAt));
      setState(() {
        _items = all;
        _problem = problem;
      });
    } on ApiError catch (error) {
      if (mounted) setState(() => _note = error.message);
    }
  }

  Future<void> _act(Future<dynamic> Function() call, String done) async {
    try {
      await call();
      if (mounted) setState(() => _note = done);
    } on ApiError catch (error) {
      if (mounted) setState(() => _note = error.message);
    }
    await _refresh();
  }

  String _describe(_Request r) => switch (r.state) {
    'ready' => tr('In your library'),
    'importing' => tr(
      r.series
          ? 'Download finished. Sonarr is moving it into place…'
          : 'Download finished. Radarr is moving it into place…',
    ),
    'downloaded' => tr('Downloaded, adding to your library…'),
    'downloading' => '${tr('Downloading')} ${r.percent}%${r.timeLeft == null ? '' : ' · ${r.timeLeft}'}',
    'problem' => '${tr('Problem')}: ${r.message ?? ''}',
    'removed' => tr(r.series ? 'No longer in Sonarr' : 'No longer in Radarr'),
    'searching' => tr('Found. Looking for a download…'),
    _ => tr('Status unknown'),
  };

  Widget _row(_Request r) {
    final active = r.state != 'ready';
    final path = '/api/${r.series ? 'sonarr' : 'radarr'}/requests/${r.id}';
    return Padding(
      padding: const EdgeInsets.fromLTRB(18, 8, 18, 8),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        spacing: 14,
        children: [
          _poster(widget.api, r.poster, r.title),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              spacing: 6,
              children: [
                Text(
                  '${r.title}${r.year == null ? '' : ' (${r.year})'}'
                  '${r.language == null ? '' : ' · ${_languageName(r.language!)}'}',
                  style: body(16, color: cream),
                ),
                Text(_describe(r), style: body(13, color: r.state == 'problem' ? alarm : sand)),
                if (r.series && r.total > 0)
                  Text(
                    tr('{have} of {total} episodes', {'have': '${r.have}', 'total': '${r.total}'}),
                    style: body(12, color: dim),
                  ),
                if (r.warning != null) Text(r.warning!, style: body(12, color: dim)),
                if (r.state == 'downloading')
                  ClipRRect(
                    borderRadius: BorderRadius.circular(2),
                    child: LinearProgressIndicator(
                      value: r.percent / 100,
                      minHeight: 4,
                      color: amber,
                      backgroundColor: line,
                    ),
                  ),
                if (r.by != null) Text(tr('Requested by {name}', {'name': r.by!}), style: body(12, color: dim)),
                if (active)
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      if (r.state != 'downloaded' && r.state != 'downloading')
                        _pill(
                          tr('Request again'),
                          () => _act(
                            () => widget.api.post('$path/retry'),
                            tr(r.series ? 'Sonarr was asked to look again.' : 'Radarr was asked to look again.'),
                          ),
                        ),
                      _pill(
                        tr('Cancel request'),
                        () => showChoices(context, tr('Cancel this request?'), [
                          (
                            tr('Cancel request'),
                            false,
                            () => _act(() => widget.api.delete(path), ''),
                          ),
                          (tr('Keep it'), true, () {}),
                        ]),
                      ),
                    ],
                  ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final items = _items;
    if (items == null) return _note != null ? Notice(_note!) : const BulbLoader();
    if (items.isEmpty) return Notice(tr('Search for a movie or a series and choose it to request it.'));
    return ListView(
      padding: const EdgeInsets.only(top: 8, bottom: 120),
      children: [
        if (_problem != null)
          Padding(padding: const EdgeInsets.fromLTRB(22, 0, 22, 8), child: Text(_problem!, style: body(13, color: alarm))),
        if (_note != null && _note!.isNotEmpty)
          Padding(padding: const EdgeInsets.fromLTRB(22, 0, 22, 8), child: Text(_note!, style: body(13, color: sand))),
        for (final r in items) _row(r),
      ],
    );
  }
}
