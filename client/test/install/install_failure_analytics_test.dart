import 'dart:async';
import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:talker/talker.dart';
import 'package:tshop/src/catalog/catalog_models.dart';
import 'package:tshop/src/config/tshop_config.dart';
import 'package:tshop/src/install/apk_downloader.dart';
import 'package:tshop/src/install/app_install_state.dart';
import 'package:tshop/src/install/install_analytics_reporter.dart';
import 'package:tshop/src/install/install_queue_provider.dart';
import 'package:tshop/src/platform/app_services.dart';
import 'package:tshop/src/settings/settings_providers.dart';
import 'package:tshop/src/settings/settings_store.dart';

const String _validSha = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const String _trustedCert = '1111111111111111111111111111111111111111111111111111111111111111';
const String _playStoreCert = '9999999999999999999999999999999999999999999999999999999999999999';

const DeviceInfo _thorDeviceInfo = DeviceInfo(
  supportedAbis: <String>['arm64-v8a'],
  sdkInt: 33,
  androidRelease: '13',
  buildInfo: 'AYN Thor (Thor_V1.0.3)',
  hasPServiceBridge: false,
);

void main() {
  group('Install failure reasons and analytics reporting', () {
    test('pre-download otherSource conflict fails immediately with Play Store guidance and reports analytics with OS/build info', () async {
      final services = _FakeAndroidServices(
        info: _thorDeviceInfo,
        installed: const <InstalledPackage>[
          InstalledPackage(
            packageName: 'org.ppsspp.ppsspp',
            versionCode: 100,
            signingSha256: _playStoreCert,
          ),
        ],
      );
      addTearDown(services.close);
      final downloader = _CountingDownloader();
      final reporter = _RecordingAnalyticsReporter();
      final container = _buildContainer(
        services: services,
        downloader: downloader,
        reporter: reporter,
      );
      addTearDown(container.dispose);

      await container.read(installQueueProvider.notifier).enqueueInstall(_buildEntry());

      final task = container.read(installQueueProvider).taskFor('org.ppsspp.ppsspp');
      expect(task, isNotNull);
      expect(task!.stage, InstallTaskStage.failed);
      expect(task.failureReason, InstallFailureReason.otherSource);
      expect(task.isOtherSourceFailure, isTrue);
      expect(task.errorMessage, contains('Play Store'));
      expect(task.errorMessage, contains('Uninstall'));
      expect(downloader.callCount, 0);

      expect(reporter.reports, <InstallFailureReport>[
        const InstallFailureReport(
          packageName: 'org.ppsspp.ppsspp',
          sha256: _validSha,
          intent: installIntentInstall,
          reason: InstallFailureReason.otherSource,
          androidRelease: '13',
          sdkInt: 33,
          buildInfo: 'AYN Thor (Thor_V1.0.3)',
        ),
      ]);
    });

    test('Android InstallFailed translates raw INSTALL_FAILED_UPDATE_INCOMPATIBLE to Play Store message and reports analytics', () async {
      final services = _FakeAndroidServices(info: _thorDeviceInfo);
      addTearDown(services.close);
      final downloader = _CountingDownloader(returnPath: '/tmp/ppsspp.apk');
      final reporter = _RecordingAnalyticsReporter();
      final container = _buildContainer(
        services: services,
        downloader: downloader,
        reporter: reporter,
      );
      addTearDown(container.dispose);

      await container.read(installQueueProvider.notifier).enqueueInstall(_buildEntry());
      await _flushMicrotasks();

      services.emitInstallEvent(
        const InstallFailed(
          packageName: 'org.ppsspp.ppsspp',
          sessionId: 7,
          message: 'INSTALL_FAILED_UPDATE_INCOMPATIBLE: signatures do not match',
        ),
      );
      await _flushMicrotasks();

      final task = container.read(installQueueProvider).taskFor('org.ppsspp.ppsspp');
      expect(task, isNotNull);
      expect(task!.stage, InstallTaskStage.failed);
      expect(task.failureReason, InstallFailureReason.otherSource);
      expect(task.errorMessage, isNot(contains('INSTALL_FAILED_')));
      expect(task.errorMessage, contains('Play Store'));
      expect(task.failureChipLabel, 'Other source');

      expect(reporter.reports, hasLength(1));
      expect(reporter.reports.single.reason, InstallFailureReason.otherSource);
      expect(reporter.reports.single.androidRelease, '13');
      expect(reporter.reports.single.sdkInt, 33);
      expect(reporter.reports.single.buildInfo, 'AYN Thor (Thor_V1.0.3)');
    });

    test('Android InstallFailed preserves structured storage reason and clean message', () async {
      final services = _FakeAndroidServices(info: _thorDeviceInfo);
      addTearDown(services.close);
      final downloader = _CountingDownloader(returnPath: '/tmp/ppsspp.apk');
      final reporter = _RecordingAnalyticsReporter();
      final container = _buildContainer(
        services: services,
        downloader: downloader,
        reporter: reporter,
      );
      addTearDown(container.dispose);

      await container.read(installQueueProvider.notifier).enqueueInstall(_buildEntry());
      await _flushMicrotasks();

      services.emitInstallEvent(
        const InstallFailed(
          packageName: 'org.ppsspp.ppsspp',
          sessionId: 9,
          reason: 'storage',
          message: 'Not enough storage space to install this app. Free up space and retry.',
        ),
      );
      await _flushMicrotasks();

      final task = container.read(installQueueProvider).taskFor('org.ppsspp.ppsspp');
      expect(task!.failureReason, InstallFailureReason.storage);
      expect(task.failureChipLabel, 'Not enough space');
      expect(task.errorMessage, contains('storage space'));
      expect(reporter.reports.single.reason, InstallFailureReason.storage);
    });

    test('Privacy Mode suppresses install failure analytics across all failure paths', () async {
      final services = _FakeAndroidServices(
        info: _thorDeviceInfo,
        installed: const <InstalledPackage>[
          InstalledPackage(
            packageName: 'org.ppsspp.ppsspp',
            versionCode: 100,
            signingSha256: _playStoreCert,
          ),
        ],
      );
      addTearDown(services.close);
      final downloader = _CountingDownloader();
      final reporter = _RecordingAnalyticsReporter();
      final container = _buildContainer(
        services: services,
        downloader: downloader,
        reporter: reporter,
        privacyMode: true,
      );
      addTearDown(container.dispose);

      await container.read(installQueueProvider.notifier).enqueueInstall(_buildEntry());

      final task = container.read(installQueueProvider).taskFor('org.ppsspp.ppsspp');
      expect(task!.stage, InstallTaskStage.failed);
      expect(task.failureReason, InstallFailureReason.otherSource);
      expect(reporter.reports, isEmpty);
    });

    test('non-Android stub hosts never send install failure analytics', () async {
      final services = StubAppServices(talker: Talker());
      final downloader = _CountingDownloader();
      final reporter = _RecordingAnalyticsReporter();
      final container = _buildContainer(
        services: services,
        downloader: downloader,
        reporter: reporter,
      );
      addTearDown(container.dispose);

      await container.read(installQueueProvider.notifier).enqueueInstall(_buildEntry());

      final task = container.read(installQueueProvider).taskFor('org.ppsspp.ppsspp');
      expect(task!.stage, InstallTaskStage.failed);
      expect(reporter.reports, isEmpty);
    });

    test('HttpInstallAnalyticsReporter POSTs expected JSON and never throws on network error', () async {
      final capturedRequests = <RequestOptions>[];
      final dio = Dio()
        ..httpClientAdapter = _CapturingHttpAdapter((options) async {
          capturedRequests.add(options);
          return ResponseBody.fromString('{"ok":true}', 202);
        });
      final reporter = HttpInstallAnalyticsReporter(
        dio: dio,
        config: TshopConfig(catalogBaseUrl: Uri.parse('https://tshop.dev')),
        talker: Talker(),
      );
      addTearDown(reporter.dispose);

      await reporter.reportInstallFailure(
        const InstallFailureReport(
          packageName: 'org.ppsspp.ppsspp',
          sha256: _validSha,
          intent: installIntentInstall,
          reason: InstallFailureReason.otherSource,
          androidRelease: '13',
          sdkInt: 33,
          buildInfo: 'AYN Thor (Thor_V1.0.3)',
        ),
      );

      expect(capturedRequests, hasLength(1));
      expect(
        capturedRequests.single.uri,
        Uri.parse('https://tshop.dev/analytics/install-failure'),
      );
      expect(capturedRequests.single.method, 'POST');
      expect(capturedRequests.single.data, <String, Object?>{
        'packageName': 'org.ppsspp.ppsspp',
        'sha256': _validSha,
        'intent': 'install',
        'reason': 'other_source',
        'androidRelease': '13',
        'sdkInt': 33,
        'buildInfo': 'AYN Thor (Thor_V1.0.3)',
      });

      // Transport errors are swallowed silently.
      final failingDio = Dio()
        ..httpClientAdapter = _CapturingHttpAdapter((options) {
          throw DioException.connectionError(
            requestOptions: options,
            reason: 'offline',
          );
        });
      final failingReporter = HttpInstallAnalyticsReporter(
        dio: failingDio,
        config: TshopConfig(catalogBaseUrl: Uri.parse('https://tshop.dev')),
        talker: Talker(),
      );
      addTearDown(failingReporter.dispose);

      await expectLater(
        failingReporter.reportInstallFailure(
          const InstallFailureReport(
            packageName: 'org.ppsspp.ppsspp',
            sha256: '',
            intent: installIntentInstall,
            reason: InstallFailureReason.downloadFailed,
            androidRelease: '13',
            sdkInt: 33,
            buildInfo: 'AYN Thor (Thor_V1.0.3)',
          ),
        ),
        completes,
      );
    });
  });
}

ProviderContainer _buildContainer({
  required AppServices services,
  required ApkDownloader downloader,
  required InstallAnalyticsReporter reporter,
  bool privacyMode = false,
}) {
  return ProviderContainer(
    overrides: [
      tshopConfigProvider.overrideWithValue(
        TshopConfig(catalogBaseUrl: Uri.parse('https://tshop.dev')),
      ),
      appServicesProvider.overrideWithValue(services),
      apkDownloaderProvider.overrideWithValue(downloader),
      installAnalyticsReporterProvider.overrideWithValue(reporter),
      settingsStoreProvider.overrideWithValue(
        InMemorySettingsStore(initial: UserSettings(privacyMode: privacyMode)),
      ),
      initialUserSettingsProvider.overrideWithValue(
        UserSettings(privacyMode: privacyMode),
      ),
    ],
  );
}

CatalogEntry _buildEntry() {
  return CatalogEntry(
    packageName: 'org.ppsspp.ppsspp',
    slug: 'ppsspp',
    rank: 1,
    name: LocalizedText(const <String, String>{'en': 'PPSSPP'}),
    publisher: 'Henrik Rydgård',
    category: 'emulators',
    searchTags: const <String>[],
    summary: LocalizedText(const <String, String>{'en': 'PSP emulator.'}),
    description: LocalizedStringList(const <String, List<String>>{
      'en': <String>['PSP emulator.'],
    }),
    homepageUrl: 'https://ppsspp.org',
    rehostMode: RehostMode.rehost,
    allowedSigningCerts: const <String>[_trustedCert],
    capabilities: const <String>[],
    tile: CatalogTile(
      iconUrl: '/art/ppsspp.webp',
      backdropColors: const <String>['#1e3a5f'],
      backdropAngle: 135,
      iconScale: 1,
    ),
    screenshots: const <CatalogScreenshot>[],
    release: CatalogRelease(
      versionCode: 200,
      versionName: '1.18.1',
      releasedAt: DateTime.utc(2026, 11, 20),
      variantsAreUserChoice: false,
      variants: <CatalogVariant>[
        CatalogVariant(
          sha256: _validSha,
          sizeBytes: 24 * 1024 * 1024,
          abis: const <String>['arm64-v8a'],
          minSdk: 26,
          targetSdk: 35,
          upstreamUrl: 'https://example.org/ppsspp.apk',
        ),
      ],
    ),
    changelogs: const <CatalogChangelog>[],
  );
}

Future<void> _flushMicrotasks() async {
  for (var i = 0; i < 6; i++) {
    await Future<void>.delayed(Duration.zero);
  }
}

final class _RecordingAnalyticsReporter implements InstallAnalyticsReporter {
  final List<InstallFailureReport> reports = <InstallFailureReport>[];

  @override
  Future<void> reportInstallFailure(InstallFailureReport report) async {
    reports.add(report);
  }

  @override
  void dispose() {}
}

final class _CountingDownloader implements ApkDownloader {
  _CountingDownloader({this.returnPath = '/tmp/app.apk'});

  final String returnPath;
  int callCount = 0;

  @override
  Future<String> downloadAndVerify({
    required Uri uri,
    required String expectedSha256,
    required int expectedSizeBytes,
    ApkDownloadProgressCallback? onProgress,
    VoidCallback? onVerifying,
    CancelToken? cancelToken,
  }) async {
    callCount++;
    onVerifying?.call();
    return returnPath;
  }

  @override
  Future<void> deleteCachedApk(String sha256) async {}
}

final class _FakeAndroidServices implements AppServices {
  _FakeAndroidServices({
    required this.info,
    this.installed = const <InstalledPackage>[],
  });

  final DeviceInfo info;
  final List<InstalledPackage> installed;
  final StreamController<InstallEvent> _installEvents = StreamController<InstallEvent>.broadcast();

  void emitInstallEvent(InstallEvent event) => _installEvents.add(event);

  Future<void> close() => _installEvents.close();

  @override
  bool get canInstall => true;

  @override
  Future<DeviceInfo> deviceInfo() async => info;

  @override
  Future<List<InstalledPackage>> scanInstalled() async => installed;

  @override
  Future<Set<String>> metCapabilities() async => const <String>{};

  @override
  Future<ControllerLayoutInfo> controllerLayout() async => ControllerLayoutInfo.defaultDirect;

  @override
  Future<bool> canRequestPackageInstalls() async => true;

  @override
  Future<void> installApkFile({
    required String packageName,
    required String filePath,
  }) async {}

  @override
  Future<bool> launchPendingConfirmation({required String packageName}) async => true;

  @override
  Future<void> cancelPendingConfirmation({required String packageName}) async {}

  @override
  Stream<InstallEvent> get installEvents => _installEvents.stream;

  @override
  Stream<GamepadHatEvent> get gamepadHatEvents => const Stream<GamepadHatEvent>.empty();

  @override
  Stream<ControllerLayoutInfo> get controllerLayoutEvents => const Stream<ControllerLayoutInfo>.empty();

  @override
  Future<void> enqueueInstall({required String packageName, required Uri apk}) async {}

  @override
  Future<void> enqueueUninstall({required String packageName}) async {}

  @override
  Future<void> openInstalled({required String packageName}) async {}

  @override
  Future<void> notifyUpdates({required int count}) async {}

  @override
  Future<void> openInstallPermissionSettings() async {}

  @override
  Future<void> requestNotificationPermission() async {}

  @override
  Future<void> configureCrashReporter({
    required Uri serverBaseUrl,
    required String channel,
    required String userAgent,
  }) async {}

  @override
  Future<LogcatCapture> captureLogcat() async => LogcatCapture.empty;

  @override
  Future<Map<String, Object?>?> readPendingCrashReport() async => null;

  @override
  Future<void> clearPendingCrashReport() async {}

  @override
  Future<void> exitApp() async {}
}

final class _CapturingHttpAdapter implements HttpClientAdapter {
  _CapturingHttpAdapter(this._handler);

  final Future<ResponseBody> Function(RequestOptions options) _handler;

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) {
    // Also verify JSON serialization succeeds cleanly.
    jsonEncode(options.data);
    return _handler(options);
  }

  @override
  void close({bool force = false}) {}
}
