import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';

/// Phones are browsed upright; tablets and TVs keep whichever way they are held.
/// The player turns to landscape and comes back to this afterwards.
///
/// Answers false while the size of the screen is still unknown, as it can be
/// right after the app starts.
bool browsingOrientation() {
  final view = WidgetsBinding.instance.platformDispatcher.views.first;
  if (view.physicalSize.isEmpty) return false;
  // Phones are narrower than this; a TV is 540 and a small tablet 600.
  final phone = view.physicalSize.shortestSide / view.devicePixelRatio < 500;
  SystemChrome.setPreferredOrientations(
    phone ? [DeviceOrientation.portraitUp] : DeviceOrientation.values,
  );
  return true;
}

/// A television: wide, and between a phone and a tablet in size. It is watched from
/// across the room, so its text is shown larger.
bool isTelevision(Size size, TargetPlatform platform) =>
    platform == TargetPlatform.android &&
    size.width > size.height &&
    size.shortestSide >= 500 &&
    size.shortestSide < 600;

final _remoteKeys = {
  LogicalKeyboardKey.arrowUp,
  LogicalKeyboardKey.arrowDown,
  LogicalKeyboardKey.arrowLeft,
  LogicalKeyboardKey.arrowRight,
  LogicalKeyboardKey.select,
};

/// Shows which control is selected as soon as arrows are used. Some TV remotes,
/// such as those in a phone app, are otherwise mistaken for an on-screen keyboard.
bool showSelectionForRemotes(KeyEvent event) {
  if (event is KeyDownEvent && _remoteKeys.contains(event.logicalKey)) {
    FocusManager.instance.highlightStrategy =
        FocusHighlightStrategy.alwaysTraditional;
  }
  return false;
}
