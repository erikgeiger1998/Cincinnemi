import 'dart:async';
import 'dart:io';
import 'dart:math';

import 'package:flutter/foundation.dart' show defaultTargetPlatform;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:video_player/video_player.dart';
import 'package:wakelock_plus/wakelock_plus.dart';

import '../api.dart';
import '../i18n.dart';
import '../icons.dart';
import '../models.dart';
import '../scrub.dart';
import '../screen.dart';
import '../session.dart';
import '../theme.dart';
import '../ui.dart';
import '../widgets.dart';

/// What this device can play without the server converting it first.
Map<String, bool> deviceCapabilities({
  required bool apple,
  bool television = false,
}) => apple
    // AVPlayer: no MKV files, but HEVC and Dolby sound.
    ? {'hevc': true, 'ac3': true, 'mkv': false}
    // A television: its decoder can fail on large HEVC files and even restart the
    // set, so the server converts those to a stream every television plays.
    : television
    ? {'hevc': false, 'mkv': true, 'ac3': false}
    // Android: MKV and HEVC; Dolby sound is missing on many devices.
    : {'hevc': true, 'mkv': true, 'ac3': false};

class PlayerScreen extends StatefulWidget {
  const PlayerScreen({
    super.key,
    required this.session,
    required this.itemId,
    this.startAt,
  });
  final Session session;
  final int itemId;
  final double? startAt;

  @override
  State<PlayerScreen> createState() => _PlayerScreenState();
}

class _PlayerScreenState extends State<PlayerScreen>
    with WidgetsBindingObserver {
  late final Api api = widget.session.api!;
  late final int userId = widget.session.user!.id;

  VideoPlayerController? _video;
  Playback? _playback;
  List<Subtitle> _subtitles = [];
  int? _subtitle;
  String? _error;
  bool _busy = true;
  bool _controls = true;
  bool _started = false;
  bool _compatible = false;
  bool _finished = false;
  double _speed = 1;
  double? _scrub;

  /// Seconds the subtitles are shown later (or earlier, when negative) than the file says.
  double _delay = 0;

  /// The quality chosen on this device; Auto plays the original whenever it can.
  String _quality = 'auto';
  TimelinePictures? _pictures;
  Timer? _picturesTimer;

  /// The place being sought while a new stream is prepared.
  double? _pending;
  double _latest = 0;
  double _furthest = 0;
  int _ticket = 0;
  int? _countdown;
  Timer? _heartbeat;
  Timer? _hide;

  /// Where a remote's keys go while no button is selected, and the pause button.
  final _stage = FocusNode(debugLabel: 'video');
  final _playButton = FocusNode(debugLabel: 'play');
  Timer? _next;

  /// The button last used, so the controls come back with the same one selected.
  final _buttons = <String, FocusNode>{};
  String _last = 'play';

  /// Where a held arrow has wound to, before the film jumps there.
  ({double to, int steps, DateTime at})? _winding;

  FocusNode _node(String name) => name == 'play'
      ? _playButton
      : _buttons.putIfAbsent(name, () => FocusNode(debugLabel: name));

  /// The buttons of the control row, left to right, as last drawn.
  final List<FocusNode> _row = [];

  /// Moves the selection one button along the row. Answers false when no button
  /// of the row is selected.
  bool _step(int direction) {
    final at = _row.indexWhere((node) => node.hasFocus);
    if (at < 0) return false;
    final to = at + direction;
    if (to >= 0 && to < _row.length && _row[to].context != null) {
      _row[to].requestFocus();
    }
    return true;
  }

  /// Selects the button used last, once the controls are on screen.
  void _reach() => WidgetsBinding.instance.addPostFrameCallback((_) {
    if (!mounted) return;
    final last = _node(_last);
    (last.context != null ? last : _playButton).requestFocus();
  });

  /// Winds through the film while an arrow is held, further the longer it is held.
  void _wind(int direction) {
    final now = DateTime.now();
    final held = _winding;
    // Held keys repeat faster than anyone can follow.
    if (held != null &&
        now.difference(held.at) < const Duration(milliseconds: 180))
      return;
    final end = max(0.0, (_playback?.duration ?? 0) - 1);
    final steps = held?.steps ?? 0;
    final to = ((held?.to ?? _position()) + direction * scrubStep(steps))
        .clamp(0.0, end)
        .toDouble();
    _winding = (to: to, steps: steps + 1, at: now);
    // The timeline shows the place; the film follows once the key is let go.
    _scrub = to;
    _showControls();
  }

  void _land() {
    final held = _winding;
    if (held == null) return;
    _winding = null;
    _scrub = null;
    _seek(held.to);
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    SystemChrome.setPreferredOrientations([
      DeviceOrientation.landscapeLeft,
      DeviceOrientation.landscapeRight,
    ]);
    SystemChrome.setEnabledSystemUIMode(SystemUiMode.immersiveSticky);
    WakelockPlus.enable();
    _heartbeat = Timer.periodic(const Duration(seconds: 10), (_) => _report());
    _begin();
  }

  Future<void> _begin() async {
    _quality = await widget.session.vault.read('quality') ?? 'auto';
    if (!mounted) return;
    _loadPictures(0);
    await _load(position: widget.startAt);
  }

  /// Small pictures for the timeline are made the first time a film is played; ask until they are.
  Future<void> _loadPictures(int tries) async {
    try {
      final answer =
          await api.get('/api/items/${widget.itemId}/thumbnails') as Json;
      if (!mounted) return;
      if (answer['pending'] == true) {
        if (tries < 40)
          _picturesTimer = Timer(
            const Duration(seconds: 15),
            () => _loadPictures(tries + 1),
          );
      } else {
        setState(() => _pictures = TimelinePictures(answer));
      }
    } on ApiError {
      // The timeline works without pictures.
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _heartbeat?.cancel();
    _picturesTimer?.cancel();
    _hide?.cancel();
    _next?.cancel();
    _report();
    _ticket++;
    _endSession(_playback?.sessionId);
    _video?.dispose();
    WakelockPlus.disable();
    browsingOrientation();
    SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge);
    _stage.dispose();
    _playButton.dispose();
    for (final node in _buttons.values) {
      node.dispose();
    }
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state != AppLifecycleState.resumed) {
      _video?.pause();
      _report();
    }
  }

  void _endSession(String? id) {
    if (id != null)
      api.delete('/api/sessions/$id').then((_) {}, onError: (_) {});
  }

  /// Where the viewer is in the film, which differs from the stream's own clock.
  double _position() {
    final video = _video;
    if (_pending != null) {
      _latest = _pending!;
    } else if (video != null && video.value.isInitialized) {
      _latest =
          (_playback?.start ?? 0) + video.value.position.inMilliseconds / 1000;
    }
    return _latest;
  }

  void _report([double? place]) {
    final playback = _playback;
    // Reporting before playback begins would overwrite the saved position.
    if (!_started || playback == null) return;
    api
        .post('/api/progress/${widget.itemId}', {
          'position': place ?? _position(),
          'sessionId': ?playback.sessionId,
          'userId': userId,
        })
        .then((_) {}, onError: (_) {});
  }

  Future<void> _load({double? position, int? audio}) async {
    final ticket = ++_ticket;
    setState(() {
      _pending = position;
      _busy = true;
      _error = null;
      _finished = false;
      _countdown = null;
    });
    _next?.cancel();
    final old = _video;
    await old?.pause();
    try {
      final answer = Playback(
        await api.post('/api/play/${widget.itemId}', {
          'position': ?position,
          'audio': ?(audio ?? _playback?.audioIndex),
          'replaces': ?_playback?.sessionId,
          if (_compatible) 'compatible': true,
          if (_quality != 'auto') 'quality': _quality,
          'caps': deviceCapabilities(
            apple: Platform.isIOS,
            television: televisionDevice,
          ),
        }) as Json,
      );
      if (!mounted || ticket != _ticket) {
        _endSession(answer.sessionId);
        return;
      }
      final first = _playback == null;
      _playback = answer;
      _latest = answer.position;
      final video = VideoPlayerController.networkUrl(
        api.url(answer.url),
        httpHeaders: api.headers,
        formatHint: answer.direct ? null : VideoFormat.hls,
      );
      _video = video;
      await old?.dispose();
      await video.initialize();
      if (!mounted || ticket != _ticket) return;
      // A converted stream begins at its own start; a file is opened where it was left.
      await video.seekTo(
        answer.direct
            ? Duration(milliseconds: (answer.position * 1000).round())
            : Duration.zero,
      );
      await video.setPlaybackSpeed(_speed);
      video.addListener(_changed);
      _furthest = 0;
      setState(() {
        _pending = null;
        _busy = false;
        _subtitles = answer.subtitles;
        if (first) _subtitle = answer.preferredSubtitle;
      });
      await _applySubtitle();
      await video.play();
      _showControls();
      if (first && answer.fetchSubtitles) _fetchSubtitles(false);
    } on ApiError catch (error) {
      if (mounted && ticket == _ticket) {
        setState(() {
          _busy = false;
          _pending = null;
          _error = error.message;
        });
      }
    } on PlatformException {
      if (mounted && ticket == _ticket) _recover();
    }
  }

  /// The device could not play what it was given: ask for a fully converted stream.
  void _recover() {
    final at = _position();
    if (!_compatible) {
      _compatible = true;
      _load(position: at);
    } else {
      setState(() {
        _busy = false;
        _pending = null;
        _error = tr('This video could not be played.');
      });
    }
  }

  void _changed() {
    final video = _video;
    if (video == null || !mounted || _pending != null) return;
    final value = video.value;
    if (value.hasError) {
      video.removeListener(_changed);
      _recover();
      return;
    }
    if (value.isPlaying) _started = true;
    _furthest = max(_furthest, value.position.inMilliseconds / 1000);
    final duration = _playback!.duration;
    if (value.isCompleted &&
        !_finished &&
        _started &&
        _position() > duration * 0.9) {
      _finished = true;
      _latest = duration;
      _report(duration);
      if (_playback!.following != null && _playback!.autoplayNext)
        _startCountdown();
    }
    setState(() {});
  }

  void _startCountdown() {
    // Longer before a whole film than before an episode.
    _countdown = _playback!.next != null ? 8 : 15;
    _next = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (!mounted) return timer.cancel();
      setState(() => _countdown = _countdown! - 1);
      if (_countdown! <= 0) _playNext();
    });
  }

  void _playNext() {
    final next = _playback?.following;
    if (next == null) return;
    _next?.cancel();
    Navigator.of(context).pushReplacement(
      MaterialPageRoute<void>(
        builder: (_) => PlayerScreen(session: widget.session, itemId: next.id),
      ),
    );
  }

  void _seek(double to) {
    final video = _video, playback = _playback;
    if (video == null || playback == null) return;
    final double target = to
        .clamp(0.0, max(0.0, playback.duration - 1.0))
        .toDouble();
    _started = true;
    _latest = target;
    _showControls();
    if (playback.direct) {
      video.seekTo(Duration(milliseconds: (target * 1000).round()));
      return;
    }
    final local = target - playback.start;
    var available = video.value.duration.inMilliseconds / 1000;
    for (final range in video.value.buffered) {
      available = max(available, range.end.inMilliseconds / 1000);
    }
    // The server keeps only a few minutes of converted video around the viewer.
    if (_pending == null &&
        local >= 0 &&
        local < available - 2 &&
        local >= _furthest - 90) {
      video.seekTo(Duration(milliseconds: (local * 1000).round()));
    } else {
      _load(position: target);
    }
  }

  void _toggle() {
    final video = _video;
    if (video == null || _busy) return;
    if (video.value.isPlaying) {
      video.pause();
      _report();
    } else {
      video.play();
    }
    _showControls();
  }

  void _showControls() {
    _hide?.cancel();
    if (!mounted) return;
    setState(() => _controls = true);
    _hide = Timer(const Duration(seconds: 3), () {
      if (mounted && (_video?.value.isPlaying ?? false)) {
        // Remembered before the buttons leave the screen.
        if (_playButton.hasFocus) _last = 'play';
        for (final entry in _buttons.entries) {
          if (entry.value.hasFocus) _last = entry.key;
        }
        _stage.requestFocus();
        setState(() => _controls = false);
      }
    });
  }

  Future<void> _applySubtitle() async {
    final video = _video, playback = _playback;
    if (video == null || playback == null) return;
    final chosen = _subtitle;
    if (chosen == null) {
      await video.setClosedCaptionFile(null);
      return;
    }
    try {
      final text = await api.text(
        '/api/subtitles/${widget.itemId}/$chosen?offset=${(playback.start - _delay).toStringAsFixed(3)}',
      );
      if (video == _video && chosen == _subtitle)
        await video.setClosedCaptionFile(Future.value(WebVTTCaptionFile(text)));
    } on ApiError catch (error) {
      _tell(error.message);
    }
  }

  Future<void> _fetchSubtitles(bool again) async {
    try {
      final answer = await api.post('/api/items/${widget.itemId}/subtitles', {
        'again': again,
      }) as Json;
      if (!mounted) return;
      setState(
        () => _subtitles = [
          for (final t in answer['subtitles'] as List) Subtitle(t as Json),
        ],
      );
      final added = answer['added'] as int? ?? 0;
      if (again)
        _tell(
          added > 0
              ? tr('Downloaded subtitles: {n}', {'n': added})
              : tr(answer['message'] as String),
        );
      final preferred = answer['preferredSubtitle'] as int?;
      if (_subtitle == null && preferred != null) {
        _subtitle = preferred;
        await _applySubtitle();
      }
    } on ApiError catch (error) {
      if (again) _tell(error.message);
    }
  }

  void _tell(String message) {
    if (mounted)
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(message)));
  }

  Future<void> _menu(
    String title,
    List<(String, bool, VoidCallback)> choices,
  ) async {
    _hide?.cancel();
    await showChoices(context, title, choices);
    _showControls();
  }

  void _subtitleMenu() => _menu(tr('Subtitles'), [
    (tr('Off'), _subtitle == null, () => _chooseSubtitle(null)),
    for (final track in _subtitles)
      (track.name, track.id == _subtitle, () => _chooseSubtitle(track)),
    if (_subtitle != null)
      ('${tr('Delay')}: ${_delayText()}', false, _delayMenu),
    if (_playback?.subtitleDownloads ?? false)
      (tr('More…'), false, _subtitleLanguages),
  ]);

  String _delayText() =>
      '${_delay > 0 ? '+' : ''}${_delay.toStringAsFixed(1)} s';

  /// Moves the subtitles earlier or later, half a second at a time, and offers to again.
  void _delayMenu() => _menu('${tr('Delay')}: ${_delayText()}', [
    (tr('Show subtitles earlier'), false, () => _nudge(-0.5)),
    (tr('Show subtitles later'), false, () => _nudge(0.5)),
    if (_delay != 0) (tr('Reset'), false, () => _nudge(null)),
  ]);

  Future<void> _nudge(double? by) async {
    setState(() => _delay = by == null ? 0 : (_delay + by).clamp(-60.0, 60.0));
    await _applySubtitle();
    if (by != null && mounted) _delayMenu();
  }

  void _qualityMenu() => _menu(tr('Quality'), [
    for (final choice in _playback!.qualities)
      (
        choice == 'auto' ? tr('Auto') : '${choice}p',
        choice == _playback!.quality,
        () {
          _quality = choice;
          widget.session.vault.write('quality', choice);
          _load(position: _position());
        },
      ),
  ]);

  /// Subtitles can be downloaded in any of these languages.
  void _subtitleLanguages() => _menu(tr('Download subtitles'), [
    for (final (code, name) in _playback!.subtitleLanguages)
      (name, false, () => _downloadSubtitles(code)),
  ]);

  /// Finds the best subtitles in one language for this title and switches to them.
  Future<void> _downloadSubtitles(String language) async {
    _tell(tr('Searching…'));
    try {
      final answer = await api.post('/api/items/${widget.itemId}/subtitles', {
        'language': language,
      }) as Json;
      if (!mounted) return;
      final tracks = [
        for (final t in answer['subtitles'] as List) Subtitle(t as Json),
      ];
      setState(() => _subtitles = tracks);
      final chosen = answer['selected'] as int?;
      if (chosen == null) {
        _tell(tr(answer['message'] as String));
        return;
      }
      ScaffoldMessenger.of(context).hideCurrentSnackBar();
      _chooseSubtitle(tracks.firstWhere((t) => t.id == chosen));
    } on ApiError catch (error) {
      _tell(error.message);
    }
  }

  void _chooseSubtitle(Subtitle? track) {
    setState(() => _subtitle = track?.id);
    _applySubtitle();
    // Remembered in the profile, so it follows the viewer to other devices.
    if (track == null || track.code.isNotEmpty) {
      api
          .patch('/api/me', {
            'preferences': {'subtitleLanguage': track?.code ?? ''},
          })
          .then((_) {}, onError: (_) {});
    }
  }

  void _audioMenu() => _menu(tr('Audio'), [
    for (final track in _playback!.audio)
      (
        '${track.label.isEmpty ? tr('Track {n}', {'n': track.index + 1}) : track.label} · ${track.codec.toUpperCase()}',
        track.index == _playback!.audioIndex,
        () => _load(position: _position(), audio: track.index),
      ),
  ]);

  void _speedMenu() => _menu(tr('Playback speed'), [
    for (final speed in [0.75, 1.0, 1.25, 1.5, 2.0])
      (
        '$speed×',
        speed == _speed,
        () {
          setState(() => _speed = speed);
          _video?.setPlaybackSpeed(speed);
        },
      ),
  ]);

  /// Remote controls and keyboards.
  KeyEventResult _key(FocusNode node, KeyEvent event) {
    final sideways = event.logicalKey == LogicalKeyboardKey.arrowLeft
        ? -1
        : (event.logicalKey == LogicalKeyboardKey.arrowRight ? 1 : 0);
    if (sideways != 0 && event is KeyUpEvent) {
      _land();
      return KeyEventResult.handled;
    }
    // Holding left or right winds, whichever button is selected.
    if (sideways != 0 && event is KeyRepeatEvent) {
      _wind(sideways);
      return KeyEventResult.handled;
    }
    if (event is! KeyDownEvent && event is! KeyRepeatEvent)
      return KeyEventResult.ignored;
    if (sideways != 0 && event is KeyDownEvent && _step(sideways)) {
      _showControls();
      return KeyEventResult.handled;
    }
    final key = event.logicalKey;
    if (key == LogicalKeyboardKey.mediaPlayPause ||
        key == LogicalKeyboardKey.mediaPlay ||
        key == LogicalKeyboardKey.mediaPause) {
      _toggle();
    } else if (key == LogicalKeyboardKey.mediaFastForward) {
      _seek(_position() + 30);
    } else if (key == LogicalKeyboardKey.mediaRewind) {
      _seek(_position() - 30);
    } else if (node.hasPrimaryFocus) {
      // No button is selected: arrows seek, the centre button does the obvious
      // thing, and up or down reaches the buttons.
      final centre =
          key == LogicalKeyboardKey.select ||
          key == LogicalKeyboardKey.enter ||
          key == LogicalKeyboardKey.space;
      if (sideways != 0 && _row.isNotEmpty) {
        // The buttons are on screen but none is selected, as after a stall:
        // the arrow selects one instead of winding.
        _showControls();
        _reach();
      } else if (key == LogicalKeyboardKey.arrowLeft) {
        _seek(_position() - 10);
      } else if (key == LogicalKeyboardKey.arrowRight) {
        _seek(_position() + 10);
      } else if (centre && _error != null) {
        _load(position: _latest);
      } else if (centre && _finished && _playback?.following != null) {
        _playNext();
      } else if (centre) {
        _toggle();
        _reach();
      } else if (key == LogicalKeyboardKey.arrowUp ||
          key == LogicalKeyboardKey.arrowDown) {
        _showControls();
        _reach();
      } else {
        return KeyEventResult.ignored;
      }
    } else {
      _showControls();
      return KeyEventResult.ignored;
    }
    return KeyEventResult.handled;
  }

  Widget _button(
    Glyph glyph,
    String label,
    VoidCallback onPressed, {
    String? name,
    double size = 50,
  }) => FrameButton(
    glyph: glyph,
    tooltip: label,
    size: size,
    bare: true,
    // The play button changes its label, so it is known by one fixed name.
    focusNode: _rowNode(name ?? label),
    onTap: onPressed,
  );

  FocusNode _rowNode(String name) {
    final node = _node(name);
    _row.add(node);
    return node;
  }

  @override
  Widget build(BuildContext context) {
    final video = _video, playback = _playback;
    final ready =
        video != null && video.value.isInitialized && _pending == null;
    final duration = playback?.duration ?? 0;
    final place = _scrub ?? _position();
    final marker = playback?.markers
        .where((m) => place >= m.start && place < m.end - 1)
        .firstOrNull;
    final item = playback?.item;
    final next = playback?.following;
    final playing = video?.value.isPlaying ?? false;
    final show = _controls || !playing || _error != null;
    _row.clear();

    return Scaffold(
      backgroundColor: Colors.black,
      body: Focus(
        focusNode: _stage,
        autofocus: true,
        onKeyEvent: _key,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: () => show && ready
              ? setState(() => _controls = false)
              : _showControls(),
          child: Stack(
            fit: StackFit.expand,
            children: [
              if (ready)
                Center(
                  child: AspectRatio(
                    aspectRatio: video.value.aspectRatio,
                    child: VideoPlayer(video),
                  ),
                ),
              if (ready && video.value.caption.text.isNotEmpty)
                Positioned(
                  left: 24,
                  right: 24,
                  // Large for the screen, a little above the edge, and clear of the controls.
                  bottom: max(
                    MediaQuery.sizeOf(context).height *
                        (playback?.subtitleLook.lift ?? 0.09),
                    show
                        ? max(160.0, MediaQuery.sizeOf(context).height * 0.2)
                        : 0,
                  ),
                  child: ClosedCaption(
                    text: video.value.caption.text,
                    textStyle: body(
                      max(20.0, MediaQuery.sizeOf(context).height * 0.042) *
                          (playback?.subtitleLook.scale ?? 1),
                      weight: 600,
                      color: playback?.subtitleLook.paint ?? Colors.white,
                    ),
                  ),
                ),
              if (_busy || (ready && video.value.isBuffering && playing))
                const BulbLoader(),
              if (_error != null)
                Notice(
                  _error!,
                  children: [
                    TicketButton(
                      label: tr('Try again'),
                      glyph: Glyph.retry,
                      autofocus: true,
                      onTap: () => _load(position: _latest),
                    ),
                  ],
                ),
              if (marker != null && !_finished)
                Positioned(
                  right: 28,
                  bottom: 140,
                  child: TicketButton(
                    label: tr(
                      marker.isIntro
                          ? 'Skip intro'
                          : next != null
                          ? (next.isEpisode ? 'Next episode' : 'Next film')
                          : 'Skip credits',
                    ),
                    glyph: Glyph.next,
                    onTap: () => !marker.isIntro && next != null
                        ? _playNext()
                        : _seek(marker.end),
                  ),
                ),
              if (_finished && next != null)
                Center(
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(
                        '${tr('Next: {title}', {'title': next.isEpisode ? '${next.code} · ${next.title}' : next.title})}${_countdown == null ? '' : ' · $_countdown'}',
                        textAlign: TextAlign.center,
                        style: marquee(26),
                      ),
                      const SizedBox(height: 14),
                      TicketButton(
                        label: tr('Play now'),
                        glyph: Glyph.play,
                        autofocus: true,
                        onTap: _playNext,
                      ),
                    ],
                  ),
                ),
              // Hidden controls are removed, so a remote cannot select something invisible.
              if (show)
                Positioned(
                  left: 0,
                  right: 0,
                  top: 0,
                  child: DecoratedBox(
                    decoration: const BoxDecoration(
                      gradient: LinearGradient(
                        begin: Alignment.topCenter,
                        end: Alignment.bottomCenter,
                        colors: [Color(0xE6121014), Color(0x00121014)],
                      ),
                    ),
                    child: SafeArea(
                      bottom: false,
                      child: Padding(
                        padding: const EdgeInsets.fromLTRB(8, 8, 16, 24),
                        child: Row(
                          children: [
                            _button(
                              Glyph.back,
                              tr('Back'),
                              () => Navigator.of(context).pop(),
                            ),
                            const SizedBox(width: 10),
                            if (item != null)
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    Text(
                                      (item.isEpisode
                                              ? item.showTitle!
                                              : item.title)
                                          .toUpperCase(),
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: marquee(24),
                                    ),
                                    if (item.isEpisode)
                                      Text(
                                        '${item.code} · ${item.title}',
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: body(12, color: sand),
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
              if (show && ready && _scrub != null && _pictures != null)
                Positioned(
                  left: 0,
                  right: 0,
                  bottom: 150,
                  child: _PicturePreview(
                    api: api,
                    itemId: widget.itemId,
                    pictures: _pictures!,
                    time: _scrub!,
                    duration: duration,
                    scale:
                        isTelevision(
                          MediaQuery.sizeOf(context),
                          defaultTargetPlatform,
                        )
                        ? 1.5
                        : 1,
                  ),
                ),
              if (show && playback != null)
                Positioned(
                  left: 0,
                  right: 0,
                  bottom: 0,
                  child: DecoratedBox(
                    decoration: const BoxDecoration(
                      gradient: LinearGradient(
                        begin: Alignment.topCenter,
                        end: Alignment.bottomCenter,
                        colors: [Color(0x00121014), Color(0xF2121014)],
                      ),
                    ),
                    child: SafeArea(
                      top: false,
                      child: Padding(
                        padding: const EdgeInsets.fromLTRB(16, 20, 16, 8),
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Row(
                              children: [
                                Text(
                                  clock(place),
                                  style: marquee(19, spacing: 1),
                                ),
                                Expanded(
                                  // A remote winds by holding an arrow, so it passes the timeline by.
                                  child: ExcludeFocus(
                                    child: SliderTheme(
                                      data: SliderThemeData(
                                        trackHeight: 4,
                                        activeTrackColor: amber,
                                        inactiveTrackColor: cream.withValues(
                                          alpha: 0.22,
                                        ),
                                        thumbColor: amber,
                                        thumbShape: const _BarThumb(),
                                        overlayColor: amber.withValues(
                                          alpha: 0.2,
                                        ),
                                        trackShape:
                                            const RectangularSliderTrackShape(),
                                      ),
                                      child: Slider(
                                        max: max(1.0, duration),
                                        value: place.clamp(
                                          0.0,
                                          max(1.0, duration),
                                        ),
                                        onChanged: (value) =>
                                            setState(() => _scrub = value),
                                        onChangeStart: (_) => _hide?.cancel(),
                                        onChangeEnd: (value) {
                                          _scrub = null;
                                          _seek(value);
                                        },
                                      ),
                                    ),
                                  ),
                                ),
                                Text(
                                  clock(duration),
                                  style: marquee(19, color: sand, spacing: 1),
                                ),
                              ],
                            ),
                            const SizedBox(height: 4),
                            FittedBox(
                              fit: BoxFit.scaleDown,
                              child: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  _button(
                                    Glyph.rewind,
                                    tr('Back 10 seconds'),
                                    () => _seek(_position() - 10),
                                  ),
                                  const SizedBox(width: 10),
                                  _button(
                                    ready && playing ? Glyph.pause : Glyph.play,
                                    tr('Play'),
                                    _toggle,
                                    name: 'play',
                                    size: 62,
                                  ),
                                  const SizedBox(width: 10),
                                  _button(
                                    Glyph.forward,
                                    tr('Forward 10 seconds'),
                                    () => _seek(_position() + 10),
                                  ),
                                  const SizedBox(width: 36),
                                  _button(
                                    Glyph.subtitles,
                                    tr('Subtitles'),
                                    _subtitleMenu,
                                  ),
                                  if (playback.audio.length > 1)
                                    _button(
                                      Glyph.audio,
                                      tr('Audio language'),
                                      _audioMenu,
                                    ),
                                  if (playback.qualities.length > 1)
                                    _button(
                                      Glyph.quality,
                                      tr('Quality'),
                                      _qualityMenu,
                                    ),
                                  _button(
                                    Glyph.speed,
                                    tr('Playback speed'),
                                    _speedMenu,
                                  ),
                                  if (next != null)
                                    _button(
                                      Glyph.next,
                                      tr(
                                        next.isEpisode
                                            ? 'Next episode'
                                            : 'Next film',
                                      ),
                                      _playNext,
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
            ],
          ),
        ),
      ),
    );
  }
}

/// The marker on the timeline: an upright bar, like a film splice.
class _BarThumb extends SliderComponentShape {
  const _BarThumb();

  @override
  Size getPreferredSize(bool isEnabled, bool isDiscrete) => const Size(8, 20);

  @override
  void paint(
    PaintingContext context,
    Offset center, {
    required Animation<double> activationAnimation,
    required Animation<double> enableAnimation,
    required bool isDiscrete,
    required TextPainter labelPainter,
    required RenderBox parentBox,
    required SliderThemeData sliderTheme,
    required TextDirection textDirection,
    required double value,
    required double textScaleFactor,
    required Size sizeWithOverflow,
  }) {
    final height = 18 + 6 * activationAnimation.value;
    context.canvas.drawRRect(
      RRect.fromRectAndRadius(
        Rect.fromCenter(center: center, width: 6, height: height),
        const Radius.circular(2),
      ),
      Paint()..color = amber,
    );
  }
}

/// The small picture of the film at a place on the timeline, cut out of its sheet.
class _PicturePreview extends StatelessWidget {
  const _PicturePreview({
    required this.api,
    required this.itemId,
    required this.pictures,
    required this.time,
    required this.duration,
    required this.scale,
  });
  final Api api;
  final int itemId;
  final TimelinePictures pictures;
  final double time;
  final double duration;
  final double scale;

  @override
  Widget build(BuildContext context) {
    final p = pictures;
    final index = (time / max(1.0, p.interval)).floor().clamp(0, p.count - 1);
    final perSheet = p.columns * p.rows;
    final within = index % perSheet;
    final column = within % p.columns, row = within ~/ p.columns;
    final w = p.width * scale, h = p.height * scale;
    final screen = MediaQuery.sizeOf(context).width;
    // Over the timeline, between the clocks on either side of it.
    const margin = 76.0;
    final across = duration > 0 ? (time / duration).clamp(0.0, 1.0) : 0.0;
    final left = (margin + across * (screen - 2 * margin) - w / 2)
        .clamp(8.0, max(8.0, screen - w - 8))
        .toDouble();
    return Align(
      alignment: Alignment.bottomLeft,
      child: Padding(
        padding: EdgeInsets.only(left: left),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: w + 4,
              height: h + 4,
              decoration: BoxDecoration(
                color: Colors.black,
                border: Border.all(color: cream, width: 2),
                borderRadius: BorderRadius.circular(4),
              ),
              child: ClipRect(
                child: Align(
                  alignment: Alignment(
                    p.columns > 1 ? -1 + 2 * column / (p.columns - 1) : 0,
                    p.rows > 1 ? -1 + 2 * row / (p.rows - 1) : 0,
                  ),
                  widthFactor: 1 / p.columns,
                  heightFactor: 1 / p.rows,
                  child: Image.network(
                    api
                        .url(
                          '/api/items/$itemId/thumbnails/${index ~/ perSheet}.jpg?v=${p.version}',
                        )
                        .toString(),
                    headers: api.headers,
                    width: w * p.columns,
                    height: h * p.rows,
                    fit: BoxFit.fill,
                    gaplessPlayback: true,
                    errorBuilder: (_, _, _) => const SizedBox(),
                  ),
                ),
              ),
            ),
            const SizedBox(height: 4),
            Text(clock(time), style: body(13, weight: 600)),
          ],
        ),
      ),
    );
  }
}
