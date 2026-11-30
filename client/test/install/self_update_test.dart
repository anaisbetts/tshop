import 'package:flutter_test/flutter_test.dart';
import 'package:tshop/src/catalog/catalog_models.dart';
import 'package:tshop/src/config/tshop_config.dart';
import 'package:tshop/src/features/library/library_shelf_model.dart';
import 'package:tshop/src/install/app_install_state.dart';
import 'package:tshop/src/install/install_queue_provider.dart';
import 'package:tshop/src/install/self_update.dart';
import 'package:tshop/src/platform/app_services.dart';

const DeviceInfo _stagingDevice = DeviceInfo(
  supportedAbis: <String>['arm64-v8a'],
  sdkInt: 34,
  hasPServiceBridge: false,
  appPackageName: 'dev.anais.tshop.staging',
  appVersionCode: 42,
  appVersionName: '0.1.0+42-staging',
);

final CatalogClientRelease _newerClientRelease = CatalogClientRelease(
  versionCode: 45,
  versionName: '0.1.0+45-staging',
  releasedAt: DateTime.utc(2026, 11, 30, 12),
  notes: LocalizedStringList(const <String, List<String>>{
    'en': <String>['Staging build 45'],
  }),
  sha256: 'a' * 64,
  sizeBytes: 24 * 1024 * 1024,
  minSdk: 26,
  upstreamUrl: 'https://staging.tshop.dev/apk/${'a' * 64}.apk',
);

void main() {
  group('self_update', () {
    test('returns null on dev channel even when client release is newer', () {
      final config = TshopConfig(
        catalogBaseUrl: Uri.parse(defaultDebugDeviceCatalogBaseUrl),
      );
      expect(
        selectAvailableSelfUpdate(
          config: config,
          deviceInfo: _stagingDevice,
          clientRelease: _newerClientRelease,
        ),
        isNull,
      );
      expect(
        buildSelfUpdateCatalogEntry(
          config: config,
          deviceInfo: _stagingDevice,
          clientRelease: _newerClientRelease,
        ),
        isNull,
      );
    });

    test('returns null when running versionCode is equal or newer', () {
      final config = TshopConfig(
        catalogBaseUrl: Uri.parse(defaultStagingCatalogBaseUrl),
        channel: TshopChannel.staging,
      );
      const currentDevice = DeviceInfo(
        supportedAbis: <String>['arm64-v8a'],
        sdkInt: 34,
        hasPServiceBridge: false,
        appPackageName: 'dev.anais.tshop.staging',
        appVersionCode: 45,
        appVersionName: '0.1.0+45-staging',
      );

      expect(
        selectAvailableSelfUpdate(
          config: config,
          deviceInfo: currentDevice,
          clientRelease: _newerClientRelease,
        ),
        isNull,
      );
    });

    test('synthesizes Library-only CatalogEntry on staging when newer', () {
      final config = TshopConfig(
        catalogBaseUrl: Uri.parse(defaultStagingCatalogBaseUrl),
        channel: TshopChannel.staging,
      );
      final entry = buildSelfUpdateCatalogEntry(
        config: config,
        deviceInfo: _stagingDevice,
        clientRelease: _newerClientRelease,
      );

      expect(entry, isNotNull);
      expect(entry!.packageName, 'dev.anais.tshop.staging');
      expect(entry.name.resolve(), 'tShop Staging');
      expect(entry.tile.iconUrl, tshopSelfIconAsset);
      expect(entry.release?.versionCode, 45);
      expect(entry.release?.variants.single.sha256, 'a' * 64);
    });

    test(
      'prepends self-update at index 0 of Updates available and moves to Queue',
      () {
        final config = TshopConfig(
          catalogBaseUrl: Uri.parse(defaultStagingCatalogBaseUrl),
          channel: TshopChannel.staging,
        );
        final selfEntry = buildSelfUpdateCatalogEntry(
          config: config,
          deviceInfo: _stagingDevice,
          clientRelease: _newerClientRelease,
        )!;
        final otherApp = _makeCatalogEntry(
          packageName: 'org.example.retro',
          name: 'Retro App',
          versionCode: 20,
        );
        final catalog = CatalogDocument(
          schemaVersion: 1,
          generatedAt: DateTime.utc(2026, 11, 30, 12),
          apkBaseUrl: 'https://staging.tshop.dev/apk',
          client: _newerClientRelease,
          capabilityTags: const <CatalogCapabilityTag>[],
          categories: <CatalogCategoryFrame>[
            CatalogCategoryFrame(
              id: 'Utilities',
              name: LocalizedText(const <String, String>{'en': 'Utilities'}),
              entries: const <String>['org.example.retro'],
            ),
          ],
          entries: <CatalogEntry>[otherApp],
        );

        final installed = <String, InstalledPackage>{
          'org.example.retro': const InstalledPackage(
            packageName: 'org.example.retro',
            versionCode: 10,
            signingSha256: 'aa',
          ),
        };

        final initialVm = buildLibraryViewModel(
          catalog: catalog,
          installedPackages: installed,
          queue: InstallQueueState(),
          metCapabilities: const <String>{},
          deviceInfo: _stagingDevice,
          selfUpdateEntry: selfEntry,
        );

        final updatesShelf = initialVm.shelves.singleWhere(
          (shelf) => shelf.shelfId == LibraryShelfId.updates,
        );
        expect(
          updatesShelf.items.map((item) => item.entry.packageName).toList(),
          <String>['dev.anais.tshop.staging', 'org.example.retro'],
        );
        expect(updatesShelf.items.first.isSelfUpdate, isTrue);
        expect(updatesShelf.items.last.isSelfUpdate, isFalse);

        final queuedTask = InstallTask(
          packageName: 'dev.anais.tshop.staging',
          appName: 'tShop Staging',
          variant: selfEntry.release!.variants.single,
          intent: installIntentUpdate,
          stage: InstallTaskStage.downloading,
          progress: 0.4,
        );
        final queuedVm = buildLibraryViewModel(
          catalog: catalog,
          installedPackages: installed,
          queue: InstallQueueState(
            tasks: <String, InstallTask>{queuedTask.packageName: queuedTask},
            order: <String>[queuedTask.packageName],
          ),
          metCapabilities: const <String>{},
          deviceInfo: _stagingDevice,
          selfUpdateEntry: selfEntry,
        );

        final queueShelf = queuedVm.shelves.singleWhere(
          (shelf) => shelf.shelfId == LibraryShelfId.queue,
        );
        expect(
          queueShelf.items.single.entry.packageName,
          selfEntry.packageName,
        );
        expect(queueShelf.items.single.isSelfUpdate, isTrue);
      },
    );
  });
}

CatalogEntry _makeCatalogEntry({
  required String packageName,
  required String name,
  required int versionCode,
}) {
  return CatalogEntry(
    packageName: packageName,
    slug: 'retro-app',
    rank: 1,
    name: LocalizedText(<String, String>{'en': name}),
    publisher: 'Example',
    category: 'Utilities',
    searchTags: const <String>[],
    summary: LocalizedText(const <String, String>{'en': 'Summary'}),
    description: LocalizedStringList(const <String, List<String>>{
      'en': <String>['Description'],
    }),
    homepageUrl: 'https://example.com',
    rehostMode: RehostMode.rehost,
    allowedSigningCerts: const <String>['aa'],
    capabilities: const <String>[],
    tile: CatalogTile(
      iconUrl: 'https://staging.tshop.dev/art/retro.webp',
      backdropColors: const <String>['#223344'],
      backdropAngle: 160,
      iconScale: 0.9,
    ),
    screenshots: const <CatalogScreenshot>[],
    release: CatalogRelease(
      versionCode: versionCode,
      versionName: '$versionCode.0',
      releasedAt: DateTime.utc(2026, 11, 30),
      variantsAreUserChoice: false,
      variants: <CatalogVariant>[
        CatalogVariant(
          sha256: 'b' * 64,
          sizeBytes: 1024,
          abis: const <String>['arm64-v8a'],
          minSdk: 26,
          targetSdk: 34,
          upstreamUrl: 'https://example.com/retro.apk',
        ),
      ],
    ),
    changelogs: const <CatalogChangelog>[],
  );
}
