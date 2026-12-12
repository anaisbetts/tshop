import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_hooks/flutter_hooks.dart';
import 'package:go_router/go_router.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tshop/src/catalog/catalog_provider.dart';
import 'package:tshop/src/features/browse/browse_catalog_helpers.dart';
import 'package:tshop/src/features/browse/browse_page.dart';
import 'package:tshop/src/features/browse/browse_widgets.dart';
import 'package:tshop/src/features/library/library_page.dart';
import 'package:tshop/src/features/settings/settings_page.dart';
import 'package:tshop/src/install/install_queue_provider.dart';
import 'package:tshop/src/routing/app_routes.dart';
import 'package:tshop/src/theme/widgets/tshop_chrome.dart';
import 'package:tshop/src/theme/widgets/tshop_wallpaper.dart';

const String _libraryPath = '/library';
const String _settingsPath = '/settings';
const double _shellHorizontalPadding = 14;
const Duration _tabSwipeDuration = Duration(milliseconds: 250);

/// Top-level tab shell hosting Browse, Library, and Settings in a single
/// horizontal [PageView] beneath a pinned [TshopWallpaper] and [TshopTopBar].
class TshopHomeShell extends HookConsumerWidget {
  /// Creates the top-level tab pager shell for [destination].
  const TshopHomeShell({
    required this.destination,
    super.key,
  });

  /// Currently routed top-level destination.
  final TshopDestination destination;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final catalogAsync = ref.watch(catalogProvider);
    final libraryBadgeCount = ref.watch(libraryBadgeCountProvider);

    final selectedDestination = useState<TshopDestination>(destination);
    final pageController = usePageController(initialPage: destination.index);
    final animatingToPage = useRef<int?>(null);
    final lastSwipedDestination = useRef<TshopDestination?>(null);
    final searchQuery = useState('');
    final isSearchOpen = useState(false);
    final browseTint = useState<Color?>(null);
    final libraryTint = useState<Color?>(null);
    final clockText = _useShellClockText();

    final disableAnimations = MediaQuery.disableAnimationsOf(context);
    final compact = MediaQuery.sizeOf(context).width < browseCompactWidthBreakpoint;
    final catalogState = catalogAsync.value;
    final hasCatalog = catalogState != null;
    final isOffline = (catalogAsync.hasError && !hasCatalog) || (catalogState?.isOffline ?? false);
    final activeQuery = searchQuery.value.trim();

    void animateToTab(TshopDestination target) {
      if (!pageController.hasClients) {
        return;
      }
      final currentPage = pageController.page;
      if (currentPage != null && (currentPage - target.index).abs() < 0.01) {
        return;
      }
      if (disableAnimations) {
        animatingToPage.value = null;
        pageController.jumpToPage(target.index);
        return;
      }
      final targetIndex = target.index;
      animatingToPage.value = targetIndex;
      unawaited(
        pageController
            .animateToPage(
              targetIndex,
              duration: _tabSwipeDuration,
              curve: Curves.easeOutCubic,
            )
            .whenComplete(() {
              if (animatingToPage.value == targetIndex) {
                animatingToPage.value = null;
              }
            }),
      );
    }

    useEffect(() {
      selectedDestination.value = destination;
      if (destination != TshopDestination.browse && isSearchOpen.value) {
        isSearchOpen.value = false;
      }
      if (lastSwipedDestination.value == destination) {
        lastSwipedDestination.value = null;
        return null;
      }
      lastSwipedDestination.value = null;
      animateToTab(destination);
      return null;
    }, <Object?>[destination]);

    void selectDestination(TshopDestination target) {
      if (target != selectedDestination.value) {
        unawaited(HapticFeedback.selectionClick());
      }
      selectedDestination.value = target;
      if (target != TshopDestination.browse && isSearchOpen.value) {
        isSearchOpen.value = false;
      }
      if (target == destination) {
        animateToTab(target);
        return;
      }
      _goToDestination(context, target);
    }

    void handlePageChanged(int index) {
      if (animatingToPage.value != null) {
        return;
      }
      final target = TshopDestination.values[index];
      if (target != selectedDestination.value) {
        unawaited(HapticFeedback.selectionClick());
      }
      selectedDestination.value = target;
      if (target != TshopDestination.browse && isSearchOpen.value) {
        isSearchOpen.value = false;
      }
      if (target != destination) {
        lastSwipedDestination.value = target;
        _goToDestination(context, target);
      }
    }

    void openSearch() {
      if (!hasCatalog) {
        return;
      }
      isSearchOpen.value = true;
    }

    void clearSearch() {
      searchQuery.value = '';
    }

    final activeDestination = selectedDestination.value;
    final ambientTint = switch (activeDestination) {
      TshopDestination.browse => browseTint.value,
      TshopDestination.library => libraryTint.value,
      TshopDestination.settings => null,
    };
    final routeIsCurrent = ModalRoute.of(context)?.isCurrent ?? true;
    final isBrowseFocused = activeDestination == TshopDestination.browse && routeIsCurrent;
    final wasBrowseFocused = useRef<bool>(isBrowseFocused);

    useEffect(() {
      final previouslyFocused = wasBrowseFocused.value;
      wasBrowseFocused.value = isBrowseFocused;
      if (!previouslyFocused && isBrowseFocused) {
        unawaited(ref.read(catalogProvider.notifier).refresh(silent: true));
      }
      return null;
    }, <Object?>[isBrowseFocused]);

    return Scaffold(
      body: Stack(
        fit: StackFit.expand,
        children: [
          TshopWallpaper(
            ambientTint: ambientTint,
            child: SafeArea(
              child: Padding(
                padding: const EdgeInsets.only(top: 10, bottom: 8),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  spacing: 8,
                  children: [
                    Padding(
                      padding: const EdgeInsets.symmetric(
                        horizontal: _shellHorizontalPadding,
                      ),
                      child: BrowseTopBar(
                        destination: activeDestination,
                        libraryCount: libraryBadgeCount,
                        online: !isOffline,
                        showSearch: activeDestination == TshopDestination.browse && hasCatalog,
                        compact: compact,
                        query: activeQuery,
                        time: clockText,
                        pageController: pageController,
                        onDestination: selectDestination,
                        onOpenSearch: openSearch,
                        onClearSearch: clearSearch,
                      ),
                    ),
                    Expanded(
                      child: NotificationListener<ScrollStartNotification>(
                        onNotification: (notification) {
                          if (notification.depth == 0 && notification.dragDetails != null) {
                            animatingToPage.value = null;
                          }
                          return false;
                        },
                        child: PageView.builder(
                          controller: pageController,
                          itemCount: TshopDestination.values.length,
                          onPageChanged: handlePageChanged,
                          itemBuilder: (context, index) => ClipRect(
                            child: HeroMode(
                              enabled: activeDestination.index == index,
                              child: switch (TshopDestination.values[index]) {
                                TshopDestination.browse => BrowsePage(
                                  embedded: true,
                                  isActive: activeDestination == TshopDestination.browse,
                                  searchQuery: searchQuery.value,
                                  isSearchOpen: isSearchOpen.value,
                                  onSearchQueryChanged: (value) => searchQuery.value = value,
                                  onSearchOpenChanged: (open) => isSearchOpen.value = open,
                                  onDestination: selectDestination,
                                  onFocusedTintChanged: (color) => browseTint.value = color,
                                ),
                                TshopDestination.library => LibraryPage(
                                  embedded: true,
                                  isActive: activeDestination == TshopDestination.library,
                                  onDestination: selectDestination,
                                  onFocusedTintChanged: (color) => libraryTint.value = color,
                                ),
                                TshopDestination.settings => SettingsPage(
                                  embedded: true,
                                  isActive: activeDestination == TshopDestination.settings,
                                  onDestination: selectDestination,
                                ),
                              },
                            ),
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
          if (activeDestination == TshopDestination.browse && isSearchOpen.value)
            BrowseSearchOverlay(
              initialQuery: searchQuery.value,
              onCommit: (value) {
                searchQuery.value = value;
                isSearchOpen.value = false;
              },
              onCancel: () => isSearchOpen.value = false,
            ),
        ],
      ),
    );
  }
}

void _goToDestination(BuildContext context, TshopDestination destination) {
  switch (destination) {
    case TshopDestination.browse:
      context.go(AppRoutes.home);
    case TshopDestination.library:
      context.go(_libraryPath);
    case TshopDestination.settings:
      context.go(_settingsPath);
  }
}

String _useShellClockText() {
  final formatted = useState<String>(_formatClock(DateTime.now()));
  useEffect(() {
    final timer = Timer.periodic(const Duration(seconds: 30), (_) {
      final next = _formatClock(DateTime.now());
      if (next != formatted.value) {
        formatted.value = next;
      }
    });
    return timer.cancel;
  }, const <Object?>[]);
  return formatted.value;
}

String _formatClock(DateTime now) {
  final hour = now.hour % 12 == 0 ? 12 : now.hour % 12;
  final minute = now.minute.toString().padLeft(2, '0');
  return '$hour:$minute';
}
