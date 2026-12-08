import 'package:flutter/foundation.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';

/// Build-time `--dart-define=TSHOP_CHANNEL=dev|staging|release` selector.
const String _channelDefine = String.fromEnvironment('TSHOP_CHANNEL');

/// Build-time `--dart-define=TSHOP_CATALOG_BASE_URL=...` override.
const String _catalogBaseUrlDefine = String.fromEnvironment(
  'TSHOP_CATALOG_BASE_URL',
);

/// Optional build-time `--dart-define=TSHOP_TRUSTED_KEY_ID=...` override.
const String _trustedKeyIdDefine = String.fromEnvironment(
  'TSHOP_TRUSTED_KEY_ID',
);

/// Optional build-time `--dart-define=TSHOP_TRUSTED_PUBLIC_KEY=...` override.
const String _trustedPublicKeyDefine = String.fromEnvironment(
  'TSHOP_TRUSTED_PUBLIC_KEY',
);

/// Default catalog origin used for local dev web/desktop builds.
const String defaultDebugWebCatalogBaseUrl = 'http://127.0.0.1:8787';

/// Default catalog origin used for local dev Android device builds.
const String defaultDebugDeviceCatalogBaseUrl = 'http://helios.snowy-sole.ts.net:8787';

/// Default catalog origin used for Staging builds (`main` branch).
const String defaultStagingCatalogBaseUrl = 'https://staging.tshop.dev';

/// Default catalog origin used for Release builds (`tshop.dev`).
const String defaultReleaseCatalogBaseUrl = 'https://tshop.dev';

/// Default HTTP User-Agent string sent by tShop clients.
const String tshopUserAgent = kIsWeb ? 'tShop/1.0.0 (Web)' : 'tShop/1.0.0 (Android)';

/// Release channel determining catalog origin, signing keys, and self-updates.
enum TshopChannel {
  /// Local developer channel targeting Tailscale/localhost with no updates.
  dev('dev', 'Dev'),

  /// Staging channel built from `main` and published to `staging.tshop.dev`.
  staging('staging', 'Staging'),

  /// Production release channel published to `tshop.dev`.
  release('release', 'Release');

  const TshopChannel(this.wireValue, this.displayName);

  /// Machine-readable `--dart-define=TSHOP_CHANNEL` value.
  final String wireValue;

  /// Human-readable label shown in Settings.
  final String displayName;

  /// Whether this channel checks for client self-updates and enforces
  /// `pointer.minClientVersionCode`.
  bool get selfUpdateEnabled => switch (this) {
    TshopChannel.dev => false,
    TshopChannel.staging || TshopChannel.release => true,
  };

  /// Parses a [TshopChannel] from [raw], returning `null` if empty/unknown.
  static TshopChannel? tryParse(String? raw) {
    final normalized = raw?.trim().toLowerCase() ?? '';
    return switch (normalized) {
      'dev' => TshopChannel.dev,
      'staging' => TshopChannel.staging,
      'release' => TshopChannel.release,
      _ => null,
    };
  }
}

/// Runtime configuration for the tShop catalog, verification, and update layer.
@immutable
class TshopConfig {
  /// Creates a [TshopConfig] with explicit [catalogBaseUrl], [channel],
  /// [userAgent], and optional [extraTrustedCatalogKeys].
  TshopConfig({
    required this.catalogBaseUrl,
    this.channel = TshopChannel.dev,
    this.userAgent = tshopUserAgent,
    Map<String, String> extraTrustedCatalogKeys = const <String, String>{},
  }) : extraTrustedCatalogKeys = Map<String, String>.unmodifiable(
         extraTrustedCatalogKeys,
       );

  /// Builds a [TshopConfig] from compile-time environment defines and defaults.
  factory TshopConfig.fromEnvironment({
    String? channelOverride,
    String? catalogBaseUrlOverride,
    String? trustedKeyIdOverride,
    String? trustedPublicKeyOverride,
    bool? isReleaseMode,
    bool? isWeb,
    TargetPlatform? targetPlatform,
    String? userAgent,
  }) {
    final release = isReleaseMode ?? kReleaseMode;
    final web = isWeb ?? kIsWeb;
    final platform = targetPlatform ?? defaultTargetPlatform;

    final rawChannel = (channelOverride ?? _channelDefine).trim();
    final channel = _resolveChannel(rawChannel, isReleaseMode: release);

    final urlOverride = (catalogBaseUrlOverride ?? _catalogBaseUrlDefine).trim();
    final rawUrl = urlOverride.isNotEmpty
        ? urlOverride
        : _defaultCatalogBaseUrl(
            channel: channel,
            isWeb: web,
            targetPlatform: platform,
          );

    final keyId = (trustedKeyIdOverride ?? _trustedKeyIdDefine).trim();
    final publicKey = (trustedPublicKeyOverride ?? _trustedPublicKeyDefine).trim();
    final extraKeys = (keyId.isNotEmpty && publicKey.isNotEmpty) ? <String, String>{keyId: publicKey} : const <String, String>{};

    return TshopConfig(
      catalogBaseUrl: Uri.parse(rawUrl),
      channel: channel,
      userAgent: userAgent ?? _defaultUserAgent(isWeb: web, targetPlatform: platform),
      extraTrustedCatalogKeys: extraKeys,
    );
  }

  /// Base URI for catalog endpoints (`pointer.json`, `/catalog/*`, `/art/*`).
  final Uri catalogBaseUrl;

  /// Active release channel for this build.
  final TshopChannel channel;

  /// HTTP User-Agent string identifying this tShop build.
  final String userAgent;

  /// Additional compile-time trusted Ed25519 signing keys (`keyId -> base64`).
  final Map<String, String> extraTrustedCatalogKeys;

  /// Whether client self-updates and `minClientVersionCode` checks are active.
  bool get selfUpdateEnabled => channel.selfUpdateEnabled;

  /// Fully resolved URI for `pointer.json`.
  Uri get pointerUri => resolveUrl('/pointer.json');

  /// Fully resolved URI for the public stats page (`/stats`).
  Uri get statsUri => resolveUrl('/stats');

  /// Resolves [pathOrUrl] against [catalogBaseUrl].
  ///
  /// Relative paths such as `/catalog/catalog-<sha>.json`, `/apk`, and
  /// `/art/<sha>.webp` resolve against [catalogBaseUrl], while absolute URLs
  /// are returned unchanged.
  Uri resolveUrl(String pathOrUrl) => catalogBaseUrl.resolve(pathOrUrl);

  @override
  bool operator ==(Object other) {
    return identical(this, other) ||
        other is TshopConfig &&
            other.catalogBaseUrl == catalogBaseUrl &&
            other.channel == channel &&
            other.userAgent == userAgent &&
            mapEquals(other.extraTrustedCatalogKeys, extraTrustedCatalogKeys);
  }

  @override
  int get hashCode => Object.hash(
    catalogBaseUrl,
    channel,
    userAgent,
    Object.hashAllUnordered(
      extraTrustedCatalogKeys.entries.map(
        (entry) => Object.hash(entry.key, entry.value),
      ),
    ),
  );

  @override
  String toString() =>
      'TshopConfig(channel: ${channel.wireValue}, '
      'catalogBaseUrl: $catalogBaseUrl, userAgent: $userAgent)';
}

/// Provides the active [TshopConfig].
final tshopConfigProvider = Provider<TshopConfig>(
  (ref) => TshopConfig.fromEnvironment(),
);

TshopChannel _resolveChannel(String rawChannel, {required bool isReleaseMode}) {
  if (rawChannel.isEmpty) {
    return isReleaseMode ? TshopChannel.release : TshopChannel.dev;
  }
  final parsed = TshopChannel.tryParse(rawChannel);
  if (parsed == null) {
    throw FormatException(
      'Unknown TSHOP_CHANNEL "$rawChannel". Expected dev, staging, or release.',
    );
  }
  return parsed;
}

String _defaultCatalogBaseUrl({
  required TshopChannel channel,
  required bool isWeb,
  required TargetPlatform targetPlatform,
}) {
  return switch (channel) {
    TshopChannel.dev =>
      (isWeb || targetPlatform != TargetPlatform.android) ? defaultDebugWebCatalogBaseUrl : defaultDebugDeviceCatalogBaseUrl,
    TshopChannel.staging => defaultStagingCatalogBaseUrl,
    TshopChannel.release => defaultReleaseCatalogBaseUrl,
  };
}

String _defaultUserAgent({
  required bool isWeb,
  required TargetPlatform targetPlatform,
}) {
  if (isWeb) {
    return 'tShop/1.0.0 (Web)';
  }
  return switch (targetPlatform) {
    TargetPlatform.android => 'tShop/1.0.0 (Android)',
    TargetPlatform.linux => 'tShop/1.0.0 (Linux)',
    TargetPlatform.macOS => 'tShop/1.0.0 (macOS)',
    TargetPlatform.windows => 'tShop/1.0.0 (Windows)',
    TargetPlatform.iOS => 'tShop/1.0.0 (iOS)',
    TargetPlatform.fuchsia => 'tShop/1.0.0 (Fuchsia)',
  };
}
