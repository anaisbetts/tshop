import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';
import 'package:tshop/src/theme/tshop_tokens.dart';

/// Cool pinstriped wallpaper behind every screen, optionally washed with a soft
/// ambient glow tinted by the currently focused app's tile backdrop.
class TshopWallpaper extends StatelessWidget {
  /// Paints the wallpaper behind [child].
  const TshopWallpaper({
    required this.child,
    super.key,
    this.ambientTint,
    this.ambientOrigin = const Alignment(-0.2, -0.35),
  });

  /// Screen content.
  final Widget child;

  /// Optional accent tint from the focused tile's backdrop colors.
  final Color? ambientTint;

  /// Focal point for the soft ambient glow.
  final Alignment ambientOrigin;

  @override
  Widget build(BuildContext context) {
    final tokens = context.tshop;
    final reduced = MediaQuery.disableAnimationsOf(context);
    final alpha = tokens.brightness == Brightness.dark ? 0.22 : 0.15;
    final targetTint = ambientTint?.withValues(alpha: alpha) ?? Colors.transparent;
    return DecoratedBox(
      decoration: BoxDecoration(gradient: tokens.wallpaper),
      child: TweenAnimationBuilder<Color?>(
        tween: ColorTween(end: targetTint),
        duration: reduced ? Duration.zero : const Duration(milliseconds: 420),
        curve: Curves.easeOutCubic,
        builder: (context, tint, inner) => CustomPaint(
          painter: _WallpaperPainter(
            stripe: tokens.wallStripe,
            tint: tint ?? Colors.transparent,
            origin: ambientOrigin,
          ),
          child: inner,
        ),
        child: child,
      ),
    );
  }
}

/// Soft ambient wash + 2 dp stripes every 9 dp at 135°, like CSS `repeating-linear-gradient`.
class _WallpaperPainter extends CustomPainter {
  _WallpaperPainter({
    required this.stripe,
    required this.tint,
    required this.origin,
  });

  final Color stripe;
  final Color tint;
  final Alignment origin;

  @override
  void paint(Canvas canvas, Size size) {
    if (tint.a > 0.002) {
      final bounds = Offset.zero & size;
      final wash = Paint()
        ..shader = RadialGradient(
          center: origin,
          radius: 1.15,
          colors: [
            tint,
            tint.withValues(alpha: tint.a * 0.35),
            tint.withValues(alpha: 0),
          ],
          stops: const [0, 0.55, 1],
        ).createShader(bounds);
      canvas.drawRect(bounds, wash);
    }

    final paint = Paint()
      ..color = stripe
      ..strokeWidth = 2;
    const step = 9 * math.sqrt2;
    for (var c = 0.0; c < size.width + size.height; c += step) {
      canvas.drawLine(Offset(c, 0), Offset(0, c), paint);
    }
  }

  @override
  bool shouldRepaint(_WallpaperPainter oldDelegate) =>
      oldDelegate.stripe != stripe || oldDelegate.tint != tint || oldDelegate.origin != origin;
}
