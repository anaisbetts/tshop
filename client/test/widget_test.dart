import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_cache_manager/flutter_cache_manager.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:talker/talker.dart';
import 'package:tshop/src/app.dart';
import 'package:tshop/src/catalog/catalog_models.dart';
import 'package:tshop/src/catalog/catalog_provider.dart';
import 'package:tshop/src/config/tshop_config.dart';
import 'package:tshop/src/features/browse/browse_page.dart';
import 'package:tshop/src/features/detail/detail_page.dart';
import 'package:tshop/src/features/detail/screenshot_viewer_page.dart';
import 'package:tshop/src/features/library/library_page.dart';
import 'package:tshop/src/features/settings/settings_page.dart';
import 'package:tshop/src/images/app_image_cache.dart';
import 'package:tshop/src/install/install_queue_provider.dart';
import 'package:tshop/src/platform/app_services.dart';
import 'package:tshop/src/routing/app_router.dart';
import 'package:tshop/src/settings/settings_providers.dart';
import 'package:tshop/src/settings/settings_store.dart';
import 'package:tshop/src/theme/widgets/tshop_chrome.dart';
import 'package:tshop/src/theme/widgets/tshop_settings.dart';

const Size _testViewport = Size(837, 471);
const String _testCatalogBaseUrl = 'http://127.0.0.1:8787';
const String _samplePackageName = 'app.wayfinder';

final class _FixedCatalogNotifier extends CatalogNotifier {
  _FixedCatalogNotifier(this._state);

  final CatalogState _state;
  int _refreshCalls = 0;
  final List<bool> _silentFlags = <bool>[];

  int refreshCallCount() => _refreshCalls;

  List<bool> recordedSilentFlags() => List<bool>.unmodifiable(_silentFlags);

  @override
  Future<CatalogState> build() async => _state;

  @override
  Future<void> refresh({bool forceRefresh = false, bool silent = false}) async {
    _refreshCalls++;
    _silentFlags.add(silent);
  }
}

final class _FixedInstalledPackagesNotifier extends InstalledPackagesNotifier {
  _FixedInstalledPackagesNotifier(this._packages);

  final Map<String, InstalledPackage> _packages;

  @override
  Future<Map<String, InstalledPackage>> build() async => _packages;
}

final class _NoOpCacheManager extends Fake implements CacheManager, ImageCacheManager {
  @override
  Future<void> dispose() async {}
}

void main() {
  testWidgets('TshopApp mounts BrowsePage cleanly at /', (tester) async {
    await _pumpTshopApp(tester);

    expect(find.byType(BrowsePage), findsOneWidget);
    expect(find.text('Utilities'), findsWidgets);
    expect(find.text('Wayfinder'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets(
    'app router switches between Browse, Library, and Settings and toggles Privacy Mode',
    (tester) async {
      await _pumpTshopApp(tester);

      // Tap Library tab -> LibraryPage.
      await tester.tap(find.text('Library'));
      await _pumpRouteTransition(tester);
      expect(find.byType(LibraryPage), findsOneWidget);

      // Tap Settings tab -> SettingsPage with Privacy Mode and no Theme Gallery.
      await tester.tap(find.text('Settings'));
      await _pumpRouteTransition(tester);
      expect(find.byType(SettingsPage), findsOneWidget);
      expect(find.text('Privacy Mode'), findsOneWidget);
      expect(find.text('Open Theme Gallery'), findsNothing);
      expect(tester.widget<TshopSwitch>(find.byType(TshopSwitch)).value, isFalse);

      // Move focus to Privacy Mode (past Button labels, Check for updates, Catalog),
      // then tap [A] Toggle in the footer legend -> toggles Privacy Mode on.
      await _pressKey(tester, LogicalKeyboardKey.arrowDown);
      await _pressKey(tester, LogicalKeyboardKey.arrowDown);
      await _pressKey(tester, LogicalKeyboardKey.arrowDown);
      await tester.pumpAndSettle();
      await tester.tap(
        find.descendant(
          of: find.byType(TshopLegend),
          matching: find.text('Toggle'),
        ),
      );
      await tester.pumpAndSettle();
      expect(tester.widget<TshopSwitch>(find.byType(TshopSwitch)).value, isTrue);

      // Use [L] to return to Library and [R] -> Settings -> [R] -> Browse.
      await _pressKey(tester, LogicalKeyboardKey.bracketLeft);
      await _pumpRouteTransition(tester);
      expect(find.byType(LibraryPage), findsOneWidget);

      await _pressKey(tester, LogicalKeyboardKey.bracketRight);
      await _pumpRouteTransition(tester);
      expect(find.byType(SettingsPage), findsOneWidget);
      expect(tester.widget<TshopSwitch>(find.byType(TshopSwitch)).value, isTrue);

      await _pressKey(tester, LogicalKeyboardKey.bracketRight);
      await _pumpRouteTransition(tester);
      expect(find.byType(BrowsePage), findsOneWidget);

      expect(tester.takeException(), isNull);
    },
  );

  testWidgets('app router opens DetailPage and ScreenshotViewerPage', (
    tester,
  ) async {
    await _pumpTshopApp(tester);

    final router = _routerOf(tester)..go('/app/$_samplePackageName');
    await _pumpRouteTransition(tester);

    expect(find.byType(DetailPage), findsOneWidget);
    expect(find.text('Wayfinder'), findsOneWidget);

    router.go('/app/$_samplePackageName/screenshots/0');
    await _pumpRouteTransition(tester);

    expect(find.byType(ScreenshotViewerPage), findsOneWidget);
    expect(find.text('No screenshots available'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets(
    'top-level tabs swipe directionally in a PageView beneath a pinned top bar',
    (tester) async {
      await _pumpTshopApp(tester);
      final initialTopBarTopLeft = tester.getTopLeft(find.byType(TshopTopBar));

      Future<void> expectAdjacentTabSwipe({
        required String targetTabLabel,
        required Type outgoingType,
        required Type incomingType,
        required bool forward,
      }) async {
        await tester.tap(
          find.descendant(
            of: find.byType(TshopTopBar),
            matching: find.text(targetTabLabel),
          ),
        );
        // First pump starts the PageView scroll; second pump advances midway
        // through the 250ms scroll so both adjacent pages are visible.
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 100));

        // The top bar stays pinned in place while only the pager scrolls.
        expect(find.byType(TshopTopBar), findsOneWidget);
        expect(
          tester.getTopLeft(find.byType(TshopTopBar)),
          initialTopBarTopLeft,
        );

        final outgoingLeft = tester.getTopLeft(find.byType(outgoingType)).dx;
        final incomingLeft = tester.getTopLeft(find.byType(incomingType)).dx;

        if (forward) {
          expect(
            outgoingLeft,
            lessThan(0),
            reason: '$outgoingType should scroll out to the left',
          );
          expect(
            incomingLeft,
            greaterThan(0),
            reason: '$incomingType should scroll in from the right',
          );
          expect(
            incomingLeft - outgoingLeft,
            closeTo(_testViewport.width, 0.5),
            reason: 'Outgoing and incoming pages should stay edge-to-edge',
          );
        } else {
          expect(
            outgoingLeft,
            greaterThan(0),
            reason: '$outgoingType should scroll out to the right',
          );
          expect(
            incomingLeft,
            lessThan(0),
            reason: '$incomingType should scroll in from the left',
          );
          expect(
            outgoingLeft - incomingLeft,
            closeTo(_testViewport.width, 0.5),
            reason: 'Incoming and outgoing pages should stay edge-to-edge',
          );
        }

        await _pumpRouteTransition(tester);
        expect(find.byType(outgoingType), findsNothing);
        expect(find.byType(incomingType), findsOneWidget);
        expect(tester.getTopLeft(find.byType(incomingType)).dx, 0);
      }

      // Browse -> Library (forward)
      await expectAdjacentTabSwipe(
        targetTabLabel: 'Library',
        outgoingType: BrowsePage,
        incomingType: LibraryPage,
        forward: true,
      );

      // Library -> Settings (forward)
      await expectAdjacentTabSwipe(
        targetTabLabel: 'Settings',
        outgoingType: LibraryPage,
        incomingType: SettingsPage,
        forward: true,
      );

      // Settings -> Library (backward)
      await expectAdjacentTabSwipe(
        targetTabLabel: 'Library',
        outgoingType: SettingsPage,
        incomingType: LibraryPage,
        forward: false,
      );

      // Library -> Browse (backward)
      await expectAdjacentTabSwipe(
        targetTabLabel: 'Browse',
        outgoingType: LibraryPage,
        incomingType: BrowsePage,
        forward: false,
      );

      // Skip forward: Browse -> Settings settles cleanly without sticking on
      // Library.
      await tester.tap(
        find.descendant(
          of: find.byType(TshopTopBar),
          matching: find.text('Settings'),
        ),
      );
      await _pumpRouteTransition(tester);
      expect(find.byType(SettingsPage), findsOneWidget);
      expect(find.byType(BrowsePage), findsNothing);
      expect(find.byType(LibraryPage), findsNothing);

      // Skip backward: Settings -> Browse settles cleanly without sticking on
      // Library.
      await tester.tap(
        find.descendant(
          of: find.byType(TshopTopBar),
          matching: find.text('Browse'),
        ),
      );
      await _pumpRouteTransition(tester);
      expect(find.byType(BrowsePage), findsOneWidget);
      expect(find.byType(SettingsPage), findsNothing);
      expect(find.byType(LibraryPage), findsNothing);

      // Direct horizontal swiping moves forward and backward and syncs router
      // URL.
      final router = _routerOf(tester);
      await tester.fling(find.byType(PageView), const Offset(-400, 0), 1000);
      await _pumpRouteTransition(tester);
      expect(find.byType(LibraryPage), findsOneWidget);
      expect(router.routeInformationProvider.value.uri.path, '/library');

      await tester.fling(find.byType(PageView), const Offset(-400, 0), 1000);
      await _pumpRouteTransition(tester);
      expect(find.byType(SettingsPage), findsOneWidget);
      expect(router.routeInformationProvider.value.uri.path, '/settings');

      await tester.fling(find.byType(PageView), const Offset(400, 0), 1000);
      await _pumpRouteTransition(tester);
      expect(find.byType(LibraryPage), findsOneWidget);
      expect(router.routeInformationProvider.value.uri.path, '/library');

      await tester.fling(find.byType(PageView), const Offset(400, 0), 1000);
      await _pumpRouteTransition(tester);
      expect(find.byType(BrowsePage), findsOneWidget);
      expect(router.routeInformationProvider.value.uri.path, '/');

      // Controller R/L switches tabs cleanly and keeps focus responsive.
      await tester.sendKeyEvent(LogicalKeyboardKey.gameButtonRight1);
      await _pumpRouteTransition(tester);
      expect(find.byType(LibraryPage), findsOneWidget);
      expect(router.routeInformationProvider.value.uri.path, '/library');

      await tester.sendKeyEvent(LogicalKeyboardKey.gameButtonRight1);
      await _pumpRouteTransition(tester);
      expect(find.byType(SettingsPage), findsOneWidget);
      expect(router.routeInformationProvider.value.uri.path, '/settings');

      await tester.sendKeyEvent(LogicalKeyboardKey.gameButtonRight1);
      await _pumpRouteTransition(tester);
      expect(find.byType(BrowsePage), findsOneWidget);
      expect(router.routeInformationProvider.value.uri.path, '/');

      expect(tester.takeException(), isNull);
    },
  );

  testWidgets('controller R switches cleanly to non-empty Library and back without bouncing', (tester) async {
    await _pumpTshopApp(
      tester,
      installedPackages: const <String, InstalledPackage>{
        _samplePackageName: InstalledPackage(
          packageName: _samplePackageName,
          versionCode: 100,
          signingSha256: 'aabbccdd',
        ),
      },
    );
    final router = _routerOf(tester);
    final pageView = tester.widget<PageView>(find.byType(PageView));
    final pageController = pageView.controller!;

    await tester.sendKeyDownEvent(LogicalKeyboardKey.gameButtonRight1);
    for (var i = 0; i < 4; i++) {
      await tester.pump(const Duration(milliseconds: 16));
    }
    await tester.sendKeyUpEvent(LogicalKeyboardKey.gameButtonRight1);
    for (var i = 4; i < 30; i++) {
      await tester.pump(const Duration(milliseconds: 16));
    }
    expect(router.routeInformationProvider.value.uri.path, '/library');
    expect(pageController.page, closeTo(1.0, 0.01));
    expect(find.byType(LibraryPage), findsOneWidget);
    expect(find.byType(BrowsePage), findsNothing);

    await tester.sendKeyDownEvent(LogicalKeyboardKey.gameButtonRight1);
    for (var i = 0; i < 4; i++) {
      await tester.pump(const Duration(milliseconds: 16));
    }
    await tester.sendKeyUpEvent(LogicalKeyboardKey.gameButtonRight1);
    for (var i = 4; i < 30; i++) {
      await tester.pump(const Duration(milliseconds: 16));
    }
    expect(router.routeInformationProvider.value.uri.path, '/settings');
    expect(pageController.page, closeTo(2.0, 0.01));
    expect(find.byType(SettingsPage), findsOneWidget);

    // D-pad navigation remains responsive after tab switches.
    await tester.sendKeyEvent(LogicalKeyboardKey.arrowDown);
    await tester.pump(const Duration(milliseconds: 50));

    await tester.sendKeyDownEvent(LogicalKeyboardKey.gameButtonRight1);
    for (var i = 0; i < 4; i++) {
      await tester.pump(const Duration(milliseconds: 16));
    }
    await tester.sendKeyUpEvent(LogicalKeyboardKey.gameButtonRight1);
    for (var i = 4; i < 30; i++) {
      await tester.pump(const Duration(milliseconds: 16));
    }
    expect(router.routeInformationProvider.value.uri.path, '/');
    expect(pageController.page, closeTo(0.0, 0.01));
    expect(find.byType(BrowsePage), findsOneWidget);

    // D-pad right on Browse moves selection cleanly after returning.
    await tester.sendKeyEvent(LogicalKeyboardKey.arrowRight);
    await tester.pump(const Duration(milliseconds: 50));
    expect(tester.takeException(), isNull);
  });

  testWidgets('refreshes catalog silently on periodic timer while resumed and pauses while backgrounded', (tester) async {
    const interval = Duration(minutes: 5);
    final notifier = await _pumpTshopApp(tester, refreshInterval: interval);

    // Cold start does not trigger a duplicate background refresh.
    expect(notifier.refreshCallCount(), 0);

    // One interval passes in the foreground -> silent refresh fires.
    await tester.pump(interval);
    expect(notifier.refreshCallCount(), 1);
    expect(notifier.recordedSilentFlags(), <bool>[true]);

    // Second interval passes -> fires again.
    await tester.pump(interval);
    expect(notifier.refreshCallCount(), 2);

    // Backgrounding pauses the periodic timer.
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
    await tester.pump();
    await tester.pump(const Duration(minutes: 15));
    expect(notifier.refreshCallCount(), 2);

    // Resuming immediately refreshes once and restarts the periodic timer.
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pump();
    expect(notifier.refreshCallCount(), 3);

    await tester.pump(interval);
    expect(notifier.refreshCallCount(), 4);

    expect(tester.takeException(), isNull);
  });

  testWidgets('refreshes catalog silently when losing app focus and regaining it', (tester) async {
    final notifier = await _pumpTshopApp(tester);
    expect(notifier.refreshCallCount(), 0);

    // Transient focus loss (inactive -> resumed) triggers a silent refresh.
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    await tester.pump();
    expect(notifier.refreshCallCount(), 0);

    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pump();
    expect(notifier.refreshCallCount(), 1);
    expect(notifier.recordedSilentFlags(), <bool>[true]);

    // Full background cycle (inactive -> hidden -> paused -> hidden -> inactive -> resumed)
    // triggers exactly one refresh upon regaining focus.
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
    await tester.pump();
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pump();
    expect(notifier.refreshCallCount(), 2);
    expect(notifier.recordedSilentFlags(), <bool>[true, true]);

    expect(tester.takeException(), isNull);
  });

  testWidgets('refreshes catalog silently whenever the Browse tab regains focus', (tester) async {
    final notifier = await _pumpTshopApp(tester);
    expect(notifier.refreshCallCount(), 0);

    // Browse -> Library -> Settings should not trigger Browse focus refreshes.
    await tester.tap(find.text('Library'));
    await _pumpRouteTransition(tester);
    expect(notifier.refreshCallCount(), 0);

    await tester.tap(find.text('Settings'));
    await _pumpRouteTransition(tester);
    expect(notifier.refreshCallCount(), 0);

    // Settings -> Browse regains Browse focus -> triggers silent refresh.
    await tester.tap(find.text('Browse'));
    await _pumpRouteTransition(tester);
    expect(notifier.refreshCallCount(), 1);
    expect(notifier.recordedSilentFlags(), <bool>[true]);

    // Opening DetailPage and popping back to Browse also triggers a refresh.
    final router = _routerOf(tester);
    unawaited(router.push('/app/$_samplePackageName'));
    await _pumpRouteTransition(tester);
    expect(find.byType(DetailPage), findsOneWidget);
    expect(notifier.refreshCallCount(), 1);

    router.pop();
    await _pumpRouteTransition(tester);
    expect(find.byType(BrowsePage), findsOneWidget);
    expect(notifier.refreshCallCount(), 2);
    expect(notifier.recordedSilentFlags(), <bool>[true, true]);

    expect(tester.takeException(), isNull);
  });

  testWidgets('Settings toggles face-button glyph labels live across the app', (tester) async {
    await _pumpTshopApp(tester);

    await tester.tap(find.text('Settings'));
    await _pumpRouteTransition(tester);
    expect(find.byType(SettingsPage), findsOneWidget);
    expect(find.text('Button labels'), findsOneWidget);
    expect(find.text('Auto'), findsOneWidget);

    // Default demo layout is direct -> confirm glyph in legend prints 'A'.
    expect(
      find.descendant(
        of: find.byType(TshopLegend),
        matching: find.text('A'),
      ),
      findsOneWidget,
    );

    // Focus starts on Button labels row; press Enter to cycle:
    // Auto -> Default (Nintendo) -> Xbox -> Auto.
    await _pressKey(tester, LogicalKeyboardKey.enter);
    await tester.pump();
    expect(find.text('Default (Nintendo)'), findsOneWidget);
    expect(
      find.descendant(
        of: find.byType(TshopLegend),
        matching: find.text('A'),
      ),
      findsOneWidget,
    );

    await _pressKey(tester, LogicalKeyboardKey.enter);
    await tester.pump();
    expect(find.text('Xbox'), findsOneWidget);
    expect(
      find.descendant(
        of: find.byType(TshopLegend),
        matching: find.text('B'),
      ),
      findsOneWidget,
    );

    await _pressKey(tester, LogicalKeyboardKey.enter);
    await tester.pump();
    expect(find.text('Auto'), findsOneWidget);
    expect(
      find.descendant(
        of: find.byType(TshopLegend),
        matching: find.text('A'),
      ),
      findsOneWidget,
    );

    expect(tester.takeException(), isNull);
  });
}

Future<void> _pumpRouteTransition(WidgetTester tester) async {
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 500));
  await tester.pump();
}

Future<_FixedCatalogNotifier> _pumpTshopApp(
  WidgetTester tester, {
  Duration? refreshInterval,
  Map<String, InstalledPackage> installedPackages = const <String, InstalledPackage>{},
}) async {
  tester.view.physicalSize = _testViewport;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);

  final catalogState = _buildCatalogState();
  final catalogNotifier = _FixedCatalogNotifier(catalogState);
  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        tshopConfigProvider.overrideWithValue(
          TshopConfig(catalogBaseUrl: Uri.parse(_testCatalogBaseUrl)),
        ),
        settingsStoreProvider.overrideWithValue(InMemorySettingsStore()),
        if (refreshInterval != null) catalogRefreshIntervalProvider.overrideWithValue(refreshInterval),
        appServicesProvider.overrideWithValue(
          StubAppServices(talker: Talker()),
        ),
        imageCacheProvider.overrideWithValue(_NoOpCacheManager()),
        catalogProvider.overrideWith(() => catalogNotifier),
        installedPackagesProvider.overrideWith(
          () => _FixedInstalledPackagesNotifier(installedPackages),
        ),
        deviceInfoProvider.overrideWith(
          (ref) async => const DeviceInfo(
            supportedAbis: <String>['arm64-v8a'],
            sdkInt: 34,
            hasPServiceBridge: false,
          ),
        ),
        metCapabilitiesProvider.overrideWith((ref) async => const <String>{}),
      ],
      child: const TshopApp(),
    ),
  );
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 50));
  return catalogNotifier;
}

GoRouter _routerOf(WidgetTester tester) {
  final container = ProviderScope.containerOf(
    tester.element(find.byType(TshopApp)),
  );
  return container.read(appRouterProvider);
}

Future<void> _pressKey(WidgetTester tester, LogicalKeyboardKey key) async {
  await tester.sendKeyDownEvent(key);
  await tester.sendKeyUpEvent(key);
  await tester.pump();
}

CatalogState _buildCatalogState() {
  final entry = CatalogEntry(
    packageName: _samplePackageName,
    slug: 'wayfinder',
    rank: 1,
    name: LocalizedText(const <String, String>{'en': 'Wayfinder'}),
    publisher: 'Anais Betts',
    category: 'Utilities',
    searchTags: const <String>['launcher'],
    summary: LocalizedText(const <String, String>{
      'en': 'Dual-screen handheld launcher for AYN Thor.',
    }),
    description: LocalizedStringList(const <String, List<String>>{
      'en': <String>['Organize apps and games across both Thor displays.'],
    }),
    homepageUrl: 'https://github.com/anaisbetts/wayfinder',
    rehostMode: RehostMode.rehost,
    allowedSigningCerts: const <String>['cert-wayfinder'],
    capabilities: const <String>[],
    tile: CatalogTile(
      iconUrl: '',
      backdropColors: const <String>['#1A365D', '#0B192C'],
      backdropAngle: 160,
      iconScale: 0.88,
    ),
    screenshots: const <CatalogScreenshot>[],
    release: CatalogRelease(
      versionCode: 42,
      versionName: '2.1.0',
      releasedAt: DateTime.utc(2026, 11, 20),
      variantsAreUserChoice: false,
      variants: <CatalogVariant>[
        CatalogVariant(
          sha256: '3' * 64,
          sizeBytes: 8 * 1024 * 1024,
          abis: const <String>['arm64-v8a'],
          minSdk: 29,
          targetSdk: 35,
          upstreamUrl: 'https://wayfinder.example/wayfinder.apk',
        ),
      ],
    ),
    changelogs: const <CatalogChangelog>[],
  );

  final document = CatalogDocument(
    schemaVersion: 1,
    generatedAt: DateTime.utc(2026, 11, 27),
    apkBaseUrl: '/apk',
    capabilityTags: const <CatalogCapabilityTag>[],
    categories: <CatalogCategoryFrame>[
      CatalogCategoryFrame(
        id: 'Utilities',
        name: LocalizedText(const <String, String>{'en': 'Utilities'}),
        entries: const <String>[_samplePackageName],
      ),
    ],
    entries: <CatalogEntry>[entry],
  );

  return CatalogState(
    catalog: document,
    pointer: CatalogPointer(
      schemaVersion: 1,
      minClientVersionCode: 1,
      generatedAt: DateTime.utc(2026, 11, 27),
      generatedAtRaw: '2026-11-27T00:00:00Z',
      keyId: 'test-key',
      catalogUrl: '/catalog/test.json',
      catalogSha256: 'a' * 64,
      catalogSize: 1024,
      statsUrl: 'https://stats.tshop.example',
      signature: 'sig',
    ),
    isOffline: false,
    isRefreshing: false,
    lastCheckedAt: DateTime.utc(2026, 11, 27),
  );
}
