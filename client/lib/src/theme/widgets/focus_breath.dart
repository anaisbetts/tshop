import 'dart:math' as math;
import 'dart:ui' show lerpDouble;

import 'package:flutter/physics.dart';
import 'package:flutter_hooks/flutter_hooks.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tshop/src/theme/tshop_tokens.dart';

const SpringDescription _ringSpring = SpringDescription(
  mass: 1,
  stiffness: 560,
  damping: 29,
);

/// Hosts a spring-gliding focus ring, edge-bump recoil, and gamepad confirm
/// punch around a scrollable grid or shelf of [TshopLift] tiles.
class TshopFocusStage extends StatefulWidget {
  /// Wraps [child] with a gliding focus cursor tracking [focusedKey].
  const TshopFocusStage({
    required this.focusedKey,
    required this.radius,
    required this.child,
    super.key,
    this.scale = 1.07,
    this.lift = 2,
    this.scrollController,
    this.bumpDirection = Offset.zero,
    this.bumpTick = 0,
    this.punchTick = 0,
    this.layoutKey,
  });

  /// Key of the currently focused tile inside [child].
  final GlobalKey? focusedKey;

  /// Corner radius of the focused tile at rest.
  final double radius;

  /// Focused magnification of tiles in this stage.
  final double scale;

  /// Focused upward travel of tiles in this stage.
  final double lift;

  /// Scroll controller moving [child], used to keep the ring glued while scrolling.
  final ScrollController? scrollController;

  /// Direction of the last edge bump (unit vector).
  final Offset bumpDirection;

  /// Increment to trigger a damped edge-bump recoil on the focused tile and ring.
  final int bumpTick;

  /// Increment to trigger a brief gamepad confirm punch on the focused tile and ring.
  final int punchTick;

  /// Optional signature of the grid layout; changing it re-measures immediately.
  final Object? layoutKey;

  /// Scrollable shelf or grid content.
  final Widget child;

  @override
  State<TshopFocusStage> createState() => _TshopFocusStageState();
}

class _TshopFocusStageState extends State<TshopFocusStage> with TickerProviderStateMixin {
  late final AnimationController _glide = AnimationController.unbounded(vsync: this, value: 1);
  late final AnimationController _arrival = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 540),
  );
  late final AnimationController _bump = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 170),
  );
  late final AnimationController _punch = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 130),
  );
  final _ScrollTick _scrollTick = _ScrollTick();
  late final Listenable _repaint = Listenable.merge([_glide, _arrival, _bump, _punch, _scrollTick]);
  final Set<_TshopFocusCutoutState> _cutouts = <_TshopFocusCutoutState>{};

  Rect? _fromRect;
  Rect? _toRect;
  double _fromRadius = 0;
  double _toRadius = 0;
  double? _lastScrollOffset;
  bool _reduced = false;
  bool _measureScheduled = false;

  @override
  void initState() {
    super.initState();
    widget.scrollController?.addListener(_handleScroll);
    _scheduleMeasure(animate: false);
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final reduced = MediaQuery.disableAnimationsOf(context);
    if (_reduced != reduced) {
      _reduced = reduced;
      if (reduced) {
        _glide.value = 1;
        _arrival.reset();
        _bump.reset();
        _punch.reset();
      } else {
        _scheduleMeasure(animate: false);
      }
    }
  }

  @override
  void didUpdateWidget(TshopFocusStage oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.scrollController != widget.scrollController) {
      oldWidget.scrollController?.removeListener(_handleScroll);
      widget.scrollController?.addListener(_handleScroll);
      _lastScrollOffset = _currentScrollOffset();
    }
    if (oldWidget.focusedKey != widget.focusedKey) {
      if (widget.focusedKey == null) {
        if (_toRect != null) {
          setState(() {
            _fromRect = null;
            _toRect = null;
          });
        }
      } else {
        _scheduleMeasure(animate: !_reduced && _toRect != null);
      }
    } else if (oldWidget.layoutKey != widget.layoutKey ||
        oldWidget.radius != widget.radius ||
        oldWidget.scale != widget.scale ||
        oldWidget.lift != widget.lift) {
      _scheduleMeasure(animate: false);
    }
    if (!_reduced && widget.bumpTick != oldWidget.bumpTick && widget.bumpDirection != Offset.zero) {
      _bump.forward(from: 0);
    }
    if (!_reduced && widget.punchTick != oldWidget.punchTick) {
      _punch.forward(from: 0);
    }
  }

  @override
  void dispose() {
    widget.scrollController?.removeListener(_handleScroll);
    _scrollTick.dispose();
    _glide.dispose();
    _arrival.dispose();
    _bump.dispose();
    _punch.dispose();
    super.dispose();
  }

  double? _currentScrollOffset() {
    final controller = widget.scrollController;
    if (controller == null || !controller.hasClients) return null;
    return controller.offset;
  }

  void _handleScroll() {
    if (_reduced || _toRect == null) return;
    final measured = _measureFocusedRect();
    if (measured == null) return;
    final scrollOffset = _currentScrollOffset();
    final previousOffset = _lastScrollOffset;
    _lastScrollOffset = scrollOffset;

    if (_glide.isAnimating && _fromRect != null && scrollOffset != null && previousOffset != null) {
      final delta = previousOffset - scrollOffset;
      final axis = widget.scrollController?.position.axis ?? Axis.horizontal;
      final shift = axis == Axis.horizontal ? Offset(delta, 0) : Offset(0, delta);
      _fromRect = _fromRect!.shift(shift);
    }
    _toRect = measured;
    if (!_glide.isAnimating) {
      _fromRect = measured;
    }
    _scrollTick.ping();
  }

  void _scheduleMeasure({required bool animate}) {
    if (_measureScheduled) return;
    _measureScheduled = true;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _measureScheduled = false;
      if (!mounted) return;
      final target = _measureFocusedRect();
      _lastScrollOffset = _currentScrollOffset();
      if (target == null) return;
      final targetRadius = widget.radius * widget.scale;
      final hadRect = _toRect != null;
      if (animate && hadRect && !_reduced) {
        final current = _currentRect() ?? target;
        _fromRect = current;
        _fromRadius = _currentRadius() ?? targetRadius;
        _toRect = target;
        _toRadius = targetRadius;
        _glide.animateWith(SpringSimulation(_ringSpring, 0, 1, 0));
        _arrival.forward(from: 0);
      } else {
        _fromRect = target;
        _toRect = target;
        _fromRadius = targetRadius;
        _toRadius = targetRadius;
        _glide.value = 1;
        if (!hadRect && !_reduced) {
          _arrival.forward(from: 0);
        }
      }
      setState(() {});
    });
  }

  Rect? _measureFocusedRect() {
    final targetCtx = widget.focusedKey?.currentContext;
    final stageObj = context.findRenderObject();
    if (targetCtx == null || stageObj is! RenderBox || !stageObj.attached || !stageObj.hasSize) {
      return null;
    }
    final targetObj = targetCtx.findRenderObject();
    if (targetObj is! RenderBox || !targetObj.attached || !targetObj.hasSize) {
      return null;
    }
    final transform = targetObj.getTransformTo(stageObj);
    final raw = MatrixUtils.transformRect(transform, Offset.zero & targetObj.size);
    return Rect.fromCenter(
      center: raw.center.translate(0, -widget.lift),
      width: raw.width * widget.scale,
      height: raw.height * widget.scale,
    );
  }

  Rect? _currentRect() {
    final from = _fromRect;
    final to = _toRect;
    if (from == null || to == null) return to;
    return Rect.lerp(from, to, _glide.value);
  }

  double? _currentRadius() {
    if (_toRect == null) return null;
    return lerpDouble(_fromRadius, _toRadius, _glide.value);
  }

  Offset _currentBumpOffset() {
    if (!_bump.isAnimating) return Offset.zero;
    final t = _bump.value;
    final magnitude = math.sin(math.pi * t) * (1 - t) * 7.0;
    return widget.bumpDirection * magnitude;
  }

  double _currentPunchFactor() {
    if (!_punch.isAnimating) return 0;
    return math.sin(math.pi * _punch.value);
  }

  void _registerCutout(_TshopFocusCutoutState state) {
    if (_cutouts.add(state)) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _scrollTick.ping();
      });
    }
  }

  void _unregisterCutout(_TshopFocusCutoutState state) {
    if (_cutouts.remove(state)) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _scrollTick.ping();
      });
    }
  }

  List<Rect> _measureCutouts() {
    if (_cutouts.isEmpty) return const [];
    final stageObj = context.findRenderObject();
    if (stageObj is! RenderBox || !stageObj.attached || !stageObj.hasSize) {
      return const [];
    }
    final rects = <Rect>[];
    for (final state in _cutouts) {
      if (!state.mounted || !state._isActive) continue;
      final obj = state.context.findRenderObject();
      if (obj is! RenderBox || !obj.attached || !obj.hasSize || obj.size.width <= 0) continue;
      final transform = obj.getTransformTo(stageObj);
      final rect = MatrixUtils.transformRect(transform, Offset.zero & obj.size);
      // Include the badge's 2 dp focusGap halo, scaled with the tile.
      final halo = 2.0 * (rect.width / obj.size.width);
      rects.add(rect.inflate(halo));
    }
    return rects;
  }

  @override
  Widget build(BuildContext context) {
    final ownsRing = !_reduced && _toRect != null && widget.focusedKey != null;
    return _TshopFocusStageScope(
      ownsRing: ownsRing,
      motion: _repaint,
      bumpOffset: _currentBumpOffset,
      punchFactor: _currentPunchFactor,
      registerCutout: _registerCutout,
      unregisterCutout: _unregisterCutout,
      child: Stack(
        clipBehavior: Clip.none,
        children: [
          widget.child,
          if (ownsRing)
            Positioned.fill(
              child: IgnorePointer(
                child: CustomPaint(
                  painter: _GlidingRingPainter(
                    repaint: _repaint,
                    tokens: context.tshop,
                    rect: _currentRect,
                    radius: _currentRadius,
                    breath: () => math.sin(math.pi * _arrival.value),
                    bumpOffset: _currentBumpOffset,
                    punchFactor: _currentPunchFactor,
                    cutouts: _measureCutouts,
                    scale: widget.scale,
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

/// Marks a circular overhanging badge (such as a tile status checkmark) so the
/// enclosing [TshopFocusStage] leaves it unclipped above the gliding focus ring.
class TshopFocusCutout extends StatefulWidget {
  /// Excludes [child]'s circular silhouette from the focus ring while [active].
  const TshopFocusCutout({
    required this.active,
    required this.child,
    super.key,
  });

  /// Whether this badge belongs to the currently focused control.
  final bool active;

  /// Circular badge widget.
  final Widget child;

  @override
  State<TshopFocusCutout> createState() => _TshopFocusCutoutState();
}

class _TshopFocusCutoutState extends State<TshopFocusCutout> {
  _TshopFocusStageScope? _scope;
  bool _isActive = true;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _isActive = true;
    final nextScope = _TshopFocusStageScope.maybeOf(context);
    if (_scope != nextScope) {
      _scope?.unregisterCutout(this);
      _scope = nextScope;
    }
    _sync();
  }

  @override
  void didUpdateWidget(TshopFocusCutout oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.active != widget.active) {
      _sync();
    }
  }

  @override
  void activate() {
    super.activate();
    _isActive = true;
    _sync();
  }

  @override
  void deactivate() {
    _isActive = false;
    _scope?.unregisterCutout(this);
    super.deactivate();
  }

  void _sync() {
    if (widget.active && _isActive) {
      _scope?.registerCutout(this);
    } else {
      _scope?.unregisterCutout(this);
    }
  }

  @override
  void dispose() {
    _isActive = false;
    _scope?.unregisterCutout(this);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => widget.child;
}

class _ScrollTick extends ChangeNotifier {
  void ping() => notifyListeners();
}

class _TshopFocusStageScope extends InheritedWidget {
  const _TshopFocusStageScope({
    required this.ownsRing,
    required this.motion,
    required this.bumpOffset,
    required this.punchFactor,
    required this.registerCutout,
    required this.unregisterCutout,
    required super.child,
  });

  final bool ownsRing;
  final Listenable motion;
  final Offset Function() bumpOffset;
  final double Function() punchFactor;
  final ValueChanged<_TshopFocusCutoutState> registerCutout;
  final ValueChanged<_TshopFocusCutoutState> unregisterCutout;

  static _TshopFocusStageScope? maybeOf(BuildContext context) => context.dependOnInheritedWidgetOfExactType<_TshopFocusStageScope>();

  @override
  bool updateShouldNotify(_TshopFocusStageScope oldWidget) => ownsRing != oldWidget.ownsRing || motion != oldWidget.motion;
}

class _GlidingRingPainter extends CustomPainter {
  _GlidingRingPainter({
    required Listenable repaint,
    required this.tokens,
    required this.rect,
    required this.radius,
    required this.breath,
    required this.bumpOffset,
    required this.punchFactor,
    required this.cutouts,
    required this.scale,
  }) : super(repaint: repaint);

  final TshopTokens tokens;
  final Rect? Function() rect;
  final double? Function() radius;
  final double Function() breath;
  final Offset Function() bumpOffset;
  final double Function() punchFactor;
  final List<Rect> Function() cutouts;
  final double scale;

  @override
  void paint(Canvas canvas, Size size) {
    final base = rect();
    final r = radius();
    if (base == null || r == null) return;

    final dip = math.min(0.035, (scale - 1) * 0.75);
    final punchScale = 1 - punchFactor() * (dip + (scale - 1)) / scale;
    final shifted = Rect.fromCenter(
      center: base.center + bumpOffset(),
      width: base.width * punchScale,
      height: base.height * punchScale,
    );
    if (shifted.isEmpty) return;
    final inner = RRect.fromRectAndRadius(shifted, Radius.circular(math.max(0, r * punchScale)));
    final b = breath().clamp(0.0, 1.0);
    final glowColor = Color.lerp(TshopBrand.accentSoft, const Color(0x80FF7A1A), b)!;
    final ringColor = Color.lerp(TshopBrand.accent, TshopBrand.accentBright, b)!;
    final blurSigma = lerpDouble(24, 30, b)! * 0.57735 + 0.5;

    // Composite in an isolated layer and erase the tile interior + overhanging
    // badges with BlendMode.clear instead of Path.combine(difference), whose
    // CanvasKit implementation resets the result's fillType to nonZero and fills
    // the cutout solid on web.
    final layerBounds = inner.outerRect.inflate(6 + blurSigma * 3 + 12);
    final clear = Paint()..blendMode = BlendMode.clear;
    canvas
      ..saveLayer(layerBounds, Paint())
      ..drawRRect(
        inner.shift(const Offset(0, 10)),
        Paint()
          ..color = glowColor
          ..maskFilter = MaskFilter.blur(BlurStyle.normal, blurSigma),
      )
      ..drawDRRect(inner.inflate(6), inner.inflate(3), Paint()..color = ringColor)
      ..drawDRRect(inner.inflate(3), inner, Paint()..color = tokens.focusGap)
      ..drawRRect(inner, clear);
    for (final badgeRect in cutouts()) {
      canvas.drawOval(badgeRect, clear);
    }
    canvas.restore();
  }

  @override
  bool shouldRepaint(_GlidingRingPainter oldDelegate) => oldDelegate.tokens != tokens || oldDelegate.scale != scale;
}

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
    this.punchTick = 0,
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

  /// Increment to trigger a brief gamepad confirm punch outside a [TshopFocusStage].
  final int punchTick;

  @override
  Widget build(BuildContext context) {
    final animate = !MediaQuery.disableAnimationsOf(context);
    final stage = _TshopFocusStageScope.maybeOf(context);
    final stageOwnsRing = stage != null && stage.ownsRing && focused;
    final pressed = useState(false);
    final down = pressed.value && onTap != null;
    final arrival = useAnimationController(duration: const Duration(milliseconds: 540));
    final localPunch = useAnimationController(duration: const Duration(milliseconds: 130));
    final lastPunchTick = useRef<int>(punchTick);

    useEffect(() {
      if (focused && animate) {
        arrival.forward(from: 0);
      } else {
        arrival.reset();
      }
      return null;
    }, [focused, animate]);

    useEffect(() {
      if (punchTick != lastPunchTick.value) {
        lastPunchTick.value = punchTick;
        if (animate && focused) {
          localPunch.forward(from: 0);
        }
      }
      return null;
    }, [punchTick, focused, animate]);

    final dip = math.min(0.035, (scale - 1) * 0.75);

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
          final motionListenable = focused && animate ? (stage != null ? Listenable.merge([stage.motion, localPunch]) : localPunch) : null;
          Widget buildTransformed(Widget? inner) {
            final bump = focused && animate && stage != null ? stage.bumpOffset() : Offset.zero;
            final stagePunch = focused && animate && stage != null ? stage.punchFactor() : 0.0;
            final selfPunch = focused && animate && localPunch.isAnimating ? math.sin(math.pi * localPunch.value) : 0.0;
            final punch = math.max(stagePunch, selfPunch);
            final effectiveLevel = level - punch * (level + 1);
            final effectiveScale = 1 + effectiveLevel * (effectiveLevel < 0 ? dip : scale - 1);
            return Transform.translate(
              offset: Offset(bump.dx, bump.dy - lift * math.max(0, effectiveLevel)),
              child: Transform.scale(scale: effectiveScale, child: inner),
            );
          }

          if (motionListenable == null) {
            return buildTransformed(child);
          }
          return AnimatedBuilder(
            animation: motionListenable,
            builder: (context, inner) => buildTransformed(inner),
            child: child,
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
                boxShadow: stageOwnsRing ? const [] : (focused ? context.tshop.focusRing(breath: breath) : shadow),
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
