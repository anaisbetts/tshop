import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_cache_manager/flutter_cache_manager.dart';
import 'package:flutter_hooks/flutter_hooks.dart';
import 'package:go_router/go_router.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tshop/src/catalog/catalog_models.dart';
import 'package:tshop/src/catalog/catalog_provider.dart';
import 'package:tshop/src/config/tshop_config.dart';
import 'package:tshop/src/features/browse/browse_catalog_helpers.dart';
import 'package:tshop/src/features/browse/browse_widgets.dart';
import 'package:tshop/src/images/app_image_cache.dart';
import 'package:tshop/src/input/gamepad_action.dart';
import 'package:tshop/src/input/gamepad_scope.dart';
import 'package:tshop/src/input/grid_group_focus_controller.dart';
import 'package:tshop/src/input/shelf_focus_controller.dart';
import 'package:tshop/src/install/app_install_state.dart';
import 'package:tshop/src/install/install_queue_provider.dart';
import 'package:tshop/src/platform/app_services.dart';
import 'package:tshop/src/theme/tshop_tokens.dart';
import 'package:tshop/src/theme/widgets/focus_breath.dart';
import 'package:tshop/src/theme/widgets/pad_glyph.dart';
import 'package:tshop/src/theme/widgets/tshop_button.dart';
import 'package:tshop/src/theme/widgets/tshop_chip.dart';
import 'package:tshop/src/theme/widgets/tshop_chrome.dart';
import 'package:tshop/src/theme/widgets/tshop_detail_tile.dart';
import 'package:tshop/src/theme/widgets/tshop_surfaces.dart';
import 'package:tshop/src/theme/widgets/tshop_tile.dart';
import 'package:tshop/src/theme/widgets/tshop_wallpaper.dart';

const double _minTileSize = 44;
const double _stripHorizontalPadding = 14;
const double _scrollRevealPadding = 24;
const double _detailScrollRevealTopPadding = 48;
const double _detailScrollRevealBottomPadding = 16;
const DeviceInfo _fallbackDeviceInfo = DeviceInfo(
  supportedAbis: <String>[],
  sdkInt: 0,
  hasPServiceBridge: false,
);

/// Active layout presentation for the Browse storefront screen.
enum BrowseViewMode {
  /// Horizontal 3DS-style icon shelves paired with the top Info Strip.
  grid,

  /// Vertical Explorer-style grouped category panels with icon + title +
  /// description detail tiles.
  details,
}

/// Manages the active [BrowseViewMode] across route and tab switches.
class BrowseViewModeNotifier extends Notifier<BrowseViewMode> {
  @override
  BrowseViewMode build() => BrowseViewMode.grid;

  /// Toggles between [BrowseViewMode.grid] and [BrowseViewMode.details].
  void toggle() {
    state = switch (state) {
      BrowseViewMode.grid => BrowseViewMode.details,
      BrowseViewMode.details => BrowseViewMode.grid,
    };
  }
}

/// Active Browse view mode (Icon grid vs. Explorer Details).
final browseViewModeProvider = NotifierProvider<BrowseViewModeNotifier, BrowseViewMode>(
  BrowseViewModeNotifier.new,
);

/// Primary storefront Browse screen displaying either horizontally scrolling
/// column-major icon shelves or vertically scrolling Explorer-style detail
/// panels with gamepad and touch navigation.
class BrowsePage extends HookConsumerWidget {
  /// Creates the Browse screen.
  const BrowsePage({
    super.key,
    this.embedded = false,
    this.isActive = true,
    this.searchQuery,
    this.isSearchOpen,
    this.onSearchQueryChanged,
    this.onSearchOpenChanged,
    this.onDestination,
    this.onFocusedTintChanged,
  });

  /// Whether this page is hosted inside the shared top-level tab shell.
  ///
  /// When `true`, the outer scaffold, wallpaper, top bar, and search overlay
  /// are rendered by the shell so only the page body scrolls in the pager.
  final bool embedded;

  /// Whether this tab is currently active inside the top-level pager.
  final bool isActive;

  /// Optional external search query managed by the enclosing tab shell.
  final String? searchQuery;

  /// Optional external search overlay state managed by the enclosing tab shell.
  final bool? isSearchOpen;

  /// Called when the search query changes in embedded mode.
  final ValueChanged<String>? onSearchQueryChanged;

  /// Called when the search overlay opens or closes in embedded mode.
  final ValueChanged<bool>? onSearchOpenChanged;

  /// Optional callback for top-level tab navigation.
  final ValueChanged<TshopDestination>? onDestination;

  /// Optional callback reporting the focused app's ambient wallpaper tint.
  final ValueChanged<Color?>? onFocusedTintChanged;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final catalogAsync = ref.watch(catalogProvider);
    final installedMap = ref.watch(
      installedPackagesProvider.select(
        (asyncState) => asyncState.value ?? const <String, InstalledPackage>{},
      ),
    );
    final installQueue = ref.watch(installQueueProvider);
    final deviceInfo = ref.watch(
      deviceInfoProvider.select(
        (asyncState) => asyncState.value ?? _fallbackDeviceInfo,
      ),
    );
    final metCapabilities = ref.watch(
      metCapabilitiesProvider.select(
        (asyncState) => asyncState.value ?? const <String>{},
      ),
    );
    final libraryBadgeCount = ref.watch(libraryBadgeCountProvider);
    final config = ref.watch(tshopConfigProvider);
    final viewMode = ref.watch(browseViewModeProvider);

    final localSearchQuery = useState('');
    final localIsSearchOpen = useState(false);
    final effectiveSearchQuery = searchQuery ?? localSearchQuery.value;
    final effectiveIsSearchOpen = isSearchOpen ?? localIsSearchOpen.value;
    final scrollController = useScrollController();
    final detailScrollController = useScrollController();
    final stripKey = useMemoized(GlobalKey.new);
    final detailListKey = useMemoized(GlobalKey.new);
    final tileKeysRef = useRef<Map<String, GlobalKey>>(<String, GlobalKey>{});
    final detailTileKeysRef = useRef<Map<String, GlobalKey>>(<String, GlobalKey>{});
    final focusController = useMemoized(ShelfFocusController.new);
    final detailFocusController = useMemoized(GridGroupFocusController.new);
    useEffect(() => focusController.dispose, <Object?>[focusController]);
    useEffect(() => detailFocusController.dispose, <Object?>[detailFocusController]);
    useListenable(focusController);
    useListenable(detailFocusController);

    final clockText = _useClockText(enabled: !embedded);
    final locale = _localeTagOf(context);
    final viewportWidth = MediaQuery.sizeOf(context).width;
    final compact = viewportWidth < browseCompactWidthBreakpoint;
    final rows = compact ? browseCompactRows : browseLandscapeRows;
    final detailColumns = compact ? browseDetailCompactColumns : browseDetailLandscapeColumns;
    final baseTileSize = compact ? browseCompactTileSize : TshopMetrics.tile;
    final gap = compact ? browseCompactTileGap : TshopMetrics.gap;
    final tileRadius = compact ? browseCompactTileRadius : TshopMetrics.tileRadius;

    final catalogState = catalogAsync.value;
    final isOfflineEmpty = catalogAsync.hasError && catalogState == null;
    final isInitialLoading = catalogAsync.isLoading && catalogState == null && !isOfflineEmpty;
    final isOffline = isOfflineEmpty || (catalogState?.isOffline ?? false);
    final activeQuery = effectiveSearchQuery.trim();
    final hasActiveQuery = activeQuery.isNotEmpty;

    final shelves = catalogState == null
        ? const <BrowseCategoryShelf>[]
        : buildBrowseShelves(
            catalogState.catalog,
            query: activeQuery,
            locale: locale,
            metCapabilities: metCapabilities,
          );
    final hasRemoteIcons = shelves.any(
      (shelf) => shelf.entries.any((entry) => entry.tile.iconUrl.trim().isNotEmpty),
    );
    final cacheManager = hasRemoteIcons ? ref.watch(imageCacheProvider) : null;

    final sections = <ShelfSection>[
      for (final shelf in shelves)
        ShelfSection(
          id: shelf.id,
          itemIds: <String>[
            for (final entry in shelf.entries) entry.packageName,
          ],
          rows: rows,
        ),
    ];

    final detailSections = <GridGroupSection>[
      for (final shelf in shelves)
        GridGroupSection(
          id: shelf.id,
          itemIds: <String>[
            for (final entry in shelf.entries) entry.packageName,
          ],
          columns: detailColumns,
        ),
    ];

    final entryByPackage = <String, CatalogEntry>{
      for (final shelf in shelves)
        for (final entry in shelf.entries) entry.packageName: entry,
    };

    // Prune stale GlobalKeys while preserving live tile keys across rebuilds.
    tileKeysRef.value.removeWhere(
      (packageName, _) => !entryByPackage.containsKey(packageName),
    );
    detailTileKeysRef.value.removeWhere(
      (packageName, _) => !entryByPackage.containsKey(packageName),
    );
    GlobalKey keyForPackage(String packageName) {
      return tileKeysRef.value.putIfAbsent(packageName, GlobalKey.new);
    }

    GlobalKey detailKeyForPackage(String packageName) {
      return detailTileKeysRef.value.putIfAbsent(packageName, GlobalKey.new);
    }

    final latestSections = useRef<List<ShelfSection>>(sections)..value = sections;
    final latestDetailSections = useRef<List<GridGroupSection>>(detailSections)..value = detailSections;
    final sectionsSignature = _sectionsSignature(sections);
    final detailSectionsSignature = _detailSectionsSignature(detailSections);
    useEffect(() {
      if (listEquals(focusController.sections, sections)) {
        return null;
      }
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (context.mounted) {
          focusController.updateSections(latestSections.value);
        }
      });
      return null;
    }, <Object?>[sectionsSignature, focusController]);

    useEffect(() {
      if (listEquals(detailFocusController.sections, detailSections)) {
        return null;
      }
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (context.mounted) {
          detailFocusController.updateSections(latestDetailSections.value);
        }
      });
      return null;
    }, <Object?>[detailSectionsSignature, detailFocusController]);

    final rawFocusedId = switch (viewMode) {
      BrowseViewMode.grid => focusController.focusedId,
      BrowseViewMode.details => detailFocusController.focusedId,
    };
    final effectiveFocusedId = rawFocusedId != null && entryByPackage.containsKey(rawFocusedId)
        ? rawFocusedId
        : (shelves.isNotEmpty ? shelves.first.entries.first.packageName : null);

    useEffect(() {
      if (effectiveFocusedId == null) {
        return null;
      }
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!context.mounted) {
          return;
        }
        switch (viewMode) {
          case BrowseViewMode.grid:
            _ensureTileVisible(
              tileKey: tileKeysRef.value[effectiveFocusedId],
              stripKey: stripKey,
              scrollController: scrollController,
            );
          case BrowseViewMode.details:
            _ensureDetailTileVisible(
              tileKey: detailTileKeysRef.value[effectiveFocusedId],
              listKey: detailListKey,
              scrollController: detailScrollController,
            );
        }
      });
      return null;
    }, <Object?>[effectiveFocusedId, sectionsSignature, detailSectionsSignature, viewMode]);

    final focusedEntry = effectiveFocusedId == null ? null : entryByPackage[effectiveFocusedId];
    final focusedTint = focusedEntry == null ? null : parseTileAmbientTint(focusedEntry.tile);
    final bumpDirection = useState<Offset>(Offset.zero);
    final bumpTick = useState<int>(0);
    final punchTick = useState<int>(0);
    final slideDirection = useState<Offset>(Offset.zero);

    useEffect(() {
      if (onFocusedTintChanged == null) {
        return null;
      }
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (context.mounted) {
          onFocusedTintChanged!(focusedTint);
        }
      });
      return null;
    }, <Object?>[focusedTint, onFocusedTintChanged]);

    final focusedResolved = focusedEntry == null
        ? null
        : resolveAppInstallState(
            entry: focusedEntry,
            installedPackages: installedMap,
            activeTask: installQueue.taskFor(focusedEntry.packageName),
            metCapabilities: metCapabilities,
            deviceInfo: deviceInfo,
          );

    void navigateToDestination(TshopDestination destination) {
      if (onDestination != null) {
        onDestination!(destination);
        return;
      }
      switch (destination) {
        case TshopDestination.browse:
          context.go('/');
        case TshopDestination.library:
          context.go('/library');
        case TshopDestination.settings:
          context.go('/settings');
      }
    }

    void openEntryDetail(CatalogEntry entry) {
      if (!listEquals(focusController.sections, latestSections.value)) {
        focusController.updateSections(latestSections.value);
      }
      if (!listEquals(detailFocusController.sections, latestDetailSections.value)) {
        detailFocusController.updateSections(latestDetailSections.value);
      }
      focusController.focus(entry.packageName);
      detailFocusController.focus(entry.packageName);
      unawaited(context.push('/app/${entry.packageName}'));
    }

    void toggleViewMode() {
      final targetMode = switch (viewMode) {
        BrowseViewMode.grid => BrowseViewMode.details,
        BrowseViewMode.details => BrowseViewMode.grid,
      };
      final currentFocused = effectiveFocusedId;
      switch (targetMode) {
        case BrowseViewMode.grid:
          if (!listEquals(focusController.sections, latestSections.value)) {
            focusController.updateSections(latestSections.value);
          }
          if (currentFocused != null) {
            focusController.focus(currentFocused);
          }
        case BrowseViewMode.details:
          if (!listEquals(detailFocusController.sections, latestDetailSections.value)) {
            detailFocusController.updateSections(latestDetailSections.value);
          }
          if (currentFocused != null) {
            detailFocusController.focus(currentFocused);
          }
      }
      ref.read(browseViewModeProvider.notifier).toggle();
    }

    void retryCatalog() {
      unawaited(ref.read(catalogProvider.notifier).refresh(forceRefresh: true));
    }

    void setSearchOpen(bool open) {
      if (onSearchOpenChanged != null) {
        onSearchOpenChanged!(open);
      } else {
        localIsSearchOpen.value = open;
      }
    }

    void setSearchQuery(String value) {
      if (onSearchQueryChanged != null) {
        onSearchQueryChanged!(value);
      } else {
        localSearchQuery.value = value;
      }
    }

    void openSearch() {
      if (catalogState == null) {
        return;
      }
      setSearchOpen(true);
    }

    void clearSearch() {
      setSearchQuery('');
    }

    final canToggleView = !hasActiveQuery && catalogState != null && !isInitialLoading && !isOfflineEmpty;

    void handleGamepadAction(GamepadAction action) {
      switch (action) {
        case GamepadAction.up:
        case GamepadAction.down:
        case GamepadAction.left:
        case GamepadAction.right:
          final direction = _directionForAction(action);
          final moved = switch (viewMode) {
            BrowseViewMode.grid => () {
              if (!listEquals(focusController.sections, latestSections.value)) {
                focusController.updateSections(latestSections.value);
              }
              return focusController.move(action);
            }(),
            BrowseViewMode.details => () {
              if (!listEquals(detailFocusController.sections, latestDetailSections.value)) {
                detailFocusController.updateSections(latestDetailSections.value);
              }
              return detailFocusController.move(action);
            }(),
          };
          if (moved) {
            slideDirection.value = direction;
            unawaited(HapticFeedback.selectionClick());
          } else {
            bumpDirection.value = direction;
            bumpTick.value++;
            unawaited(HapticFeedback.lightImpact());
          }
        case GamepadAction.confirm:
          punchTick.value++;
          unawaited(HapticFeedback.lightImpact());
          if (isOfflineEmpty) {
            retryCatalog();
          } else if (focusedEntry != null) {
            openEntryDetail(focusedEntry);
          }
        case GamepadAction.back:
          if (hasActiveQuery) {
            clearSearch();
          }
        case GamepadAction.secondary:
          if (hasActiveQuery) {
            clearSearch();
          } else if (canToggleView) {
            toggleViewMode();
          }
        case GamepadAction.searchOrRetry:
          if (isOfflineEmpty) {
            retryCatalog();
          } else if (catalogState != null) {
            openSearch();
          }
        case GamepadAction.tabPrev:
          navigateToDestination(TshopDestination.settings);
        case GamepadAction.tabNext:
          navigateToDestination(TshopDestination.library);
        case GamepadAction.menu:
          break;
      }
    }

    final downloadSummary = buildDownloadSummary(
      installQueue,
      compact: compact,
    );
    final infoStrip = _buildInfoStrip(
      isInitialLoading: isInitialLoading,
      isOfflineEmpty: isOfflineEmpty,
      activeQuery: activeQuery,
      catalog: catalogState?.catalog,
      focusedResolved: focusedResolved,
      locale: locale,
      slideDirection: slideDirection.value,
    );
    final leftHints = _buildLegendHints(
      isInitialLoading: isInitialLoading,
      isOfflineEmpty: isOfflineEmpty,
      hasShelves: shelves.isNotEmpty,
      hasActiveQuery: hasActiveQuery,
      onOpenFocused: focusedEntry == null ? null : () => openEntryDetail(focusedEntry),
      onClearSearch: clearSearch,
      onRetry: retryCatalog,
    );
    final rightHints = canToggleView
        ? <LegendItem>[
            LegendItem(
              button: PadButton.x,
              label: switch (viewMode) {
                BrowseViewMode.grid => 'Details',
                BrowseViewMode.details => 'Icons',
              },
              onTap: toggleViewMode,
            ),
          ]
        : const <LegendItem>[];

    final pageContent = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      spacing: 8,
      children: [
        if (viewMode == BrowseViewMode.grid)
          Padding(
            padding: const EdgeInsets.symmetric(
              horizontal: _stripHorizontalPadding,
            ),
            child: infoStrip,
          ),
        Expanded(
          child: switch (viewMode) {
            BrowseViewMode.grid => LayoutBuilder(
              builder: (context, constraints) {
                final tileSize = _fitTileSize(
                  availableHeight: constraints.maxHeight,
                  rows: rows,
                  baseTileSize: baseTileSize,
                  gap: gap,
                );

                if (isInitialLoading) {
                  return Padding(
                    padding: const EdgeInsets.symmetric(
                      horizontal: _stripHorizontalPadding,
                    ),
                    child: BrowseEmptyFrame(
                      rows: rows,
                      tileSize: tileSize,
                      gap: gap,
                      tileRadius: tileRadius,
                      child: const _LoadingStateContent(),
                    ),
                  );
                }

                if (isOfflineEmpty) {
                  return Padding(
                    padding: const EdgeInsets.symmetric(
                      horizontal: _stripHorizontalPadding,
                    ),
                    child: BrowseEmptyFrame(
                      rows: rows,
                      tileSize: tileSize,
                      gap: gap,
                      tileRadius: tileRadius,
                      child: _OfflineEmptyContent(
                        serverUrl: config.catalogBaseUrl.toString(),
                        onRetry: retryCatalog,
                      ),
                    ),
                  );
                }

                if (shelves.isEmpty) {
                  return Padding(
                    padding: const EdgeInsets.symmetric(
                      horizontal: _stripHorizontalPadding,
                    ),
                    child: BrowseEmptyFrame(
                      rows: rows,
                      tileSize: tileSize,
                      gap: gap,
                      tileRadius: tileRadius,
                      child: _NoResultsContent(
                        hasActiveQuery: hasActiveQuery,
                        onClearSearch: clearSearch,
                      ),
                    ),
                  );
                }

                return TshopFocusStage(
                  focusedKey: effectiveFocusedId == null ? null : keyForPackage(effectiveFocusedId),
                  radius: tileRadius,
                  scrollController: scrollController,
                  bumpDirection: bumpDirection.value,
                  bumpTick: bumpTick.value,
                  punchTick: punchTick.value,
                  layoutKey: sectionsSignature,
                  child: SingleChildScrollView(
                    key: stripKey,
                    controller: scrollController,
                    scrollDirection: Axis.horizontal,
                    clipBehavior: Clip.none,
                    padding: const EdgeInsets.symmetric(
                      horizontal: _stripHorizontalPadding,
                    ),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      spacing: 10,
                      children: [
                        for (final shelf in shelves)
                          TshopFrame(
                            label: shelf.label,
                            count: shelf.entries.length,
                            rows: rows,
                            tileSize: tileSize,
                            gap: gap,
                            tiles: <Widget>[
                              for (final entry in shelf.entries)
                                _buildEntryTile(
                                  entry: entry,
                                  tileKey: keyForPackage(
                                    entry.packageName,
                                  ),
                                  state: resolveAppInstallState(
                                    entry: entry,
                                    installedPackages: installedMap,
                                    activeTask: installQueue.taskFor(
                                      entry.packageName,
                                    ),
                                    metCapabilities: metCapabilities,
                                    deviceInfo: deviceInfo,
                                  ),
                                  focused: effectiveFocusedId == entry.packageName,
                                  tileSize: tileSize,
                                  tileRadius: tileRadius,
                                  locale: locale,
                                  iconProvider: ResilientTileIconProvider(
                                    entry.tile.iconUrl,
                                    cacheManager: cacheManager,
                                  ),
                                  onTap: () => openEntryDetail(entry),
                                ),
                            ],
                          ),
                      ],
                    ),
                  ),
                );
              },
            ),
            BrowseViewMode.details => _buildDetailsBody(
              isInitialLoading: isInitialLoading,
              isOfflineEmpty: isOfflineEmpty,
              shelves: shelves,
              hasActiveQuery: hasActiveQuery,
              detailColumns: detailColumns,
              detailListKey: detailListKey,
              detailScrollController: detailScrollController,
              catalog: catalogState?.catalog,
              installedMap: installedMap,
              installQueue: installQueue,
              metCapabilities: metCapabilities,
              deviceInfo: deviceInfo,
              effectiveFocusedId: effectiveFocusedId,
              locale: locale,
              cacheManager: cacheManager,
              serverUrl: config.catalogBaseUrl.toString(),
              detailKeyForPackage: detailKeyForPackage,
              bumpDirection: bumpDirection.value,
              bumpTick: bumpTick.value,
              punchTick: punchTick.value,
              detailSectionsSignature: detailSectionsSignature,
              onOpenEntry: openEntryDetail,
              onRetry: retryCatalog,
              onClearSearch: clearSearch,
            ),
          },
        ),
        Padding(
          padding: const EdgeInsets.symmetric(
            horizontal: _stripHorizontalPadding,
          ),
          child: TshopLegend(
            left: leftHints,
            right: rightHints,
            middle: downloadSummary == null
                ? null
                : _TappableDownloadsPill(
                    summary: downloadSummary,
                    onTap: () => navigateToDestination(
                      TshopDestination.library,
                    ),
                  ),
          ),
        ),
      ],
    );

    if (embedded) {
      return TshopGamepadScope(
        enabled: isActive && !effectiveIsSearchOpen,
        onAction: handleGamepadAction,
        child: pageContent,
      );
    }

    return TshopGamepadScope(
      enabled: isActive && !effectiveIsSearchOpen,
      onAction: handleGamepadAction,
      child: Scaffold(
        body: Stack(
          fit: StackFit.expand,
          children: [
            TshopWallpaper(
              ambientTint: focusedTint,
              child: SafeArea(
                child: Padding(
                  padding: const EdgeInsets.only(top: 10, bottom: 8),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    spacing: 8,
                    children: [
                      Padding(
                        padding: const EdgeInsets.symmetric(
                          horizontal: _stripHorizontalPadding,
                        ),
                        child: BrowseTopBar(
                          libraryCount: libraryBadgeCount,
                          online: !isOffline,
                          showSearch: catalogState != null,
                          compact: compact,
                          query: activeQuery,
                          time: clockText,
                          onDestination: navigateToDestination,
                          onOpenSearch: openSearch,
                          onClearSearch: clearSearch,
                        ),
                      ),
                      Expanded(child: pageContent),
                    ],
                  ),
                ),
              ),
            ),
            if (effectiveIsSearchOpen)
              BrowseSearchOverlay(
                initialQuery: effectiveSearchQuery,
                onCommit: (value) {
                  setSearchQuery(value);
                  setSearchOpen(false);
                },
                onCancel: () => setSearchOpen(false),
              ),
          ],
        ),
      ),
    );
  }

  Widget _buildDetailsBody({
    required bool isInitialLoading,
    required bool isOfflineEmpty,
    required List<BrowseCategoryShelf> shelves,
    required bool hasActiveQuery,
    required int detailColumns,
    required GlobalKey detailListKey,
    required ScrollController detailScrollController,
    required CatalogDocument? catalog,
    required Map<String, InstalledPackage> installedMap,
    required InstallQueueState installQueue,
    required Set<String> metCapabilities,
    required DeviceInfo deviceInfo,
    required String? effectiveFocusedId,
    required String locale,
    required BaseCacheManager? cacheManager,
    required String serverUrl,
    required GlobalKey Function(String packageName) detailKeyForPackage,
    required Offset bumpDirection,
    required int bumpTick,
    required int punchTick,
    required String detailSectionsSignature,
    required ValueChanged<CatalogEntry> onOpenEntry,
    required VoidCallback onRetry,
    required VoidCallback onClearSearch,
  }) {
    if (isInitialLoading) {
      return Padding(
        padding: const EdgeInsets.symmetric(horizontal: _stripHorizontalPadding),
        child: BrowseDetailEmptyFrame(
          columns: detailColumns,
          child: const _LoadingStateContent(),
        ),
      );
    }

    if (isOfflineEmpty) {
      return Padding(
        padding: const EdgeInsets.symmetric(horizontal: _stripHorizontalPadding),
        child: BrowseDetailEmptyFrame(
          columns: detailColumns,
          child: _OfflineEmptyContent(
            serverUrl: serverUrl,
            onRetry: onRetry,
          ),
        ),
      );
    }

    if (shelves.isEmpty || catalog == null) {
      return Padding(
        padding: const EdgeInsets.symmetric(horizontal: _stripHorizontalPadding),
        child: BrowseDetailEmptyFrame(
          columns: detailColumns,
          child: _NoResultsContent(
            hasActiveQuery: hasActiveQuery,
            onClearSearch: onClearSearch,
          ),
        ),
      );
    }

    return TshopFocusStage(
      focusedKey: effectiveFocusedId == null ? null : detailKeyForPackage(effectiveFocusedId),
      radius: TshopMetrics.cardRadius,
      scale: 1.015,
      lift: 1,
      scrollController: detailScrollController,
      bumpDirection: bumpDirection,
      bumpTick: bumpTick,
      punchTick: punchTick,
      layoutKey: detailSectionsSignature,
      child: SingleChildScrollView(
        key: detailListKey,
        controller: detailScrollController,
        padding: const EdgeInsets.fromLTRB(
          _stripHorizontalPadding,
          6,
          _stripHorizontalPadding,
          10,
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          spacing: 10,
          children: [
            for (final shelf in shelves)
              TshopDetailFrame(
                label: shelf.label,
                count: shelf.entries.length,
                columns: detailColumns,
                tiles: <Widget>[
                  for (final entry in shelf.entries)
                    _buildDetailEntryTile(
                      entry: entry,
                      catalog: catalog,
                      tileKey: detailKeyForPackage(entry.packageName),
                      state: resolveAppInstallState(
                        entry: entry,
                        installedPackages: installedMap,
                        activeTask: installQueue.taskFor(entry.packageName),
                        metCapabilities: metCapabilities,
                        deviceInfo: deviceInfo,
                      ),
                      focused: effectiveFocusedId == entry.packageName,
                      locale: locale,
                      iconProvider: ResilientTileIconProvider(
                        entry.tile.iconUrl,
                        cacheManager: cacheManager,
                      ),
                      onTap: () => onOpenEntry(entry),
                    ),
                ],
              ),
          ],
        ),
      ),
    );
  }

  Widget _buildDetailEntryTile({
    required CatalogEntry entry,
    required CatalogDocument catalog,
    required GlobalKey tileKey,
    required ResolvedAppState state,
    required bool focused,
    required String locale,
    required ImageProvider iconProvider,
    required VoidCallback onTap,
  }) {
    return KeyedSubtree(
      key: tileKey,
      child: TshopDetailTile(
        packageName: entry.packageName,
        icon: iconProvider,
        backdrop: parseTileBackdrop(entry.tile),
        iconScale: entry.tile.iconScale,
        title: entry.name.resolve(locale),
        description: buildBrowseInfoSummary(state, locale: locale),
        status: tileStatusForCatalogStatus(state.status),
        progress: tileProgressForState(state),
        needsHardware: state.hasUnmetCapabilities,
        focused: focused,
        badge: buildBrowseDetailBadge(state, catalog, locale: locale),
        semanticLabel: entry.name.resolve(locale),
        onTap: onTap,
      ),
    );
  }

  Widget _buildEntryTile({
    required CatalogEntry entry,
    required GlobalKey tileKey,
    required ResolvedAppState state,
    required bool focused,
    required double tileSize,
    required double tileRadius,
    required String locale,
    required ImageProvider iconProvider,
    required VoidCallback onTap,
  }) {
    return KeyedSubtree(
      key: tileKey,
      child: TshopTile(
        packageName: entry.packageName,
        icon: iconProvider,
        backdrop: parseTileBackdrop(entry.tile),
        iconScale: entry.tile.iconScale,
        status: tileStatusForCatalogStatus(state.status),
        progress: tileProgressForState(state),
        needsHardware: state.hasUnmetCapabilities,
        focused: focused,
        size: tileSize,
        radius: tileRadius,
        semanticLabel: entry.name.resolve(locale),
        onTap: onTap,
      ),
    );
  }
}

class _LoadingStateContent extends StatelessWidget {
  const _LoadingStateContent();

  @override
  Widget build(BuildContext context) {
    final tokens = context.tshop;
    final text = Theme.of(context).textTheme;
    return Column(
      mainAxisSize: MainAxisSize.min,
      spacing: 12,
      children: [
        const SizedBox(
          width: 24,
          height: 24,
          child: CircularProgressIndicator(
            strokeWidth: 2.5,
            color: TshopBrand.accent,
          ),
        ),
        Text(
          'Loading catalog…',
          style: text.titleSmall?.copyWith(color: tokens.ink2),
        ),
      ],
    );
  }
}

class _OfflineEmptyContent extends StatelessWidget {
  const _OfflineEmptyContent({
    required this.serverUrl,
    required this.onRetry,
  });

  final String serverUrl;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    final tokens = context.tshop;
    final text = Theme.of(context).textTheme;
    return Column(
      mainAxisSize: MainAxisSize.min,
      spacing: 10,
      children: [
        Text(
          "Can't reach the catalog server.",
          textAlign: TextAlign.center,
          style: text.titleSmall?.copyWith(color: tokens.ink),
        ),
        Text(
          serverUrl,
          textAlign: TextAlign.center,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: text.labelMedium?.copyWith(color: tokens.ink3),
        ),
        const SizedBox(height: 2),
        TshopButton(
          label: 'Retry',
          focused: true,
          onPressed: onRetry,
        ),
      ],
    );
  }
}

class _NoResultsContent extends StatelessWidget {
  const _NoResultsContent({
    required this.hasActiveQuery,
    required this.onClearSearch,
  });

  final bool hasActiveQuery;
  final VoidCallback onClearSearch;

  @override
  Widget build(BuildContext context) {
    final tokens = context.tshop;
    final text = Theme.of(context).textTheme;
    return Column(
      mainAxisSize: MainAxisSize.min,
      spacing: 10,
      children: [
        Text(
          'Nothing in the catalog matches.',
          textAlign: TextAlign.center,
          style: text.titleSmall?.copyWith(color: tokens.ink2),
        ),
        if (hasActiveQuery)
          Semantics(
            button: true,
            label: 'Clear search',
            child: MouseRegion(
              cursor: SystemMouseCursors.click,
              child: GestureDetector(
                onTap: onClearSearch,
                child: Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 8,
                    vertical: 4,
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    spacing: 5,
                    children: [
                      const PadGlyph(PadButton.x),
                      Text(
                        'Clear search',
                        style: text.labelMedium?.copyWith(color: tokens.ink3),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
      ],
    );
  }
}

class _TappableDownloadsPill extends StatelessWidget {
  const _TappableDownloadsPill({
    required this.summary,
    required this.onTap,
  });

  final BrowseDownloadSummary summary;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      label: '${summary.label}, open Library',
      child: MouseRegion(
        cursor: SystemMouseCursors.click,
        child: GestureDetector(
          onTap: onTap,
          child: TshopDownloadsPill(
            label: summary.label,
            progress: summary.progress,
            go: summary.go,
          ),
        ),
      ),
    );
  }
}

TshopInfoStrip _buildInfoStrip({
  required bool isInitialLoading,
  required bool isOfflineEmpty,
  required String activeQuery,
  required CatalogDocument? catalog,
  required ResolvedAppState? focusedResolved,
  required String locale,
  required Offset slideDirection,
}) {
  if (isInitialLoading) {
    return const TshopInfoStrip(
      title: 'Browse',
      summary: 'Loading the latest catalog…',
    );
  }
  if (isOfflineEmpty) {
    return const TshopInfoStrip(
      title: 'Offline',
      summary: 'Check your connection and retry to fetch the catalog.',
    );
  }
  if (focusedResolved == null) {
    return TshopInfoStrip(
      title: activeQuery.isNotEmpty ? 'No apps match “$activeQuery”' : 'Browse',
      summary: activeQuery.isNotEmpty ? 'Try a shorter word, or clear the search.' : 'No apps are currently available in this catalog.',
    );
  }

  return TshopInfoStrip(
    title: focusedResolved.entry.name.resolve(locale),
    summary: buildBrowseInfoSummary(focusedResolved, locale: locale),
    slideDirection: slideDirection,
    chips: [
      ?appStatusChip(
        focusedResolved,
        unmetCapabilityLabels: resolveBrowseCapabilityLabels(
          focusedResolved.unmetCapabilities,
          catalog,
          locale: locale,
        ),
      ),
    ],
  );
}

Offset _directionForAction(GamepadAction action) => switch (action) {
  GamepadAction.left => const Offset(-1, 0),
  GamepadAction.right => const Offset(1, 0),
  GamepadAction.up => const Offset(0, -1),
  GamepadAction.down => const Offset(0, 1),
  _ => Offset.zero,
};

List<LegendItem> _buildLegendHints({
  required bool isInitialLoading,
  required bool isOfflineEmpty,
  required bool hasShelves,
  required bool hasActiveQuery,
  required VoidCallback? onOpenFocused,
  required VoidCallback onClearSearch,
  required VoidCallback onRetry,
}) {
  if (isInitialLoading) {
    return const <LegendItem>[];
  }
  if (isOfflineEmpty) {
    return <LegendItem>[
      LegendItem(button: PadButton.y, label: 'Retry', onTap: onRetry),
    ];
  }
  if (!hasShelves) {
    return hasActiveQuery
        ? <LegendItem>[
            LegendItem(
              button: PadButton.x,
              label: 'Clear search',
              onTap: onClearSearch,
            ),
          ]
        : const <LegendItem>[];
  }
  return <LegendItem>[
    const LegendItem(button: PadButton.dpad, label: 'Move'),
    LegendItem(button: PadButton.a, label: 'Open', onTap: onOpenFocused),
    if (hasActiveQuery)
      LegendItem(
        button: PadButton.x,
        label: 'Clear search',
        onTap: onClearSearch,
      ),
  ];
}

double _fitTileSize({
  required double availableHeight,
  required int rows,
  required double baseTileSize,
  required double gap,
}) {
  if (!availableHeight.isFinite || availableHeight <= 0) {
    return baseTileSize;
  }
  final needed = TshopFrame.chromeHeight + rows * baseTileSize + (rows - 1) * gap;
  if (needed <= availableHeight) {
    return baseTileSize;
  }
  final fitted = (availableHeight - TshopFrame.chromeHeight - (rows - 1) * gap) / rows;
  return math.max(_minTileSize, fitted);
}

void _ensureTileVisible({
  required GlobalKey? tileKey,
  required GlobalKey stripKey,
  required ScrollController scrollController,
}) {
  if (!scrollController.hasClients) {
    return;
  }
  final tileContext = tileKey?.currentContext;
  final stripContext = stripKey.currentContext;
  if (tileContext == null || stripContext == null) {
    return;
  }
  final tileBox = tileContext.findRenderObject();
  final stripBox = stripContext.findRenderObject();
  if (tileBox is! RenderBox || stripBox is! RenderBox || !tileBox.attached) {
    return;
  }

  final topLeft = tileBox.localToGlobal(Offset.zero, ancestor: stripBox);
  final leftEdge = topLeft.dx;
  final rightEdge = leftEdge + tileBox.size.width;
  final stripWidth = stripBox.size.width;
  final duration = MediaQuery.disableAnimationsOf(tileContext) ? Duration.zero : const Duration(milliseconds: 160);

  if (leftEdge < _scrollRevealPadding) {
    scrollController.position.ensureVisible(
      tileBox,
      alignment: 0.08,
      duration: duration,
      curve: Curves.easeOutCubic,
    );
  } else if (rightEdge > stripWidth - _scrollRevealPadding) {
    scrollController.position.ensureVisible(
      tileBox,
      alignment: 0.92,
      duration: duration,
      curve: Curves.easeOutCubic,
    );
  }
}

String _sectionsSignature(List<ShelfSection> sections) {
  final buffer = StringBuffer();
  for (final section in sections) {
    buffer
      ..write(section.id)
      ..write(':')
      ..write(section.rows)
      ..write('=')
      ..write(section.itemIds.join(','))
      ..write(';');
  }
  return buffer.toString();
}

void _ensureDetailTileVisible({
  required GlobalKey? tileKey,
  required GlobalKey listKey,
  required ScrollController scrollController,
}) {
  if (!scrollController.hasClients) {
    return;
  }
  final tileContext = tileKey?.currentContext;
  final listContext = listKey.currentContext;
  if (tileContext == null || listContext == null) {
    return;
  }
  final tileBox = tileContext.findRenderObject();
  final listBox = listContext.findRenderObject();
  if (tileBox is! RenderBox || listBox is! RenderBox || !tileBox.attached) {
    return;
  }

  final topLeft = tileBox.localToGlobal(Offset.zero, ancestor: listBox);
  final topEdge = topLeft.dy;
  final bottomEdge = topEdge + tileBox.size.height;
  final listHeight = listBox.size.height;
  final duration = MediaQuery.disableAnimationsOf(tileContext) ? Duration.zero : const Duration(milliseconds: 160);

  if (topEdge < _detailScrollRevealTopPadding) {
    scrollController.position.ensureVisible(
      tileBox,
      alignment: 0.16,
      duration: duration,
      curve: Curves.easeOutCubic,
    );
  } else if (bottomEdge > listHeight - _detailScrollRevealBottomPadding) {
    scrollController.position.ensureVisible(
      tileBox,
      alignment: 0.9,
      duration: duration,
      curve: Curves.easeOutCubic,
    );
  }
}

String _detailSectionsSignature(List<GridGroupSection> sections) {
  final buffer = StringBuffer();
  for (final section in sections) {
    buffer
      ..write(section.id)
      ..write(':')
      ..write(section.columns)
      ..write('=')
      ..write(section.itemIds.join(','))
      ..write(';');
  }
  return buffer.toString();
}

String _localeTagOf(BuildContext context) {
  final locale = Localizations.maybeLocaleOf(context);
  return locale?.toLanguageTag() ?? defaultCatalogLocale;
}

String _useClockText({bool enabled = true}) {
  final formatted = useState<String>(_formatClock(DateTime.now()));
  useEffect(() {
    if (!enabled) {
      return null;
    }
    final timer = Timer.periodic(const Duration(seconds: 30), (_) {
      final next = _formatClock(DateTime.now());
      if (next != formatted.value) {
        formatted.value = next;
      }
    });
    return timer.cancel;
  }, <Object?>[enabled]);
  return formatted.value;
}

String _formatClock(DateTime now) {
  final hour = now.hour % 12 == 0 ? 12 : now.hour % 12;
  final minute = now.minute.toString().padLeft(2, '0');
  return '$hour:$minute';
}
