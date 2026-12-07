import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:talker/talker.dart';
import 'package:tshop/src/config/tshop_config.dart';
import 'package:tshop/src/data/remote/dio_client.dart';
import 'package:tshop/src/install/install_failure_reason.dart';
import 'package:tshop/src/logging/app_talker.dart';
import 'package:tshop/src/platform/app_services.dart';

/// Relative endpoint path for reporting anonymized install failures.
const String installFailureAnalyticsPath = '/analytics/install-failure';

const Duration _analyticsRequestTimeout = Duration(seconds: 5);

/// Non-identifying payload reported when an app install fails on Android.
@immutable
final class InstallFailureReport {
  /// Creates an [InstallFailureReport].
  const InstallFailureReport({
    required this.packageName,
    required this.sha256,
    required this.intent,
    required this.reason,
    required this.androidRelease,
    required this.sdkInt,
    required this.buildInfo,
  });

  /// Target Android package name.
  final String packageName;

  /// Variant SHA-256 hex digest, or empty when no variant was selected.
  final String sha256;

  /// Download intent (`'install'`, `'update'`, or `'unknown'`).
  final String intent;

  /// Canonical reason why installation failed.
  final InstallFailureReason reason;

  /// Android OS release version (for example `'13'` or `'14'`).
  final String androidRelease;

  /// Android API level (`Build.VERSION.SDK_INT`).
  final int sdkInt;

  /// Coarse non-identifying build info (for example `'AYN Thor (Thor_V1.0.3)'`).
  final String buildInfo;

  /// Serializes this report into the JSON payload expected by the server.
  Map<String, Object?> toJson() => <String, Object?>{
    'packageName': packageName,
    if (sha256.isNotEmpty) 'sha256': sha256,
    'intent': intent,
    'reason': reason.wireValue,
    if (androidRelease.isNotEmpty) 'androidRelease': androidRelease,
    if (sdkInt > 0) 'sdkInt': sdkInt,
    if (buildInfo.isNotEmpty) 'buildInfo': buildInfo,
  };

  @override
  bool operator ==(Object other) {
    return identical(this, other) ||
        other is InstallFailureReport &&
            other.packageName == packageName &&
            other.sha256 == sha256 &&
            other.intent == intent &&
            other.reason == reason &&
            other.androidRelease == androidRelease &&
            other.sdkInt == sdkInt &&
            other.buildInfo == buildInfo;
  }

  @override
  int get hashCode => Object.hash(
    packageName,
    sha256,
    intent,
    reason,
    androidRelease,
    sdkInt,
    buildInfo,
  );

  @override
  String toString() =>
      'InstallFailureReport(packageName: $packageName, reason: ${reason.wireValue}, '
      'androidRelease: $androidRelease, sdkInt: $sdkInt, buildInfo: $buildInfo)';
}

/// Reports anonymized install failure analytics to the tShop backend.
abstract interface class InstallAnalyticsReporter {
  /// Sends [report] to the analytics endpoint.
  ///
  /// Implementations must never throw into callers.
  Future<void> reportInstallFailure(InstallFailureReport report);

  /// Releases any resources or cancels in-flight analytics requests.
  void dispose();
}

/// HTTP implementation posting install failures to `/analytics/install-failure`.
final class HttpInstallAnalyticsReporter implements InstallAnalyticsReporter {
  /// Creates an [HttpInstallAnalyticsReporter].
  HttpInstallAnalyticsReporter({
    required this.dio,
    required this.config,
    required this.talker,
  });

  /// HTTP client used to submit analytics payloads.
  final Dio dio;

  /// Runtime config resolving the analytics endpoint URI.
  final TshopConfig config;

  /// Logger for suppressed analytics transport errors.
  final Talker talker;

  final CancelToken _disposeCancelToken = CancelToken();

  @override
  void dispose() {
    if (!_disposeCancelToken.isCancelled) {
      _disposeCancelToken.cancel('InstallAnalyticsReporter disposed');
    }
  }

  @override
  Future<void> reportInstallFailure(InstallFailureReport report) async {
    if (_disposeCancelToken.isCancelled) {
      return;
    }
    final uri = config.resolveUrl(installFailureAnalyticsPath);
    try {
      await dio.postUri<Object?>(
        uri,
        data: report.toJson(),
        cancelToken: _disposeCancelToken,
        options: Options(
          contentType: Headers.jsonContentType,
          sendTimeout: _analyticsRequestTimeout,
          receiveTimeout: _analyticsRequestTimeout,
          validateStatus: (status) => status != null && status < 500,
        ),
      );
    } on DioException catch (error) {
      if (CancelToken.isCancel(error)) {
        return;
      }
      talker.debug(
        'Skipped install failure analytics for ${report.packageName}: '
        '${error.type.name}',
      );
    } on Object catch (error) {
      talker.debug(
        'Skipped install failure analytics for ${report.packageName}: $error',
      );
    }
  }
}

/// Builds an [InstallFailureReport] from device info and failure details.
InstallFailureReport buildInstallFailureReport({
  required String packageName,
  required String sha256,
  required String intent,
  required InstallFailureReason reason,
  required DeviceInfo deviceInfo,
}) {
  return InstallFailureReport(
    packageName: packageName,
    sha256: sha256,
    intent: intent,
    reason: reason,
    androidRelease: deviceInfo.androidRelease,
    sdkInt: deviceInfo.sdkInt,
    buildInfo: deviceInfo.buildInfo,
  );
}

/// Provider for [InstallAnalyticsReporter] (overridable in tests).
final installAnalyticsReporterProvider = Provider<InstallAnalyticsReporter>((ref) {
  final reporter = HttpInstallAnalyticsReporter(
    dio: ref.watch(dioProvider),
    config: ref.watch(tshopConfigProvider),
    talker: ref.watch(talkerProvider),
  );
  ref.onDispose(reporter.dispose);
  return reporter;
});
