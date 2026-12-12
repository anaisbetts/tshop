import 'dart:async';
import 'dart:math' as math;
import 'dart:ui' show lerpDouble;

import 'package:cached_network_image/cached_network_image.dart';
import 'package:flutter/foundation.dart' show listEquals;
import 'package:flutter/services.dart';
import 'package:flutter_cache_manager/flutter_cache_manager.dart';
import 'package:flutter_hooks/flutter_hooks.dart';
import 'package:go_router/go_router.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tshop/src/catalog/catalog_models.dart';
import 'package:tshop/src/catalog/catalog_provider.dart';
import 'package:tshop/src/features/detail/detail_art.dart';
import 'package:tshop/src/features/detail/detail_primary_action.dart';
import 'package:tshop/src/features/detail/variant_choice_dialog.dart';
import 'package:tshop/src/images/app_image_cache.dart';
import 'package:tshop/src/input/gamepad_action.dart';
import 'package:tshop/src/input/gamepad_scope.dart';
import 'package:tshop/src/install/app_install_state.dart';
import 'package:tshop/src/install/install_queue_provider.dart';
import 'package:tshop/src/logging/app_talker.dart';
import 'package:tshop/src/theme/tshop_tokens.dart';
import 'package:tshop/src/theme/widgets/focus_breath.dart';
import 'package:tshop/src/theme/widgets/pad_glyph.dart';
import 'package:tshop/src/theme/widgets/tshop_chrome.dart';
import 'package:tshop/src/theme/widgets/tshop_surfaces.dart';
import 'package:tshop/src/theme/widgets/tshop_tile.dart';
import 'package:tshop/src/theme/widgets/tshop_wallpaper.dart';
import 'package:url_launcher/url_launcher.dart';

const double _compactWidthBreakpoint = 660;
const double _wideHeaderTopExpanded = 66;
const double _compactHeaderTopExpanded = 56;
const double _headerTopCollapsed = 4;
const double _wideTileExpanded = 104;
const double _wideTileCollapsed = 40;
const double _compactTileExpanded = 88;
const double _compactTileCollapsed = 38;
const double _wideTileRadiusExpanded = 24;
const double _wideTileRadiusCollapsed = 10;
const double _compactTileRadiusExpanded = 20;
const double _compactTileRadiusCollapsed = 10;
const double _compactHeaderActionGap = 12;
const double _primaryActionHeight = 40;
const double _headerCollapsedContentHeight = 44;
const double _headerCardVerticalPadCollapsed = 6;
const double _headerCardHorizontalPadCollapsed = 10;
const double _headerBottomMarginExpanded = 8;
const double _headerBottomMarginCollapsed = 6;
const double _headerHorizontalInsetExpanded = 20;
const double _headerHorizontalInsetCollapsed = 14;
const double _wideHeaderMaxExtent = _wideHeaderTopExpanded + _wideTileExpanded + _headerBottomMarginExpanded;
const double _compactHeaderMaxExtent =
    _compactHeaderTopExpanded + _compactTileExpanded + _compactHeaderActionGap + _primaryActionHeight + _headerBottomMarginExpanded;
const double _headerMinExtent =
    _headerTopCollapsed + _headerCardVerticalPadCollapsed * 2 + _headerCollapsedContentHeight + _headerBottomMarginCollapsed;

const double _wideShotWidth = 156;
const double _compactShotWidth = 150;
const double _shotAspectRatio = 16 / 9;
const double _shotGap = 10;
const double _screenshotStripTopPad = 4;
const double _screenshotStripBottomPad = 12;
const double _pageScrollStep = 120;
const double _heroBannerBaseHeight = 250;
const double _heroBannerExtraFadeRange = 64;
const double _heroBannerParallaxFactor = 0.5;
const double _heroBannerMaxParallax = 140;
const double _bottomFadeHeight = 22;
const double _bottomFadeDistance = 24;
const int _placeholderShotCount = 4;

const BoxShadow _detailTileDropShadow = BoxShadow(
  color: Color(0x4D0A0E18),
  offset: Offset(0, 10),
  blurRadius: 24,
);

/// Callback invoked when [DetailPage] launches an external URL.
typedef UrlLauncherCallback = Future<bool> Function(Uri uri);

/// Active gamepad focus zone on [DetailPage].
@immutable
sealed class DetailFocusZone {
  /// Creates a focus zone.
  const DetailFocusZone();
}

/// Focus rests on the primary action pill (Install, Update, Open, etc.).
final class DetailFocusPrimaryAction extends DetailFocusZone {
  /// Creates the primary-action focus zone.
  const DetailFocusPrimaryAction();

  @override
  bool operator ==(Object other) => other is DetailFocusPrimaryAction;

  @override
  int get hashCode => runtimeType.hashCode;
}

/// Focus rests on the screenshot thumbnail at [index].
final class DetailFocusScreenshot extends DetailFocusZone {
  /// Creates a screenshot focus zone for [index].
  const DetailFocusScreenshot(this.index);

  /// Zero-based index into the entry's screenshot list.
  final int index;

  @override
  bool operator ==(Object other) => other is DetailFocusScreenshot && other.index == index;

  @override
  int get hashCode => Object.hash(runtimeType, index);
}

/// Full-bleed app detail screen with hero banner, collapsing sticky header,
/// focusable screenshot strip, and three-column info cards.
class DetailPage extends HookConsumerWidget {
  /// Creates a detail page for the catalog entry matching [packageName].
  const DetailPage({
    required this.packageName,
    super.key,
    this.onLaunchUrl,
  });

  /// Android package name identifying the entry to display.
  final String packageName;

  /// Optional URL launcher override for testing external links.
  final UrlLauncherCallback? onLaunchUrl;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final catalogAsync = ref.watch(catalogProvider);
    final appState = ref.watch(resolvedAppStateProvider(packageName));
    final libraryCount = ref.watch(libraryBadgeCountProvider);
    final cacheManager = ref.watch(imageCacheProvider);
    final privacyMode = ref.watch(privacyModeProvider);

    final catalogState = catalogAsync.value;
    final online = !(catalogState?.isOffline ?? false);
    final focus = useState<DetailFocusZone>(const DetailFocusPrimaryAction());
    final choosingVariant = useState(false);
    final shotsScrollController = useScrollController();
    final pageScrollController = useScrollController();

    final screenshots = appState?.entry.screenshots ?? const <CatalogScreenshot>[];
    final compact = MediaQuery.sizeOf(context).width < _compactWidthBreakpoint;
    final shotWidth = compact ? _compactShotWidth : _wideShotWidth;
    final shotHeight = shotWidth / _shotAspectRatio;
    final headerMaxExtent = compact ? _compactHeaderMaxExtent : _wideHeaderMaxExtent;
    final collapseExtent = headerMaxExtent - _headerMinExtent;
    final screenshotsHiddenOffset = collapseExtent + _screenshotStripTopPad + shotHeight * 0.55;

    useEffect(() {
      if (pageScrollController.hasClients) {
        pageScrollController.jumpTo(0);
      }
      return null;
    }, <Object>[packageName]);

    useEffect(() {
      final current = focus.value;
      if (current is DetailFocusScreenshot) {
        if (screenshots.isEmpty) {
          focus.value = const DetailFocusPrimaryAction();
        } else if (current.index >= screenshots.length) {
          focus.value = DetailFocusScreenshot(screenshots.length - 1);
        }
      }
      return null;
    }, <Object>[screenshots.length]);

    useEffect(() {
      void syncFocusWithScroll() {
        if (!pageScrollController.hasClients) {
          return;
        }
        if (pageScrollController.offset >= screenshotsHiddenOffset && focus.value is DetailFocusScreenshot) {
          focus.value = const DetailFocusPrimaryAction();
        }
      }

      pageScrollController.addListener(syncFocusWithScroll);
      return () => pageScrollController.removeListener(syncFocusWithScroll);
    }, <Object>[pageScrollController, screenshotsHiddenOffset]);

    void goBack() {
      if (context.canPop()) {
        context.pop();
      } else {
        context.go('/');
      }
    }

    Future<void> openExternalUrl(String rawUrl) async {
      final uri = Uri.tryParse(rawUrl.trim());
      if (uri == null || !uri.hasScheme) {
        return;
      }
      final launcher = onLaunchUrl ?? _defaultLaunchUrl;
      try {
        await launcher(uri);
      } on Object catch (error, stackTrace) {
        ref.read(talkerProvider).warning('Failed to launch external URL $uri', error, stackTrace);
      }
    }

    if (appState == null) {
      return TshopGamepadScope(
        onAction: (action) {
          switch (action) {
            case GamepadAction.back:
              goBack();
            case GamepadAction.tabPrev:
              context.go('/settings');
            case GamepadAction.tabNext:
              context.go('/library');
            case GamepadAction.up:
            case GamepadAction.down:
            case GamepadAction.left:
            case GamepadAction.right:
            case GamepadAction.confirm:
            case GamepadAction.secondary:
            case GamepadAction.searchOrRetry:
            case GamepadAction.menu:
              break;
          }
        },
        child: _DetailStatusScaffold(
          libraryCount: libraryCount,
          online: online,
          message: catalogAsync.isLoading ? 'Loading app details…' : 'App not found in the catalog.',
          onDestination: (dest) => _navigateToDestination(context, dest),
          onBack: goBack,
        ),
      );
    }

    final entry = appState.entry;
    final appName = entry.name.resolve();
    final categoryLabel = _resolveCategoryLabel(
      entry.category,
      catalogState?.catalog.categories ?? const <CatalogCategoryFrame>[],
    );
    final capabilityDefs = catalogState?.catalog.capabilityTags ?? const <CatalogCapabilityTag>[];
    final unmetCapabilityLabels = resolveCapabilityLabels(
      appState.unmetCapabilities,
      capabilityDefs,
    );
    final canUninstall =
        _isInstalledStatus(appState.status) ||
        (appState.status == AppCatalogStatus.failed && (appState.activeTask?.isOtherSourceFailure ?? false));
    final blockedByPrivacyMode = appState.isBlockedByPrivacyMode(privacyMode: privacyMode);

    void handleInstallOrUpdate() {
      if (!online || blockedByPrivacyMode) {
        return;
      }
      if (appState.needsUserChoice && appState.compatibleVariants.length > 1) {
        choosingVariant.value = true;
        return;
      }
      unawaited(ref.read(installQueueProvider.notifier).enqueueInstall(entry));
    }

    void handleOpenApp() {
      unawaited(
        ref.read(installQueueProvider.notifier).openApp(entry.packageName),
      );
    }

    void handleGoToLibrary() {
      context.go('/library');
    }

    void handleOpenSettings() {
      final notifier = ref.read(installQueueProvider.notifier);
      unawaited(notifier.openInstallPermissionSettings());
      notifier.dismissFailed(entry.packageName);
    }

    void handleRetry() {
      unawaited(ref.read(installQueueProvider.notifier).retryTask(entry));
    }

    void handleUninstall() {
      final notifier = ref.read(installQueueProvider.notifier);
      unawaited(notifier.uninstallApp(entry.packageName));
      if (appState.status == AppCatalogStatus.failed && (appState.activeTask?.isOtherSourceFailure ?? false)) {
        notifier.dismissFailed(entry.packageName);
      }
    }

    void handleGoToPublisher() {
      final url = entry.landing?.url;
      final target = (url != null && url.isNotEmpty) ? url : entry.homepageUrl;
      unawaited(openExternalUrl(target));
    }

    void activatePrimaryAction() {
      switch (appState.status) {
        case AppCatalogStatus.landing:
          handleGoToPublisher();
        case AppCatalogStatus.available:
        case AppCatalogStatus.updateAvailable:
          handleInstallOrUpdate();
        case AppCatalogStatus.installed:
          handleOpenApp();
        case AppCatalogStatus.awaitingConfirm:
          handleGoToLibrary();
        case AppCatalogStatus.failed:
          if (appState.activeTask?.needsInstallPermission ?? false) {
            handleOpenSettings();
          } else if (appState.activeTask?.isOtherSourceFailure ?? false) {
            handleUninstall();
          } else {
            handleRetry();
          }
        case AppCatalogStatus.otherSource:
          handleUninstall();
        case AppCatalogStatus.queued:
        case AppCatalogStatus.downloading:
        case AppCatalogStatus.verifying:
        case AppCatalogStatus.installing:
          break;
      }
    }

    void openScreenshot(int index) {
      if (screenshots.isEmpty) {
        return;
      }
      final clamped = index.clamp(0, screenshots.length - 1);
      unawaited(context.push('/app/$packageName/screenshots/$clamped'));
    }

    final scrollDuration = MediaQuery.disableAnimationsOf(context) ? Duration.zero : const Duration(milliseconds: 160);
    final punchTick = useState<int>(0);

    void focusScreenshot(int index) {
      focus.value = DetailFocusScreenshot(index);
      _scrollThumbnailIntoView(shotsScrollController, index, shotWidth, scrollDuration);
      if (pageScrollController.hasClients && pageScrollController.offset > collapseExtent) {
        pageScrollController.position.moveTo(
          collapseExtent,
          duration: scrollDuration,
          curve: Curves.easeOut,
        );
      }
    }

    void handleGamepadAction(GamepadAction action) {
      switch (action) {
        case GamepadAction.back:
          goBack();
        case GamepadAction.down:
          final currentOffset = pageScrollController.hasClients ? pageScrollController.offset : 0.0;
          if (focus.value is DetailFocusPrimaryAction && screenshots.isNotEmpty && currentOffset < screenshotsHiddenOffset) {
            unawaited(HapticFeedback.selectionClick());
            focusScreenshot(0);
          } else {
            final target = _nudgeScroll(pageScrollController, _pageScrollStep, scrollDuration);
            if (target != null && target >= screenshotsHiddenOffset && focus.value is DetailFocusScreenshot) {
              focus.value = const DetailFocusPrimaryAction();
            }
          }
        case GamepadAction.up:
          final currentOffset = pageScrollController.hasClients ? pageScrollController.offset : 0.0;
          if (currentOffset > 0.5) {
            _nudgeScroll(pageScrollController, -_pageScrollStep, scrollDuration);
          } else if (focus.value is DetailFocusScreenshot) {
            unawaited(HapticFeedback.selectionClick());
            focus.value = const DetailFocusPrimaryAction();
          }
        case GamepadAction.left:
          if (focus.value case DetailFocusScreenshot(:final index)) {
            final next = math.max(0, index - 1);
            if (next != index) {
              unawaited(HapticFeedback.selectionClick());
              focusScreenshot(next);
            } else {
              unawaited(HapticFeedback.lightImpact());
            }
          }
        case GamepadAction.right:
          if (focus.value case DetailFocusScreenshot(:final index)) {
            final next = math.min(screenshots.length - 1, index + 1);
            if (next != index) {
              unawaited(HapticFeedback.selectionClick());
              focusScreenshot(next);
            } else {
              unawaited(HapticFeedback.lightImpact());
            }
          }
        case GamepadAction.confirm:
          punchTick.value++;
          unawaited(HapticFeedback.lightImpact());
          switch (focus.value) {
            case DetailFocusPrimaryAction():
              activatePrimaryAction();
            case DetailFocusScreenshot(:final index):
              openScreenshot(index);
          }
        case GamepadAction.secondary:
          if (entry.homepageUrl.isNotEmpty) {
            unawaited(openExternalUrl(entry.homepageUrl));
          }
        case GamepadAction.menu:
          if (canUninstall) {
            handleUninstall();
          }
        case GamepadAction.tabPrev:
          context.go('/settings');
        case GamepadAction.tabNext:
          context.go('/library');
        case GamepadAction.searchOrRetry:
          if (appState.status == AppCatalogStatus.failed) {
            handleRetry();
          }
      }
    }

    final activeFocus = focus.value;
    final primaryActionDisabledByPrivacyMode =
        blockedByPrivacyMode && (appState.status == AppCatalogStatus.available || appState.status == AppCatalogStatus.updateAvailable);
    final leftLegend = <LegendItem>[
      ?switch (activeFocus) {
        DetailFocusPrimaryAction() when !primaryActionDisabledByPrivacyMode => LegendItem(
          button: PadButton.a,
          label: 'Select',
          onTap: activatePrimaryAction,
        ),
        DetailFocusPrimaryAction() => null,
        DetailFocusScreenshot(:final index) => LegendItem(
          button: PadButton.a,
          label: 'View',
          onTap: () => openScreenshot(index),
        ),
      },
      if (screenshots.isNotEmpty) const LegendItem(button: PadButton.dpad, label: 'Screenshots'),
      if (entry.homepageUrl.isNotEmpty)
        LegendItem(
          button: PadButton.x,
          label: 'Upstream page',
          onTap: () => unawaited(openExternalUrl(entry.homepageUrl)),
        ),
    ];

    final topSafeInset = MediaQuery.paddingOf(context).top;

    return TshopGamepadScope(
      enabled: !choosingVariant.value,
      onAction: handleGamepadAction,
      child: Scaffold(
        backgroundColor: Colors.transparent,
        body: TshopWallpaper(
          child: Stack(
            fit: StackFit.expand,
            children: [
              Positioned(
                top: 0,
                left: 0,
                right: 0,
                child: _DetailHeroBannerLayer(
                  controller: pageScrollController,
                  collapseExtent: collapseExtent,
                  entry: entry,
                  cacheManager: cacheManager,
                  topInset: topSafeInset,
                ),
              ),
              SafeArea(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Padding(
                      padding: const EdgeInsets.fromLTRB(14, 10, 14, 0),
                      child: TshopTopBar(
                        destination: TshopDestination.browse,
                        libraryCount: libraryCount,
                        online: online,
                        onDestination: (dest) => _navigateToDestination(context, dest),
                      ),
                    ),
                    Expanded(
                      child: _ScrollEdgeFade(
                        controller: pageScrollController,
                        child: CustomScrollView(
                          controller: pageScrollController,
                          slivers: [
                            SliverPersistentHeader(
                              pinned: true,
                              delegate: _DetailHeaderSliverDelegate(
                                appState: appState,
                                appName: appName,
                                categoryLabel: categoryLabel,
                                online: online,
                                privacyMode: privacyMode,
                                compact: compact,
                                actionFocused: focus.value is DetailFocusPrimaryAction && !choosingVariant.value,
                                punchTick: punchTick.value,
                                unmetCapabilityLabels: unmetCapabilityLabels,
                                cacheManager: cacheManager,
                                onInstallOrUpdate: handleInstallOrUpdate,
                                onOpen: handleOpenApp,
                                onGoToLibrary: handleGoToLibrary,
                                onOpenSettings: handleOpenSettings,
                                onRetry: handleRetry,
                                onUninstallOtherSource: handleUninstall,
                                onGoToPublisher: handleGoToPublisher,
                              ),
                            ),
                            SliverToBoxAdapter(
                              child: _DetailRouteReveal(
                                start: 0.18,
                                child: _CollapsibleScreenshotStrip(
                                  pageScrollController: pageScrollController,
                                  collapseExtent: collapseExtent,
                                  shotHeight: shotHeight,
                                  child: Padding(
                                    padding: const EdgeInsets.only(
                                      top: _screenshotStripTopPad,
                                      bottom: _screenshotStripBottomPad,
                                    ),
                                    child: _DetailScreenshotStrip(
                                      packageName: packageName,
                                      screenshots: screenshots,
                                      focusedIndex: switch (focus.value) {
                                        DetailFocusScreenshot(:final index) when !choosingVariant.value => index,
                                        _ => null,
                                      },
                                      punchTick: punchTick.value,
                                      shotWidth: shotWidth,
                                      controller: shotsScrollController,
                                      cacheManager: cacheManager,
                                      onHover: (index) => focus.value = DetailFocusScreenshot(
                                        index,
                                      ),
                                      onTap: openScreenshot,
                                    ),
                                  ),
                                ),
                              ),
                            ),
                            SliverPadding(
                              padding: const EdgeInsets.fromLTRB(
                                _headerHorizontalInsetExpanded,
                                2,
                                _headerHorizontalInsetExpanded,
                                24,
                              ),
                              sliver: SliverToBoxAdapter(
                                child: _DetailRouteReveal(
                                  start: 0.34,
                                  child: _DetailCardsGrid(
                                    appState: appState,
                                    unmetCapabilityLabels: unmetCapabilityLabels,
                                    compact: compact,
                                  ),
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                    Padding(
                      padding: const EdgeInsets.fromLTRB(14, 6, 14, 8),
                      child: TshopLegend(
                        left: leftLegend,
                        right: <LegendItem>[
                          LegendItem(
                            button: PadButton.b,
                            label: 'Back',
                            onTap: goBack,
                          ),
                        ],
                        middle: canUninstall
                            ? TshopLegendHint(
                                item: LegendItem(
                                  button: PadButton.plus,
                                  label: 'Uninstall',
                                  onTap: handleUninstall,
                                ),
                              )
                            : null,
                      ),
                    ),
                  ],
                ),
              ),
              if (choosingVariant.value && appState.compatibleVariants.isNotEmpty)
                Positioned.fill(
                  child: VariantChoiceDialog(
                    appName: appName,
                    variants: appState.compatibleVariants,
                    privacyMode: privacyMode,
                    onSelected: (variant) {
                      choosingVariant.value = false;
                      unawaited(
                        ref.read(installQueueProvider.notifier).enqueueInstall(entry, variantOverride: variant),
                      );
                    },
                    onCancel: () => choosingVariant.value = false,
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class _DetailHeaderSliverDelegate extends SliverPersistentHeaderDelegate {
  const _DetailHeaderSliverDelegate({
    required this.appState,
    required this.appName,
    required this.categoryLabel,
    required this.online,
    required this.privacyMode,
    required this.compact,
    required this.actionFocused,
    required this.punchTick,
    required this.unmetCapabilityLabels,
    required this.cacheManager,
    required this.onInstallOrUpdate,
    required this.onOpen,
    required this.onGoToLibrary,
    required this.onOpenSettings,
    required this.onRetry,
    required this.onUninstallOtherSource,
    required this.onGoToPublisher,
  });

  final ResolvedAppState appState;
  final String appName;
  final String categoryLabel;
  final bool online;
  final bool privacyMode;
  final bool compact;
  final bool actionFocused;
  final int punchTick;
  final List<String> unmetCapabilityLabels;
  final BaseCacheManager cacheManager;
  final VoidCallback onInstallOrUpdate;
  final VoidCallback onOpen;
  final VoidCallback onGoToLibrary;
  final VoidCallback onOpenSettings;
  final VoidCallback onRetry;
  final VoidCallback onUninstallOtherSource;
  final VoidCallback onGoToPublisher;

  @override
  double get maxExtent => compact ? _compactHeaderMaxExtent : _wideHeaderMaxExtent;

  @override
  double get minExtent => _headerMinExtent;

  @override
  Widget build(
    BuildContext context,
    double shrinkOffset,
    bool overlapsContent,
  ) {
    final collapseRange = maxExtent - minExtent;
    final t = collapseRange <= 0 ? 1.0 : (shrinkOffset / collapseRange).clamp(0.0, 1.0);
    final backdropT = Curves.easeOut.transform(
      ((t - 0.2) / 0.65).clamp(0.0, 1.0),
    );

    final entry = appState.entry;
    final tokens = context.tshop;
    final textTheme = Theme.of(context).textTheme;

    final topSpacer = lerpDouble(
      compact ? _compactHeaderTopExpanded : _wideHeaderTopExpanded,
      _headerTopCollapsed,
      t,
    )!;
    final bottomMargin = lerpDouble(
      _headerBottomMarginExpanded,
      _headerBottomMarginCollapsed,
      t,
    )!;
    final horizontalInset = lerpDouble(
      _headerHorizontalInsetExpanded,
      _headerHorizontalInsetCollapsed,
      backdropT,
    )!;
    final cardHorizontalPad = lerpDouble(
      0,
      _headerCardHorizontalPadCollapsed,
      t,
    )!;
    final cardVerticalPad = lerpDouble(
      0,
      _headerCardVerticalPadCollapsed,
      t,
    )!;
    final tileSize = lerpDouble(
      compact ? _compactTileExpanded : _wideTileExpanded,
      compact ? _compactTileCollapsed : _wideTileCollapsed,
      t,
    )!;
    final tileRadius = lerpDouble(
      compact ? _compactTileRadiusExpanded : _wideTileRadiusExpanded,
      compact ? _compactTileRadiusCollapsed : _wideTileRadiusCollapsed,
      t,
    )!;
    final tileBorderSpread = lerpDouble(4, 0, t)!;
    final rowSpacing = lerpDouble(16, compact ? 10 : 12, t)!;
    final titleFontSize = lerpDouble(26, compact ? 15.5 : 16, t)!;
    final metaFontSize = lerpDouble(12, 10.5, t)!;
    final titleMetaGap = lerpDouble(4, 1, t)!;
    final titleBottomPad = lerpDouble(4, 0, t)!;
    final actionBottomPad = lerpDouble(4, 0, t)!;

    final gradient = parseBackdropGradient(
      entry.tile.backdropColors,
      entry.tile.backdropAngle,
    );

    final tile = DecoratedBox(
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(tileRadius),
        boxShadow: <BoxShadow>[
          BoxShadow(
            color: _detailTileDropShadow.color.withValues(
              alpha: _detailTileDropShadow.color.a * lerpDouble(1, 0.25, t)!,
            ),
            offset: Offset(0, lerpDouble(10, 3, t)!),
            blurRadius: lerpDouble(24, 8, t)!,
          ),
          if (tileBorderSpread > 0.05) BoxShadow(color: tokens.focusGap, spreadRadius: tileBorderSpread),
        ],
      ),
      child: entry.tile.iconUrl.isNotEmpty
          ? TshopTile(
              packageName: entry.packageName,
              icon: CachedNetworkImageProvider(
                entry.tile.iconUrl,
                cacheManager: cacheManager,
              ),
              backdrop: gradient,
              iconScale: entry.tile.iconScale,
              size: tileSize,
              radius: tileRadius,
              semanticLabel: appName,
            )
          : tileHero(
              context,
              entry.packageName,
              Container(
                width: tileSize,
                height: tileSize,
                decoration: BoxDecoration(
                  gradient: gradient,
                  borderRadius: BorderRadius.circular(tileRadius),
                ),
                foregroundDecoration: BoxDecoration(
                  gradient: tileSheen,
                  borderRadius: BorderRadius.circular(tileRadius),
                ),
              ),
            ),
    );

    final versionText = entry.rehostMode == RehostMode.landing || entry.release == null
        ? null
        : _formatVersionTag(entry.release!.versionName);
    final metaStyle = textTheme.labelMedium?.copyWith(fontSize: metaFontSize);
    final dotStyle = metaStyle?.copyWith(color: tokens.ink3);

    final titleColumn = Padding(
      padding: EdgeInsets.only(bottom: titleBottomPad),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        spacing: titleMetaGap,
        children: [
          Text(
            appName,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: textTheme.displaySmall?.copyWith(
              color: tokens.ink,
              fontSize: titleFontSize,
            ),
          ),
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            physics: const NeverScrollableScrollPhysics(),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              spacing: 6,
              children: [
                Text(entry.publisher, style: metaStyle),
                Text('•', style: dotStyle),
                Text(categoryLabel, style: metaStyle),
                if (versionText != null) ...[
                  Text('•', style: dotStyle),
                  Text(versionText, style: metaStyle),
                ],
              ],
            ),
          ),
        ],
      ),
    );

    final primaryAction = DetailPrimaryAction(
      appState: appState,
      online: online,
      privacyMode: privacyMode,
      focused: actionFocused,
      unmetCapabilityLabels: unmetCapabilityLabels,
      onInstallOrUpdate: onInstallOrUpdate,
      onOpen: onOpen,
      onGoToLibrary: onGoToLibrary,
      onOpenSettings: onOpenSettings,
      onRetry: onRetry,
      onUninstallOtherSource: onUninstallOtherSource,
      onGoToPublisher: onGoToPublisher,
      compact: compact,
      collapseProgress: t,
      punchTick: punchTick,
    );

    final content = compact
        ? LayoutBuilder(
            builder: (context, constraints) {
              final easeT = Curves.easeInOut.transform(t);
              final topRowHeight = lerpDouble(
                _compactTileExpanded,
                _headerCollapsedContentHeight,
                t,
              )!;
              final reservedActionWidth = lerpDouble(
                0,
                math.min(208, constraints.maxWidth * 0.48),
                easeT,
              )!;
              final actionMaxWidth = lerpDouble(
                constraints.maxWidth,
                math.min(196, constraints.maxWidth * 0.45),
                easeT,
              )!;
              final actionAlignX = lerpDouble(
                -1,
                1,
                Curves.easeOutCubic.transform(t),
              )!;
              final actionAlignY = lerpDouble(
                1,
                0,
                Curves.easeInCubic.transform(t),
              )!;

              return Stack(
                clipBehavior: Clip.none,
                children: [
                  Positioned(
                    top: 0,
                    left: 0,
                    right: reservedActionWidth,
                    height: topRowHeight,
                    child: Row(
                      spacing: rowSpacing,
                      children: [
                        Align(
                          alignment: Alignment.lerp(
                            Alignment.bottomLeft,
                            Alignment.centerLeft,
                            t,
                          )!,
                          child: tile,
                        ),
                        Expanded(
                          child: Align(
                            alignment: Alignment.lerp(
                              Alignment.bottomLeft,
                              Alignment.centerLeft,
                              t,
                            )!,
                            child: titleColumn,
                          ),
                        ),
                      ],
                    ),
                  ),
                  Align(
                    alignment: Alignment(actionAlignX, actionAlignY),
                    child: ConstrainedBox(
                      constraints: BoxConstraints(maxWidth: actionMaxWidth),
                      child: primaryAction,
                    ),
                  ),
                ],
              );
            },
          )
        : Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            spacing: rowSpacing,
            children: [
              Align(
                alignment: Alignment.lerp(
                  Alignment.bottomLeft,
                  Alignment.centerLeft,
                  t,
                )!,
                child: tile,
              ),
              Expanded(
                child: Align(
                  alignment: Alignment.lerp(
                    Alignment.bottomLeft,
                    Alignment.centerLeft,
                    t,
                  )!,
                  child: titleColumn,
                ),
              ),
              Align(
                alignment: Alignment.lerp(
                  Alignment.bottomRight,
                  Alignment.centerRight,
                  t,
                )!,
                child: Padding(
                  padding: EdgeInsets.only(bottom: actionBottomPad),
                  child: primaryAction,
                ),
              ),
            ],
          );

    return SizedBox.expand(
      child: Stack(
        fit: StackFit.expand,
        children: [
          if (backdropT > 0.001)
            Positioned.fill(
              child: IgnorePointer(
                child: DecoratedBox(
                  decoration: BoxDecoration(
                    gradient: LinearGradient(
                      begin: Alignment.topCenter,
                      end: Alignment.bottomCenter,
                      colors: <Color>[
                        tokens.wallTop.withValues(alpha: 0.96 * backdropT),
                        tokens.wallTop.withValues(alpha: 0.82 * backdropT),
                        tokens.wallTop.withValues(alpha: 0),
                      ],
                      stops: const <double>[0, 0.72, 1],
                    ),
                  ),
                ),
              ),
            ),
          Padding(
            padding: EdgeInsets.fromLTRB(
              horizontalInset,
              topSpacer,
              horizontalInset,
              bottomMargin,
            ),
            child: DecoratedBox(
              decoration: BoxDecoration(
                color: Color.lerp(
                  Colors.transparent,
                  tokens.card.withValues(alpha: 0.94),
                  backdropT,
                ),
                borderRadius: BorderRadius.circular(
                  lerpDouble(0, TshopMetrics.cardRadius, backdropT)!,
                ),
                border: backdropT > 0.001
                    ? Border.all(
                        color: tokens.hairline.withValues(
                          alpha: tokens.hairline.a * backdropT,
                        ),
                      )
                    : null,
                boxShadow: BoxShadow.lerpList(
                  const <BoxShadow>[],
                  tokens.shelfShadow,
                  backdropT,
                ),
              ),
              child: Padding(
                padding: EdgeInsets.symmetric(
                  horizontal: cardHorizontalPad,
                  vertical: cardVerticalPad,
                ),
                child: content,
              ),
            ),
          ),
        ],
      ),
    );
  }

  @override
  bool shouldRebuild(covariant _DetailHeaderSliverDelegate oldDelegate) {
    return appState != oldDelegate.appState ||
        appName != oldDelegate.appName ||
        categoryLabel != oldDelegate.categoryLabel ||
        online != oldDelegate.online ||
        privacyMode != oldDelegate.privacyMode ||
        compact != oldDelegate.compact ||
        actionFocused != oldDelegate.actionFocused ||
        punchTick != oldDelegate.punchTick ||
        !listEquals(unmetCapabilityLabels, oldDelegate.unmetCapabilityLabels) ||
        cacheManager != oldDelegate.cacheManager;
  }
}

class _DetailHeroBannerLayer extends StatelessWidget {
  const _DetailHeroBannerLayer({
    required this.controller,
    required this.collapseExtent,
    required this.entry,
    required this.cacheManager,
    required this.topInset,
  });

  final ScrollController controller;
  final double collapseExtent;
  final CatalogEntry entry;
  final BaseCacheManager cacheManager;
  final double topInset;

  @override
  Widget build(BuildContext context) {
    final banner = DetailHeroBanner(
      entry: entry,
      cacheManager: cacheManager,
      height: _heroBannerBaseHeight + topInset,
    );

    return AnimatedBuilder(
      animation: controller,
      child: banner,
      builder: (context, child) {
        final offset = _scrollOffsetOf(controller);
        final fadeRange = collapseExtent + _heroBannerExtraFadeRange;
        final fadeT = (offset / fadeRange).clamp(0.0, 1.0);
        final opacity = (1.0 - Curves.easeOut.transform(fadeT)).clamp(0.0, 1.0);
        final translateY = MediaQuery.disableAnimationsOf(context)
            ? 0.0
            : -(offset * _heroBannerParallaxFactor).clamp(
                0.0,
                _heroBannerMaxParallax,
              );

        return IgnorePointer(
          child: Opacity(
            opacity: opacity,
            child: Transform.translate(
              offset: Offset(0, translateY),
              child: child,
            ),
          ),
        );
      },
    );
  }
}

class _CollapsibleScreenshotStrip extends StatelessWidget {
  const _CollapsibleScreenshotStrip({
    required this.pageScrollController,
    required this.collapseExtent,
    required this.shotHeight,
    required this.child,
  });

  final ScrollController pageScrollController;
  final double collapseExtent;
  final double shotHeight;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final fadeSpan = shotHeight + _screenshotStripTopPad + _screenshotStripBottomPad;
    return AnimatedBuilder(
      animation: pageScrollController,
      child: child,
      builder: (context, stripChild) {
        final offset = _scrollOffsetOf(pageScrollController);
        final tuckT = ((offset - collapseExtent) / fadeSpan).clamp(0.0, 1.0);
        final opacity = (1.0 - Curves.easeIn.transform(tuckT)).clamp(0.0, 1.0);
        final scale = lerpDouble(1.0, 0.94, tuckT)!;

        return Opacity(
          opacity: opacity,
          child: Transform.scale(
            scale: scale,
            alignment: Alignment.bottomCenter,
            child: stripChild,
          ),
        );
      },
    );
  }
}

class _DetailRouteReveal extends StatelessWidget {
  const _DetailRouteReveal({
    required this.start,
    required this.child,
  });

  final double start;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final animation = ModalRoute.of(context)?.animation;
    if (animation == null || MediaQuery.disableAnimationsOf(context)) {
      return child;
    }
    return AnimatedBuilder(
      animation: animation,
      builder: (context, inner) {
        final raw = ((animation.value - start) / (1 - start)).clamp(0.0, 1.0);
        final t = Curves.easeOutCubic.transform(raw);
        return Opacity(
          opacity: t,
          child: Transform.translate(
            offset: Offset(0, 10 * (1 - t)),
            child: inner,
          ),
        );
      },
      child: child,
    );
  }
}

class _DetailScreenshotStrip extends StatelessWidget {
  const _DetailScreenshotStrip({
    required this.packageName,
    required this.screenshots,
    required this.focusedIndex,
    required this.punchTick,
    required this.shotWidth,
    required this.controller,
    required this.cacheManager,
    required this.onHover,
    required this.onTap,
  });

  final String packageName;
  final List<CatalogScreenshot> screenshots;
  final int? focusedIndex;
  final int punchTick;
  final double shotWidth;
  final ScrollController controller;
  final BaseCacheManager cacheManager;
  final ValueChanged<int> onHover;
  final ValueChanged<int> onTap;

  @override
  Widget build(BuildContext context) {
    final shotHeight = shotWidth / _shotAspectRatio;
    return SizedBox(
      height: shotHeight,
      child: SingleChildScrollView(
        controller: controller,
        scrollDirection: Axis.horizontal,
        clipBehavior: Clip.none,
        padding: const EdgeInsets.symmetric(
          horizontal: _headerHorizontalInsetExpanded,
        ),
        child: Row(
          spacing: _shotGap,
          children: screenshots.isNotEmpty
              ? <Widget>[
                  for (var i = 0; i < screenshots.length; i++)
                    _ScreenshotThumb(
                      packageName: packageName,
                      screenshot: screenshots[i],
                      index: i,
                      width: shotWidth,
                      height: shotHeight,
                      focused: focusedIndex == i,
                      punchTick: punchTick,
                      cacheManager: cacheManager,
                      onHover: () => onHover(i),
                      onTap: () => onTap(i),
                    ),
                ]
              : <Widget>[
                  for (var i = 0; i < _placeholderShotCount; i++)
                    _EmptyScreenshotPlaceholder(
                      width: shotWidth,
                      height: shotHeight,
                    ),
                ],
        ),
      ),
    );
  }
}

class _ScreenshotThumb extends StatelessWidget {
  const _ScreenshotThumb({
    required this.packageName,
    required this.screenshot,
    required this.index,
    required this.width,
    required this.height,
    required this.focused,
    required this.punchTick,
    required this.cacheManager,
    required this.onHover,
    required this.onTap,
  });

  final String packageName;
  final CatalogScreenshot screenshot;
  final int index;
  final double width;
  final double height;
  final bool focused;
  final int punchTick;
  final BaseCacheManager cacheManager;
  final VoidCallback onHover;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.tshop;
    final radius = BorderRadius.circular(12);
    final placeholder = _EmptyScreenshotPlaceholder(
      width: width,
      height: height,
    );

    return Semantics(
      button: true,
      selected: focused,
      excludeSemantics: true,
      label: 'Screenshot ${index + 1}',
      child: MouseRegion(
        cursor: SystemMouseCursors.click,
        onEnter: (_) => onHover(),
        child: TshopLift(
          focused: focused,
          onTap: onTap,
          lift: 2,
          radius: radius,
          shadow: tokens.cardShadow,
          glossy: true,
          punchTick: punchTick,
          child: Container(
            width: width,
            height: height,
            decoration: BoxDecoration(color: Colors.black, borderRadius: radius),
            child: ClipRRect(
              borderRadius: radius,
              child: screenshotHero(
                context,
                packageName: packageName,
                index: index,
                child: CachedNetworkImage(
                  imageUrl: screenshot.thumbUrl,
                  cacheManager: cacheManager,
                  fit: BoxFit.cover,
                  placeholder: (context, url) => placeholder,
                  errorWidget: (context, url, error) => placeholder,
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _EmptyScreenshotPlaceholder extends StatelessWidget {
  const _EmptyScreenshotPlaceholder({
    required this.width,
    required this.height,
  });

  final double width;
  final double height;

  @override
  Widget build(BuildContext context) {
    final tokens = context.tshop;
    return Container(
      width: width,
      height: height,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        color: tokens.chip,
        borderRadius: BorderRadius.circular(12),
      ),
      child: Text(
        'Screenshot',
        style: Theme.of(context).textTheme.labelMedium?.copyWith(
          color: tokens.ink3,
        ),
      ),
    );
  }
}

class _ScrollEdgeFade extends HookWidget {
  const _ScrollEdgeFade({
    required this.controller,
    required this.child,
  });

  final ScrollController controller;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final fadeStrength = useValueNotifier<double>(0);

    void updateFade(ScrollMetrics metrics) {
      final next = (metrics.extentAfter / _bottomFadeDistance).clamp(0.0, 1.0);
      if ((fadeStrength.value - next).abs() > 0.005) {
        fadeStrength.value = next;
      }
    }

    useEffect(() {
      void syncFromController() {
        if (controller.hasClients && controller.position.hasContentDimensions) {
          updateFade(controller.position);
        }
      }

      controller.addListener(syncFromController);
      WidgetsBinding.instance.addPostFrameCallback((_) => syncFromController());
      return () => controller.removeListener(syncFromController);
    }, <Object>[controller]);

    return NotificationListener<ScrollNotification>(
      onNotification: (notification) {
        if (notification.depth == 0) {
          updateFade(notification.metrics);
        }
        return false;
      },
      child: NotificationListener<ScrollMetricsNotification>(
        onNotification: (notification) {
          if (notification.depth == 0) {
            updateFade(notification.metrics);
          }
          return false;
        },
        child: ValueListenableBuilder<double>(
          valueListenable: fadeStrength,
          child: child,
          builder: (context, strength, scrollChild) {
            return ShaderMask(
              blendMode: BlendMode.dstIn,
              shaderCallback: (bounds) {
                final fadeStop = bounds.height <= 0 ? 1.0 : (1.0 - _bottomFadeHeight / bounds.height).clamp(0.8, 1.0);
                return LinearGradient(
                  begin: Alignment.topCenter,
                  end: Alignment.bottomCenter,
                  colors: <Color>[
                    Colors.white,
                    Colors.white,
                    Colors.white.withValues(alpha: 1.0 - strength),
                  ],
                  stops: <double>[0, fadeStop, 1],
                ).createShader(bounds);
              },
              child: scrollChild,
            );
          },
        ),
      ),
    );
  }
}

class _DetailCardsGrid extends StatelessWidget {
  const _DetailCardsGrid({
    required this.appState,
    required this.unmetCapabilityLabels,
    required this.compact,
  });

  final ResolvedAppState appState;
  final List<String> unmetCapabilityLabels;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final entry = appState.entry;
    final tokens = context.tshop;
    final summary = entry.summary.resolve().trim();
    final paragraphs = entry.description.resolve().map((line) => line.trim()).where((line) => line.isNotEmpty).toList();
    final compatNotes = entry.compatNotes?.resolve().trim();

    final aboutCard = TshopCard(
      heading: 'About',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        spacing: 6,
        children: [
          if (summary.isNotEmpty)
            Text(
              summary,
              style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                fontWeight: FontWeight.w700,
                color: tokens.ink,
              ),
            ),
          for (final paragraph in paragraphs) Text(paragraph),
          if (compatNotes != null && compatNotes.isNotEmpty)
            Text(
              compatNotes,
              style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                color: tokens.ink2,
              ),
            ),
        ],
      ),
    );

    final release = entry.release;
    final changelogHeading = entry.rehostMode == RehostMode.landing || release == null ? 'Release notes' : 'New in ${release.versionName}';
    final changelogLines = entry.changelogs.isNotEmpty
        ? entry.changelogs.first.notes.resolve().map((line) => line.trim()).where((line) => line.isNotEmpty).toList()
        : const <String>[];

    final changelogCard = TshopCard(
      heading: changelogHeading,
      child: changelogLines.isNotEmpty
          ? Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              spacing: 4,
              children: [
                for (final line in changelogLines)
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    spacing: 6,
                    children: [
                      const Text('•'),
                      Expanded(child: Text(line)),
                    ],
                  ),
              ],
            )
          : const Text('Release notes from upstream.'),
    );

    final releasedText = release == null ? '-' : formatReleaseDate(release.releasedAt);
    final sizeText = entry.rehostMode == RehostMode.landing
        ? 'From the publisher'
        : (appState.selectedVariant == null ? '-' : formatByteSize(appState.selectedVariant!.sizeBytes));
    final installed = appState.installedPackage;
    final installedText = installed == null ? null : formatInstalledVersion(installed.versionCode, entry.changelogs);

    final detailsCard = TshopCard(
      heading: 'Details',
      child: _DetailFactsSection(
        releasedText: releasedText,
        sizeText: sizeText,
        installedText: installedText,
        unmetCapabilityLabels: unmetCapabilityLabels,
      ),
    );

    if (compact) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        spacing: 10,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            spacing: 10,
            children: [
              Expanded(flex: 13, child: aboutCard),
              Expanded(flex: 10, child: changelogCard),
            ],
          ),
          detailsCard,
        ],
      );
    }

    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      spacing: 10,
      children: [
        Expanded(flex: 14, child: aboutCard),
        Expanded(flex: 10, child: changelogCard),
        Expanded(flex: 10, child: detailsCard),
      ],
    );
  }
}

class _DetailFactsSection extends StatelessWidget {
  const _DetailFactsSection({
    required this.releasedText,
    required this.sizeText,
    required this.unmetCapabilityLabels,
    this.installedText,
  });

  final String releasedText;
  final String sizeText;
  final String? installedText;
  final List<String> unmetCapabilityLabels;

  @override
  Widget build(BuildContext context) {
    if (unmetCapabilityLabels.isEmpty) {
      return TshopFacts(<(String, String)>[
        ('Released', releasedText),
        ('Size', sizeText),
        if (installedText != null) ('Installed', installedText!),
        ('Needs', '✓ Nothing special'),
      ]);
    }

    final tokens = context.tshop;
    final style = Theme.of(context).textTheme.labelMedium;
    final rows = <(String, Widget)>[
      (
        'Released',
        Text(releasedText, style: style?.copyWith(color: tokens.ink)),
      ),
      (
        'Size',
        Text(sizeText, style: style?.copyWith(color: tokens.ink)),
      ),
      if (installedText != null)
        (
          'Installed',
          Text(installedText!, style: style?.copyWith(color: tokens.ink)),
        ),
      (
        'Needs',
        Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisSize: MainAxisSize.min,
          spacing: 2,
          children: [
            for (final label in unmetCapabilityLabels)
              Text(
                '✕ $label',
                style: style?.copyWith(color: TshopBrand.bad),
              ),
          ],
        ),
      ),
    ];

    return Table(
      defaultColumnWidth: const IntrinsicColumnWidth(),
      columnWidths: const <int, TableColumnWidth>{1: FlexColumnWidth()},
      children: [
        for (final (term, valueWidget) in rows)
          TableRow(
            children: [
              Padding(
                padding: const EdgeInsets.only(right: 12, bottom: 4),
                child: Text(term, style: style?.copyWith(color: tokens.ink3)),
              ),
              Padding(
                padding: const EdgeInsets.only(bottom: 4),
                child: valueWidget,
              ),
            ],
          ),
      ],
    );
  }
}

class _DetailStatusScaffold extends StatelessWidget {
  const _DetailStatusScaffold({
    required this.libraryCount,
    required this.online,
    required this.message,
    required this.onDestination,
    required this.onBack,
  });

  final int libraryCount;
  final bool online;
  final String message;
  final ValueChanged<TshopDestination> onDestination;
  final VoidCallback onBack;

  @override
  Widget build(BuildContext context) {
    final tokens = context.tshop;
    return Scaffold(
      backgroundColor: Colors.transparent,
      body: TshopWallpaper(
        child: SafeArea(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(14, 10, 14, 8),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                TshopTopBar(
                  destination: TshopDestination.browse,
                  libraryCount: libraryCount,
                  online: online,
                  onDestination: onDestination,
                ),
                Expanded(
                  child: Center(
                    child: Text(
                      message,
                      style: Theme.of(context).textTheme.titleMedium?.copyWith(
                        color: tokens.ink2,
                      ),
                    ),
                  ),
                ),
                TshopLegend(
                  left: const <LegendItem>[],
                  right: <LegendItem>[
                    LegendItem(
                      button: PadButton.b,
                      label: 'Back',
                      onTap: onBack,
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

Future<bool> _defaultLaunchUrl(Uri uri) {
  return launchUrl(uri, mode: LaunchMode.externalApplication);
}

void _navigateToDestination(
  BuildContext context,
  TshopDestination destination,
) {
  switch (destination) {
    case TshopDestination.browse:
      context.go('/');
    case TshopDestination.library:
      context.go('/library');
    case TshopDestination.settings:
      context.go('/settings');
  }
}

bool _isInstalledStatus(AppCatalogStatus status) {
  return switch (status) {
    AppCatalogStatus.installed || AppCatalogStatus.updateAvailable || AppCatalogStatus.otherSource => true,
    AppCatalogStatus.available ||
    AppCatalogStatus.landing ||
    AppCatalogStatus.queued ||
    AppCatalogStatus.downloading ||
    AppCatalogStatus.verifying ||
    AppCatalogStatus.installing ||
    AppCatalogStatus.awaitingConfirm ||
    AppCatalogStatus.failed => false,
  };
}

String _resolveCategoryLabel(
  String categoryId,
  List<CatalogCategoryFrame> categories,
) {
  for (final frame in categories) {
    if (frame.id == categoryId) {
      return frame.name.resolve();
    }
  }
  return categoryId;
}

String _formatVersionTag(String versionName) {
  final trimmed = versionName.trim();
  if (trimmed.isEmpty) {
    return '';
  }
  if (trimmed.startsWith('v') || trimmed.startsWith('V')) {
    return trimmed;
  }
  return 'v$trimmed';
}

void _scrollThumbnailIntoView(
  ScrollController controller,
  int index,
  double shotWidth,
  Duration duration,
) {
  if (!controller.hasClients) {
    return;
  }
  final position = controller.position;
  final itemExtent = shotWidth + _shotGap;
  final itemStart = _headerHorizontalInsetExpanded + index * itemExtent;
  final itemEnd = itemStart + shotWidth;
  final viewportStart = position.pixels + _headerHorizontalInsetExpanded;
  final viewportEnd = position.pixels + position.viewportDimension - _headerHorizontalInsetExpanded;

  double? target;
  if (itemStart < viewportStart) {
    target = itemStart - _headerHorizontalInsetExpanded;
  } else if (itemEnd > viewportEnd) {
    target = itemEnd + _headerHorizontalInsetExpanded - position.viewportDimension;
  }
  if (target != null) {
    position.moveTo(
      target.clamp(0, position.maxScrollExtent),
      duration: duration,
      curve: Curves.easeOut,
    );
  }
}

double _scrollOffsetOf(ScrollController controller) {
  if (controller.positions.length != 1) {
    return 0;
  }
  return math.max(0, controller.offset);
}

double? _nudgeScroll(ScrollController controller, double delta, Duration duration) {
  if (controller.positions.length != 1) {
    return null;
  }
  final position = controller.position;
  if (position.maxScrollExtent <= 0) {
    return null;
  }
  final target = (position.pixels + delta).clamp(0.0, position.maxScrollExtent);
  position.moveTo(
    target,
    duration: duration,
    curve: Curves.easeOutCubic,
  );
  return target;
}
