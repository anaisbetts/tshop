import 'package:material_ui/material_ui.dart';
import 'package:tshop/src/theme/tshop_tokens.dart';

/// Eases between download reports without animating from zero on mount.
class TshopProgressFill extends StatelessWidget {
  /// Fills a bounded track from the left.
  const TshopProgressFill({required this.value, super.key, this.done = false});

  /// Fraction of bytes received.
  final double value;

  /// Whether this download is ready to confirm.
  final bool done;

  @override
  Widget build(BuildContext context) => TweenAnimationBuilder<double>(
    tween: Tween(end: value.clamp(0, 1)),
    duration: MediaQuery.disableAnimationsOf(context) || value <= 0 ? Duration.zero : const Duration(milliseconds: 150),
    curve: Curves.easeOutCubic,
    builder: (context, amount, child) => FractionallySizedBox(
      alignment: Alignment.centerLeft,
      widthFactor: amount,
      child: child,
    ),
    child: DecoratedBox(
      decoration: BoxDecoration(
        color: done ? TshopBrand.good : null,
        gradient: done ? null : const LinearGradient(colors: [TshopBrand.accent, TshopBrand.accentBright]),
      ),
    ),
  );
}
