import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tshop/src/config/tshop_config.dart';

void main() {
  group('TshopConfig', () {
    test('uses debug web default when not release and running on web', () {
      final config = TshopConfig.fromEnvironment(
        catalogBaseUrlOverride: '',
        isReleaseMode: false,
        isWeb: true,
      );

      expect(
        config.catalogBaseUrl,
        Uri.parse(defaultDebugWebCatalogBaseUrl),
      );
      expect(config.userAgent, 'tShop/1.0.0 (Web)');
    });

    test('uses debug device default when not release and Android', () {
      final config = TshopConfig.fromEnvironment(
        catalogBaseUrlOverride: '',
        isReleaseMode: false,
        isWeb: false,
        targetPlatform: TargetPlatform.android,
      );

      expect(
        config.catalogBaseUrl,
        Uri.parse(defaultDebugDeviceCatalogBaseUrl),
      );
      expect(config.userAgent, 'tShop/1.0.0 (Android)');
    });

    test('uses local debug default when not release and Linux desktop', () {
      final config = TshopConfig.fromEnvironment(
        catalogBaseUrlOverride: '',
        isReleaseMode: false,
        isWeb: false,
        targetPlatform: TargetPlatform.linux,
      );

      expect(
        config.catalogBaseUrl,
        Uri.parse(defaultDebugWebCatalogBaseUrl),
      );
      expect(config.userAgent, 'tShop/1.0.0 (Linux)');
    });

    test('uses release default in release mode', () {
      final config = TshopConfig.fromEnvironment(
        catalogBaseUrlOverride: '',
        isReleaseMode: true,
        isWeb: false,
      );

      expect(
        config.catalogBaseUrl,
        Uri.parse(defaultReleaseCatalogBaseUrl),
      );
    });

    test('uses staging default and enables self-updates on staging', () {
      final config = TshopConfig.fromEnvironment(
        channelOverride: 'staging',
        catalogBaseUrlOverride: '',
        isReleaseMode: true,
        isWeb: false,
        targetPlatform: TargetPlatform.android,
      );

      expect(config.channel, TshopChannel.staging);
      expect(config.selfUpdateEnabled, isTrue);
      expect(
        config.catalogBaseUrl,
        Uri.parse(defaultStagingCatalogBaseUrl),
      );
    });

    test(
      'uses staging catalog URL and web user-agent on staging web builds',
      () {
        final config = TshopConfig.fromEnvironment(
          channelOverride: 'staging',
          catalogBaseUrlOverride: '',
          isReleaseMode: true,
          isWeb: true,
        );

        expect(config.channel, TshopChannel.staging);
        expect(
          config.catalogBaseUrl,
          Uri.parse(defaultStagingCatalogBaseUrl),
        );
        expect(config.userAgent, 'tShop/1.0.0 (Web)');
      },
    );

    test('disables self-updates on dev channel and enables on release', () {
      final dev = TshopConfig.fromEnvironment(
        channelOverride: 'dev',
        catalogBaseUrlOverride: '',
        isReleaseMode: false,
      );
      final release = TshopConfig.fromEnvironment(
        channelOverride: 'release',
        catalogBaseUrlOverride: '',
        isReleaseMode: true,
      );

      expect(dev.channel, TshopChannel.dev);
      expect(dev.selfUpdateEnabled, isFalse);
      expect(release.channel, TshopChannel.release);
      expect(release.selfUpdateEnabled, isTrue);
    });

    test('parses optional compile-time trusted key override', () {
      final config = TshopConfig.fromEnvironment(
        channelOverride: 'staging',
        trustedKeyIdOverride: 'tshop-staging-next',
        trustedPublicKeyOverride: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
      );

      expect(config.extraTrustedCatalogKeys, <String, String>{
        'tshop-staging-next': 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
      });
    });

    test('throws FormatException on unknown TSHOP_CHANNEL', () {
      expect(
        () => TshopConfig.fromEnvironment(channelOverride: 'canary'),
        throwsA(isA<FormatException>()),
      );
    });

    test('honors explicit catalogBaseUrlOverride over defaults', () {
      final config = TshopConfig.fromEnvironment(
        catalogBaseUrlOverride: 'https://staging.tshop.dev',
        isReleaseMode: true,
        isWeb: true,
      );

      expect(config.catalogBaseUrl, Uri.parse('https://staging.tshop.dev'));
    });

    test('resolveUrl resolves relative paths and leaves absolute URLs', () {
      final config = TshopConfig(
        catalogBaseUrl: Uri.parse('http://tisiphone.snowy-sole.ts.net:8787'),
      );

      expect(
        config.pointerUri,
        Uri.parse('http://tisiphone.snowy-sole.ts.net:8787/pointer.json'),
      );
      expect(
        config.statsUri,
        Uri.parse('http://tisiphone.snowy-sole.ts.net:8787/stats'),
      );
      expect(
        config.resolveUrl('/catalog/catalog-abc123.json'),
        Uri.parse(
          'http://tisiphone.snowy-sole.ts.net:8787/catalog/catalog-abc123.json',
        ),
      );
      expect(
        config.resolveUrl('/art/deadbeef.webp'),
        Uri.parse('http://tisiphone.snowy-sole.ts.net:8787/art/deadbeef.webp'),
      );
      expect(
        config.resolveUrl('/apk'),
        Uri.parse('http://tisiphone.snowy-sole.ts.net:8787/apk'),
      );
      expect(
        config.resolveUrl('https://cdn.tshop.example/apk'),
        Uri.parse('https://cdn.tshop.example/apk'),
      );
    });
  });
}
