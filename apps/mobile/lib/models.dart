import 'dart:ui' show Color;

typedef Json = Map<String, dynamic>;

double _number(Object? value) => (value as num?)?.toDouble() ?? 0;

class Preferences {
  Preferences(Json json)
    : subtitleLanguage = json['subtitleLanguage'] as String? ?? '',
      audioLanguage = json['audioLanguage'] as String? ?? '',
      appLanguage = json['appLanguage'] as String? ?? '',
      subtitleSize = json['subtitleSize'] as String? ?? 'medium',
      subtitleHeight = json['subtitleHeight'] as String? ?? 'normal',
      subtitleColor = json['subtitleColor'] as String? ?? 'white',
      autoplayPreviews = json['autoplayPreviews'] != false;
  final String subtitleSize;
  final String subtitleHeight;
  final String subtitleColor;
  final String subtitleLanguage;
  final String audioLanguage;
  final String appLanguage;
  final bool autoplayPreviews;
}

/// How subtitles are drawn, chosen by each viewer.
class SubtitleLook {
  const SubtitleLook({
    this.size = 'medium',
    this.height = 'normal',
    this.color = 'white',
  });
  SubtitleLook.fromJson(Json json)
    : size = json['size'] as String? ?? 'medium',
      height = json['height'] as String? ?? 'normal',
      color = json['color'] as String? ?? 'white';
  final String size;
  final String height;
  final String color;

  /// A factor for the usual size.
  double get scale =>
      const {'small': 0.75, 'medium': 1.0, 'large': 1.35, 'huge': 1.8}[size] ??
      1;

  /// How far above the bottom edge, as a share of the screen's height.
  double get lift =>
      (const {'low': 3, 'normal': 9, 'high': 15, 'highest': 22}[height] ?? 9) /
      100;

  Color get paint => Color(
    const {
          'white': 0xFFFFFFFF,
          'yellow': 0xFFFFE14A,
          'cyan': 0xFF7BE8FF,
          'green': 0xFF8DFF7A,
        }[color] ??
        0xFFFFFFFF,
  );
}

/// Small pictures of a film along its timeline, on sheets of columns by rows.
class TimelinePictures {
  TimelinePictures(Json json)
    : interval = _number(json['interval']),
      width = _number(json['width']),
      height = _number(json['height']),
      columns = (json['columns'] as int?) ?? 10,
      rows = (json['rows'] as int?) ?? 10,
      count = (json['count'] as int?) ?? 1,
      version = json['version'] as String? ?? '';
  final double interval;
  final double width;
  final double height;
  final int columns;
  final int rows;
  final int count;
  final String version;
}

class User {
  User(Json json)
    : id = json['id'] as int,
      username = json['username'] as String,
      name = json['name'] as String,
      avatar = json['avatar'] as int,
      isAdmin = json['isAdmin'] == true,
      preferences = Preferences(json['preferences'] as Json? ?? {});
  final int id;
  final String username;
  final String name;
  final int avatar;
  final bool isAdmin;
  final Preferences preferences;
}

class Profile {
  Profile(Json json)
    : id = json['id'] as int,
      username = json['username'] as String,
      name = json['name'] as String,
      avatar = json['avatar'] as int,
      needsPassword = json['needsPassword'] == true;
  final int id;
  final String username;
  final String name;
  final int avatar;
  final bool needsPassword;
}

class ServerStatus {
  ServerStatus(Json json)
    : setupRequired = json['setupRequired'] == true,
      user = json['user'] == null ? null : User(json['user'] as Json),
      profiles = [
        for (final p in json['profiles'] as List? ?? []) Profile(p as Json),
      ];
  final bool setupRequired;
  final User? user;
  final List<Profile> profiles;
}

/// A movie, show or episode.
class Item {
  Item(Json json)
    : id = json['id'] as int,
      kind = json['kind'] as String,
      title = json['title'] as String,
      year = json['year'] as int?,
      overview = json['overview'] as String?,
      genres = [...(json['genres'] as List? ?? []).cast<String>()],
      rating = (json['rating'] as num?)?.toDouble(),
      duration = _number(json['duration']),
      poster = json['poster'] as String?,
      backdrop = json['backdrop'] as String?,
      logo = json['logo'] as String?,
      thumb = json['thumb'] as String?,
      collectionId = json['collectionId'] as int?,
      count = json['count'] as int?,
      previewId = json['previewId'] as int?,
      position = _number(json['position']),
      watched = json['watched'] == true,
      inList = json['inList'] == true,
      isNew = json['isNew'] == true,
      reaction = json['reaction'] as int? ?? 0,
      showId = json['showId'] as int?,
      showTitle = json['showTitle'] as String?,
      season = json['season'] as int?,
      episode = json['episode'] as int?;

  final int id;
  final String kind;
  final String title;
  final int? year;
  final String? overview;
  final List<String> genres;
  final double? rating;
  final double duration;
  final String? poster;
  final String? backdrop;
  final String? logo;

  /// The wide picture, small enough for a row.
  final String? thumb;
  final int? collectionId;

  /// For a collection: how many films, and which one its preview shows.
  final int? count;
  final int? previewId;
  final double position;
  final bool watched;
  final bool inList;
  final bool isNew;
  final int reaction;
  final int? showId;
  final String? showTitle;
  final int? season;
  final int? episode;

  bool get isEpisode => kind == 'episode';
  bool get isShow => kind == 'show';
  bool get isCollection => kind == 'collection';
  String get code => 'S$season E$episode';
  double get progress => duration > 0 ? (position / duration).clamp(0, 1) : 0;

  static List<Item> list(Object? json) => [
    for (final item in json as List? ?? []) Item(item as Json),
  ];
}

class HomeRow {
  HomeRow.of(this.key, this.title, this.items) : values = const {};
  HomeRow(Json json)
    : key = json['key'] as String? ?? '',
      title = json['title'] as String,
      values = {...?(json['values'] as Map?)?.cast<String, String>()},
      items = Item.list(json['items']);
  final String key;
  final String title;
  final Map<String, String> values;
  final List<Item> items;
}

class Subtitle {
  Subtitle(Json json)
    : id = json['id'] as int,
      name = json['name'] as String? ?? json['label'] as String? ?? '',
      code = json['code'] as String? ?? '';
  final int id;
  final String name;
  final String code;
}

class AudioTrack {
  AudioTrack(Json json)
    : index = json['index'] as int,
      label = (json['title'] ?? json['language'] ?? '') as String,
      codec = json['codec'] as String? ?? '',
      channels = json['channels'] as int? ?? 2;
  final int index;
  final String label;
  final String codec;
  final int channels;
}

class Marker {
  Marker(Json json)
    : isIntro = json['kind'] == 'intro',
      start = _number(json['start']),
      end = _number(json['end']);
  final bool isIntro;
  final double start;
  final double end;
}

class Playback {
  Playback(Json json)
    : direct = json['mode'] == 'direct',
      url = json['url'] as String,
      sessionId = json['sessionId'] as String?,
      start = _number(json['start']),
      position = _number(json['position']),
      duration = _number(json['duration']),
      item = Item(json['item'] as Json),
      audioIndex = json['audioIndex'] as int? ?? 0,
      audio = [
        for (final t in json['audio'] as List? ?? []) AudioTrack(t as Json),
      ],
      subtitles = [
        for (final t in json['subtitles'] as List? ?? []) Subtitle(t as Json),
      ],
      preferredSubtitle = json['preferredSubtitle'] as int?,
      fetchSubtitles = json['fetchSubtitles'] == true,
      subtitleLook = json['subtitleStyle'] == null
          ? const SubtitleLook()
          : SubtitleLook.fromJson(json['subtitleStyle'] as Json),
      quality = json['quality'] as String? ?? 'auto',
      qualities = [
        for (final q in json['qualities'] as List? ?? []) q as String,
      ],
      subtitleDownloads = json['subtitleDownloads'] == true,
      subtitleLanguages = [
        for (final l in json['subtitleLanguages'] as List? ?? [])
          ((l as Json)['code'] as String, l['name'] as String),
      ],
      autoplayNext = json['autoplayNext'] != false,
      markers = [
        for (final m in json['markers'] as List? ?? []) Marker(m as Json),
      ],
      next = json['next'] == null ? null : Item(json['next'] as Json),
      nextFilm = json['nextFilm'] == null
          ? null
          : Item(json['nextFilm'] as Json);

  final bool direct;
  final String url;
  final String? sessionId;
  final double start;
  final double position;
  final double duration;
  final Item item;
  final int audioIndex;
  final List<AudioTrack> audio;
  final List<Subtitle> subtitles;
  final int? preferredSubtitle;
  final bool fetchSubtitles;
  final SubtitleLook subtitleLook;

  /// The quality of this stream, and the ones that can be chosen.
  final String quality;
  final List<String> qualities;

  /// Whether this server can download subtitles, and the languages to choose from.
  final bool subtitleDownloads;
  final List<(String, String)> subtitleLanguages;
  final bool autoplayNext;
  final List<Marker> markers;
  final Item? next;

  /// The following film of a collection.
  final Item? nextFilm;

  /// What plays after this: an episode, or a film.
  Item? get following => next ?? nextFilm;
}

/// Films that belong together, such as a trilogy, in the order they came out.
class Collection {
  Collection(Json json)
    : id = json['id'] as int,
      title = json['title'] as String,
      overview = json['overview'] as String?,
      poster = json['poster'] as String?,
      backdrop = json['backdrop'] as String?,
      upNext = Item(json['upNext'] as Json),
      films = Item.list(json['films']),
      _json = json;
  final int id;
  final String title;
  final String? overview;
  final String? poster;
  final String? backdrop;
  final Item upNext;
  final List<Item> films;
  final Json _json;

  /// The collection as one entry among titles: a folder of films.
  Item get asItem => Item({
    ..._json,
    'kind': 'collection',
    'duration': null,
    'position': 0,
    'previewId': upNext.id,
  });

  static List<Collection> list(Object? json) => [
    for (final item in json as List? ?? []) Collection(item as Json),
  ];
}
