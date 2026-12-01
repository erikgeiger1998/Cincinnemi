/// Short videos that play behind a title and inside the poster someone is looking at.
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:video_player/video_player.dart';

import 'api.dart';
import 'models.dart';
import 'theme.dart';

/// The profile's choice, set when someone signs in.
bool autoplayPreviews = true;

/// Previews start silent; turning the sound on holds while the app is open.
final previewSound = ValueNotifier<bool>(false);

/// How many chosen posters or cards are showing. While any is, the large picture
/// behind them gives up its video: many TVs can only decode one or two at once.
final previewCovers = ValueNotifier<int>(0);

class PreviewVideo extends StatefulWidget {
  const PreviewVideo({
    super.key,
    required this.api,
    required this.itemId,
    this.delay = const Duration(milliseconds: 900),
    this.active = true,
    this.alignment = Alignment.center,
    this.onPlaying,
    this.onEnded,
  });
  final Api api;
  final int itemId;
  final Duration delay;

  /// False frees the video, for instance while another screen is on top.
  final bool active;
  final Alignment alignment;
  final ValueChanged<bool>? onPlaying;
  final VoidCallback? onEnded;

  @override
  State<PreviewVideo> createState() => _PreviewVideoState();
}

class _PreviewVideoState extends State<PreviewVideo>
    with WidgetsBindingObserver {
  VideoPlayerController? _video;
  Timer? _timer;
  bool _shown = false;
  bool _over = false;

  /// Raised whenever the video is let go, so late answers are ignored.
  int _round = 0;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    previewSound.addListener(_volume);
    if (widget.active) _wait(widget.delay);
  }

  @override
  void didUpdateWidget(PreviewVideo old) {
    super.didUpdateWidget(old);
    if (old.itemId != widget.itemId) _over = false;
    if (old.itemId != widget.itemId || old.active != widget.active) {
      _release();
      if (widget.active && !_over) _wait(widget.delay);
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    state == AppLifecycleState.resumed ? _video?.play() : _video?.pause();
  }

  void _volume() => _video?.setVolume(previewSound.value ? 1 : 0);

  void _wait(Duration time, [int tries = 0]) {
    if (!autoplayPreviews) return;
    final round = _round;
    _timer = Timer(time, () => _ask(round, tries));
  }

  Future<void> _ask(int round, int tries) async {
    VideoPlayerController? video;
    try {
      final answer =
          await widget.api.get('/api/items/${widget.itemId}/preview') as Json;
      if (!mounted || round != _round) return;
      final url = answer['url'] as String?;
      if (url == null) {
        // The server is still preparing it.
        if (answer['status'] == 'preparing' && tries < 40) {
          _wait(const Duration(seconds: 3), tries + 1);
        }
        return;
      }
      video = VideoPlayerController.networkUrl(
        widget.api.url(url),
        httpHeaders: widget.api.headers,
        // A silent preview must not stop someone's music.
        videoPlayerOptions: VideoPlayerOptions(mixWithOthers: true),
      );
      await video.initialize();
      if (!mounted || round != _round) {
        await video.dispose();
        return;
      }
      _video = video..addListener(_watch);
      _volume();
      await video.play();
      if (mounted) setState(() {});
    } catch (_) {
      // A preview is a decoration; the picture stays when it cannot play.
      await video?.dispose();
    }
  }

  void _watch() {
    final value = _video?.value;
    if (value == null || !mounted) return;
    if (!_shown && value.isPlaying && value.position > Duration.zero) {
      setState(() => _shown = true);
      widget.onPlaying?.call(true);
    }
    if (value.duration > Duration.zero && value.position >= value.duration) {
      _over = true;
      _release();
      setState(() {});
      widget.onEnded?.call();
    }
  }

  void _release() {
    _round++;
    _timer?.cancel();
    final video = _video;
    _video = null;
    video?.removeListener(_watch);
    video?.dispose();
    if (_shown) {
      _shown = false;
      // The parent may be building right now.
      final tell = widget.onPlaying;
      WidgetsBinding.instance.addPostFrameCallback((_) => tell?.call(false));
    }
  }

  @override
  void dispose() {
    _release();
    previewSound.removeListener(_volume);
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final video = _video;
    if (video == null) return const SizedBox.shrink();
    return IgnorePointer(
      child: AnimatedOpacity(
        opacity: _shown ? 1 : 0,
        duration: const Duration(milliseconds: 700),
        child: ColoredBox(
          color: ink,
          child: FittedBox(
            fit: BoxFit.cover,
            alignment: widget.alignment,
            clipBehavior: Clip.hardEdge,
            child: SizedBox(
              width: video.value.size.width,
              height: video.value.size.height,
              child: VideoPlayer(video),
            ),
          ),
        ),
      ),
    );
  }
}

/// Counts itself among the covers for as long as it is on screen.
class PreviewCover extends StatefulWidget {
  const PreviewCover({super.key, required this.child});
  final Widget child;

  @override
  State<PreviewCover> createState() => _PreviewCoverState();
}

class _PreviewCoverState extends State<PreviewCover> {
  // Changed after the frame, because listeners rebuild.
  static void _count(int change) => WidgetsBinding.instance
      .addPostFrameCallback((_) => previewCovers.value += change);

  @override
  void initState() {
    super.initState();
    _count(1);
  }

  @override
  void dispose() {
    _count(-1);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => widget.child;
}
