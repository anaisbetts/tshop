import 'package:flutter/foundation.dart';

const int _defaultSummaryMaxChars = 180;

/// Crash origin reported to the tShop server.
enum CrashKind {
  /// Flutter framework error (`FlutterError.onError`).
  flutter('flutter', 'Flutter'),

  /// Uncaught Dart async/platform error (`PlatformDispatcher.onError`).
  dart('dart', 'Dart'),

  /// Native Android JVM or native process crash.
  android('android', 'Android'),

  /// Fallback when crash origin is unknown.
  unknown('unknown', 'Unknown');

  const CrashKind(this.wireValue, this.displayLabel);

  /// JSON value expected by `POST /api/crash-reports`.
  final String wireValue;

  /// Human-readable label shown in the crash prompt.
  final String displayLabel;

  /// Parses a wire string into [CrashKind], defaulting to [CrashKind.unknown].
  static CrashKind parse(String? raw) {
    return switch (raw?.trim().toLowerCase()) {
      'flutter' => CrashKind.flutter,
      'dart' => CrashKind.dart,
      'android' => CrashKind.android,
      _ => CrashKind.unknown,
    };
  }
}

/// Origin of the log output attached to a [CrashReport].
enum LogcatSource {
  /// Root logcat captured on AYN Thor via `PServiceBridge` (`PServerBinder`).
  pserviceRoot('pservice_root', 'AYN Thor root logcat'),

  /// Standard unprivileged app logcat captured on Android.
  appLogcat('app_logcat', 'App logcat'),

  /// Bounded in-memory Talker log buffer (web/desktop fallback).
  talker('talker', 'In-app logs'),

  /// No log output available.
  none('none', 'No logcat');

  const LogcatSource(this.wireValue, this.displayLabel);

  /// JSON value expected by `POST /api/crash-reports`.
  final String wireValue;

  /// Human-readable label shown in the crash prompt.
  final String displayLabel;

  /// Parses a wire string into [LogcatSource], defaulting to [LogcatSource.none].
  static LogcatSource parse(String? raw) {
    return switch (raw?.trim().toLowerCase()) {
      'pservice_root' => LogcatSource.pserviceRoot,
      'app_logcat' => LogcatSource.appLogcat,
      'talker' => LogcatSource.talker,
      _ => LogcatSource.none,
    };
  }
}

/// Immutable crash report ready for user review and voluntary upload.
@immutable
final class CrashReport {
  /// Creates a crash report payload.
  const CrashReport({
    required this.crashKind,
    required this.errorSummary,
    required this.errorMessage,
    required this.logcatSource,
    required this.platform,
    required this.occurredAt,
    this.stackTrace,
    this.logcat,
    this.appVersionName,
    this.appVersionCode,
    this.appPackageName,
    this.channel,
    this.androidSdkInt,
    this.deviceManufacturer,
    this.deviceModel,
    this.deviceBoard,
    this.supportedAbis = const <String>[],
    this.hasPServiceBridge = false,
  });

  /// Reconstructs a [CrashReport] from the Android `readPendingCrashReport` map.
  static CrashReport? fromNativeMap(Map<String, Object?> raw) {
    final errorMessage = _nonEmptyString(raw['errorMessage']);
    if (errorMessage == null) {
      return null;
    }
    final summary = _nonEmptyString(raw['errorSummary']) ?? buildCrashSummary(errorMessage);
    final abisRaw = raw['supportedAbis'];
    final supportedAbis = abisRaw is List<Object?>
        ? abisRaw.whereType<String>().where((s) => s.trim().isNotEmpty).toList(growable: false)
        : const <String>[];
    final occurredAtRaw = _nonEmptyString(raw['occurredAt']);
    final occurredAt = occurredAtRaw != null
        ? (DateTime.tryParse(occurredAtRaw)?.toUtc() ?? DateTime.now().toUtc())
        : DateTime.now().toUtc();

    return CrashReport(
      crashKind: CrashKind.parse(_nonEmptyString(raw['crashKind']) ?? 'android'),
      errorSummary: summary,
      errorMessage: errorMessage,
      stackTrace: _nonEmptyString(raw['stackTrace']),
      logcat: _nonEmptyString(raw['logcat']),
      logcatSource: LogcatSource.parse(_nonEmptyString(raw['logcatSource'])),
      appVersionName: _nonEmptyString(raw['appVersionName']),
      appVersionCode: (raw['appVersionCode'] as num?)?.toInt(),
      appPackageName: _nonEmptyString(raw['appPackageName']),
      channel: _nonEmptyString(raw['channel']),
      platform: _nonEmptyString(raw['platform']) ?? 'android',
      androidSdkInt: (raw['androidSdkInt'] as num?)?.toInt(),
      deviceManufacturer: _nonEmptyString(raw['deviceManufacturer']),
      deviceModel: _nonEmptyString(raw['deviceModel']),
      deviceBoard: _nonEmptyString(raw['deviceBoard']),
      supportedAbis: supportedAbis,
      hasPServiceBridge: raw['hasPServiceBridge'] == true,
      occurredAt: occurredAt,
    );
  }

  /// Crash origin category.
  final CrashKind crashKind;

  /// One-line summary shown in lists and the dialog.
  final String errorSummary;

  /// Full error description.
  final String errorMessage;

  /// Optional Dart or native stack trace.
  final String? stackTrace;

  /// Optional captured logcat or in-app log tail.
  final String? logcat;

  /// Origin of [logcat].
  final LogcatSource logcatSource;

  /// Running tShop `versionName`.
  final String? appVersionName;

  /// Running tShop `versionCode`.
  final int? appVersionCode;

  /// Running tShop package name / applicationId.
  final String? appPackageName;

  /// Active release channel (`dev`, `staging`, `release`).
  final String? channel;

  /// Host platform (`android`, `web`, `linux`, etc.).
  final String platform;

  /// Android API level when running on Android.
  final int? androidSdkInt;

  /// Hardware manufacturer (`Build.MANUFACTURER`).
  final String? deviceManufacturer;

  /// Hardware model (`Build.MODEL`).
  final String? deviceModel;

  /// Hardware board (`Build.BOARD`).
  final String? deviceBoard;

  /// Supported ABIs reported by Android.
  final List<String> supportedAbis;

  /// Whether AYN Thor's `PServiceBridge` root daemon was available.
  final bool hasPServiceBridge;

  /// UTC timestamp when the crash happened.
  final DateTime occurredAt;

  /// Returns a copy with selectively replaced fields.
  CrashReport copyWith({
    CrashKind? crashKind,
    String? errorSummary,
    String? errorMessage,
    String? stackTrace,
    String? logcat,
    LogcatSource? logcatSource,
    String? appVersionName,
    int? appVersionCode,
    String? appPackageName,
    String? channel,
    String? platform,
    int? androidSdkInt,
    String? deviceManufacturer,
    String? deviceModel,
    String? deviceBoard,
    List<String>? supportedAbis,
    bool? hasPServiceBridge,
    DateTime? occurredAt,
  }) {
    return CrashReport(
      crashKind: crashKind ?? this.crashKind,
      errorSummary: errorSummary ?? this.errorSummary,
      errorMessage: errorMessage ?? this.errorMessage,
      stackTrace: stackTrace ?? this.stackTrace,
      logcat: logcat ?? this.logcat,
      logcatSource: logcatSource ?? this.logcatSource,
      appVersionName: appVersionName ?? this.appVersionName,
      appVersionCode: appVersionCode ?? this.appVersionCode,
      appPackageName: appPackageName ?? this.appPackageName,
      channel: channel ?? this.channel,
      platform: platform ?? this.platform,
      androidSdkInt: androidSdkInt ?? this.androidSdkInt,
      deviceManufacturer: deviceManufacturer ?? this.deviceManufacturer,
      deviceModel: deviceModel ?? this.deviceModel,
      deviceBoard: deviceBoard ?? this.deviceBoard,
      supportedAbis: supportedAbis ?? this.supportedAbis,
      hasPServiceBridge: hasPServiceBridge ?? this.hasPServiceBridge,
      occurredAt: occurredAt ?? this.occurredAt,
    );
  }

  /// Serializes this crash report for `POST /api/crash-reports`.
  Map<String, Object?> toJson() {
    return <String, Object?>{
      'crashKind': crashKind.wireValue,
      'errorSummary': errorSummary,
      'errorMessage': errorMessage,
      if (stackTrace != null && stackTrace!.trim().isNotEmpty) 'stackTrace': stackTrace,
      if (logcat != null && logcat!.trim().isNotEmpty) 'logcat': logcat,
      'logcatSource': logcatSource.wireValue,
      if (appVersionName != null && appVersionName!.trim().isNotEmpty) 'appVersionName': appVersionName,
      if (appVersionCode != null && appVersionCode! > 0) 'appVersionCode': appVersionCode,
      if (appPackageName != null && appPackageName!.trim().isNotEmpty) 'appPackageName': appPackageName,
      if (channel != null && channel!.trim().isNotEmpty) 'channel': channel,
      'platform': platform,
      if (androidSdkInt != null && androidSdkInt! > 0) 'androidSdkInt': androidSdkInt,
      if (deviceManufacturer != null && deviceManufacturer!.trim().isNotEmpty) 'deviceManufacturer': deviceManufacturer,
      if (deviceModel != null && deviceModel!.trim().isNotEmpty) 'deviceModel': deviceModel,
      if (deviceBoard != null && deviceBoard!.trim().isNotEmpty) 'deviceBoard': deviceBoard,
      if (supportedAbis.isNotEmpty) 'supportedAbis': supportedAbis,
      'hasPServiceBridge': hasPServiceBridge,
      'occurredAt': occurredAt.toUtc().toIso8601String(),
    };
  }

  @override
  bool operator ==(Object other) {
    return identical(this, other) ||
        (other is CrashReport &&
            crashKind == other.crashKind &&
            errorSummary == other.errorSummary &&
            errorMessage == other.errorMessage &&
            stackTrace == other.stackTrace &&
            logcat == other.logcat &&
            logcatSource == other.logcatSource &&
            appVersionName == other.appVersionName &&
            appVersionCode == other.appVersionCode &&
            appPackageName == other.appPackageName &&
            channel == other.channel &&
            platform == other.platform &&
            androidSdkInt == other.androidSdkInt &&
            deviceManufacturer == other.deviceManufacturer &&
            deviceModel == other.deviceModel &&
            deviceBoard == other.deviceBoard &&
            listEquals(supportedAbis, other.supportedAbis) &&
            hasPServiceBridge == other.hasPServiceBridge &&
            occurredAt == other.occurredAt);
  }

  @override
  int get hashCode => Object.hash(
    crashKind,
    errorSummary,
    errorMessage,
    stackTrace,
    logcat,
    logcatSource,
    appVersionName,
    appVersionCode,
    appPackageName,
    channel,
    platform,
    androidSdkInt,
    deviceManufacturer,
    deviceModel,
    deviceBoard,
    Object.hashAll(supportedAbis),
    hasPServiceBridge,
    occurredAt,
  );
}

/// Extracts a concise single-line crash summary from [rawMessage].
String buildCrashSummary(String rawMessage, {int maxChars = _defaultSummaryMaxChars}) {
  for (final line in rawMessage.split('\n')) {
    final trimmed = line.trim();
    if (trimmed.isNotEmpty) {
      return trimmed.length <= maxChars ? trimmed : trimmed.substring(0, maxChars);
    }
  }
  final fallback = rawMessage.trim();
  if (fallback.isEmpty) {
    return 'Unexpected application error';
  }
  return fallback.length <= maxChars ? fallback : fallback.substring(0, maxChars);
}

String? _nonEmptyString(Object? value) {
  if (value is! String) {
    return null;
  }
  final trimmed = value.trim();
  return trimmed.isEmpty ? null : trimmed;
}
