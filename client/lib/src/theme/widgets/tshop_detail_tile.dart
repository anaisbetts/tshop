import 'package:flutter_hooks/flutter_hooks.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tshop/src/theme/tshop_tokens.dart';
import 'package:tshop/src/theme/widgets/focus_breath.dart';
import 'package:tshop/src/theme/widgets/tshop_chip.dart';
import 'package:tshop/src/theme/widgets/tshop_tile.dart';

const double _detailIconSize = 48;
const double _detailIconRadius = 12;
const double _detailMarkSize = 18;
const double _detailMarkGlyphSize = 10;
const double _detailFrameTopPadding = 9;
const double _detailFrameBottomPadding = 12;
const double _detailFrameHorizontalPadding = 12;
const double _detailFrameHeaderHeight = 22;
const double _detailFrameHeaderSpacing = 12;
const double _detailGridHorizontalGap = 8;
const double _detailGridVerticalGap = 7;

const _detailIconShadow = <BoxShadow>[
  BoxShadow(color: Color(0x29141C30), offset: Offset(0, 3), blurRadius: 8),
];

/// Right-aligned status badge rendered in the title row of a [TshopDetailTile].
///
/// When [tone] is `null`, the label renders as quiet tabular metadata (for
/// example download size on available apps). Otherwise it renders as a compact
/// pill matching [TshopChipTone].
@immutable
final class TshopDetailBadge {
  /// Creates a compact status badge for [TshopDetailTile].
  const TshopDetailBadge(this.label, {this.tone});

  /// Short status or metadata text (for example `"Installed"` or `"24.5 MB"`).
  final String label;

  /// Chip tone, or `null` for muted metadata text.
  final TshopChipTone? tone;

  @override
  bool operator ==(Object other) {
    return identical(this, other) || (other is TshopDetailBadge && other.label == label && other.tone == tone);
  }

  @override
  int get hashCode => Object.hash(label, tone);
}

enum _DetailMarkKind { installed, foreign, update, failed }

/// Explorer-style detail tile: glossy square icon on the left, title + status
/// badge and two-line description stacked on the right.
class TshopDetailTile extends HookWidget {
  /// Creates a [TshopDetailTile].
  const TshopDetailTile({
    required this.icon,
    required this.backdrop,
    required this.title,
    required this.description,
    super.key,
    this.iconScale = 1,
    this.status = TileStatus.available,
    this.context = TileContext.browse,
    this.progress = 0,
    this.needsHardware = false,
    this.focused = false,
    this.badge,
    this.semanticLabel,
    this.onTap,
  });

  /// Fixed height of a detail tile in dp.
  static const double height = 64;

  /// App icon art.
  final ImageProvider icon;

  /// Square backdrop gradient behind the icon.
  final Gradient backdrop;

  /// App display name shown on a single ellipsized line.
  final String title;

  /// Two-line summary or failure message.
  final String description;

  /// >1 crops an icon's own rounded corners.
  final double iconScale;

  /// Install state for icon corner mark / progress bar.
  final TileStatus status;

  /// Browse or Library context.
  final TileContext context;

  /// 0–1 progress used while [TileStatus.downloading].
  final double progress;

  /// Whether the device is missing a capability required by this app.
  final bool needsHardware;

  /// Whether the d-pad cursor is on this tile.
  final bool focused;

  /// Optional right-aligned status pill or muted size metadata.
  final TshopDetailBadge? badge;

  /// Accessible label; defaults to [title].
  final String? semanticLabel;

  /// Called on tap / A.
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.tshop;
    final text = Theme.of(context).textTheme;
    final breath = useFocusBreath(focused: focused);
    final dim = needsHardware || (this.context == TileContext.library && status == TileStatus.otherSource);
    final busy = status == TileStatus.downloading || status == TileStatus.confirm;
    final tileRadius = BorderRadius.circular(TshopMetrics.cardRadius);

    return Semantics(
      button: true,
      selected: focused,
      label: semanticLabel ?? title,
      child: MouseRegion(
        cursor: onTap == null ? SystemMouseCursors.basic : SystemMouseCursors.click,
        child: GestureDetector(
          onTap: onTap,
          child: AnimatedSlide(
            offset: Offset(0, focused ? -1 / height : 0),
            duration: const Duration(milliseconds: 120),
            curve: focusLiftCurve,
            child: AnimatedScale(
              scale: focused ? 1.015 : 1,
              duration: const Duration(milliseconds: 120),
              curve: focusLiftCurve,
              child: AnimatedBuilder(
                animation: breath,
                builder: (context, child) => Container(
                  height: height,
                  padding: const EdgeInsets.fromLTRB(8, 7, 11, 7),
                  decoration: BoxDecoration(
                    color: focused ? tokens.card : tokens.detailTile,
                    borderRadius: tileRadius,
                    boxShadow: focused ? tokens.focusRing(breath: breath.value) : tokens.detailTileShadow,
                  ),
                  child: child,
                ),
                child: Row(
                  spacing: 10,
                  children: [
                    _DetailTileIcon(
                      icon: icon,
                      backdrop: backdrop,
                      iconScale: iconScale,
                      status: status,
                      tileContext: this.context,
                      progress: progress,
                      dim: dim,
                      busy: busy,
                    ),
                    Expanded(
                      child: Column(
                        mainAxisAlignment: MainAxisAlignment.center,
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        spacing: 2,
                        children: [
                          Row(
                            spacing: 6,
                            children: [
                              Expanded(
                                child: Text(
                                  title,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: text.titleSmall?.copyWith(
                                    fontSize: 13.5,
                                    fontWeight: FontWeight.w800,
                                    height: 1.2,
                                    letterSpacing: -0.14,
                                    color: dim ? tokens.ink2 : tokens.ink,
                                  ),
                                ),
                              ),
                              if (badge != null) _DetailBadgeView(badge: badge!),
                            ],
                          ),
                          Text(
                            description,
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: text.bodySmall?.copyWith(
                              fontSize: 11.5,
                              fontWeight: FontWeight.w500,
                              height: 1.28,
                              color: dim ? tokens.ink3 : tokens.ink2,
                            ),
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
      ),
    );
  }
}

/// Frosted vertical category frame containing a row-major grid of
/// [TshopDetailTile] widgets.
class TshopDetailFrame extends StatelessWidget {
  /// Creates a vertical category frame for Browse Details view.
  const TshopDetailFrame({
    required this.label,
    required this.tiles,
    super.key,
    this.count,
    this.columns = 2,
  }) : assert(columns > 0, 'TshopDetailFrame.columns must be greater than zero.');

  /// Category heading.
  final String label;

  /// Detail tiles rendered in row-major order.
  final List<Widget> tiles;

  /// Count displayed next to [label]; defaults to `tiles.length`.
  final int? count;

  /// Number of columns (2 on landscape, 1 on compact/square).
  final int columns;

  @override
  Widget build(BuildContext context) {
    final tokens = context.tshop;
    final text = Theme.of(context).textTheme;
    final safeCols = columns < 1 ? 1 : columns;

    final rows = <Widget>[
      for (var start = 0; start < tiles.length; start += safeCols)
        Row(
          spacing: _detailGridHorizontalGap,
          children: [
            for (var col = 0; col < safeCols; col++)
              Expanded(
                child: start + col < tiles.length ? tiles[start + col] : const SizedBox.shrink(),
              ),
          ],
        ),
    ];

    return Container(
      padding: const EdgeInsets.fromLTRB(
        _detailFrameHorizontalPadding,
        _detailFrameTopPadding,
        _detailFrameHorizontalPadding,
        _detailFrameBottomPadding,
      ),
      decoration: BoxDecoration(
        color: tokens.shelf,
        borderRadius: BorderRadius.circular(TshopMetrics.shelfRadius),
        boxShadow: tokens.shelfShadow,
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        spacing: _detailFrameHeaderSpacing,
        children: [
          SizedBox(
            height: _detailFrameHeaderHeight,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 2),
              child: Row(
                spacing: 8,
                children: [
                  Text(label, style: text.titleMedium),
                  Text(
                    '${count ?? tiles.length}',
                    style: text.labelMedium?.copyWith(color: tokens.ink3),
                  ),
                ],
              ),
            ),
          ),
          Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            spacing: _detailGridVerticalGap,
            children: rows,
          ),
        ],
      ),
    );
  }
}

class _DetailTileIcon extends StatelessWidget {
  const _DetailTileIcon({
    required this.icon,
    required this.backdrop,
    required this.iconScale,
    required this.status,
    required this.tileContext,
    required this.progress,
    required this.dim,
    required this.busy,
  });

  final ImageProvider icon;
  final Gradient backdrop;
  final double iconScale;
  final TileStatus status;
  final TileContext tileContext;
  final double progress;
  final bool dim;
  final bool busy;

  @override
  Widget build(BuildContext context) {
    final tokens = context.tshop;
    final radius = BorderRadius.circular(_detailIconRadius);

    Widget art = Stack(
      fit: StackFit.expand,
      children: [
        Transform.scale(
          scale: iconScale,
          child: Image(image: icon, fit: BoxFit.contain),
        ),
        const DecoratedBox(decoration: BoxDecoration(gradient: tileSheen)),
      ],
    );
    if (!dim && busy) {
      art = ColorFiltered(colorFilter: _detailSaturate(0.7, 0.82), child: art);
    }

    Widget iconBox = SizedBox.square(
      dimension: _detailIconSize,
      child: Stack(
        clipBehavior: Clip.none,
        children: [
          Positioned.fill(
            child: DecoratedBox(
              decoration: BoxDecoration(
                gradient: backdrop,
                borderRadius: radius,
                boxShadow: _detailIconShadow,
              ),
              child: ClipRRect(borderRadius: radius, child: art),
            ),
          ),
          ..._overlay(tokens),
        ],
      ),
    );

    if (dim) {
      // Desaturate and dim the entire icon box (backdrop + artwork) so unmet
      // capability icons read clearly as unavailable without dimming the tile's
      // red "Needs …" chip or orange focus ring.
      iconBox = Opacity(
        opacity: 0.48,
        child: ColorFiltered(
          colorFilter: _detailSaturate(0),
          child: iconBox,
        ),
      );
    }

    return iconBox;
  }

  List<Widget> _overlay(TshopTokens tokens) {
    switch (status) {
      case TileStatus.available:
        return const [];
      case TileStatus.installed:
        return tileContext == TileContext.library ? const [] : [_mark(tokens, _DetailMarkKind.installed)];
      case TileStatus.update:
        return [_mark(tokens, _DetailMarkKind.update)];
      case TileStatus.downloading:
        return [_DetailProgressBar(value: progress)];
      case TileStatus.confirm:
        return const [_DetailProgressBar(value: 1, done: true)];
      case TileStatus.failed:
        return [_mark(tokens, _DetailMarkKind.failed)];
      case TileStatus.otherSource:
        return tileContext == TileContext.library ? const [] : [_mark(tokens, _DetailMarkKind.foreign)];
    }
  }

  Widget _mark(TshopTokens tokens, _DetailMarkKind kind) {
    final (color, glyph, topRight) = switch (kind) {
      _DetailMarkKind.installed => (TshopBrand.good, Icons.check_rounded, false),
      _DetailMarkKind.foreign => (tokens.ink3, Icons.check_rounded, false),
      _DetailMarkKind.update => (TshopBrand.accent, Icons.arrow_upward_rounded, true),
      _DetailMarkKind.failed => (TshopBrand.bad, Icons.priority_high_rounded, true),
    };
    final badge = Container(
      width: _detailMarkSize,
      height: _detailMarkSize,
      decoration: BoxDecoration(
        color: color,
        shape: BoxShape.circle,
        boxShadow: [
          const BoxShadow(
            color: Color(0x33000000),
            offset: Offset(0, 2),
            blurRadius: 4,
          ),
          BoxShadow(color: tokens.focusGap, spreadRadius: 2),
        ],
      ),
      child: Icon(glyph, size: _detailMarkGlyphSize, color: Colors.white),
    );
    return topRight ? Positioned(top: -4, right: -4, child: badge) : Positioned(bottom: -4, right: -4, child: badge);
  }
}

class _DetailProgressBar extends StatelessWidget {
  const _DetailProgressBar({required this.value, this.done = false});

  final double value;
  final bool done;

  @override
  Widget build(BuildContext context) {
    return Positioned(
      left: 5,
      right: 5,
      bottom: 5,
      height: 5,
      child: DecoratedBox(
        decoration: BoxDecoration(
          color: const Color(0x8C0A0E18),
          borderRadius: BorderRadius.circular(TshopMetrics.pillRadius),
          border: Border.all(
            color: const Color(0xD9FFFFFF),
            width: 1.5,
            strokeAlign: BorderSide.strokeAlignOutside,
          ),
        ),
        child: ClipRRect(
          borderRadius: BorderRadius.circular(TshopMetrics.pillRadius),
          child: Align(
            alignment: Alignment.centerLeft,
            child: FractionallySizedBox(
              widthFactor: value.clamp(0, 1),
              heightFactor: 1,
              child: ColoredBox(
                color: done ? TshopBrand.good : TshopBrand.accent,
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _DetailBadgeView extends StatelessWidget {
  const _DetailBadgeView({required this.badge});

  final TshopDetailBadge badge;

  @override
  Widget build(BuildContext context) {
    final tokens = context.tshop;
    final tone = badge.tone;
    if (tone == null) {
      return Text(
        badge.label,
        maxLines: 1,
        softWrap: false,
        style: Theme.of(context).textTheme.labelSmall?.copyWith(
          color: tokens.ink3,
          fontFeatures: const <FontFeature>[FontFeature.tabularFigures()],
        ),
      );
    }

    final (fill, ink) = switch (tone) {
      TshopChipTone.plain => (tokens.chip, tokens.ink2),
      TshopChipTone.good => (
        TshopBrand.good.withValues(alpha: 0.14),
        tokens.goodInk,
      ),
      TshopChipTone.accent => (
        TshopBrand.accent.withValues(alpha: 0.16),
        tokens.accentInk,
      ),
      TshopChipTone.bad => (
        TshopBrand.bad.withValues(alpha: 0.14),
        tokens.badInk,
      ),
    };
    return Container(
      height: 18,
      padding: const EdgeInsets.symmetric(horizontal: 7),
      decoration: BoxDecoration(
        color: fill,
        borderRadius: BorderRadius.circular(TshopMetrics.pillRadius),
      ),
      child: Center(
        widthFactor: 1,
        child: Text(
          badge.label,
          maxLines: 1,
          softWrap: false,
          style: Theme.of(context).textTheme.labelSmall?.copyWith(
            fontSize: 10,
            color: ink,
          ),
        ),
      ),
    );
  }
}

/// CSS `saturate(s) brightness(b)` as a colour matrix.
ColorFilter _detailSaturate(double s, [double b = 1]) {
  return ColorFilter.matrix([
    (0.213 + 0.787 * s) * b,
    (0.715 - 0.715 * s) * b,
    (0.072 - 0.072 * s) * b,
    0,
    0, //
    (0.213 - 0.213 * s) * b,
    (0.715 + 0.285 * s) * b,
    (0.072 - 0.072 * s) * b,
    0,
    0, //
    (0.213 - 0.213 * s) * b,
    (0.715 - 0.715 * s) * b,
    (0.072 + 0.928 * s) * b,
    0,
    0, //
    0, 0, 0, 1, 0,
  ]);
}
