import 'package:material_ui/material_ui.dart';
import 'package:tshop/src/theme/tshop_tokens.dart';
import 'package:tshop/src/theme/widgets/pad_glyph.dart';
import 'package:tshop/src/theme/widgets/tshop_chip.dart';
import 'package:tshop/src/theme/widgets/tshop_progress_fill.dart';

/// 3DS-style bitmapped Wi-Fi: 9 × 7 pixel fan.
const _wifiPixels = [
  '..#####..',
  '.#.....#.',
  '#..###..#',
  '..#...#..',
  '...###...',
  '.........',
  '....#....',
];

const _wifiOfflineX = [(6, 4), (8, 4), (7, 5), (6, 6), (8, 6)];
const double _legendHintHorizontalPadding = 4;
const double _legendHintVerticalPadding = 2;
const double _legendGroupSpacing = 4;

/// Top-level destinations in the top bar.
enum TshopDestination {
  /// Catalog shelves.
  browse('Browse'),

  /// Installed / updating apps.
  library('Library'),

  /// Preferences.
  settings('Settings');

  const TshopDestination(this.label);

  /// Tab label.
  final String label;
}

/// One controller hint in a [TshopLegend].
@immutable
class LegendItem {
  /// Creates a controller hint.
  ///
  /// Pass [onTap] for actionable controls so touch and pointer users can
  /// activate them directly; omit it for non-interactive directional hints.
  const LegendItem({
    required this.button,
    required this.label,
    this.onTap,
  });

  /// Controller glyph shown before [label].
  final PadButton button;

  /// Human-readable action label.
  final String label;

  /// Optional tap callback making this hint interactive.
  final VoidCallback? onTap;
}

/// Frosted pill across the top: logo, L / tabs / R, search, status.
class TshopTopBar extends StatefulWidget {
  /// Creates a top bar.
  const TshopTopBar({
    required this.destination,
    super.key,
    this.libraryCount = 0,
    this.online = true,
    this.showSearch = false,
    this.query,
    this.time = '9:41',
    this.pageController,
    this.onDestination,
  });

  /// Active tab.
  final TshopDestination destination;

  /// Badge on the Library tab; hidden when 0.
  final int libraryCount;

  /// Drives the Wi-Fi glyph.
  final bool online;

  /// Show the search pill.
  final bool showSearch;

  /// Active search query; turns the pill dark.
  final String? query;

  /// Clock text.
  final String time;

  /// Optional top-level [PageView] controller to drive the tab pill live while swiping.
  final PageController? pageController;

  /// Called when a tab is tapped.
  final ValueChanged<TshopDestination>? onDestination;

  @override
  State<TshopTopBar> createState() => _TshopTopBarState();
}

class _TshopTopBarState extends State<TshopTopBar> with TickerProviderStateMixin {
  TabController? _tabs;
  bool? _reduced;

  @override
  void initState() {
    super.initState();
    widget.pageController?.addListener(_syncFromPage);
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final reduced = MediaQuery.disableAnimationsOf(context);
    if (_reduced == reduced && _tabs != null) return;
    _reduced = reduced;
    _tabs?.dispose();
    _tabs = TabController(
      vsync: this,
      length: TshopDestination.values.length,
      initialIndex: widget.destination.index,
      animationDuration: reduced ? Duration.zero : const Duration(milliseconds: 250),
    );
  }

  @override
  void didUpdateWidget(TshopTopBar oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.pageController != widget.pageController) {
      oldWidget.pageController?.removeListener(_syncFromPage);
      widget.pageController?.addListener(_syncFromPage);
    }
    if (oldWidget.destination != widget.destination) {
      _tabs?.animateTo(
        widget.destination.index,
        duration: (_reduced ?? false) ? Duration.zero : const Duration(milliseconds: 250),
        curve: Curves.easeOutCubic,
      );
    }
  }

  void _syncFromPage() {
    final pc = widget.pageController;
    final tabs = _tabs;
    if (pc == null || tabs == null || !pc.hasClients || tabs.indexIsChanging) return;
    final page = pc.page;
    if (page == null) return;
    final clamped = page.clamp(0.0, (tabs.length - 1).toDouble());
    final offset = (clamped - tabs.index).clamp(-1.0, 1.0);
    if ((tabs.offset - offset).abs() > 0.0005) {
      tabs.offset = offset;
    }
  }

  @override
  void dispose() {
    widget.pageController?.removeListener(_syncFromPage);
    _tabs?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.tshop;
    final ui = Theme.of(context).textTheme.labelMedium;
    final pill = BorderRadius.circular(TshopMetrics.pillRadius);
    return Container(
      height: 38,
      padding: const EdgeInsets.only(left: 5, right: 6),
      decoration: BoxDecoration(
        color: tokens.shelf,
        borderRadius: pill,
        boxShadow: tokens.shelfShadow,
      ),
      child: Row(
        spacing: 8,
        children: [
          const TshopLogo(),
          const PadGlyph(PadButton.l),
          ExcludeFocus(
            child: IgnorePointer(
              ignoring: widget.onDestination == null,
              child: SizedBox(
                height: 28,
                child: TabBar(
                  controller: _tabs,
                  isScrollable: true,
                  tabAlignment: TabAlignment.start,
                  indicatorSize: TabBarIndicatorSize.tab,
                  indicatorAnimation: TabIndicatorAnimation.elastic,
                  splashBorderRadius: pill,
                  splashFactory: NoSplash.splashFactory,
                  overlayColor: const WidgetStatePropertyAll(Colors.transparent),
                  indicator: BoxDecoration(
                    color: tokens.tabActive,
                    borderRadius: pill,
                    boxShadow: const [
                      BoxShadow(color: Color(0x1F141C30), offset: Offset(0, 1), blurRadius: 3),
                    ],
                  ),
                  dividerHeight: 0,
                  labelPadding: const EdgeInsets.symmetric(horizontal: 12),
                  labelStyle: ui,
                  unselectedLabelStyle: ui,
                  labelColor: tokens.ink,
                  unselectedLabelColor: tokens.ink2,
                  onTap: (i) => widget.onDestination?.call(TshopDestination.values[i]),
                  tabs: [
                    for (final item in TshopDestination.values)
                      Row(
                        mainAxisSize: MainAxisSize.min,
                        spacing: 5,
                        children: [
                          Text(item.label),
                          if (item == TshopDestination.library && widget.libraryCount > 0) TshopCountBadge(widget.libraryCount),
                        ],
                      ),
                  ],
                ),
              ),
            ),
          ),
          const PadGlyph(PadButton.r),
          const Spacer(),
          if (widget.showSearch) _SearchPill(query: widget.query),
          Padding(
            padding: const EdgeInsets.only(left: 6, right: 4),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              spacing: 8,
              children: [
                TshopWifiGlyph(online: widget.online),
                Text(
                  widget.time,
                  style: ui?.copyWith(
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
                CustomPaint(
                  size: const Size(22, 12),
                  painter: _BatteryPainter(tokens.ink2),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// Bottom row of controller hints, with an optional centre slot.
class TshopLegend extends StatelessWidget {
  /// Creates a legend.
  const TshopLegend({
    required this.left,
    super.key,
    this.right = const [],
    this.middle,
  });

  /// Hints on the left.
  final List<LegendItem> left;

  /// Hints on the right.
  final List<LegendItem> right;

  /// Centre content, e.g. [TshopDownloadsPill].
  final Widget? middle;

  @override
  Widget build(BuildContext context) {
    Widget group(List<LegendItem> items) => Row(
      mainAxisSize: MainAxisSize.min,
      spacing: _legendGroupSpacing,
      children: [
        for (final item in items) TshopLegendHint(item: item),
      ],
    );
    return SizedBox(
      height: 26,
      child: Row(
        children: [
          group(left),
          const Spacer(),
          ?middle,
          const Spacer(),
          group(right),
        ],
      ),
    );
  }
}

/// A single rendered [LegendItem] (glyph + label), tappable when
/// [LegendItem.onTap] is provided.
class TshopLegendHint extends StatelessWidget {
  /// Creates a legend hint for [item].
  const TshopLegendHint({required this.item, super.key});

  /// Controller glyph, label, and optional tap handler.
  final LegendItem item;

  @override
  Widget build(BuildContext context) {
    final style = Theme.of(context).textTheme.labelMedium;
    final content = Padding(
      padding: const EdgeInsets.symmetric(
        horizontal: _legendHintHorizontalPadding,
        vertical: _legendHintVerticalPadding,
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        spacing: 5,
        children: [
          PadGlyph(item.button),
          Text(item.label, style: style),
        ],
      ),
    );

    final onTap = item.onTap;
    if (onTap == null) {
      return content;
    }

    return Semantics(
      button: true,
      label: item.label,
      onTap: onTap,
      excludeSemantics: true,
      child: MouseRegion(
        cursor: SystemMouseCursors.click,
        child: Material(
          type: MaterialType.transparency,
          child: InkWell(
            onTap: onTap,
            canRequestFocus: false,
            borderRadius: BorderRadius.circular(TshopMetrics.pillRadius),
            child: content,
          ),
        ),
      ),
    );
  }
}

/// Legend-centre pill showing download progress and a jump to Library.
class TshopDownloadsPill extends StatelessWidget {
  /// Creates a downloads pill.
  const TshopDownloadsPill({
    required this.label,
    required this.progress,
    required this.go,
    super.key,
  });

  /// e.g. "melonDS 62%".
  final String label;

  /// 0–1 bar fill.
  final double progress;

  /// Trailing hint, e.g. "+1 · Library".
  final String go;

  @override
  Widget build(BuildContext context) {
    final tokens = context.tshop;
    final text = Theme.of(context).textTheme;
    final pill = BorderRadius.circular(TshopMetrics.pillRadius);
    return Container(
      height: 24,
      padding: const EdgeInsets.only(left: 10, right: 4),
      decoration: BoxDecoration(
        color: tokens.card,
        borderRadius: pill,
        boxShadow: tokens.cardShadow,
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        spacing: 7,
        children: [
          Text(label, style: text.labelMedium?.copyWith(color: tokens.ink)),
          ClipRRect(
            borderRadius: pill,
            child: SizedBox(
              width: 46,
              height: 5,
              child: ColoredBox(
                color: tokens.chip,
                child: TshopProgressFill(value: progress),
              ),
            ),
          ),
          Container(
            height: 18,
            padding: const EdgeInsets.symmetric(horizontal: 8),
            decoration: BoxDecoration(color: tokens.chip, borderRadius: pill),
            child: Center(
              widthFactor: 1,
              child: Text(go, style: text.labelSmall),
            ),
          ),
        ],
      ),
    );
  }
}

/// Orange rounded-square "t" brand mark.
class TshopLogo extends StatelessWidget {
  /// Creates the logo at [size] dp.
  const TshopLogo({super.key, this.size = 28});

  /// Edge length.
  final double size;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      label: 'tShop',
      child: Container(
        width: size,
        height: size,
        alignment: Alignment.center,
        decoration: BoxDecoration(
          gradient: TshopBrand.accentGradient,
          borderRadius: BorderRadius.circular(size * 9 / 28),
          boxShadow: const [
            BoxShadow(
              color: TshopBrand.accentSoft,
              offset: Offset(0, 2),
              blurRadius: 6,
            ),
          ],
        ),
        child: Text(
          't',
          style: TextStyle(
            color: Colors.white,
            fontSize: size * 17 / 28,
            fontWeight: FontWeight.w900,
            height: 1,
          ),
        ),
      ),
    );
  }
}

/// Pixel Wi-Fi fan; greys out and gains a red × when offline.
class TshopWifiGlyph extends StatelessWidget {
  /// Creates the glyph.
  const TshopWifiGlyph({required this.online, super.key});

  /// Connection state.
  final bool online;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      label: online ? 'Online' : 'Offline',
      child: CustomPaint(
        size: const Size(18, 14),
        painter: _WifiPainter(online: online, ink: context.tshop.ink2),
      ),
    );
  }
}

class _SearchPill extends StatelessWidget {
  const _SearchPill({this.query});

  final String? query;

  @override
  Widget build(BuildContext context) {
    final tokens = context.tshop;
    final active = query != null && query!.isNotEmpty;
    final ink = active ? tokens.card : tokens.ink2;
    final style = Theme.of(context).textTheme.labelMedium?.copyWith(
      color: ink,
    );
    return Container(
      height: 28,
      padding: EdgeInsets.only(left: 5, right: active ? 4 : 6),
      decoration: BoxDecoration(
        color: active ? tokens.ink : tokens.chip,
        borderRadius: BorderRadius.circular(TshopMetrics.pillRadius),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        spacing: 6,
        children: active
            ? [
                Icon(Icons.search_rounded, size: 16, color: ink),
                ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 140),
                  child: Text(
                    query!,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: style,
                  ),
                ),
                const PadGlyph(PadButton.x),
              ]
            : [
                const PadGlyph(PadButton.y),
                Text('Search', style: style),
              ],
      ),
    );
  }
}

class _WifiPainter extends CustomPainter {
  _WifiPainter({required this.online, required this.ink});

  final bool online;
  final Color ink;

  @override
  void paint(Canvas canvas, Size size) {
    final px = size.width / 9;
    final on = Paint()..color = ink;
    final off = Paint()..color = ink.withValues(alpha: 0.22);
    for (var y = 0; y < _wifiPixels.length; y++) {
      for (var x = 0; x < _wifiPixels[y].length; x++) {
        if (_wifiPixels[y][x] != '#') continue;
        canvas.drawRect(
          Rect.fromLTWH(x * px, y * px, px, px),
          online || y >= 6 ? on : off,
        );
      }
    }
    if (online) return;
    final x = Paint()..color = TshopBrand.bad;
    for (final (cx, cy) in _wifiOfflineX) {
      canvas.drawRect(Rect.fromLTWH(cx * px, cy * px, px, px), x);
    }
  }

  @override
  bool shouldRepaint(_WifiPainter oldDelegate) => oldDelegate.online != online || oldDelegate.ink != ink;
}

class _BatteryPainter extends CustomPainter {
  _BatteryPainter(this.ink);

  final Color ink;

  @override
  void paint(Canvas canvas, Size size) {
    final fill = Paint()..color = ink;
    canvas
      ..drawRRect(
        RRect.fromLTRBR(0.75, 1.25, 18.75, 10.75, const Radius.circular(3)),
        Paint()
          ..color = ink
          ..style = PaintingStyle.stroke
          ..strokeWidth = 1.5,
      )
      ..drawRRect(
        RRect.fromLTRBR(19.5, 4, 21.5, 8, const Radius.circular(1)),
        fill,
      )
      ..drawRRect(
        RRect.fromLTRBR(3, 3.5, 14, 8.5, const Radius.circular(1.5)),
        fill,
      );
  }

  @override
  bool shouldRepaint(_BatteryPainter oldDelegate) => oldDelegate.ink != ink;
}
