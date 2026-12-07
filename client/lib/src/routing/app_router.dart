import 'dart:async';

import 'package:flutter_hooks/flutter_hooks.dart';
import 'package:go_router/go_router.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:talker_flutter/talker_flutter.dart';
import 'package:tshop/src/catalog/catalog_provider.dart';
import 'package:tshop/src/config/tshop_config.dart';
import 'package:tshop/src/features/detail/detail_page.dart';
import 'package:tshop/src/features/detail/screenshot_viewer_page.dart';
import 'package:tshop/src/gallery/theme_gallery_page.dart';
import 'package:tshop/src/input/gamepad_action.dart';
import 'package:tshop/src/input/gamepad_scope.dart';
import 'package:tshop/src/input/input_providers.dart';
import 'package:tshop/src/install/install_queue_provider.dart';
import 'package:tshop/src/logging/app_talker.dart';
import 'package:tshop/src/routing/app_routes.dart';
import 'package:tshop/src/routing/tshop_home_shell.dart';
import 'package:tshop/src/theme/widgets/pad_glyph.dart';
import 'package:tshop/src/theme/widgets/tshop_button.dart';
import 'package:tshop/src/theme/widgets/tshop_chrome.dart';
import 'package:tshop/src/theme/widgets/tshop_surfaces.dart';
import 'package:tshop/src/theme/widgets/tshop_wallpaper.dart';

const String _libraryPath = '/library';
const String _settingsPath = '/settings';
const String _detailPath = '/app/:packageName';
const String _screenshotsPath = '/app/:packageName/screenshots/:index';
const double _settingsCardMaxWidth = 620;
const ValueKey<String> _homeShellPageKey = ValueKey<String>('tshop-home-shell');

/// App [GoRouter] with a Talker navigator observer.
final appRouterProvider = Provider<GoRouter>((ref) {
  final talker = ref.watch(talkerProvider);

  Page<void> buildShellPage(
    GoRouterState state,
    TshopDestination destination,
  ) {
    return MaterialPage<void>(
      key: _homeShellPageKey,
      name: state.name,
      arguments: state.pathParameters,
      restorationId: _homeShellPageKey.value,
      child: TshopHomeShell(destination: destination),
    );
  }

  final router = GoRouter(
    initialLocation: AppRoutes.home,
    observers: [TalkerRouteObserver(talker)],
    routes: [
      GoRoute(
        path: AppRoutes.home,
        name: 'browse',
        pageBuilder: (context, state) => buildShellPage(state, TshopDestination.browse),
      ),
      GoRoute(
        path: _libraryPath,
        name: 'library',
        pageBuilder: (context, state) => buildShellPage(state, TshopDestination.library),
      ),
      GoRoute(
        path: _settingsPath,
        name: 'settings',
        pageBuilder: (context, state) => buildShellPage(state, TshopDestination.settings),
      ),
      GoRoute(
        path: AppRoutes.gallery,
        name: 'gallery',
        builder: (context, state) => const ThemeGalleryPage(),
      ),
      GoRoute(
        path: _detailPath,
        name: 'detail',
        builder: (context, state) => DetailPage(
          packageName: state.pathParameters['packageName']!,
        ),
      ),
      GoRoute(
        path: _screenshotsPath,
        name: 'screenshots',
        builder: (context, state) => ScreenshotViewerPage(
          packageName: state.pathParameters['packageName']!,
          initialIndex: int.tryParse(state.pathParameters['index'] ?? '0') ?? 0,
        ),
      ),
    ],
  );
  ref.onDispose(router.dispose);
  return router;
});

/// Lightweight Settings page displaying active catalog config, controller
/// button layout detection/override, and a shortcut to the Theme Gallery.
class SettingsStubPage extends HookConsumerWidget {
  /// Creates the Settings stub page.
  const SettingsStubPage({
    super.key,
    this.embedded = false,
    this.isActive = true,
    this.onDestination,
  });

  /// Whether this page is hosted inside the shared top-level tab shell.
  final bool embedded;

  /// Whether this tab is currently active inside the top-level pager.
  final bool isActive;

  /// Optional callback for top-level tab navigation.
  final ValueChanged<TshopDestination>? onDestination;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final config = ref.watch(tshopConfigProvider);
    final deviceInfo = ref.watch(deviceInfoProvider).value;
    final libraryCount = ref.watch(libraryBadgeCountProvider);
    final controllerLayout = ref.watch(controllerLayoutInfoProvider);
    final glyphOverride = ref.watch(padGlyphOverrideProvider);
    final focusedAction = useState<int>(0);
    final isOnline = ref.watch(
      catalogProvider.select(
        (asyncState) => asyncState.value != null ? !asyncState.value!.isOffline : !asyncState.hasError,
      ),
    );

    void goToDestination(TshopDestination destination) {
      if (onDestination != null) {
        onDestination!(destination);
        return;
      }
      _navigateToDestination(context, destination);
    }

    void openGallery() {
      unawaited(context.push(AppRoutes.gallery));
    }

    void cycleButtonLabels() {
      ref.read(padGlyphOverrideProvider.notifier).cycle();
    }

    void activateFocused() {
      if (focusedAction.value == 0) {
        openGallery();
      } else {
        cycleButtonLabels();
      }
    }

    void handleAction(GamepadAction action) {
      switch (action) {
        case GamepadAction.tabPrev:
          goToDestination(TshopDestination.library);
        case GamepadAction.tabNext:
          goToDestination(TshopDestination.browse);
        case GamepadAction.up:
          focusedAction.value = 0;
        case GamepadAction.down:
          focusedAction.value = 1;
        case GamepadAction.confirm:
          activateFocused();
        case GamepadAction.left:
        case GamepadAction.right:
        case GamepadAction.back:
        case GamepadAction.secondary:
        case GamepadAction.searchOrRetry:
        case GamepadAction.menu:
          break;
      }
    }

    final pageContent = Padding(
      padding: const EdgeInsets.symmetric(horizontal: 14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        spacing: 8,
        children: [
          const TshopInfoStrip(
            title: 'Settings',
            summary: 'Catalog configuration and developer tools.',
          ),
          Expanded(
            child: Align(
              alignment: Alignment.topLeft,
              child: SingleChildScrollView(
                padding: const EdgeInsets.symmetric(
                  horizontal: 6,
                  vertical: 4,
                ),
                child: ConstrainedBox(
                  constraints: const BoxConstraints(
                    maxWidth: _settingsCardMaxWidth,
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    mainAxisSize: MainAxisSize.min,
                    spacing: 12,
                    children: [
                      TshopCard(
                        heading: 'Catalog',
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          mainAxisSize: MainAxisSize.min,
                          spacing: 12,
                          children: [
                            TshopFacts(<(String, String)>[
                              ('Channel', config.channel.displayName),
                              (
                                'Catalog URL',
                                config.catalogBaseUrl.toString(),
                              ),
                              if (deviceInfo != null && deviceInfo.appPackageName.isNotEmpty) ('Package', deviceInfo.appPackageName),
                              if (deviceInfo != null && deviceInfo.appVersionCode > 0)
                                (
                                  'Version',
                                  deviceInfo.appVersionName.isNotEmpty
                                      ? '${deviceInfo.appVersionName} '
                                            '(${deviceInfo.appVersionCode})'
                                      : '${deviceInfo.appVersionCode}',
                                ),
                            ]),
                            TshopButton(
                              label: 'Open Theme Gallery',
                              focused: focusedAction.value == 0,
                              onPressed: () {
                                focusedAction.value = 0;
                                openGallery();
                              },
                            ),
                          ],
                        ),
                      ),
                      TshopCard(
                        heading: 'Controller',
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          mainAxisSize: MainAxisSize.min,
                          spacing: 12,
                          children: [
                            TshopFacts(<(String, String)>[
                              ('Detected', describeControllerLayout(controllerLayout)),
                              ('Button labels', describePadGlyphOverride(glyphOverride)),
                            ]),
                            TshopButton(
                              label: 'Button Labels: ${describePadGlyphOverride(glyphOverride)}',
                              focused: focusedAction.value == 1,
                              onPressed: () {
                                focusedAction.value = 1;
                                cycleButtonLabels();
                              },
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
          TshopLegend(
            left: <LegendItem>[
              const LegendItem(button: PadButton.dpad, label: 'Move'),
              LegendItem(
                button: PadButton.a,
                label: focusedAction.value == 0 ? 'Open' : 'Change',
                onTap: activateFocused,
              ),
            ],
          ),
        ],
      ),
    );

    if (embedded) {
      return TshopGamepadScope(
        enabled: isActive,
        onAction: handleAction,
        child: pageContent,
      );
    }

    return TshopGamepadScope(
      enabled: isActive,
      onAction: handleAction,
      child: Scaffold(
        body: TshopWallpaper(
          child: SafeArea(
            child: Padding(
              padding: const EdgeInsets.only(top: 10, bottom: 8),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                spacing: 8,
                children: [
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 14),
                    child: TshopTopBar(
                      destination: TshopDestination.settings,
                      libraryCount: libraryCount,
                      online: isOnline,
                      onDestination: goToDestination,
                    ),
                  ),
                  Expanded(child: pageContent),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

void _navigateToDestination(
  BuildContext context,
  TshopDestination destination,
) {
  switch (destination) {
    case TshopDestination.browse:
      context.go(AppRoutes.home);
    case TshopDestination.library:
      context.go(_libraryPath);
    case TshopDestination.settings:
      context.go(_settingsPath);
  }
}
