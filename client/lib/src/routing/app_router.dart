import 'package:go_router/go_router.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:talker_flutter/talker_flutter.dart';
import 'package:tshop/src/features/detail/detail_page.dart';
import 'package:tshop/src/features/detail/screenshot_viewer_page.dart';
import 'package:tshop/src/logging/app_talker.dart';
import 'package:tshop/src/routing/app_routes.dart';
import 'package:tshop/src/routing/tshop_home_shell.dart';
import 'package:tshop/src/theme/widgets/tshop_chrome.dart';

const String _libraryPath = '/library';
const String _settingsPath = '/settings';
const String _detailPath = '/app/:packageName';
const String _screenshotsPath = '/app/:packageName/screenshots/:index';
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
        path: _detailPath,
        name: 'detail',
        pageBuilder: (context, state) {
          final reduced = MediaQuery.disableAnimationsOf(context);
          return CustomTransitionPage<void>(
            key: state.pageKey,
            name: state.name,
            arguments: state.pathParameters,
            transitionDuration: reduced ? Duration.zero : const Duration(milliseconds: 260),
            reverseTransitionDuration: reduced ? Duration.zero : const Duration(milliseconds: 200),
            child: DetailPage(
              packageName: state.pathParameters['packageName']!,
            ),
            transitionsBuilder: (context, animation, secondaryAnimation, child) {
              if (reduced) return child;
              final curved = CurvedAnimation(
                parent: animation,
                curve: Curves.easeOutCubic,
                reverseCurve: Curves.easeInCubic,
              );
              return FadeTransition(
                opacity: curved,
                child: ScaleTransition(
                  scale: Tween<double>(begin: 0.975, end: 1).animate(curved),
                  child: child,
                ),
              );
            },
          );
        },
      ),
      GoRoute(
        path: _screenshotsPath,
        name: 'screenshots',
        pageBuilder: (context, state) {
          final reduced = MediaQuery.disableAnimationsOf(context);
          return CustomTransitionPage<void>(
            key: state.pageKey,
            name: state.name,
            arguments: state.pathParameters,
            transitionDuration: reduced ? Duration.zero : const Duration(milliseconds: 220),
            reverseTransitionDuration: reduced ? Duration.zero : const Duration(milliseconds: 180),
            child: ScreenshotViewerPage(
              packageName: state.pathParameters['packageName']!,
              initialIndex: int.tryParse(state.pathParameters['index'] ?? '0') ?? 0,
            ),
            transitionsBuilder: (context, animation, secondaryAnimation, child) {
              if (reduced) return child;
              return FadeTransition(
                opacity: CurvedAnimation(
                  parent: animation,
                  curve: Curves.easeOutCubic,
                  reverseCurve: Curves.easeInCubic,
                ),
                child: child,
              );
            },
          );
        },
      ),
    ],
  );
  ref.onDispose(router.dispose);
  return router;
});
