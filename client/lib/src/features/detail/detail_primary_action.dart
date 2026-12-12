import 'dart:async';
import 'dart:math' as math;
import 'dart:ui' show lerpDouble;

import 'package:flutter/services.dart';
import 'package:flutter_hooks/flutter_hooks.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tshop/src/features/detail/detail_art.dart';
import 'package:tshop/src/install/app_install_state.dart';
import 'package:tshop/src/theme/tshop_tokens.dart';
import 'package:tshop/src/theme/widgets/tshop_button.dart';

const String _offlineExplainer = "You're offline. Browsing still works from the saved catalog.";
const String _installPermissionExplainer = 'Allow tShop to install unknown apps, then retry.';
const String _otherSourceExplainer =
    'Installed from another source (like the Play Store). Uninstall it first so tShop can install and update it.';
const String _privacyModeNonApkExplainer = "Can't install in Privacy Mode: upstream download is not an APK.";
const String _privacyModeNonApkUpdateExplainer = "Can't update in Privacy Mode: upstream download is not an APK.";
const double _wideMaxWidth = 300;
const double _compactExpandedButtonMaxWidth = 260;
const double _explainerCollapseCutoff = 0.45;
const double _wideCollapsedScale = 0.9;
const double _compactCollapsedScale = 0.86;
const double _explainerTopPadding = 6;
const double _explainerLineHeightFactor = 1.3;
const int _reservedExplainerLines = 2;
const double _maxReservedExplainerHeight = 48;

/// Primary action pill and optional one-line explainer for an app on Detail.
class DetailPrimaryAction extends HookWidget {
  /// Creates a primary action block for [appState].
  const DetailPrimaryAction({
    required this.appState,
    required this.online,
    required this.focused,
    required this.unmetCapabilityLabels,
    required this.onInstallOrUpdate,
    required this.onOpen,
    required this.onGoToLibrary,
    required this.onOpenSettings,
    required this.onRetry,
    required this.onUninstallOtherSource,
    required this.onGoToPublisher,
    super.key,
    this.privacyMode = false,
    this.compact = false,
    this.collapseProgress = 0,
    this.punchTick = 0,
  });

  /// Resolved catalog, installed, and queue state for the entry.
  final ResolvedAppState appState;

  /// Whether the client currently has network connectivity.
  final bool online;

  /// Whether Privacy Mode is currently enabled.
  final bool privacyMode;

  /// Whether gamepad focus currently rests on this primary action.
  final bool focused;

  /// Human-readable labels for unmet device capabilities.
  final List<String> unmetCapabilityLabels;

  /// Invoked when the user triggers Install or Update.
  final VoidCallback onInstallOrUpdate;

  /// Invoked when the user triggers Open on an installed app.
  final VoidCallback onOpen;

  /// Invoked when the user activates `Ready · confirm in Library`.
  final VoidCallback onGoToLibrary;

  /// Invoked when the user activates `Open Settings` for install permission.
  final VoidCallback onOpenSettings;

  /// Invoked when the user activates `Retry` after a failure.
  final VoidCallback onRetry;

  /// Invoked when the user activates `Installed from another source`.
  final VoidCallback onUninstallOtherSource;

  /// Invoked when the user activates `Go to Publisher` for a landing entry.
  final VoidCallback onGoToPublisher;

  /// Uses a single horizontal row with left-aligned explainer on narrow widths.
  final bool compact;

  /// Header scroll collapse progress from `0` (expanded) to `1` (sticky bar).
  final double collapseProgress;

  /// Increment to trigger a brief gamepad confirm punch on the button.
  final int punchTick;

  @override
  Widget build(BuildContext context) {
    final tokens = context.tshop;
    final t = collapseProgress.clamp(0.0, 1.0);
    final explainerFactor = (1.0 - t / _explainerCollapseCutoff).clamp(
      0.0,
      1.0,
    );
    final burst = useAnimationController(duration: const Duration(milliseconds: 560));
    final pending = useRef<String?>(null);
    final reduced = MediaQuery.disableAnimationsOf(context);
    useEffect(() {
      // The queue can clear a frame before Android's installed list refreshes.
      if (appState.status == AppCatalogStatus.installed) {
        if (pending.value == appState.entry.packageName) {
          unawaited(HapticFeedback.mediumImpact());
          if (!reduced) burst.forward(from: 0);
        }
        pending.value = null;
      } else if (appState.activeTask != null) {
        pending.value = appState.status == AppCatalogStatus.failed ? null : appState.entry.packageName;
      }
      return null;
    }, [appState.entry.packageName, appState.status, reduced]);

    final button = Stack(
      fit: StackFit.passthrough,
      clipBehavior: Clip.none,
      children: [
        _buildButton(),
        if (!reduced && appState.status == AppCatalogStatus.installed)
          Positioned.fill(
            top: -28,
            bottom: -28,
            child: IgnorePointer(child: CustomPaint(painter: _InstallStars(burst))),
          ),
      ],
    );
    final explainer = _resolveExplainer();

    if (compact) {
      final scale = lerpDouble(1.0, _compactCollapsedScale, t)!;
      final scaledButton = Transform.scale(
        scale: scale,
        alignment: Alignment.lerp(
          Alignment.centerLeft,
          Alignment.centerRight,
          t,
        ),
        child: button,
      );

      if (explainer == null || explainerFactor <= 0.001) {
        return scaledButton;
      }

      return LayoutBuilder(
        builder: (context, constraints) {
          final maxButtonWidth = constraints.hasBoundedWidth
              ? math.min(constraints.maxWidth, _compactExpandedButtonMaxWidth)
              : _compactExpandedButtonMaxWidth;
          return Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              ConstrainedBox(
                constraints: BoxConstraints(maxWidth: maxButtonWidth),
                child: scaledButton,
              ),
              Flexible(
                child: ClipRect(
                  child: Align(
                    alignment: Alignment.centerLeft,
                    widthFactor: explainerFactor,
                    heightFactor: 1,
                    child: Opacity(
                      opacity: explainerFactor,
                      child: Padding(
                        padding: const EdgeInsets.only(left: 12),
                        child: _ExplainerText(
                          text: explainer.text,
                          color: explainer.isWarning ? tokens.badInk : tokens.ink2,
                          textAlign: TextAlign.left,
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ],
          );
        },
      );
    }

    final scale = lerpDouble(1.0, _wideCollapsedScale, t)!;
    final scaledButton = Transform.scale(
      scale: scale,
      alignment: Alignment.centerRight,
      child: button,
    );
    final labelFontSize = Theme.of(context).textTheme.labelSmall?.fontSize ?? 10.5;
    final reservedExplainerHeight = math.min(
      MediaQuery.textScalerOf(context).scale(labelFontSize * _explainerLineHeightFactor) * _reservedExplainerLines,
      _maxReservedExplainerHeight,
    );

    return ConstrainedBox(
      constraints: const BoxConstraints(maxWidth: _wideMaxWidth),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.end,
        children: [
          scaledButton,
          if (explainerFactor > 0.001)
            ClipRect(
              child: Align(
                alignment: Alignment.topRight,
                widthFactor: 1,
                heightFactor: explainerFactor,
                child: Padding(
                  padding: const EdgeInsets.only(top: _explainerTopPadding),
                  child: ConstrainedBox(
                    constraints: BoxConstraints(minHeight: reservedExplainerHeight),
                    child: explainer == null
                        ? const SizedBox.shrink()
                        : Opacity(
                            opacity: explainerFactor,
                            child: _ExplainerText(
                              text: explainer.text,
                              color: explainer.isWarning ? tokens.badInk : tokens.ink2,
                              textAlign: TextAlign.right,
                            ),
                          ),
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }

  Widget _buildButton() {
    final entry = appState.entry;
    final task = appState.activeTask;
    final selectedVariant = appState.selectedVariant;
    final blockedByPrivacyMode = appState.isBlockedByPrivacyMode(privacyMode: privacyMode);

    switch (appState.status) {
      case AppCatalogStatus.landing:
        return TshopButton(
          label: 'Go to Publisher',
          focused: focused,
          punchTick: punchTick,
          onPressed: onGoToPublisher,
        );
      case AppCatalogStatus.available:
        if (!online) {
          return TshopButton(
            label: 'Install when online',
            tone: TshopButtonTone.disabled,
            focused: focused,
          );
        }
        if (blockedByPrivacyMode) {
          return TshopButton(
            label: 'Install',
            tone: TshopButtonTone.disabled,
            focused: focused,
          );
        }
        return TshopButton(
          label: 'Install',
          sub: selectedVariant == null ? null : formatByteSize(selectedVariant.sizeBytes),
          focused: focused,
          punchTick: punchTick,
          onPressed: onInstallOrUpdate,
        );
      case AppCatalogStatus.updateAvailable:
        if (!online) {
          return TshopButton(
            label: 'Install when online',
            tone: TshopButtonTone.disabled,
            focused: focused,
          );
        }
        if (blockedByPrivacyMode) {
          return TshopButton(
            label: 'Update',
            tone: TshopButtonTone.disabled,
            focused: focused,
          );
        }
        final targetVersion = entry.release?.versionName;
        return TshopButton(
          label: 'Update',
          sub: targetVersion == null || targetVersion.isEmpty ? null : 'to $targetVersion',
          focused: focused,
          punchTick: punchTick,
          onPressed: onInstallOrUpdate,
        );
      case AppCatalogStatus.installed:
        return TshopButton(
          label: 'Open',
          tone: TshopButtonTone.open,
          focused: focused,
          punchTick: punchTick,
          onPressed: onOpen,
        );
      case AppCatalogStatus.queued:
        return TshopProgressButton(
          value: 0,
          label: 'Queued…',
          focused: focused,
        );
      case AppCatalogStatus.downloading:
        final progress = (task?.progress ?? 0).clamp(0.0, 1.0);
        final percent = (progress * 100).round();
        return TshopProgressButton(
          value: progress,
          label: 'Downloading $percent%',
          focused: focused,
        );
      case AppCatalogStatus.verifying:
        return TshopProgressButton(
          value: 1,
          label: 'Verifying…',
          focused: focused,
        );
      case AppCatalogStatus.installing:
        return TshopProgressButton(
          value: 1,
          label: 'Installing…',
          focused: focused,
        );
      case AppCatalogStatus.awaitingConfirm:
        return Semantics(
          button: true,
          selected: focused,
          label: 'Ready · confirm in Library',
          child: MouseRegion(
            cursor: SystemMouseCursors.click,
            child: GestureDetector(
              onTap: onGoToLibrary,
              child: TshopProgressButton(
                value: 1,
                label: 'Ready · confirm in Library',
                focused: focused,
              ),
            ),
          ),
        );
      case AppCatalogStatus.failed:
        if (task?.needsInstallPermission ?? false) {
          return TshopButton(
            label: 'Open Settings',
            tone: TshopButtonTone.retry,
            focused: focused,
            punchTick: punchTick,
            onPressed: onOpenSettings,
          );
        }
        if (task?.isOtherSourceFailure ?? false) {
          return TshopButton(
            label: 'Uninstall existing app',
            tone: TshopButtonTone.retry,
            focused: focused,
            punchTick: punchTick,
            onPressed: onUninstallOtherSource,
          );
        }
        return TshopButton(
          label: 'Retry',
          tone: TshopButtonTone.retry,
          focused: focused,
          punchTick: punchTick,
          onPressed: onRetry,
        );
      case AppCatalogStatus.otherSource:
        return TshopButton(
          label: 'Installed from another source',
          tone: TshopButtonTone.quiet,
          focused: focused,
          punchTick: punchTick,
          onPressed: onUninstallOtherSource,
        );
    }
  }

  _Explainer? _resolveExplainer() {
    final entry = appState.entry;
    final task = appState.activeTask;
    final blockedByPrivacyMode = appState.isBlockedByPrivacyMode(privacyMode: privacyMode);
    final unmetWarning = unmetCapabilityLabels.isEmpty
        ? null
        : "Needs ${unmetCapabilityLabels.join(', ')}. "
              "This device doesn't report it.";

    switch (appState.status) {
      case AppCatalogStatus.landing:
        final reason = entry.landing?.reason.resolve().trim();
        if (reason == null || reason.isEmpty) {
          return null;
        }
        return _Explainer(text: reason);
      case AppCatalogStatus.available:
        if (!online) {
          return const _Explainer(text: _offlineExplainer);
        }
        if (blockedByPrivacyMode) {
          return const _Explainer(text: _privacyModeNonApkExplainer);
        }
        if (unmetWarning != null) {
          return _Explainer(text: unmetWarning, isWarning: true);
        }
        return null;
      case AppCatalogStatus.updateAvailable:
        if (!online) {
          return const _Explainer(text: _offlineExplainer);
        }
        if (blockedByPrivacyMode) {
          return const _Explainer(text: _privacyModeNonApkUpdateExplainer);
        }
        if (unmetWarning != null) {
          return _Explainer(text: unmetWarning, isWarning: true);
        }
        final installed = appState.installedPackage;
        if (installed == null) {
          return null;
        }
        final installedLabel = formatInstalledVersion(
          installed.versionCode,
          entry.changelogs,
        );
        return _Explainer(text: 'Installed $installedLabel');
      case AppCatalogStatus.installed:
      case AppCatalogStatus.queued:
      case AppCatalogStatus.downloading:
      case AppCatalogStatus.verifying:
      case AppCatalogStatus.installing:
      case AppCatalogStatus.awaitingConfirm:
        return null;
      case AppCatalogStatus.failed:
        if (task?.needsInstallPermission ?? false) {
          return const _Explainer(
            text: _installPermissionExplainer,
            isWarning: true,
          );
        }
        return _Explainer(
          text: task?.resolvedErrorMessage ?? InstallFailureReason.unknown.defaultUserMessage,
          isWarning: true,
        );
      case AppCatalogStatus.otherSource:
        return const _Explainer(text: _otherSourceExplainer);
    }
  }
}

class _InstallStars extends CustomPainter {
  _InstallStars(this.burst) : super(repaint: burst);

  final Animation<double> burst;

  @override
  void paint(Canvas canvas, Size size) {
    if (!burst.isAnimating) return;
    final paint = Paint();
    for (var i = 0; i < 8; i++) {
      final t = ((burst.value - (i % 3) * 0.06) / 0.88).clamp(0.0, 1.0);
      if (t <= 0 || t >= 1) continue;
      final distance = Curves.easeOutCubic.transform(t);
      final x = size.width * (0.5 + ((i % 4) - 1.5) * (0.17 + distance * 0.11));
      final y = size.height / 2 + (i.isEven == (i < 4) ? 1 : -1) * (17 + distance * (i < 4 ? 25 : 19));
      final r = math.sin(math.pi * math.sqrt(t)) * (i < 4 ? 5 : 3);
      paint.color = i < 4 ? TshopBrand.accentBright : TshopBrand.good;
      canvas.drawPath(
        Path()
          ..moveTo(x, y - r)
          ..quadraticBezierTo(x, y, x + r, y)
          ..quadraticBezierTo(x, y, x, y + r)
          ..quadraticBezierTo(x, y, x - r, y)
          ..quadraticBezierTo(x, y, x, y - r),
        paint,
      );
    }
  }

  @override
  bool shouldRepaint(_InstallStars oldDelegate) => oldDelegate.burst != burst;
}

class _Explainer {
  const _Explainer({
    required this.text,
    this.isWarning = false,
  });

  final String text;
  final bool isWarning;
}

class _ExplainerText extends StatelessWidget {
  const _ExplainerText({
    required this.text,
    required this.color,
    required this.textAlign,
  });

  final String text;
  final Color color;
  final TextAlign textAlign;

  @override
  Widget build(BuildContext context) {
    final style = Theme.of(context).textTheme.labelSmall;
    return Text(
      text,
      textAlign: textAlign,
      maxLines: 3,
      overflow: TextOverflow.ellipsis,
      style: style?.copyWith(color: color, height: _explainerLineHeightFactor),
    );
  }
}
