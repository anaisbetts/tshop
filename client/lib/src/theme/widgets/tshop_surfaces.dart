import 'dart:ui' show lerpDouble;

import 'package:material_ui/material_ui.dart';
import 'package:tshop/src/theme/tshop_tokens.dart';
import 'package:tshop/src/theme/widgets/tshop_chip.dart';

const double _frameTopPadding = 8;
const double _frameBottomPadding = 12;
const double _frameHorizontalPadding = 14;
const double _frameHeaderHeight = 22;
const double _frameHeaderSpacing = 15;

/// Frosted shelf panel: a labelled, column-major grid of tiles.
class TshopFrame extends StatelessWidget {
  /// Creates a frame. [count] defaults to the number of [tiles].
  const TshopFrame({
    required this.label,
    required this.tiles,
    super.key,
    this.count,
    this.rows = 3,
    this.tileSize = TshopMetrics.tile,
    this.gap = TshopMetrics.gap,
  });

  /// Vertical height consumed by padding, shelf header, and header-to-grid gap.
  static const double chromeHeight = _frameTopPadding + _frameHeaderHeight + _frameHeaderSpacing + _frameBottomPadding;

  /// Category or state name.
  final String label;

  /// Tiles, filled top-to-bottom then left-to-right.
  final List<Widget> tiles;

  /// Number shown next to the label.
  final int? count;

  /// Tiles per column: 3 on Thor, 4 on square panels.
  final int rows;

  /// Tile edge in dp.
  final double tileSize;

  /// Gap between tiles.
  final double gap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.tshop;
    final text = Theme.of(context).textTheme;
    final columns = <Widget>[
      for (var start = 0; start < tiles.length; start += rows)
        Column(
          mainAxisSize: MainAxisSize.min,
          spacing: gap,
          children: [
            for (final tile in tiles.skip(start).take(rows)) SizedBox.square(dimension: tileSize, child: tile),
          ],
        ),
    ];
    return Container(
      padding: const EdgeInsets.fromLTRB(
        _frameHorizontalPadding,
        _frameTopPadding,
        _frameHorizontalPadding,
        _frameBottomPadding,
      ),
      decoration: BoxDecoration(
        color: tokens.shelf,
        borderRadius: BorderRadius.circular(TshopMetrics.shelfRadius),
        boxShadow: tokens.shelfShadow,
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        spacing: _frameHeaderSpacing,
        children: [
          SizedBox(
            height: _frameHeaderHeight,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 2),
              child: Row(
                mainAxisSize: MainAxisSize.min,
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
          SizedBox(
            height: rows * tileSize + (rows - 1) * gap,
            child: Row(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              spacing: gap,
              children: columns,
            ),
          ),
        ],
      ),
    );
  }
}

/// Solid card with an uppercase heading (About, New in, Details).
class TshopCard extends StatelessWidget {
  /// Creates a card.
  const TshopCard({required this.heading, required this.child, super.key});

  /// Uppercased section title.
  final String heading;

  /// Card body.
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final tokens = context.tshop;
    final text = Theme.of(context).textTheme;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      decoration: BoxDecoration(
        color: tokens.card,
        borderRadius: BorderRadius.circular(TshopMetrics.cardRadius),
        boxShadow: tokens.cardShadow,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        spacing: 6,
        children: [
          Text(
            heading.toUpperCase(),
            style: text.labelMedium?.copyWith(
              color: tokens.ink3,
              fontWeight: FontWeight.w800,
              letterSpacing: 0.48,
            ),
          ),
          DefaultTextStyle.merge(style: text.bodyMedium, child: child),
        ],
      ),
    );
  }
}

/// Two-column term / value list inside a [TshopCard].
class TshopFacts extends StatelessWidget {
  /// Creates a facts list.
  const TshopFacts(this.facts, {super.key});

  /// Term and value pairs.
  final List<(String, String)> facts;

  @override
  Widget build(BuildContext context) {
    final tokens = context.tshop;
    final style = Theme.of(context).textTheme.labelMedium;
    return Table(
      defaultColumnWidth: const IntrinsicColumnWidth(),
      columnWidths: const {1: FlexColumnWidth()},
      children: [
        for (final (term, value) in facts)
          TableRow(
            children: [
              Padding(
                padding: const EdgeInsets.only(right: 12, bottom: 4),
                child: Text(term, style: style?.copyWith(color: tokens.ink3)),
              ),
              Padding(
                padding: const EdgeInsets.only(bottom: 4),
                child: Text(value, style: style?.copyWith(color: tokens.ink)),
              ),
            ],
          ),
      ],
    );
  }
}

/// Top-screen strip naming the focused app, its summary and state chips.
class TshopInfoStrip extends StatefulWidget {
  /// Creates an info strip.
  const TshopInfoStrip({
    required this.title,
    super.key,
    this.summary,
    this.chips = const [],
    this.slideDirection = Offset.zero,
  });

  /// App name (or screen title when nothing is focused).
  final String title;

  /// Optional single-line subtitle: why it matters, or the failure.
  final String? summary;

  /// Category and status chips, right-aligned.
  final List<TshopChip> chips;

  /// Directional nudge applied briefly when [title] changes.
  final Offset slideDirection;

  @override
  State<TshopInfoStrip> createState() => _TshopInfoStripState();
}

class _TshopInfoStripState extends State<TshopInfoStrip> with SingleTickerProviderStateMixin {
  late final AnimationController _enter = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 110),
    value: 1,
  );
  late final CurvedAnimation _curved = CurvedAnimation(
    parent: _enter,
    curve: Curves.easeOutCubic,
  );

  @override
  void didUpdateWidget(TshopInfoStrip oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.title != widget.title) {
      if (MediaQuery.disableAnimationsOf(context)) {
        _enter.value = 1;
      } else {
        _enter.forward(from: 0);
      }
    }
  }

  @override
  void dispose() {
    _curved.dispose();
    _enter.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    final summaryText = widget.summary;
    final hasSummary = summaryText != null;
    final summaryStyle = text.bodyMedium?.copyWith(color: context.tshop.ink2, height: 1.3);
    return ConstrainedBox(
      constraints: BoxConstraints(minHeight: hasSummary ? 52 : 36),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 6),
        child: AnimatedBuilder(
          animation: _curved,
          builder: (context, child) {
            final t = _curved.value;
            final delta = widget.slideDirection * (5 * (1 - t));
            return Opacity(
              opacity: lerpDouble(0.35, 1, t)!,
              child: Transform.translate(offset: delta, child: child),
            );
          },
          child: Row(
            crossAxisAlignment: hasSummary ? CrossAxisAlignment.end : CrossAxisAlignment.center,
            spacing: 16,
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisSize: MainAxisSize.min,
                  spacing: 2,
                  children: [
                    Text(
                      widget.title,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: text.headlineSmall,
                    ),
                    if (hasSummary)
                      Text(
                        summaryText,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: summaryStyle,
                      ),
                  ],
                ),
              ),
              if (widget.chips.isNotEmpty)
                Padding(
                  padding: EdgeInsets.only(bottom: hasSummary ? 8 : 0),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    spacing: 6,
                    children: widget.chips,
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}
