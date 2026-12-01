/// Icons drawn for Cincinnemi on a 24 by 24 grid, with one line weight.
library;

import 'dart:math';

import 'package:flutter/material.dart';

import 'theme.dart';

enum Glyph {
  home,
  search,
  list,
  plus,
  check,
  info,
  play,
  pause,
  back,
  close,
  rewind,
  forward,
  subtitles,
  audio,
  speed,
  next,
  seen,
  unseen,
  lock,
  server,
  people,
  door,
  restart,
  retry,
  down,
  muted,
  like,
  quality,
}

class CIcon extends StatelessWidget {
  const CIcon(this.glyph, {super.key, this.size = 24, this.color});
  final Glyph glyph;
  final double size;
  final Color? color;

  @override
  Widget build(BuildContext context) => CustomPaint(
    size: Size.square(size),
    painter: _GlyphPainter(
      glyph,
      color ?? IconTheme.of(context).color ?? cream,
    ),
  );
}

class _GlyphPainter extends CustomPainter {
  _GlyphPainter(this.glyph, this.color);
  final Glyph glyph;
  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    canvas.scale(size.width / 24);
    final stroke = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.8
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;
    final fill = Paint()..color = color;

    void shape(List<double> points, {bool closed = false, Paint? paint}) {
      final path = Path()..moveTo(points[0], points[1]);
      for (var i = 2; i < points.length; i += 2) {
        path.lineTo(points[i], points[i + 1]);
      }
      if (closed) path.close();
      canvas.drawPath(path, paint ?? stroke);
    }

    void rect(double l, double t, double w, double h, [double r = 1.5]) =>
        canvas.drawRRect(
          RRect.fromRectAndRadius(
            Rect.fromLTWH(l, t, w, h),
            Radius.circular(r),
          ),
          stroke,
        );
    void circle(double x, double y, double r, [Paint? paint]) =>
        canvas.drawCircle(Offset(x, y), r, paint ?? stroke);

    /// Most of a circle with an arrow head, clockwise or not, around the number of seconds.
    void skip({required bool ahead, bool label = true}) {
      canvas.save();
      if (!ahead) {
        canvas.translate(24, 0);
        canvas.scale(-1, 1);
      }
      canvas.drawArc(
        const Rect.fromLTWH(3, 3.5, 18, 18),
        -pi / 2 + 0.55,
        2 * pi - 1.1,
        false,
        stroke,
      );
      shape([12.5, 1.2, 16.6, 4.9, 11.8, 6.4], closed: true, paint: fill);
      canvas.restore();
      if (label) {
        final text = TextPainter(
          text: TextSpan(
            text: '10',
            style: marquee(9.5, color: color, spacing: 0),
          ),
          textDirection: TextDirection.ltr,
        )..layout();
        text.paint(canvas, Offset(12 - text.width / 2, 12.8 - text.height / 2));
      }
    }

    switch (glyph) {
      case Glyph.home: // a cinema front with a curtain
        shape([
          3.5,
          20.5,
          3.5,
          9.5,
          12,
          3.5,
          20.5,
          9.5,
          20.5,
          20.5,
        ], closed: true);
        shape([8, 20.5, 8, 13.5, 12, 16.5, 16, 13.5, 16, 20.5]);
      case Glyph.search: // a lens with a glint
        circle(10.5, 10.5, 6.8);
        shape([15.6, 15.6, 21, 21]);
        canvas.drawArc(
          const Rect.fromLTWH(7, 7, 7, 7),
          pi,
          pi / 2,
          false,
          stroke,
        );
      case Glyph.list:
        shape([6, 3.5, 18, 3.5, 18, 21, 12, 16.8, 6, 21], closed: true);
        shape([9.5, 9, 14.5, 9]);
      case Glyph.plus:
        shape([12, 5, 12, 19]);
        shape([5, 12, 19, 12]);
      case Glyph.check:
        shape([4.5, 12.5, 9.8, 17.8, 19.8, 6.8]);
      case Glyph.info:
        circle(12, 12, 9);
        shape([12, 11, 12, 17]);
        circle(12, 7.4, 1.2, fill);
      case Glyph.play:
        final path = Path()
          ..moveTo(7, 4.8)
          ..quadraticBezierTo(7, 3.2, 8.5, 4)
          ..lineTo(19.5, 10.7)
          ..quadraticBezierTo(21, 12, 19.5, 13.3)
          ..lineTo(8.5, 20)
          ..quadraticBezierTo(7, 20.8, 7, 19.2)
          ..close();
        canvas.drawPath(path, fill);
      case Glyph.pause:
        for (final x in [6.5, 14.0]) {
          canvas.drawRRect(
            RRect.fromRectAndRadius(
              Rect.fromLTWH(x, 4, 3.6, 16),
              const Radius.circular(1),
            ),
            fill,
          );
        }
      case Glyph.back:
        shape([11, 5, 4, 12, 11, 19]);
        shape([4.5, 12, 20, 12]);
      case Glyph.close:
        shape([6, 6, 18, 18]);
        shape([18, 6, 6, 18]);
      case Glyph.rewind:
        skip(ahead: false);
      case Glyph.forward:
        skip(ahead: true);
      case Glyph.restart:
        skip(ahead: false, label: false);
      case Glyph.retry:
        skip(ahead: true, label: false);
      case Glyph.subtitles:
        rect(3, 5, 18, 14, 2);
        shape([6.5, 12, 10, 12]);
        shape([13, 12, 17.5, 12]);
        shape([6.5, 15.4, 14, 15.4]);
      case Glyph.muted:
        shape([
          3.5,
          9.5,
          7,
          9.5,
          12,
          5,
          12,
          19,
          7,
          14.5,
          3.5,
          14.5,
        ], closed: true);
        shape([15.5, 9.5, 20.5, 14.5]);
        shape([20.5, 9.5, 15.5, 14.5]);
      case Glyph.quality:
        shape([4, 7, 20, 7]);
        shape([4, 12, 20, 12]);
        shape([4, 17, 20, 17]);
        circle(9, 7, 2, fill);
        circle(15, 12, 2, fill);
        circle(8, 17, 2, fill);
      case Glyph.like:
        shape([3.5, 10.5, 7.5, 10.5, 7.5, 20, 3.5, 20], closed: true);
        shape([
          7.5,
          10.5,
          11.5,
          3.5,
          13.5,
          4.5,
          13,
          9.5,
          20,
          9.5,
          20.5,
          11.5,
          18,
          20,
          7.5,
          20,
        ]);
      case Glyph.audio:
        shape([
          3.5,
          9.5,
          7,
          9.5,
          12,
          5,
          12,
          19,
          7,
          14.5,
          3.5,
          14.5,
        ], closed: true);
        canvas.drawArc(
          const Rect.fromLTWH(10, 7.5, 9, 9),
          -0.85,
          1.7,
          false,
          stroke,
        );
        canvas.drawArc(
          const Rect.fromLTWH(8.5, 4.5, 14, 15),
          -0.85,
          1.7,
          false,
          stroke,
        );
      case Glyph.speed:
        canvas.drawArc(
          const Rect.fromLTWH(3, 5, 18, 18),
          pi * 0.92,
          pi * 1.16,
          false,
          stroke,
        );
        shape([12, 14, 16.5, 9]);
        circle(12, 14, 1.6, fill);
        shape([5, 19, 19, 19]);
      case Glyph.next:
        shape([5, 5, 15, 12, 5, 19], closed: true, paint: fill);
        shape([18.5, 5, 18.5, 19]);
      case Glyph.seen:
      case Glyph.unseen: // a ticket stub, punched once the film has been seen
        final stub = Path()
          ..moveTo(3, 6)
          ..lineTo(21, 6)
          ..lineTo(21, 9.5)
          ..arcToPoint(
            const Offset(21, 14.5),
            radius: const Radius.circular(2.5),
            clockwise: false,
          )
          ..lineTo(21, 18)
          ..lineTo(3, 18)
          ..lineTo(3, 14.5)
          ..arcToPoint(
            const Offset(3, 9.5),
            radius: const Radius.circular(2.5),
            clockwise: false,
          )
          ..close();
        canvas.drawPath(stub, stroke);
        if (glyph == Glyph.seen) shape([8.5, 12.2, 11, 14.7, 15.8, 9.6]);
      case Glyph.lock:
        rect(5, 10.5, 14, 10, 2);
        canvas.drawArc(const Rect.fromLTWH(8, 4, 8, 9), pi, pi, false, stroke);
        circle(12, 15.5, 1.4, fill);
      case Glyph.server:
        rect(4, 4, 16, 7);
        rect(4, 13, 16, 7);
        circle(8, 7.5, 1.1, fill);
        circle(8, 16.5, 1.1, fill);
      case Glyph.people:
        circle(9, 8.5, 3.5);
        canvas.drawArc(
          const Rect.fromLTWH(3, 14, 12, 12),
          pi,
          pi,
          false,
          stroke,
        );
        circle(17, 10, 2.6);
        canvas.drawArc(
          const Rect.fromLTWH(13.5, 15, 8, 9),
          pi * 1.25,
          pi * 0.75,
          false,
          stroke,
        );
      case Glyph.door:
        shape([13, 4, 5, 4, 5, 20, 13, 20]);
        shape([10, 12, 20, 12]);
        shape([16.5, 8.5, 20, 12, 16.5, 15.5]);
      case Glyph.down:
        shape([6, 9.5, 12, 15.5, 18, 9.5]);
    }
  }

  @override
  bool shouldRepaint(_GlyphPainter old) =>
      old.glyph != glyph || old.color != color;
}
