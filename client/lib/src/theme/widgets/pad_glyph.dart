import 'package:material_ui/material_ui.dart';
import 'package:tshop/src/platform/app_services.dart';
import 'package:tshop/src/theme/tshop_tokens.dart';

/// A physical control on the handheld.
///
/// Face-button names are semantic Android slots (`a` is confirm, `b` is back,
/// `x` is secondary, `y` is search/retry). [PadGlyph] remaps the printed
/// letter to the active [PadFaceGlyphMode].
enum PadButton {
  /// Confirm / OK (`KEYCODE_BUTTON_A`).
  a('A'),

  /// Back / cancel (`KEYCODE_BUTTON_B`).
  b('B'),

  /// Secondary contextual action (`KEYCODE_BUTTON_X`).
  x('X'),

  /// Search / retry (`KEYCODE_BUTTON_Y`).
  y('Y'),

  /// Left shoulder.
  l('L'),

  /// Right shoulder.
  r('R'),

  /// Start / plus.
  plus('+'),

  /// Directional pad.
  dpad('');

  const PadButton(this.label);

  /// Semantic Android letter for this slot. Prefer [visualPadButton] for HUD
  /// text.
  final String label;
}

/// Provides the active [PadFaceGlyphMode] to [PadGlyph]s below.
class PadLayoutScope extends InheritedWidget {
  /// Creates a layout scope. Defaults to [PadFaceGlyphMode.direct] when absent.
  const PadLayoutScope({
    required this.layout,
    required super.child,
    super.key,
  });

  /// Active face-button glyph mode.
  final PadFaceGlyphMode layout;

  /// Face-button glyph mode from the nearest scope, or
  /// [PadFaceGlyphMode.direct] when absent.
  static PadFaceGlyphMode of(BuildContext context) {
    return context.dependOnInheritedWidgetOfExactType<PadLayoutScope>()?.layout ?? PadFaceGlyphMode.direct;
  }

  @override
  bool updateShouldNotify(PadLayoutScope oldWidget) => layout != oldWidget.layout;
}

/// Coloured controller glyph used in legends, buttons and the top bar.
class PadGlyph extends StatelessWidget {
  /// Creates a glyph. [fill] and [ink] override the default face colours.
  const PadGlyph(
    this.button, {
    super.key,
    this.size = 18,
    this.fill,
    this.ink,
    this.layout,
  });

  /// Which control to draw (semantic Android slot).
  final PadButton button;

  /// Glyph height in dp.
  final double size;

  /// Background override (e.g. white inside a primary button).
  final Color? fill;

  /// Letter colour override.
  final Color? ink;

  /// Glyph mode override. When null, uses [PadLayoutScope]
  /// ([PadFaceGlyphMode.direct] by default).
  final PadFaceGlyphMode? layout;

  @override
  Widget build(BuildContext context) {
    final tokens = context.tshop;
    if (button == PadButton.dpad) {
      return CustomPaint(
        size: Size.square(size),
        painter: _DpadPainter(fill ?? tokens.padNeutral),
      );
    }
    final visual = visualPadButton(
      button,
      layout ?? PadLayoutScope.of(context),
    );
    final (background, foreground) = _colours(visual, tokens);
    final isFace = switch (visual) {
      PadButton.a || PadButton.b || PadButton.x || PadButton.y => true,
      PadButton.l || PadButton.r || PadButton.plus || PadButton.dpad => false,
    };
    return Container(
      height: size,
      constraints: BoxConstraints(minWidth: size),
      width: isFace ? size : null,
      padding: isFace ? null : EdgeInsets.symmetric(horizontal: size * 0.28),
      decoration: BoxDecoration(
        color: fill ?? background,
        borderRadius: BorderRadius.circular(TshopMetrics.pillRadius),
      ),
      child: Center(
        widthFactor: 1,
        child: Text(
          visual.label,
          style: TextStyle(
            color: ink ?? foreground,
            fontSize: size * 0.56,
            fontWeight: FontWeight.w800,
            height: 1,
          ),
        ),
      ),
    );
  }
}

/// Maps a semantic [PadButton] to the letter physically printed on the active
/// controller.
///
/// - [PadFaceGlyphMode.direct]: `A` confirms, `B` cancels, `X` secondary, `Y`
///   search (AYN Thor in Odin/Nintendo style, standard Xbox/Android pads).
/// - [PadFaceGlyphMode.swapped]: `B` confirms, `A` cancels, `Y` secondary, `X`
///   search (AYN Thor in Xbox style, external Nintendo Switch controllers).
PadButton visualPadButton(PadButton button, PadFaceGlyphMode layout) {
  switch (layout) {
    case PadFaceGlyphMode.direct:
      return button;
    case PadFaceGlyphMode.swapped:
      return switch (button) {
        PadButton.a => PadButton.b,
        PadButton.b => PadButton.a,
        PadButton.x => PadButton.y,
        PadButton.y => PadButton.x,
        PadButton.l || PadButton.r || PadButton.plus || PadButton.dpad => button,
      };
  }
}

(Color, Color) _colours(PadButton button, TshopTokens tokens) {
  switch (button) {
    case PadButton.a:
      return (TshopBrand.padA, Colors.white);
    case PadButton.b:
      return (TshopBrand.padB, Colors.white);
    case PadButton.x:
      return (TshopBrand.padX, TshopBrand.padXInk);
    case PadButton.y:
      return (TshopBrand.padY, Colors.white);
    case PadButton.l:
    case PadButton.r:
    case PadButton.plus:
    case PadButton.dpad:
      return (tokens.padNeutral, Colors.white);
  }
}

class _DpadPainter extends CustomPainter {
  _DpadPainter(this.fill);

  final Color fill;

  @override
  void paint(Canvas canvas, Size size) {
    final u = size.width / 18;
    final cross = Path()
      ..moveTo(6.5 * u, 1.5 * u)
      ..lineTo(11.5 * u, 1.5 * u)
      ..lineTo(11.5 * u, 6.5 * u)
      ..lineTo(16.5 * u, 6.5 * u)
      ..lineTo(16.5 * u, 11.5 * u)
      ..lineTo(11.5 * u, 11.5 * u)
      ..lineTo(11.5 * u, 16.5 * u)
      ..lineTo(6.5 * u, 16.5 * u)
      ..lineTo(6.5 * u, 11.5 * u)
      ..lineTo(1.5 * u, 11.5 * u)
      ..lineTo(1.5 * u, 6.5 * u)
      ..lineTo(6.5 * u, 6.5 * u)
      ..close();
    canvas
      ..drawPath(cross, Paint()..color = fill)
      ..drawPath(
        cross,
        Paint()
          ..color = fill
          ..style = PaintingStyle.stroke
          ..strokeWidth = u
          ..strokeJoin = StrokeJoin.round,
      )
      ..drawCircle(
        Offset(9 * u, 9 * u),
        1.6 * u,
        Paint()..color = Colors.white.withValues(alpha: 0.7),
      );
  }

  @override
  bool shouldRepaint(_DpadPainter oldDelegate) => oldDelegate.fill != fill;
}
