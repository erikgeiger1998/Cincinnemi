/// "Marquee": the look of a neighbourhood cinema's signboard.
library;

import 'package:flutter/material.dart';

const ink = Color(0xFF121014);
const panel = Color(0xFF201C24);
const line = Color(0xFF35303B);
const cream = Color(0xFFF6EFE3);
const sand = Color(0xFFCFC4B4);
const dim = Color(0xFF8D8494);
const amber = Color(0xFFFFB13D);
const onAmber = Color(0xFF1B1206);
const alarm = Color(0xFFFF8B7A);

/// Corners are barely rounded, like printed card.
const corner = 6.0;

/// Tall signboard lettering for titles, headings and buttons.
TextStyle marquee(
  double size, {
  double weight = 800,
  Color color = cream,
  double spacing = 0.5,
  double height = 1,
}) => TextStyle(
  fontFamily: 'Marquee',
  fontSize: size,
  fontWeight: weight >= 800 ? FontWeight.w800 : FontWeight.w700,
  fontVariations: [FontVariation('wght', weight)],
  letterSpacing: spacing,
  height: height,
  color: color,
);

TextStyle body(
  double size, {
  double weight = 400,
  Color color = cream,
  double height = 1.45,
}) => TextStyle(
  fontFamily: 'Figtree',
  fontSize: size,
  fontWeight: weight >= 600 ? FontWeight.w600 : FontWeight.w400,
  fontVariations: [FontVariation('wght', weight)],
  color: color,
  height: height,
);

ThemeData appTheme() {
  const scheme = ColorScheme.dark(
    primary: amber,
    onPrimary: onAmber,
    secondary: amber,
    onSecondary: onAmber,
    surface: ink,
    onSurface: cream,
    error: alarm,
  );
  OutlineInputBorder border(Color color, [double width = 1]) =>
      OutlineInputBorder(
        borderRadius: BorderRadius.circular(corner),
        borderSide: BorderSide(color: color, width: width),
      );
  return ThemeData(
    useMaterial3: true,
    colorScheme: scheme,
    fontFamily: 'Figtree',
    scaffoldBackgroundColor: ink,
    splashFactory: NoSplash.splashFactory,
    highlightColor: Colors.transparent,
    textSelectionTheme: const TextSelectionThemeData(
      cursorColor: amber,
      selectionHandleColor: amber,
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: panel,
      hintStyle: body(16, color: dim),
      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
      border: border(line),
      enabledBorder: border(line),
      focusedBorder: border(amber, 2),
    ),
    snackBarTheme: SnackBarThemeData(
      backgroundColor: panel,
      contentTextStyle: body(14),
      behavior: SnackBarBehavior.floating,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(corner),
        side: const BorderSide(color: amber),
      ),
    ),
  );
}
