import 'package:tshop/src/catalog/catalog_models.dart';
import 'package:tshop/src/config/tshop_config.dart';
import 'package:tshop/src/platform/app_services.dart';

/// Bundled icon asset used for the Library-only tShop self-update tile.
const String tshopSelfIconAsset = 'assets/icons/tshop.png';

const List<String> _selfBackdropColors = <String>['#2758B8', '#152A5E'];
const double _selfBackdropAngle = 155;
const double _selfIconScale = 0.82;
const String _selfCategory = 'Utilities';
const String _selfSlug = 'tshop-self-update';

/// Returns [clientRelease] if self-updates are enabled on [config], the host
/// reports a valid running Android package and versionCode, and
/// [clientRelease] is strictly newer than [DeviceInfo.appVersionCode].
CatalogClientRelease? selectAvailableSelfUpdate({
  required TshopConfig config,
  required DeviceInfo deviceInfo,
  required CatalogClientRelease? clientRelease,
}) {
  if (!config.selfUpdateEnabled || clientRelease == null) {
    return null;
  }
  if (deviceInfo.appPackageName.isEmpty || deviceInfo.appVersionCode <= 0) {
    return null;
  }
  if (clientRelease.versionCode <= deviceInfo.appVersionCode) {
    return null;
  }
  return clientRelease;
}

/// Synthesizes a Library-only [CatalogEntry] for an available tShop client
/// self-update, or returns `null` when no update applies.
///
/// Set [isRequired] when the running build is below `pointer.json`'s
/// `minClientVersionCode` so Library explains that the update is needed to
/// load newer catalogs.
CatalogEntry? buildSelfUpdateCatalogEntry({
  required TshopConfig config,
  required DeviceInfo deviceInfo,
  required CatalogClientRelease? clientRelease,
  bool isRequired = false,
}) {
  final available = selectAvailableSelfUpdate(
    config: config,
    deviceInfo: deviceInfo,
    clientRelease: clientRelease,
  );
  if (available == null) {
    return null;
  }

  final displayName = switch (config.channel) {
    TshopChannel.staging => 'tShop Staging',
    TshopChannel.dev => 'tShop Dev',
    TshopChannel.release => 'tShop',
  };
  final summaryText = isRequired
      ? 'Update required to load newer catalogs.'
      : 'Update $displayName to ${available.versionName}.';

  final variant = CatalogVariant(
    sha256: available.sha256,
    sizeBytes: available.sizeBytes,
    abis: const <String>[],
    minSdk: available.minSdk,
    targetSdk: available.minSdk,
    upstreamUrl: available.upstreamUrl,
  );

  return CatalogEntry(
    packageName: deviceInfo.appPackageName,
    slug: _selfSlug,
    rank: 0,
    name: LocalizedText(<String, String>{defaultCatalogLocale: displayName}),
    publisher: 'tShop',
    category: _selfCategory,
    searchTags: const <String>[],
    summary: LocalizedText(<String, String>{defaultCatalogLocale: summaryText}),
    description: available.notes,
    homepageUrl: config.catalogBaseUrl.toString(),
    rehostMode: RehostMode.rehost,
    allowedSigningCerts: const <String>[],
    capabilities: const <String>[],
    tile: CatalogTile(
      iconUrl: tshopSelfIconAsset,
      backdropColors: _selfBackdropColors,
      backdropAngle: _selfBackdropAngle,
      iconScale: _selfIconScale,
    ),
    screenshots: const <CatalogScreenshot>[],
    release: CatalogRelease(
      versionCode: available.versionCode,
      versionName: available.versionName,
      releasedAt: available.releasedAt,
      variantsAreUserChoice: false,
      variants: <CatalogVariant>[variant],
    ),
    changelogs: <CatalogChangelog>[
      CatalogChangelog(
        versionCode: available.versionCode,
        versionName: available.versionName,
        releasedAt: available.releasedAt,
        notes: available.notes,
      ),
    ],
  );
}
