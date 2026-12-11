import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tshop/src/catalog/catalog_models.dart';
import 'package:tshop/src/catalog/catalog_provider.dart';
import 'package:tshop/src/config/tshop_config.dart';
import 'package:tshop/src/features/settings/settings_page.dart';
import 'package:tshop/src/install/install_queue_provider.dart';
import 'package:tshop/src/platform/app_services.dart';
import 'package:tshop/src/settings/settings_providers.dart';
import 'package:tshop/src/settings/settings_store.dart';
import 'package:tshop/src/theme/tshop_theme.dart';
import 'package:tshop/src/theme/widgets/tshop_chip.dart';
import 'package:tshop/src/theme/widgets/tshop_chrome.dart';
import 'package:tshop/src/theme/widgets/tshop_settings.dart';

const Size _testViewport = Size(837, 471);

final class _RecordingCatalogNotifier extends CatalogNotifier {
  _RecordingCatalogNotifier(this._state);

  final CatalogState _state;
  final List<bool> forceRefreshCalls = <bool>[];

  @override
  Future<CatalogState> build() async => _state;

  @override
  Future<void> refresh({bool forceRefresh = false, bool silent = false}) async {
    forceRefreshCalls.add(forceRefresh);
  }
}

final class _FixedInstalledPackagesNotifier extends InstalledPackagesNotifier {
  @override
  Future<Map<String, InstalledPackage>> build() async => const <String, InstalledPackage>{};
}

void main() {
  testWidgets('renders Privacy Mode default off with slow/rate-limit note, policy card, and no Theme Gallery', (
    tester,
  ) async {
    final store = InMemorySettingsStore();
    await _pumpSettingsPage(tester, store: store);

    expect(find.text('Privacy Mode'), findsOneWidget);
    expect(find.textContaining('Do not send any anonymized information to the shop.'), findsOneWidget);
    expect(find.textContaining('slower'), findsOneWidget);
    expect(find.textContaining('rate limits'), findsOneWidget);
    expect(find.textContaining('never fall back to tShop'), findsWidgets);
    expect(find.text('Open Theme Gallery'), findsNothing);
    expect(find.text('Theme Gallery'), findsNothing);
    expect(find.text('Privacy, catalog updates, and about tShop.'), findsNothing);

    expect(find.text('Button labels'), findsOneWidget);
    expect(find.text('Auto'), findsOneWidget);
    expect(find.text('Check for updates now'), findsOneWidget);
    expect(find.text('Catalog'), findsOneWidget);
    expect(find.text('27 Nov 2026, 08:30 UTC'), findsOneWidget);
    expect(find.text('Public stats'), findsOneWidget);
    expect(find.text('Source code'), findsOneWidget);
    expect(find.text('Open-source licenses'), findsOneWidget);

    expect(find.text('WHAT TSHOP KNOWS ABOUT YOU'), findsOneWidget);
    expect(find.textContaining('tShop counts completed APK downloads.'), findsOneWidget);
    expect(find.text('ABOUT TSHOP'), findsOneWidget);
    expect(find.text('https://tshop.dev'), findsOneWidget);
    expect(find.text('1.2.0 (12)'), findsOneWidget);

    // Verify section ordering top-to-bottom:
    // General settings -> What tShop knows about you -> Privacy Mode + Public stats -> About tShop -> Source code + Licenses.
    final yButtonLabels = tester.getTopLeft(find.text('Button labels')).dy;
    final yCatalog = tester.getTopLeft(find.text('Catalog')).dy;
    final yPrivacyHeading = tester.getTopLeft(find.text('WHAT TSHOP KNOWS ABOUT YOU')).dy;
    final yPrivacyMode = tester.getTopLeft(find.text('Privacy Mode')).dy;
    final yPublicStats = tester.getTopLeft(find.text('Public stats')).dy;
    final yAboutHeading = tester.getTopLeft(find.text('ABOUT TSHOP')).dy;
    final ySourceCode = tester.getTopLeft(find.text('Source code')).dy;
    final yLicenses = tester.getTopLeft(find.text('Open-source licenses')).dy;
    expect(yButtonLabels, lessThan(yCatalog));
    expect(yCatalog, lessThan(yPrivacyHeading));
    expect(yPrivacyHeading, lessThan(yPrivacyMode));
    expect(yPrivacyMode, lessThan(yPublicStats));
    expect(yPublicStats, lessThan(yAboutHeading));
    expect(yAboutHeading, lessThan(ySourceCode));
    expect(ySourceCode, lessThan(yLicenses));

    final toggle = tester.widget<TshopSwitch>(find.byType(TshopSwitch));
    expect(toggle.value, isFalse);
    expect(tester.takeException(), isNull);
  });

  testWidgets('toggling Privacy Mode via tap updates provider and persists to SettingsStore', (tester) async {
    final store = InMemorySettingsStore();
    final container = await _pumpSettingsPage(tester, store: store);

    expect(container.read(privacyModeProvider), isFalse);

    await tester.ensureVisible(find.byType(TshopSwitch));
    await tester.pumpAndSettle();
    await tester.tap(find.byType(TshopSwitch));
    await tester.pumpAndSettle();
    await container.read(privacyModeProvider.notifier).flushPersistence();

    expect(container.read(privacyModeProvider), isTrue);
    expect(tester.widget<TshopSwitch>(find.byType(TshopSwitch)).value, isTrue);
    expect((await store.read()).privacyMode, isTrue);
    expect(find.text('Privacy Mode enabled · APKs download directly from upstream.'), findsOneWidget);

    // Tapping the row text toggles back off and persists false.
    await tester.ensureVisible(find.text('Privacy Mode').last);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Privacy Mode').last);
    await tester.pumpAndSettle();
    await container.read(privacyModeProvider.notifier).flushPersistence();

    expect(container.read(privacyModeProvider), isFalse);
    expect(tester.widget<TshopSwitch>(find.byType(TshopSwitch)).value, isFalse);
    expect((await store.read()).privacyMode, isFalse);
    expect(tester.takeException(), isNull);
  });

  testWidgets('honors preloaded persisted Privacy Mode setting on launch', (tester) async {
    final store = InMemorySettingsStore(initial: const UserSettings(privacyMode: true));
    final container = await _pumpSettingsPage(
      tester,
      store: store,
      initialSettings: const UserSettings(privacyMode: true),
    );

    expect(container.read(privacyModeProvider), isTrue);
    expect(tester.widget<TshopSwitch>(find.byType(TshopSwitch)).value, isTrue);
    expect(tester.takeException(), isNull);
  });

  testWidgets('supports gamepad navigation for toggling Privacy Mode, refreshing catalog, opening links, and switching tabs', (
    tester,
  ) async {
    final store = InMemorySettingsStore();
    final catalogNotifier = _RecordingCatalogNotifier(_buildCatalogState());
    final launchedUris = <Uri>[];
    final destinations = <TshopDestination>[];

    final container = await _pumpSettingsPage(
      tester,
      store: store,
      catalogNotifier: catalogNotifier,
      urlLauncher: (uri) async {
        launchedUris.add(uri);
        return true;
      },
      onDestination: destinations.add,
    );

    // Focus starts on Button labels -> Enter cycles Auto -> Default (Nintendo).
    await _pressKey(tester, LogicalKeyboardKey.enter);
    expect(find.text('Default (Nintendo)'), findsOneWidget);

    // Down -> Check for updates now -> Enter triggers forceRefresh.
    await _pressKey(tester, LogicalKeyboardKey.arrowDown);
    await _pressKey(tester, LogicalKeyboardKey.enter);
    expect(catalogNotifier.forceRefreshCalls, <bool>[true]);

    // Down -> Catalog timestamp -> Down -> Privacy Mode -> Enter toggles it on.
    await _pressKey(tester, LogicalKeyboardKey.arrowDown);
    await _pressKey(tester, LogicalKeyboardKey.arrowDown);
    await _pressKey(tester, LogicalKeyboardKey.enter);
    await tester.pumpAndSettle();
    await container.read(privacyModeProvider.notifier).flushPersistence();
    expect(container.read(privacyModeProvider), isTrue);

    // Down -> Public stats -> Enter opens /stats.
    await _pressKey(tester, LogicalKeyboardKey.arrowDown);
    await _pressKey(tester, LogicalKeyboardKey.enter);
    expect(launchedUris, <Uri>[Uri.parse('https://tshop.dev/stats')]);

    // Down -> Source code -> Enter opens GitHub repo.
    await _pressKey(tester, LogicalKeyboardKey.arrowDown);
    await _pressKey(tester, LogicalKeyboardKey.enter);
    expect(launchedUris.last, Uri.parse('https://github.com/anaisbetts/tshop'));

    // Shoulder keys switch tabs.
    await _pressKey(tester, LogicalKeyboardKey.bracketLeft);
    await _pressKey(tester, LogicalKeyboardKey.bracketRight);
    expect(destinations, <TshopDestination>[TshopDestination.library, TshopDestination.browse]);

    expect(tester.takeException(), isNull);
  });

  testWidgets('hides channel chip in release channel and shows it for non-release channels', (tester) async {
    await _pumpSettingsPage(
      tester,
      store: InMemorySettingsStore(),
      channel: TshopChannel.release,
    );
    expect(find.widgetWithText(TshopChip, 'Release'), findsNothing);

    await _pumpSettingsPage(
      tester,
      store: InMemorySettingsStore(),
      channel: TshopChannel.staging,
    );
    expect(find.widgetWithText(TshopChip, 'Staging'), findsOneWidget);
  });
}

Future<ProviderContainer> _pumpSettingsPage(
  WidgetTester tester, {
  required InMemorySettingsStore store,
  UserSettings initialSettings = const UserSettings(),
  TshopChannel channel = TshopChannel.dev,
  _RecordingCatalogNotifier? catalogNotifier,
  SettingsUrlLauncher? urlLauncher,
  ValueChanged<TshopDestination>? onDestination,
}) async {
  tester.view.physicalSize = _testViewport;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);

  final notifier = catalogNotifier ?? _RecordingCatalogNotifier(_buildCatalogState());
  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        tshopConfigProvider.overrideWithValue(
          TshopConfig(
            catalogBaseUrl: Uri.parse('https://tshop.dev'),
            channel: channel,
          ),
        ),
        settingsStoreProvider.overrideWithValue(store),
        initialUserSettingsProvider.overrideWithValue(initialSettings),
        catalogProvider.overrideWith(() => notifier),
        installedPackagesProvider.overrideWith(_FixedInstalledPackagesNotifier.new),
        deviceInfoProvider.overrideWith(
          (ref) async => const DeviceInfo(
            supportedAbis: <String>['arm64-v8a'],
            sdkInt: 34,
            hasPServiceBridge: false,
            appPackageName: 'dev.tshop.app',
            appVersionName: '1.2.0',
            appVersionCode: 12,
          ),
        ),
      ],
      child: MaterialApp(
        theme: buildTshopTheme(Brightness.light),
        home: SettingsPage(
          urlLauncher: urlLauncher,
          onDestination: onDestination,
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
  return ProviderScope.containerOf(tester.element(find.byType(SettingsPage)));
}

Future<void> _pressKey(WidgetTester tester, LogicalKeyboardKey key) async {
  await tester.sendKeyDownEvent(key);
  await tester.sendKeyUpEvent(key);
  await tester.pump();
}

CatalogState _buildCatalogState() {
  final publishedAt = DateTime.utc(2026, 11, 27, 8, 30);
  return CatalogState(
    catalog: CatalogDocument(
      schemaVersion: 1,
      generatedAt: publishedAt,
      apkBaseUrl: '/apk',
      capabilityTags: const <CatalogCapabilityTag>[],
      categories: const <CatalogCategoryFrame>[],
      entries: const <CatalogEntry>[],
    ),
    pointer: CatalogPointer(
      schemaVersion: 1,
      minClientVersionCode: 1,
      generatedAt: publishedAt,
      generatedAtRaw: '2026-11-27T08:30:00Z',
      keyId: 'test-key',
      catalogUrl: '/catalog/test.json',
      catalogSha256: 'a' * 64,
      catalogSize: 512,
      statsUrl: 'https://stats.tshop.dev',
      signature: 'sig',
    ),
    isOffline: false,
    isRefreshing: false,
    lastCheckedAt: publishedAt,
  );
}
