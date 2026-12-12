import 'dart:math' as math;

import 'package:flutter_hooks/flutter_hooks.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tshop/src/theme/tshop_tokens.dart';

/// A raised control with a fixed hit box and a single breath of orange light.
class TshopLift extends HookWidget {
  /// Lifts [child] when focused, and compresses it on press.
  const TshopLift({
    required this.focused,
    required this.radius,
    required this.shadow,
    required this.child,
    super.key,
    this.onTap,
    this.scale = 1.04,
    this.lift = 0,
    this.glossy = false,
    this.overlay = const [],
  });

  /// Whether this control owns the controller cursor.
  final bool focused;

  /// Shape of the focus ring and reflected light.
  final BorderRadius radius;

  /// Resting shadow.
  final List<BoxShadow> shadow;

  /// Content, including any status badges.
  final Widget child;

  /// Touch action, independent of the controller's confirm binding.
  final VoidCallback? onTap;

  /// Magnification at rest while selected.
  final double scale;

  /// Upward travel in logical pixels.
  final double lift;

  /// Reflect light across glass surfaces, but not text controls.
  final bool glossy;

  /// Positioned badges or bars drawn above the surface glint.
  final List<Widget> overlay;

  @override
  Widget build(BuildContext context) {
    final animate = !MediaQuery.disableAnimationsOf(context);
    final pressed = useState(false);
    final down = pressed.value && onTap != null;
    final arrival = useAnimationController(duration: const Duration(milliseconds: 540));
    useEffect(() {
      if (focused && animate) {
        arrival.forward(from: 0);
      } else {
        arrival.reset();
      }
      return null;
    }, [focused, animate]);

    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: onTap,
      onTapDown: onTap == null ? null : (_) => pressed.value = true,
      onTapUp: onTap == null ? null : (_) => pressed.value = false,
      onTapCancel: onTap == null ? null : () => pressed.value = false,
      child: TweenAnimationBuilder<double>(
        // -1 pressed, 0 at rest, 1 raised. Travel stops at the surface.
        tween: Tween(end: down && animate ? -1 : (focused ? 1 : 0)),
        duration: !animate ? Duration.zero : Duration(milliseconds: down ? 65 : (focused ? 165 : 110)),
        curve: focused && !down ? Curves.easeOutBack : Curves.easeOutCubic,
        builder: (context, level, child) {
          final dip = math.min(0.035, (scale - 1) * 0.75);
          return Transform.translate(
            offset: Offset(0, -lift * math.max(0, level)),
            child: Transform.scale(scale: 1 + level * (level < 0 ? dip : scale - 1), child: child),
          );
        },
        child: AnimatedBuilder(
          animation: arrival,
          builder: (context, child) {
            final breath = math.sin(math.pi * arrival.value);
            final surface = CustomPaint(
              foregroundPainter: glossy && focused && animate ? _Glint(arrival.value, radius) : null,
              child: child,
            );
            return DecoratedBox(
              decoration: BoxDecoration(
                borderRadius: radius,
                boxShadow: focused ? context.tshop.focusRing(breath: breath) : shadow,
              ),
              child: overlay.isEmpty
                  ? surface
                  : Stack(
                      clipBehavior: Clip.none,
                      children: [surface, ...overlay],
                    ),
            );
          },
          child: child,
        ),
      ),
    );
  }
}

class _Glint extends CustomPainter {
  const _Glint(this.time, this.radius);

  final double time;
  final BorderRadius radius;

  @override
  void paint(Canvas canvas, Size size) {
    // Let a held D-pad pass over tiles without firing a flash on each one.
    if (time <= 0.25 || time >= 1) return;
    final t = (time - 0.25) / 0.75;
    final bounds = Offset.zero & size;
    final band = size.height * 0.5;
    final x = (size.width + 2 * band) * t - band;
    final shine = Paint()
      ..shader = const LinearGradient(
        begin: Alignment(-1, -0.35),
        end: Alignment(1, 0.35),
        colors: [Color(0x00FFFFFF), Color(0x40FFFFFF), Color(0x08FFFFFF), Color(0x20FFFFFF), Color(0x00FFFFFF)],
        stops: [0, 0.46, 0.48, 0.58, 1],
      ).createShader(Rect.fromCenter(center: Offset(x, size.height / 2), width: band, height: band));
    canvas.drawRRect(radius.toRRect(bounds), shine);
  }

  @override
  bool shouldRepaint(_Glint oldDelegate) => oldDelegate.time != time || oldDelegate.radius != radius;
}
