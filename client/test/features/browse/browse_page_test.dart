import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:talker/talker.dart';
import 'package:tshop/src/catalog/catalog_models.dart';
import 'package:tshop/src/catalog/catalog_provider.dart';
import 'package:tshop/src/config/tshop_config.dart';
import 'package:tshop/src/features/browse/browse_catalog_helpers.dart';
import 'package:tshop/src/features/browse/browse_page.dart';
import 'package:tshop/src/features/browse/browse_widgets.dart';
import 'package:tshop/src/install/app_install_state.dart';
import 'package:tshop/src/install/install_queue_provider.dart';
import 'package:tshop/src/platform/app_services.dart';
import 'package:tshop/src/settings/settings_providers.dart';
import 'package:tshop/src/settings/settings_store.dart';
import 'package:tshop/src/theme/tshop_theme.dart';
import 'package:tshop/src/theme/widgets/tshop_chip.dart';
import 'package:tshop/src/theme/widgets/tshop_chrome.dart';
import 'package:tshop/src/theme/widgets/tshop_detail_tile.dart';
import 'package:tshop/src/theme/widgets/tshop_surfaces.dart';
import 'package:tshop/src/theme/widgets/tshop_tile.dart';

const Size _thorSize = Size(837, 471);
const Size _squareSize = Size(592, 516);
const String _testServerUrl = 'http://127.0.0.1:8787';

void main() {
  group('BrowsePage', () {
    testWidgets(
      'renders Wayfinder in Utilities shelf and updates Info Strip on D-pad '
      'navigation',
      (tester) async {
        _setViewport(tester, _thorSize);
        final catalog = _buildSampleCatalog();
        final catalogNotifier = _FakeCatalogNotifier(
          AsyncData<CatalogState>(_catalogState(catalog)),
        );

        await _pumpBrowseApp(
          tester,
          catalogNotifier: catalogNotifier,
          installedPackages: const <String, InstalledPackage>{
            'org.dolphinemu.dolphinemu': InstalledPackage(
              packageName: 'org.dolphinemu.dolphinemu',
              versionCode: 2509,
              signingSha256: 'cert-dolphin',
            ),
            'org.ppsspp.ppsspp': InstalledPackage(
              packageName: 'org.ppsspp.ppsspp',
              versionCode: 1171,
              signingSha256: 'cert-ppsspp',
            ),
          },
        );

        // Both category frames render with counts.
        expect(find.text('Emulators'), findsWidgets);
        expect(find.text('Utilities'), findsOneWidget);

        // Wayfinder tile renders inside Utilities shelf.
        final utilitiesFrame = find.ancestor(
          of: find.text('Utilities'),
          matching: find.byType(TshopFrame),
        );
        expect(utilitiesFrame, findsOneWidget);
        expect(
          find.descendant(
            of: utilitiesFrame,
            matching: find.bySemanticsLabel('Wayfinder'),
          ),
          findsOneWidget,
        );

        // Initial focus is on the first tile (Dolphin) with Installed chip.
        expect(_infoStrip(tester).title, 'Dolphin');
        expect(
          _infoStrip(tester).summary,
          'GameCube and Wii games in HD, with netplay and save states.',
        );
        expect(find.text('Installed'), findsOneWidget);

        // Move down to PPSSPP (update available with version arrow).
        await _pressKey(tester, LogicalKeyboardKey.arrowDown);
        expect(_infoStrip(tester).title, 'PPSSPP');
        expect(find.text('Update 1.17.1 → 1.18.1'), findsOneWidget);

        // Move right into Utilities shelf -> focuses Wayfinder.
        await _pressKey(tester, LogicalKeyboardKey.arrowRight);
        expect(_infoStrip(tester).title, 'Wayfinder');
        expect(
          _infoStrip(tester).summary,
          'Dual-screen handheld launcher for AYN Thor.',
        );
        expect(find.text('8.0 MB'), findsOneWidget);

        expect(tester.takeException(), isNull);
      },
    );

    testWidgets(
      'search filters shelves, shows empty state for 0 matches, and clear '
      'restores catalog',
      (tester) async {
        _setViewport(tester, _thorSize);
        final catalog = _buildSampleCatalog();
        final catalogNotifier = _FakeCatalogNotifier(
          AsyncData<CatalogState>(_catalogState(catalog)),
        );

        await _pumpBrowseApp(tester, catalogNotifier: catalogNotifier);

        // Press Y to open search modal.
        await _pressKey(tester, LogicalKeyboardKey.keyY);
        expect(
          find.byKey(const ValueKey<String>('browse-search-input')),
          findsOneWidget,
        );

        // Escape cancels without changing shelves.
        await _pressKey(tester, LogicalKeyboardKey.escape);
        expect(
          find.byKey(const ValueKey<String>('browse-search-input')),
          findsNothing,
        );
        expect(find.byType(TshopFrame), findsNWidgets(2));

        // Tap search pill to open search modal and commit matching query.
        await tester.tap(
          find.byKey(const ValueKey<String>('browse-search-pill')),
        );
        await tester.pump();
        await tester.enterText(
          find.byKey(const ValueKey<String>('browse-search-input')),
          'wayfinder',
        );
        await tester.testTextInput.receiveAction(TextInputAction.search);
        await tester.pump();

        // Only Utilities shelf remains, with Wayfinder focused.
        expect(find.byType(TshopFrame), findsOneWidget);
        expect(_infoStrip(tester).title, 'Wayfinder');
        expect(find.text('wayfinder'), findsOneWidget);
        expect(find.text('Clear search'), findsOneWidget);

        // Press X to clear active search -> restores both shelves and preserves
        // focus on Wayfinder since it remains in the catalog.
        await _pressKey(tester, LogicalKeyboardKey.keyX);
        expect(find.byType(TshopFrame), findsNWidgets(2));
        expect(_infoStrip(tester).title, 'Wayfinder');

        // Enter non-matching query -> shows empty ghost-tile message.
        await _pressKey(tester, LogicalKeyboardKey.keyY);
        await tester.enterText(
          find.byKey(const ValueKey<String>('browse-search-input')),
          'zzz-does-not-exist',
        );
        await tester.testTextInput.receiveAction(TextInputAction.search);
        await tester.pump();

        expect(find.text('Nothing in the catalog matches.'), findsOneWidget);
        expect(find.byType(TshopFrame), findsNothing);

        // Tapping active search pill clears search and restores shelves +
        // first-tile focus.
        await tester.tap(
          find.byKey(const ValueKey<String>('browse-search-pill')),
        );
        await tester.pump();

        expect(find.text('Nothing in the catalog matches.'), findsNothing);
        expect(find.byType(TshopFrame), findsNWidgets(2));
        expect(_infoStrip(tester).title, 'Dolphin');
        expect(tester.takeException(), isNull);
      },
    );

    testWidgets(
      'offline with cached catalog shows offline Wi-Fi glyph while keeping '
      'shelves interactive',
      (tester) async {
        _setViewport(tester, _thorSize);
        final catalog = _buildSampleCatalog();
        final catalogNotifier = _FakeCatalogNotifier(
          AsyncData<CatalogState>(_catalogState(catalog, isOffline: true)),
        );

        await _pumpBrowseApp(tester, catalogNotifier: catalogNotifier);

        final wifi = tester.widget<TshopWifiGlyph>(find.byType(TshopWifiGlyph));
        expect(wifi.online, isFalse);
        expect(find.bySemanticsLabel('Offline'), findsOneWidget);

        // Shelves remain interactive via D-pad.
        expect(_infoStrip(tester).title, 'Dolphin');
        await _pressKey(tester, LogicalKeyboardKey.arrowDown);
        expect(_infoStrip(tester).title, 'PPSSPP');
        expect(tester.takeException(), isNull);
      },
    );

    testWidgets(
      'offline without catalog shows retry state and triggers refresh on tap '
      'or button press',
      (tester) async {
        _setViewport(tester, _thorSize);
        final catalogNotifier = _FakeCatalogNotifier(
          AsyncError<CatalogState>(
            Exception('Connection refused'),
            StackTrace.current,
          ),
        );

        await _pumpBrowseApp(tester, catalogNotifier: catalogNotifier);

        expect(find.text("Can't reach the catalog server."), findsOneWidget);
        expect(find.text(_testServerUrl), findsOneWidget);
        expect(find.text('Retry'), findsWidgets);

        final wifi = tester.widget<TshopWifiGlyph>(find.byType(TshopWifiGlyph));
        expect(wifi.online, isFalse);

        // Tap Retry button.
        await tester.tap(find.text('Retry').first);
        await tester.pump();
        expect(catalogNotifier.refreshCallCount(), 1);

        // Press Y (searchOrRetry) -> triggers refresh.
        await _pressKey(tester, LogicalKeyboardKey.keyY);
        expect(catalogNotifier.refreshCallCount(), 2);

        // Press A (confirm) -> triggers refresh.
        await _pressKey(tester, LogicalKeyboardKey.enter);
        expect(catalogNotifier.refreshCallCount(), 3);

        expect(tester.takeException(), isNull);
      },
    );

    testWidgets(
      'shows TshopDownloadsPill when a task is downloading and navigates to '
      '/library on tap',
      (tester) async {
        _setViewport(tester, _thorSize);
        final catalog = _buildSampleCatalog();
        final wayfinder = catalog.entryByPackageName('app.wayfinder')!;
        final ppsspp = catalog.entryByPackageName('org.ppsspp.ppsspp')!;

        final queueState = InstallQueueState(
          tasks: <String, InstallTask>{
            wayfinder.packageName: InstallTask(
              packageName: wayfinder.packageName,
              appName: 'Wayfinder',
              variant: wayfinder.release!.variants.first,
              intent: installIntentInstall,
              stage: InstallTaskStage.downloading,
              progress: 0.62,
              bytesReceived: 5200000,
              totalBytes: 8400000,
            ),
            ppsspp.packageName: InstallTask(
              packageName: ppsspp.packageName,
              appName: 'PPSSPP',
              variant: ppsspp.release!.variants.first,
              intent: installIntentUpdate,
              stage: InstallTaskStage.awaitingConfirm,
              progress: 1,
            ),
          },
          order: <String>[wayfinder.packageName, ppsspp.packageName],
        );

        final router = await _pumpBrowseApp(
          tester,
          catalogNotifier: _FakeCatalogNotifier(
            AsyncData<CatalogState>(_catalogState(catalog)),
          ),
          installQueueState: queueState,
        );

        expect(find.byType(TshopDownloadsPill), findsOneWidget);
        expect(find.text('Wayfinder 62%'), findsOneWidget);
        expect(find.text('+1 · Library'), findsOneWidget);

        await tester.tap(find.byType(TshopDownloadsPill));
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 50));

        expect(router.state.uri.toString(), '/library');
        expect(find.text('Route: /library'), findsOneWidget);
        expect(tester.takeException(), isNull);
      },
    );

    testWidgets(
      'tapping or pressing A on Wayfinder navigates to /app/app.wayfinder',
      (tester) async {
        _setViewport(tester, _thorSize);
        final catalog = _buildSampleCatalog();
        final router = await _pumpBrowseApp(
          tester,
          catalogNotifier: _FakeCatalogNotifier(
            AsyncData<CatalogState>(_catalogState(catalog)),
          ),
        );

        // Tap Wayfinder directly -> pushes /app/app.wayfinder.
        await tester.tap(find.bySemanticsLabel('Wayfinder'));
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 50));

        expect(router.state.uri.toString(), '/app/app.wayfinder');
        expect(find.text('Detail: app.wayfinder'), findsOneWidget);

        // Pop back to Browse; Wayfinder remains focused, pressing A re-opens.
        router.pop();
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 50));
        expect(router.state.uri.toString(), '/');
        expect(_infoStrip(tester).title, 'Wayfinder');

        await _pressKey(tester, LogicalKeyboardKey.enter);
        await tester.pump(const Duration(milliseconds: 50));

        expect(router.state.uri.toString(), '/app/app.wayfinder');
        expect(tester.takeException(), isNull);
      },
    );

    testWidgets(
      'supports L/R shoulder buttons and tab taps for route switching',
      (tester) async {
        _setViewport(tester, _thorSize);
        final catalog = _buildSampleCatalog();
        final router = await _pumpBrowseApp(
          tester,
          catalogNotifier: _FakeCatalogNotifier(
            AsyncData<CatalogState>(_catalogState(catalog)),
          ),
        );

        // R switches Browse -> /library.
        await _pressKey(tester, LogicalKeyboardKey.bracketRight);
        await tester.pump(const Duration(milliseconds: 50));
        expect(router.state.uri.toString(), '/library');

        // Go back to Browse, then L switches Browse -> /settings.
        router.go('/');
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 400));
        await _pressKey(tester, LogicalKeyboardKey.bracketLeft);
        await tester.pump(const Duration(milliseconds: 400));
        expect(router.state.uri.toString(), '/settings');

        // Return to Browse and tap Settings tab directly.
        router.go('/');
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 400));
        await tester.tap(find.text('Settings'));
        await tester.pump(const Duration(milliseconds: 400));
        expect(router.state.uri.toString(), '/settings');

        expect(tester.takeException(), isNull);
      },
    );

    testWidgets(
      'uses 4-row layout and omits category chip on compact square screens',
      (tester) async {
        _setViewport(tester, _squareSize);
        final catalog = _buildSampleCatalog();
        await _pumpBrowseApp(
          tester,
          catalogNotifier: _FakeCatalogNotifier(
            AsyncData<CatalogState>(_catalogState(catalog)),
          ),
          installedPackages: const <String, InstalledPackage>{
            'org.dolphinemu.dolphinemu': InstalledPackage(
              packageName: 'org.dolphinemu.dolphinemu',
              versionCode: 2509,
              signingSha256: 'cert-dolphin',
            ),
          },
        );

        final firstFrame = tester.widget<TshopFrame>(
          find.byType(TshopFrame).first,
        );
        expect(firstFrame.rows, 4);

        final strip = _infoStrip(tester);
        expect(strip.chips.length, 1);
        expect(strip.chips.single.label, 'Installed');
        expect(strip.chips.single.tone, TshopChipTone.good);
        expect(tester.takeException(), isNull);
      },
    );

    testWidgets(
      'tapping actionable footer legend items opens focused app, clears '
      'search, and retries offline catalog while Move stays non-interactive',
      (tester) async {
        _setViewport(tester, _thorSize);
        final catalog = _buildSampleCatalog();
        final router = await _pumpBrowseApp(
          tester,
          catalogNotifier: _FakeCatalogNotifier(
            AsyncData<CatalogState>(_catalogState(catalog)),
          ),
        );

        final legendFinder = find.byType(TshopLegend);
        final moveHint = tester.widget<TshopLegendHint>(
          find.ancestor(
            of: find.text('Move'),
            matching: find.byType(TshopLegendHint),
          ),
        );
        expect(moveHint.item.onTap, isNull);

        // Tap [A] Open in the footer legend -> opens focused app (Dolphin).
        await tester.tap(
          find.descendant(of: legendFinder, matching: find.text('Open')),
        );
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 50));
        expect(router.state.uri.toString(), '/app/org.dolphinemu.dolphinemu');

        // Return to Browse, filter via search, then tap [X] Clear search in
        // the footer legend to restore both shelves.
        router.pop();
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 400));

        await _pressKey(tester, LogicalKeyboardKey.keyY);
        await tester.enterText(
          find.byKey(const ValueKey<String>('browse-search-input')),
          'wayfinder',
        );
        await tester.testTextInput.receiveAction(TextInputAction.search);
        await tester.pump();
        expect(find.byType(TshopFrame), findsOneWidget);

        await tester.tap(
          find.descendant(
            of: legendFinder,
            matching: find.text('Clear search'),
          ),
        );
        await tester.pump();
        expect(find.byType(TshopFrame), findsNWidgets(2));
        expect(tester.takeException(), isNull);
      },
    );

    testWidgets(
      'tapping [Y] Retry in offline empty footer legend triggers refresh',
      (tester) async {
        _setViewport(tester, _thorSize);
        final offlineNotifier = _FakeCatalogNotifier(
          AsyncError<CatalogState>(
            Exception('Connection refused'),
            StackTrace.current,
          ),
        );
        await _pumpBrowseApp(tester, catalogNotifier: offlineNotifier);
        await tester.tap(
          find.descendant(
            of: find.byType(TshopLegend),
            matching: find.text('Retry'),
          ),
        );
        await tester.pump();
        expect(offlineNotifier.refreshCallCount(), 1);
        expect(tester.takeException(), isNull);
      },
    );

    testWidgets(
      'shelf header clears focused tile ring at both Thor and square viewports',
      (tester) async {
        for (final size in <Size>[_thorSize, _squareSize]) {
          _setViewport(tester, size);
          final catalog = _buildSampleCatalog();
          await _pumpBrowseApp(
            tester,
            catalogNotifier: _FakeCatalogNotifier(
              AsyncData<CatalogState>(_catalogState(catalog)),
            ),
          );

          final utilitiesFrame = find.ancestor(
            of: find.text('Utilities'),
            matching: find.byType(TshopFrame),
          );
          final headingRect = tester.getRect(
            find.descendant(
              of: utilitiesFrame,
              matching: find.text('Utilities'),
            ),
          );
          final tileRect = tester.getRect(
            find.descendant(
              of: utilitiesFrame,
              matching: find.byType(TshopTile),
            ),
          );
          // Focused tile ring protrudes ~11.2 dp above the unscaled tile edge.
          expect(tileRect.top - headingRect.bottom, greaterThanOrEqualTo(12));
          expect(tester.takeException(), isNull);
        }
      },
    );

    testWidgets(
      'X toggles between Icon grid and vertical Details view while preserving '
      'focus, hiding Info Strip, and navigating with column memory',
      (tester) async {
        _setViewport(tester, _thorSize);
        final catalog = _buildSampleCatalog();
        final router = await _pumpBrowseApp(
          tester,
          catalogNotifier: _FakeCatalogNotifier(
            AsyncData<CatalogState>(_catalogState(catalog)),
          ),
          installedPackages: const <String, InstalledPackage>{
            'org.dolphinemu.dolphinemu': InstalledPackage(
              packageName: 'org.dolphinemu.dolphinemu',
              versionCode: 2509,
              signingSha256: 'cert-dolphin',
            ),
            'org.ppsspp.ppsspp': InstalledPackage(
              packageName: 'org.ppsspp.ppsspp',
              versionCode: 1171,
              signingSha256: 'cert-ppsspp',
            ),
          },
        );

        final legendFinder = find.byType(TshopLegend);
        expect(find.byType(TshopInfoStrip), findsOneWidget);
        expect(find.byType(TshopFrame), findsNWidgets(2));
        expect(find.byType(TshopDetailFrame), findsNothing);
        expect(
          find.descendant(of: legendFinder, matching: find.text('Details')),
          findsOneWidget,
        );

        // Focus PPSSPP in Grid view, then press X to switch to Details view.
        await _pressKey(tester, LogicalKeyboardKey.arrowDown);
        expect(_infoStrip(tester).title, 'PPSSPP');

        await _pressKey(tester, LogicalKeyboardKey.keyX);
        await tester.pump();

        expect(find.byType(TshopInfoStrip), findsNothing);
        expect(find.byType(TshopFrame), findsNothing);
        expect(find.byType(TshopDetailFrame), findsNWidgets(2));
        expect(
          tester.widget<TshopDetailFrame>(find.byType(TshopDetailFrame).first).columns,
          browseDetailLandscapeColumns,
        );
        expect(
          find.descendant(of: legendFinder, matching: find.text('Icons')),
          findsOneWidget,
        );

        // Right-aligned status badges render on each detail tile.
        expect(find.text('Installed'), findsOneWidget);
        expect(find.text('1.17.1 → 1.18.1'), findsOneWidget);
        expect(find.text('8.0 MB'), findsOneWidget);

        // Focus carried over to PPSSPP (col 1 of Emulators).
        TshopDetailTile tileNamed(String title) {
          return tester.widget<TshopDetailTile>(
            find.byWidgetPredicate(
              (widget) => widget is TshopDetailTile && widget.title == title,
            ),
          );
        }

        expect(tileNamed('PPSSPP').focused, isTrue);
        expect(tileNamed('Dolphin').focused, isFalse);

        // Down from PPSSPP (col 1) enters Utilities at Wayfinder (col 0),
        // and Up returns to PPSSPP via column memory.
        await _pressKey(tester, LogicalKeyboardKey.arrowDown);
        expect(tileNamed('Wayfinder').focused, isTrue);
        await _pressKey(tester, LogicalKeyboardKey.arrowUp);
        expect(tileNamed('PPSSPP').focused, isTrue);

        // Move back down to Wayfinder and press A -> opens detail page.
        await _pressKey(tester, LogicalKeyboardKey.arrowDown);
        await _pressKey(tester, LogicalKeyboardKey.enter);
        await tester.pump(const Duration(milliseconds: 50));
        expect(router.state.uri.toString(), '/app/app.wayfinder');

        // Pop back -> still in Details view with Wayfinder focused.
        router.pop();
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 400));
        expect(router.state.uri.toString(), '/');
        expect(find.byType(TshopDetailFrame), findsNWidgets(2));
        expect(tileNamed('Wayfinder').focused, isTrue);

        // Tap footer [X] Icons to switch back to Grid view with Wayfinder focused.
        await tester.tap(
          find.descendant(of: legendFinder, matching: find.text('Icons')),
        );
        await tester.pump();
        expect(find.byType(TshopInfoStrip), findsOneWidget);
        expect(find.byType(TshopFrame), findsNWidgets(2));
        expect(_infoStrip(tester).title, 'Wayfinder');
        expect(tester.takeException(), isNull);
      },
    );

    testWidgets(
      'Details view uses 1 column on compact square screens and dims unmet '
      'capability tiles with Needs badge',
      (tester) async {
        _setViewport(tester, _squareSize);
        final sample = _buildSampleCatalog();
        final wayfinder = sample.entryByPackageName('app.wayfinder')!;
        final gatedWayfinder = CatalogEntry(
          packageName: wayfinder.packageName,
          slug: wayfinder.slug,
          rank: wayfinder.rank,
          name: wayfinder.name,
          publisher: wayfinder.publisher,
          category: wayfinder.category,
          searchTags: wayfinder.searchTags,
          summary: wayfinder.summary,
          description: wayfinder.description,
          compatNotes: wayfinder.compatNotes,
          homepageUrl: wayfinder.homepageUrl,
          rehostMode: wayfinder.rehostMode,
          landing: wayfinder.landing,
          allowedSigningCerts: wayfinder.allowedSigningCerts,
          capabilities: const <String>['vulkan-1.1'],
          tile: wayfinder.tile,
          featureUrl: wayfinder.featureUrl,
          screenshots: wayfinder.screenshots,
          release: wayfinder.release,
          changelogs: wayfinder.changelogs,
        );
        final catalog = CatalogDocument(
          schemaVersion: sample.schemaVersion,
          generatedAt: sample.generatedAt,
          apkBaseUrl: sample.apkBaseUrl,
          capabilityTags: sample.capabilityTags,
          categories: sample.categories,
          entries: <CatalogEntry>[
            sample.entryByPackageName('org.dolphinemu.dolphinemu')!,
            sample.entryByPackageName('org.ppsspp.ppsspp')!,
            gatedWayfinder,
          ],
        );

        await _pumpBrowseApp(
          tester,
          catalogNotifier: _FakeCatalogNotifier(
            AsyncData<CatalogState>(_catalogState(catalog)),
          ),
        );

        await _pressKey(tester, LogicalKeyboardKey.keyX);
        await tester.pump();

        final firstDetailFrame = tester.widget<TshopDetailFrame>(
          find.byType(TshopDetailFrame).first,
        );
        expect(firstDetailFrame.columns, browseDetailCompactColumns);

        final wayfinderTile = tester.widget<TshopDetailTile>(
          find.byWidgetPredicate(
            (widget) => widget is TshopDetailTile && widget.title == 'Wayfinder',
          ),
        );
        expect(wayfinderTile.needsHardware, isTrue);
        expect(
          wayfinderTile.badge,
          const TshopDetailBadge(
            'Needs Vulkan 1.1 GPU driver',
            tone: TshopChipTone.bad,
          ),
        );
        expect(tester.takeException(), isNull);
      },
    );

    testWidgets(
      'orders disabled unmet-capability apps at the end in Grid and Details views',
      (tester) async {
        _setViewport(tester, _thorSize);
        final sample = _buildSampleCatalog();
        final dolphin = sample.entryByPackageName('org.dolphinemu.dolphinemu')!;
        final ppsspp = sample.entryByPackageName('org.ppsspp.ppsspp')!;
        final gatedDolphin = CatalogEntry(
          packageName: dolphin.packageName,
          slug: dolphin.slug,
          rank: dolphin.rank,
          name: dolphin.name,
          publisher: dolphin.publisher,
          category: dolphin.category,
          searchTags: dolphin.searchTags,
          summary: dolphin.summary,
          description: dolphin.description,
          compatNotes: dolphin.compatNotes,
          homepageUrl: dolphin.homepageUrl,
          rehostMode: dolphin.rehostMode,
          landing: dolphin.landing,
          allowedSigningCerts: dolphin.allowedSigningCerts,
          capabilities: const <String>['vulkan-1.1'],
          tile: dolphin.tile,
          featureUrl: dolphin.featureUrl,
          screenshots: dolphin.screenshots,
          release: dolphin.release,
          changelogs: dolphin.changelogs,
        );
        final catalog = CatalogDocument(
          schemaVersion: sample.schemaVersion,
          generatedAt: sample.generatedAt,
          apkBaseUrl: sample.apkBaseUrl,
          capabilityTags: sample.capabilityTags,
          categories: <CatalogCategoryFrame>[
            CatalogCategoryFrame(
              id: 'emulators',
              name: LocalizedText(const <String, String>{'en': 'Emulators'}),
              entries: <String>[gatedDolphin.packageName, ppsspp.packageName],
            ),
          ],
          entries: <CatalogEntry>[gatedDolphin, ppsspp],
        );

        await _pumpBrowseApp(
          tester,
          catalogNotifier: _FakeCatalogNotifier(
            AsyncData<CatalogState>(_catalogState(catalog)),
          ),
        );

        final gridLabels = tester.widgetList<TshopTile>(find.byType(TshopTile)).map((tile) => tile.semanticLabel).toList();
        expect(gridLabels, <String>['PPSSPP', 'Dolphin']);

        await _pressKey(tester, LogicalKeyboardKey.keyX);
        await tester.pump();

        final detailTitles = tester.widgetList<TshopDetailTile>(find.byType(TshopDetailTile)).map((tile) => tile.title).toList();
        expect(detailTitles, <String>['PPSSPP', 'Dolphin']);
      },
    );

    testWidgets(
      'active search in Details view hides view toggle hint, clears search on '
      'X without leaving Details, and uses BrowseDetailEmptyFrame for 0 matches',
      (tester) async {
        _setViewport(tester, _thorSize);
        final catalog = _buildSampleCatalog();
        await _pumpBrowseApp(
          tester,
          catalogNotifier: _FakeCatalogNotifier(
            AsyncData<CatalogState>(_catalogState(catalog)),
          ),
        );

        final legendFinder = find.byType(TshopLegend);
        await _pressKey(tester, LogicalKeyboardKey.keyX);
        await tester.pump();
        expect(find.byType(TshopDetailFrame), findsNWidgets(2));
        expect(
          find.descendant(of: legendFinder, matching: find.text('Icons')),
          findsOneWidget,
        );

        // Search for "wayfinder" -> hides right-side Icons toggle while Clear search is active.
        await _pressKey(tester, LogicalKeyboardKey.keyY);
        await tester.enterText(
          find.byKey(const ValueKey<String>('browse-search-input')),
          'wayfinder',
        );
        await tester.testTextInput.receiveAction(TextInputAction.search);
        await tester.pump();

        expect(find.byType(TshopDetailFrame), findsOneWidget);
        expect(
          find.descendant(of: legendFinder, matching: find.text('Clear search')),
          findsOneWidget,
        );
        expect(
          find.descendant(of: legendFinder, matching: find.text('Icons')),
          findsNothing,
        );

        // Press X -> clears search while staying in Details view.
        await _pressKey(tester, LogicalKeyboardKey.keyX);
        await tester.pump();
        expect(find.byType(TshopDetailFrame), findsNWidgets(2));
        expect(
          find.descendant(of: legendFinder, matching: find.text('Icons')),
          findsOneWidget,
        );

        // Non-matching query -> renders BrowseDetailEmptyFrame.
        await _pressKey(tester, LogicalKeyboardKey.keyY);
        await tester.enterText(
          find.byKey(const ValueKey<String>('browse-search-input')),
          'zzz-does-not-exist',
        );
        await tester.testTextInput.receiveAction(TextInputAction.search);
        await tester.pump();

        expect(find.byType(BrowseDetailEmptyFrame), findsOneWidget);
        expect(find.text('Nothing in the catalog matches.'), findsOneWidget);
        expect(find.byType(TshopDetailFrame), findsNothing);
        expect(tester.takeException(), isNull);
      },
    );
  });

  group('browse_catalog_helpers', () {
    test('parses valid and malformed backdrop hex colors safely', () {
      expect(parseHexColor('#ff7a1a'), const Color(0xFFFF7A1A));
      expect(parseHexColor('#0f0'), const Color(0xFF00FF00));
      expect(parseHexColor('80112233'), const Color(0x80112233));
      expect(parseHexColor('not-a-color'), isNull);

      final singleStop = parseTileBackdrop(
        CatalogTile(
          iconUrl: '',
          backdropColors: const <String>['#123456'],
          backdropAngle: 160,
          iconScale: 1,
        ),
      );
      expect(singleStop.colors, const <Color>[
        Color(0xFF123456),
        Color(0xFF123456),
      ]);

      final fallback = parseTileBackdrop(
        CatalogTile(
          iconUrl: '',
          backdropColors: const <String>['bad'],
          backdropAngle: 90,
          iconScale: 1,
        ),
      );
      expect(fallback.colors.length, 2);
    });

    test('maps every AppCatalogStatus to a TileStatus', () {
      for (final status in AppCatalogStatus.values) {
        expect(tileStatusForCatalogStatus(status), isA<TileStatus>());
      }
      expect(
        tileStatusForCatalogStatus(AppCatalogStatus.updateAvailable),
        TileStatus.update,
      );
      expect(
        tileStatusForCatalogStatus(AppCatalogStatus.awaitingConfirm),
        TileStatus.confirm,
      );
      expect(
        tileStatusForCatalogStatus(AppCatalogStatus.otherSource),
        TileStatus.otherSource,
      );
    });

    test(
      'matches search queries against localized category display names',
      () {
        final sample = _buildSampleCatalog();
        final wayfinder = sample.entryByPackageName('app.wayfinder')!;
        final customEntry = CatalogEntry(
          packageName: wayfinder.packageName,
          slug: wayfinder.slug,
          rank: wayfinder.rank,
          name: wayfinder.name,
          publisher: wayfinder.publisher,
          category: 'pc-emulation',
          searchTags: const <String>[],
          summary: wayfinder.summary,
          description: wayfinder.description,
          compatNotes: wayfinder.compatNotes,
          homepageUrl: wayfinder.homepageUrl,
          rehostMode: wayfinder.rehostMode,
          landing: wayfinder.landing,
          allowedSigningCerts: wayfinder.allowedSigningCerts,
          capabilities: wayfinder.capabilities,
          tile: wayfinder.tile,
          featureUrl: wayfinder.featureUrl,
          screenshots: wayfinder.screenshots,
          release: wayfinder.release,
          changelogs: wayfinder.changelogs,
        );
        final customCatalog = CatalogDocument(
          schemaVersion: sample.schemaVersion,
          generatedAt: sample.generatedAt,
          apkBaseUrl: sample.apkBaseUrl,
          capabilityTags: sample.capabilityTags,
          categories: <CatalogCategoryFrame>[
            CatalogCategoryFrame(
              id: 'pc-emulation',
              name: LocalizedText(const <String, String>{'en': 'PC Emulation'}),
              entries: <String>[customEntry.packageName],
            ),
          ],
          entries: <CatalogEntry>[customEntry],
        );

        final shelves = buildBrowseShelves(
          customCatalog,
          query: 'PC Emulation',
        );
        expect(shelves.length, 1);
        expect(shelves.first.id, 'pc-emulation');
        expect(shelves.first.label, 'PC Emulation');
        expect(shelves.first.entries, <CatalogEntry>[customEntry]);
      },
    );

    test(
      'buildBrowseShelves places disabled items at the end while preserving '
      'relative order',
      () {
        final sample = _buildSampleCatalog();
        final base = sample.entryByPackageName('app.wayfinder')!;

        CatalogEntry makeVariant({
          required String packageName,
          required String category,
          required List<String> capabilities,
        }) {
          return CatalogEntry(
            packageName: packageName,
            slug: packageName,
            rank: 1,
            name: LocalizedText(<String, String>{'en': packageName}),
            publisher: base.publisher,
            category: category,
            searchTags: const <String>[],
            summary: base.summary,
            description: base.description,
            compatNotes: base.compatNotes,
            homepageUrl: base.homepageUrl,
            rehostMode: base.rehostMode,
            landing: base.landing,
            allowedSigningCerts: base.allowedSigningCerts,
            capabilities: capabilities,
            tile: base.tile,
            featureUrl: base.featureUrl,
            screenshots: base.screenshots,
            release: base.release,
            changelogs: base.changelogs,
          );
        }

        final disabledFirst = makeVariant(
          packageName: 'app.disabled.first',
          category: 'emulators',
          capabilities: const <String>['retroid-pocket'],
        );
        final enabledFirst = makeVariant(
          packageName: 'app.enabled.first',
          category: 'emulators',
          capabilities: const <String>['dual-screen'],
        );
        final disabledSecond = makeVariant(
          packageName: 'app.disabled.second',
          category: 'emulators',
          capabilities: const <String>['camera'],
        );
        final enabledSecond = makeVariant(
          packageName: 'app.enabled.second',
          category: 'emulators',
          capabilities: const <String>[],
        );
        final leftoverDisabled = makeVariant(
          packageName: 'app.leftover.disabled',
          category: 'extras',
          capabilities: const <String>['camera'],
        );
        final leftoverEnabled = makeVariant(
          packageName: 'app.leftover.enabled',
          category: 'extras',
          capabilities: const <String>['touchscreen'],
        );

        final catalog = CatalogDocument(
          schemaVersion: sample.schemaVersion,
          generatedAt: sample.generatedAt,
          apkBaseUrl: sample.apkBaseUrl,
          capabilityTags: sample.capabilityTags,
          categories: <CatalogCategoryFrame>[
            CatalogCategoryFrame(
              id: 'emulators',
              name: LocalizedText(const <String, String>{'en': 'Emulators'}),
              entries: <String>[
                disabledFirst.packageName,
                enabledFirst.packageName,
                disabledSecond.packageName,
                enabledSecond.packageName,
              ],
            ),
          ],
          entries: <CatalogEntry>[
            disabledFirst,
            enabledFirst,
            disabledSecond,
            enabledSecond,
            leftoverDisabled,
            leftoverEnabled,
          ],
        );

        final shelves = buildBrowseShelves(
          catalog,
          metCapabilities: const <String>{'dual-screen', 'touchscreen'},
        );
        expect(shelves.length, 2);
        expect(
          shelves[0].entries.map((entry) => entry.packageName).toList(),
          <String>[
            'app.enabled.first',
            'app.enabled.second',
            'app.disabled.first',
            'app.disabled.second',
          ],
        );
        expect(
          shelves[1].entries.map((entry) => entry.packageName).toList(),
          <String>[
            'app.leftover.enabled',
            'app.leftover.disabled',
          ],
        );

        final allMetShelves = buildBrowseShelves(
          catalog,
          metCapabilities: const <String>{
            'retroid-pocket',
            'dual-screen',
            'camera',
            'touchscreen',
          },
        );
        expect(
          allMetShelves[0].entries.map((entry) => entry.packageName).toList(),
          <String>[
            'app.disabled.first',
            'app.enabled.first',
            'app.disabled.second',
            'app.enabled.second',
          ],
        );
      },
    );

    test(
      'builds info chips for unmet, landing, otherSource, confirm, failed',
      () {
        final catalog = _buildSampleCatalog();
        final wayfinder = catalog.entryByPackageName('app.wayfinder')!;

        final unmetChips = buildBrowseInfoChips(
          ResolvedAppState(
            entry: wayfinder,
            status: AppCatalogStatus.available,
            installedPackage: null,
            activeTask: null,
            selectedVariant: wayfinder.release!.variants.first,
            unmetCapabilities: const <String>['vulkan-1.1'],
          ),
          catalog,
          compact: false,
        );
        expect(unmetChips.last.label, 'Needs Vulkan 1.1 GPU driver');
        expect(unmetChips.last.tone, TshopChipTone.bad);

        final otherSourceChips = buildBrowseInfoChips(
          ResolvedAppState(
            entry: wayfinder,
            status: AppCatalogStatus.otherSource,
            installedPackage: const InstalledPackage(
              packageName: 'app.wayfinder',
              versionCode: 42,
              signingSha256: 'other-cert',
            ),
            activeTask: null,
            selectedVariant: wayfinder.release!.variants.first,
            unmetCapabilities: const <String>[],
          ),
          catalog,
          compact: false,
        );
        expect(otherSourceChips.last.label, 'Other source');

        final landingChips = buildBrowseInfoChips(
          ResolvedAppState(
            entry: wayfinder,
            status: AppCatalogStatus.landing,
            installedPackage: null,
            activeTask: null,
            selectedVariant: null,
            unmetCapabilities: const <String>[],
          ),
          catalog,
          compact: false,
        );
        expect(landingChips.last.label, 'From the publisher');

        final confirmChips = buildBrowseInfoChips(
          ResolvedAppState(
            entry: wayfinder,
            status: AppCatalogStatus.awaitingConfirm,
            installedPackage: null,
            activeTask: InstallTask(
              packageName: wayfinder.packageName,
              appName: 'Wayfinder',
              variant: wayfinder.release!.variants.first,
              intent: installIntentInstall,
              stage: InstallTaskStage.awaitingConfirm,
              progress: 1,
            ),
            selectedVariant: wayfinder.release!.variants.first,
            unmetCapabilities: const <String>[],
          ),
          catalog,
          compact: false,
        );
        expect(confirmChips.last.label, 'Confirm in Library');
        expect(confirmChips.last.tone, TshopChipTone.good);

        final failedState = ResolvedAppState(
          entry: wayfinder,
          status: AppCatalogStatus.failed,
          installedPackage: null,
          activeTask: InstallTask(
            packageName: wayfinder.packageName,
            appName: 'Wayfinder',
            variant: wayfinder.release!.variants.first,
            intent: installIntentInstall,
            stage: InstallTaskStage.failed,
            errorMessage: 'Publisher host unreachable.',
          ),
          selectedVariant: wayfinder.release!.variants.first,
          unmetCapabilities: const <String>[],
        );
        final failedChips = buildBrowseInfoChips(
          failedState,
          catalog,
          compact: false,
        );
        expect(failedChips.last.label, 'Install failed');
        expect(failedChips.last.tone, TshopChipTone.bad);
        expect(
          buildBrowseInfoSummary(failedState),
          'Publisher host unreachable.',
        );

        final otherSourceFailedState = ResolvedAppState(
          entry: wayfinder,
          status: AppCatalogStatus.failed,
          installedPackage: null,
          activeTask: InstallTask(
            packageName: wayfinder.packageName,
            appName: 'Wayfinder',
            variant: wayfinder.release!.variants.first,
            intent: installIntentInstall,
            stage: InstallTaskStage.failed,
            failureReason: InstallFailureReason.otherSource,
            errorMessage: otherSourceFailureMessage,
          ),
          selectedVariant: wayfinder.release!.variants.first,
          unmetCapabilities: const <String>[],
        );
        expect(
          buildBrowseInfoChips(
            otherSourceFailedState,
            catalog,
            compact: false,
          ).last.label,
          'Other source',
        );
        expect(
          buildDownloadSummary(
            InstallQueueState(
              tasks: <String, InstallTask>{
                wayfinder.packageName: otherSourceFailedState.activeTask!,
              },
              order: <String>[wayfinder.packageName],
            ),
            compact: false,
          ),
          const BrowseDownloadSummary(
            label: 'Wayfinder failed',
            progress: 0,
            go: 'Library',
          ),
        );
      },
    );

    test(
      'builds compact detail badges across available, installed, update, '
      'busy, confirm, failed, landing, otherSource, and unmetCapabilities',
      () {
        final catalog = _buildSampleCatalog();
        final wayfinder = catalog.entryByPackageName('app.wayfinder')!;
        final ppsspp = catalog.entryByPackageName('org.ppsspp.ppsspp')!;
        final variant = wayfinder.release!.variants.first;

        ResolvedAppState stateFor(
          CatalogEntry entry,
          AppCatalogStatus status, {
          InstalledPackage? installed,
          InstallTask? task,
          List<String> unmet = const <String>[],
        }) {
          return ResolvedAppState(
            entry: entry,
            status: status,
            installedPackage: installed,
            activeTask: task,
            selectedVariant: entry.release?.variants.first,
            unmetCapabilities: unmet,
          );
        }

        // Available shows quiet size metadata (null tone).
        expect(
          buildBrowseDetailBadge(
            stateFor(wayfinder, AppCatalogStatus.available),
            catalog,
          ),
          const TshopDetailBadge('8.0 MB'),
        );

        expect(
          buildBrowseDetailBadge(
            stateFor(wayfinder, AppCatalogStatus.installed),
            catalog,
          ),
          const TshopDetailBadge('Installed', tone: TshopChipTone.good),
        );

        // Update with known installed version renders compact "old → new".
        expect(
          buildBrowseDetailBadge(
            stateFor(
              ppsspp,
              AppCatalogStatus.updateAvailable,
              installed: const InstalledPackage(
                packageName: 'org.ppsspp.ppsspp',
                versionCode: 1171,
                signingSha256: 'cert-ppsspp',
              ),
            ),
            catalog,
          ),
          const TshopDetailBadge('1.17.1 → 1.18.1', tone: TshopChipTone.accent),
        );

        // Update without changelog entry for installed version falls back to "→ latest".
        expect(
          buildBrowseDetailBadge(
            stateFor(
              ppsspp,
              AppCatalogStatus.updateAvailable,
              installed: const InstalledPackage(
                packageName: 'org.ppsspp.ppsspp',
                versionCode: 999,
                signingSha256: 'cert-ppsspp',
              ),
            ),
            catalog,
          ),
          const TshopDetailBadge('→ 1.18.1', tone: TshopChipTone.accent),
        );

        expect(
          buildBrowseDetailBadge(
            stateFor(wayfinder, AppCatalogStatus.landing),
            catalog,
          ),
          const TshopDetailBadge('Publisher', tone: TshopChipTone.plain),
        );

        expect(
          buildBrowseDetailBadge(
            stateFor(wayfinder, AppCatalogStatus.otherSource),
            catalog,
          ),
          const TshopDetailBadge('Other source', tone: TshopChipTone.plain),
        );

        expect(
          buildBrowseDetailBadge(
            stateFor(wayfinder, AppCatalogStatus.queued),
            catalog,
          ),
          const TshopDetailBadge('Queued', tone: TshopChipTone.accent),
        );

        expect(
          buildBrowseDetailBadge(
            stateFor(
              wayfinder,
              AppCatalogStatus.downloading,
              task: InstallTask(
                packageName: wayfinder.packageName,
                appName: 'Wayfinder',
                variant: variant,
                intent: installIntentInstall,
                stage: InstallTaskStage.downloading,
                progress: 0.62,
              ),
            ),
            catalog,
          ),
          const TshopDetailBadge('62%', tone: TshopChipTone.accent),
        );

        expect(
          buildBrowseDetailBadge(
            stateFor(wayfinder, AppCatalogStatus.verifying),
            catalog,
          ),
          const TshopDetailBadge('Verifying…', tone: TshopChipTone.accent),
        );

        expect(
          buildBrowseDetailBadge(
            stateFor(wayfinder, AppCatalogStatus.installing),
            catalog,
          ),
          const TshopDetailBadge('Installing…', tone: TshopChipTone.accent),
        );

        expect(
          buildBrowseDetailBadge(
            stateFor(wayfinder, AppCatalogStatus.awaitingConfirm),
            catalog,
          ),
          const TshopDetailBadge('Confirm install', tone: TshopChipTone.good),
        );

        expect(
          buildBrowseDetailBadge(
            stateFor(wayfinder, AppCatalogStatus.failed),
            catalog,
          ),
          const TshopDetailBadge('Failed', tone: TshopChipTone.bad),
        );

        // Unmet capabilities take precedence over status.
        expect(
          buildBrowseDetailBadge(
            stateFor(
              wayfinder,
              AppCatalogStatus.available,
              unmet: const <String>['vulkan-1.1'],
            ),
            catalog,
          ),
          const TshopDetailBadge(
            'Needs Vulkan 1.1 GPU driver',
            tone: TshopChipTone.bad,
          ),
        );
      },
    );

    test(
      'matchesBrowseQuery matches hidden alias keywords including spacing and '
      'multi-word console queries',
      () {
        final dolphin = CatalogEntry(
          packageName: 'org.dolphinemu.dolphinemu',
          slug: 'dolphin',
          rank: 1,
          name: LocalizedText(const <String, String>{'en': 'Dolphin'}),
          publisher: 'Dolphin Team',
          category: 'emulators',
          // Console aliases appear ONLY in searchTags, not in name/summary/description.
          searchTags: const <String>[
            'gamecube',
            'gcn',
            'wii',
            'nintendo',
            'dual-screen',
            'ps2',
          ],
          summary: LocalizedText(const <String, String>{
            'en': 'High-accuracy console emulation in HD.',
          }),
          description: LocalizedStringList(const <String, List<String>>{
            'en': <String>['Open-source emulator with netplay and save states.'],
          }),
          homepageUrl: 'https://dolphin-emu.org',
          rehostMode: RehostMode.rehost,
          allowedSigningCerts: const <String>['cert-dolphin'],
          capabilities: const <String>[],
          tile: CatalogTile(
            iconUrl: '',
            backdropColors: const <String>['#1B56A8'],
            backdropAngle: 160,
            iconScale: 1,
          ),
          screenshots: const <CatalogScreenshot>[],
          changelogs: const <CatalogChangelog>[],
        );

        // Exact & case-insensitive alias keyword match.
        expect(matchesBrowseQuery(dolphin, 'Gamecube'), isTrue);
        expect(matchesBrowseQuery(dolphin, 'GCN'), isTrue);
        expect(matchesBrowseQuery(dolphin, 'wii'), isTrue);

        // Separator-insensitive alias matching ("Game Cube" -> "gamecube",
        // "dual screen" -> "dual-screen", "ps 2" -> "ps2").
        expect(matchesBrowseQuery(dolphin, 'Game Cube'), isTrue);
        expect(matchesBrowseQuery(dolphin, 'game-cube'), isTrue);
        expect(matchesBrowseQuery(dolphin, 'dual screen'), isTrue);
        expect(matchesBrowseQuery(dolphin, 'ps 2'), isTrue);

        // Multi-word AND matching across separate tags/fields.
        expect(matchesBrowseQuery(dolphin, 'nintendo gamecube'), isTrue);
        expect(matchesBrowseQuery(dolphin, 'gamecube emulator'), isTrue);

        // Non-matching queries must still return false, including across
        // adjacent tags ("gcnwii" should not glue "gcn" + "wii").
        expect(matchesBrowseQuery(dolphin, 'dreamcast'), isFalse);
        expect(matchesBrowseQuery(dolphin, 'nintendo dreamcast'), isFalse);
        expect(matchesBrowseQuery(dolphin, 'gcnwii'), isFalse);
      },
    );

    testWidgets(
      'search matches hidden alias keywords without displaying them in the UI',
      (tester) async {
        _setViewport(tester, _thorSize);
        final base = _buildSampleCatalog();
        final dolphinWithoutVisibleConsoleName = CatalogEntry(
          packageName: 'org.dolphinemu.dolphinemu',
          slug: 'dolphin',
          rank: 1,
          name: LocalizedText(const <String, String>{'en': 'Dolphin'}),
          publisher: 'Dolphin Team',
          category: 'Emulators',
          searchTags: const <String>['gamecube', 'gcn', 'wii'],
          summary: LocalizedText(const <String, String>{
            'en': 'High-accuracy console emulation in HD.',
          }),
          description: LocalizedStringList(const <String, List<String>>{
            'en': <String>['Open-source emulator with netplay.'],
          }),
          homepageUrl: 'https://dolphin-emu.org',
          rehostMode: base.entries.first.rehostMode,
          allowedSigningCerts: base.entries.first.allowedSigningCerts,
          capabilities: base.entries.first.capabilities,
          tile: base.entries.first.tile,
          screenshots: base.entries.first.screenshots,
          release: base.entries.first.release,
          changelogs: base.entries.first.changelogs,
        );
        final catalog = CatalogDocument(
          schemaVersion: base.schemaVersion,
          generatedAt: base.generatedAt,
          apkBaseUrl: base.apkBaseUrl,
          capabilityTags: base.capabilityTags,
          categories: base.categories,
          entries: <CatalogEntry>[
            dolphinWithoutVisibleConsoleName,
            ...base.entries.skip(1),
          ],
        );
        final catalogNotifier = _FakeCatalogNotifier(
          AsyncData<CatalogState>(_catalogState(catalog)),
        );

        await _pumpBrowseApp(tester, catalogNotifier: catalogNotifier);

        // Hidden alias keyword is not displayed visually on the Browse screen.
        expect(find.textContaining('gamecube'), findsNothing);
        expect(find.textContaining('gcn'), findsNothing);

        // Searching "Game Cube" resolves Dolphin via its hidden "gamecube" alias.
        await _pressKey(tester, LogicalKeyboardKey.keyY);
        await tester.enterText(
          find.byKey(const ValueKey<String>('browse-search-input')),
          'Game Cube',
        );
        await tester.testTextInput.receiveAction(TextInputAction.search);
        await tester.pump();

        expect(find.byType(TshopFrame), findsOneWidget);
        expect(_infoStrip(tester).title, 'Dolphin');
        expect(tester.takeException(), isNull);
      },
    );
  });
}

void _setViewport(WidgetTester tester, Size size) {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
}

Future<void> _pressKey(WidgetTester tester, LogicalKeyboardKey key) async {
  await tester.sendKeyDownEvent(key);
  await tester.sendKeyUpEvent(key);
  await tester.pump();
}

TshopInfoStrip _infoStrip(WidgetTester tester) {
  return tester.widget<TshopInfoStrip>(find.byType(TshopInfoStrip));
}

Future<GoRouter> _pumpBrowseApp(
  WidgetTester tester, {
  required _FakeCatalogNotifier catalogNotifier,
  Map<String, InstalledPackage> installedPackages = const <String, InstalledPackage>{},
  InstallQueueState? installQueueState,
  Set<String> metCapabilities = const <String>{},
}) async {
  final services = _FakeAppServices(
    installed: installedPackages.values.toList(),
    capabilities: metCapabilities,
  );
  final router = GoRouter(
    initialLocation: '/',
    routes: <RouteBase>[
      GoRoute(
        path: '/',
        builder: (context, state) => const BrowsePage(),
      ),
      GoRoute(
        path: '/library',
        builder: (context, state) => const Scaffold(body: Center(child: Text('Route: /library'))),
      ),
      GoRoute(
        path: '/settings',
        builder: (context, state) => const Scaffold(body: Center(child: Text('Route: /settings'))),
      ),
      GoRoute(
        path: '/app/:packageName',
        builder: (context, state) => Scaffold(
          body: Center(
            child: Text('Detail: ${state.pathParameters['packageName']}'),
          ),
        ),
      ),
    ],
  );
  addTearDown(router.dispose);

  await tester.pumpWidget(
    ProviderScope(
      retry: (retryCount, error) => null,
      overrides: [
        tshopConfigProvider.overrideWithValue(
          TshopConfig(catalogBaseUrl: Uri.parse(_testServerUrl)),
        ),
        settingsStoreProvider.overrideWithValue(InMemorySettingsStore()),
        appServicesProvider.overrideWithValue(services),
        catalogProvider.overrideWith(() => catalogNotifier),
        installedPackagesProvider.overrideWith(
          () => _FakeInstalledPackagesNotifier(installedPackages),
        ),
        installQueueProvider.overrideWith(
          () => _FakeInstallQueueNotifier(
            installQueueState ?? InstallQueueState(),
          ),
        ),
      ],
      child: MaterialApp.router(
        theme: buildTshopTheme(Brightness.light),
        routerConfig: router,
      ),
    ),
  );
  await tester.pump();
  await tester.pump();
  return router;
}

CatalogState _catalogState(
  CatalogDocument catalog, {
  bool isOffline = false,
}) {
  return CatalogState(
    catalog: catalog,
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
    isOffline: isOffline,
    isRefreshing: false,
    lastCheckedAt: DateTime.utc(2026, 11, 27),
  );
}

CatalogDocument _buildSampleCatalog() {
  return CatalogDocument(
    schemaVersion: 1,
    generatedAt: DateTime.utc(2026, 11, 27),
    apkBaseUrl: '/apk',
    capabilityTags: <CatalogCapabilityTag>[
      CatalogCapabilityTag(
        tag: 'vulkan-1.1',
        label: LocalizedText(const <String, String>{
          'en': 'Vulkan 1.1 GPU driver',
        }),
      ),
    ],
    categories: <CatalogCategoryFrame>[
      CatalogCategoryFrame(
        id: 'Emulators',
        name: LocalizedText(const <String, String>{'en': 'Emulators'}),
        entries: const <String>[
          'org.dolphinemu.dolphinemu',
          'org.ppsspp.ppsspp',
        ],
      ),
      CatalogCategoryFrame(
        id: 'Utilities',
        name: LocalizedText(const <String, String>{'en': 'Utilities'}),
        entries: const <String>['app.wayfinder'],
      ),
    ],
    entries: <CatalogEntry>[
      CatalogEntry(
        packageName: 'org.dolphinemu.dolphinemu',
        slug: 'dolphin',
        rank: 1,
        name: LocalizedText(const <String, String>{'en': 'Dolphin'}),
        publisher: 'Dolphin Team',
        category: 'Emulators',
        searchTags: const <String>['gamecube', 'wii'],
        summary: LocalizedText(const <String, String>{
          'en': 'GameCube and Wii games in HD, with netplay and save states.',
        }),
        description: LocalizedStringList(const <String, List<String>>{
          'en': <String>['Runs GameCube and Wii titles smoothly.'],
        }),
        homepageUrl: 'https://dolphin-emu.org',
        rehostMode: RehostMode.rehost,
        allowedSigningCerts: const <String>['cert-dolphin'],
        capabilities: const <String>[],
        tile: CatalogTile(
          iconUrl: '',
          backdropColors: const <String>['#0F3B6E', '#082447'],
          backdropAngle: 160,
          iconScale: 0.82,
        ),
        screenshots: const <CatalogScreenshot>[],
        release: CatalogRelease(
          versionCode: 2509,
          versionName: '2509',
          releasedAt: DateTime.utc(2026, 11, 2),
          variantsAreUserChoice: false,
          variants: <CatalogVariant>[
            CatalogVariant(
              sha256: '1' * 64,
              sizeBytes: 19 * 1024 * 1024,
              abis: const <String>['arm64-v8a'],
              minSdk: 29,
              targetSdk: 35,
              upstreamUrl: 'https://dolphin.example/dolphin.apk',
            ),
          ],
        ),
        changelogs: const <CatalogChangelog>[],
      ),
      CatalogEntry(
        packageName: 'org.ppsspp.ppsspp',
        slug: 'ppsspp',
        rank: 2,
        name: LocalizedText(const <String, String>{'en': 'PPSSPP'}),
        publisher: 'Henrik Rydgård',
        category: 'Emulators',
        searchTags: const <String>['psp', 'sony'],
        summary: LocalizedText(const <String, String>{
          'en': 'PSP games at up to 4× resolution, with controller remapping.',
        }),
        description: LocalizedStringList(const <String, List<String>>{
          'en': <String>['Fast and portable PSP emulator.'],
        }),
        homepageUrl: 'https://www.ppsspp.org',
        rehostMode: RehostMode.rehost,
        allowedSigningCerts: const <String>['cert-ppsspp'],
        capabilities: const <String>[],
        tile: CatalogTile(
          iconUrl: '',
          backdropColors: const <String>['#35505F', '#24363F'],
          backdropAngle: 160,
          iconScale: 1.14,
        ),
        screenshots: const <CatalogScreenshot>[],
        release: CatalogRelease(
          versionCode: 1181,
          versionName: '1.18.1',
          releasedAt: DateTime.utc(2026, 11, 10),
          variantsAreUserChoice: false,
          variants: <CatalogVariant>[
            CatalogVariant(
              sha256: '2' * 64,
              sizeBytes: 41 * 1024 * 1024,
              abis: const <String>['arm64-v8a'],
              minSdk: 29,
              targetSdk: 35,
              upstreamUrl: 'https://ppsspp.example/ppsspp.apk',
            ),
          ],
        ),
        changelogs: <CatalogChangelog>[
          CatalogChangelog(
            versionCode: 1181,
            versionName: '1.18.1',
            releasedAt: DateTime.utc(2026, 11, 10),
            notes: LocalizedStringList(const <String, List<String>>{
              'en': <String>['Performance fixes'],
            }),
          ),
          CatalogChangelog(
            versionCode: 1171,
            versionName: '1.17.1',
            releasedAt: DateTime.utc(2026, 10, 2),
            notes: LocalizedStringList(const <String, List<String>>{
              'en': <String>['Previous release'],
            }),
          ),
        ],
      ),
      CatalogEntry(
        packageName: 'app.wayfinder',
        slug: 'wayfinder',
        rank: 3,
        name: LocalizedText(const <String, String>{'en': 'Wayfinder'}),
        publisher: 'Anais Betts',
        category: 'Utilities',
        searchTags: const <String>['launcher', 'thor', 'dual-screen'],
        summary: LocalizedText(const <String, String>{
          'en': 'Dual-screen handheld launcher for AYN Thor.',
        }),
        description: LocalizedStringList(const <String, List<String>>{
          'en': <String>[
            'Organize apps and games across both Thor displays.',
          ],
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
      ),
    ],
  );
}

final class _FakeCatalogNotifier extends CatalogNotifier {
  _FakeCatalogNotifier(this._initial);

  final AsyncValue<CatalogState> _initial;
  int _refreshCalls = 0;

  int refreshCallCount() => _refreshCalls;

  @override
  Future<CatalogState> build() async {
    return switch (_initial) {
      AsyncData<CatalogState>(:final value) => value,
      AsyncError<CatalogState>(:final error, :final stackTrace) => Error.throwWithStackTrace(error, stackTrace),
      AsyncLoading<CatalogState>() => Completer<CatalogState>().future,
    };
  }

  @override
  Future<void> refresh({bool forceRefresh = false, bool silent = false}) async {
    _refreshCalls++;
  }
}

final class _FakeInstalledPackagesNotifier extends InstalledPackagesNotifier {
  _FakeInstalledPackagesNotifier(this._packages);

  final Map<String, InstalledPackage> _packages;

  @override
  Future<Map<String, InstalledPackage>> build() async => _packages;
}

final class _FakeInstallQueueNotifier extends InstallQueueNotifier {
  _FakeInstallQueueNotifier(this._initialState);

  final InstallQueueState _initialState;

  @override
  InstallQueueState build() => _initialState;
}

final class _FakeAppServices implements AppServices {
  _FakeAppServices({
    required this.installed,
    required this.capabilities,
  }) : _delegate = StubAppServices(talker: Talker());

  final List<InstalledPackage> installed;
  final Set<String> capabilities;
  final StubAppServices _delegate;

  @override
  bool get canInstall => false;

  @override
  Future<DeviceInfo> deviceInfo() async => const DeviceInfo(
    supportedAbis: <String>['arm64-v8a'],
    sdkInt: 34,
    hasPServiceBridge: false,
  );

  @override
  Future<List<InstalledPackage>> scanInstalled() async => installed;

  @override
  Future<Set<String>> metCapabilities() async => capabilities;

  @override
  Future<ControllerLayoutInfo> controllerLayout() => _delegate.controllerLayout();

  @override
  Future<bool> canRequestPackageInstalls() => _delegate.canRequestPackageInstalls();

  @override
  Future<void> installApkFile({
    required String packageName,
    required String filePath,
  }) => _delegate.installApkFile(packageName: packageName, filePath: filePath);

  @override
  Future<bool> launchPendingConfirmation({required String packageName}) => _delegate.launchPendingConfirmation(packageName: packageName);

  @override
  Future<void> cancelPendingConfirmation({required String packageName}) => _delegate.cancelPendingConfirmation(packageName: packageName);

  @override
  Stream<InstallEvent> get installEvents => const Stream<InstallEvent>.empty();

  @override
  Stream<GamepadHatEvent> get gamepadHatEvents => const Stream<GamepadHatEvent>.empty();

  @override
  Stream<ControllerLayoutInfo> get controllerLayoutEvents => const Stream<ControllerLayoutInfo>.empty();

  @override
  Future<void> enqueueInstall({
    required String packageName,
    required Uri apk,
  }) => _delegate.enqueueInstall(packageName: packageName, apk: apk);

  @override
  Future<void> enqueueUninstall({required String packageName}) => _delegate.enqueueUninstall(packageName: packageName);

  @override
  Future<void> openInstalled({required String packageName}) => _delegate.openInstalled(packageName: packageName);

  @override
  Future<void> notifyUpdates({required int count}) => _delegate.notifyUpdates(count: count);

  @override
  Future<void> openInstallPermissionSettings() => _delegate.openInstallPermissionSettings();

  @override
  Future<void> requestNotificationPermission() => _delegate.requestNotificationPermission();

  @override
  Future<void> configureCrashReporter({
    required Uri serverBaseUrl,
    required String channel,
    required String userAgent,
  }) => _delegate.configureCrashReporter(
    serverBaseUrl: serverBaseUrl,
    channel: channel,
    userAgent: userAgent,
  );

  @override
  Future<LogcatCapture> captureLogcat() => _delegate.captureLogcat();

  @override
  Future<Map<String, Object?>?> readPendingCrashReport() => _delegate.readPendingCrashReport();

  @override
  Future<void> clearPendingCrashReport() => _delegate.clearPendingCrashReport();

  @override
  Future<void> exitApp() => _delegate.exitApp();
}
