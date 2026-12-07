import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:tshop/src/config/tshop_config.dart';
import 'package:tshop/src/crash/crash_report.dart';
import 'package:tshop/src/data/remote/dio_client.dart';
import 'package:tshop/src/logging/app_talker.dart';
import 'package:tshop/src/platform/app_services.dart';

const String _crashReportsPath = '/api/crash-reports';
const Duration _enrichmentAwaitTimeout = Duration(seconds: 4);
const Duration _uploadTimeout = Duration(seconds: 15);

/// Lifecycle phase of the voluntary crash report prompt.
enum CrashPromptPhase {
  /// No crash dialog is visible.
  idle,

  /// Prompting the user: "App crashed, send this to developer?"
  prompt,

  /// User selected Yes; uploading report to the tShop server.
  sending,

  /// Report was sent successfully.
  sent,

  /// Upload failed; user can retry or discard.
  failed,
}

/// State backing the voluntary crash report dialog.
@immutable
final class CrashReportState {
  /// Creates a crash prompt state snapshot.
  const CrashReportState({
    required this.phase,
    this.pendingReport,
    this.isCapturingLogcat = false,
    this.fromNativePending = false,
    this.uploadError,
  });

  /// Default state with no active crash prompt.
  static const idle = CrashReportState(phase: CrashPromptPhase.idle);

  /// Active prompt phase.
  final CrashPromptPhase phase;

  /// Crash report awaiting user decision, or `null` when idle.
  final CrashReport? pendingReport;

  /// Whether native logcat / device metadata capture is still running.
  final bool isCapturingLogcat;

  /// Whether [pendingReport] came from Android's persisted crash file.
  final bool fromNativePending;

  /// Human-readable error message when [phase] is [CrashPromptPhase.failed].
  final String? uploadError;

  /// Whether the crash dialog should be rendered on top of the app.
  bool get isVisible => phase != CrashPromptPhase.idle && pendingReport != null;

  /// Returns a copy with selectively updated fields.
  CrashReportState copyWith({
    CrashPromptPhase? phase,
    CrashReport? pendingReport,
    bool? isCapturingLogcat,
    bool? fromNativePending,
    String? uploadError,
    bool clearUploadError = false,
  }) {
    return CrashReportState(
      phase: phase ?? this.phase,
      pendingReport: pendingReport ?? this.pendingReport,
      isCapturingLogcat: isCapturingLogcat ?? this.isCapturingLogcat,
      fromNativePending: fromNativePending ?? this.fromNativePending,
      uploadError: clearUploadError ? null : (uploadError ?? this.uploadError),
    );
  }
}

/// Callback responsible for sending user-approved crash reports to tShop.
typedef CrashReportSender = Future<void> Function(CrashReport report);

/// Builds the default [CrashReportSender] posting JSON to
/// `<catalogBaseUrl>/api/crash-reports`.
CrashReportSender createDioCrashReportSender({
  required Dio dio,
  required TshopConfig config,
}) {
  return (report) async {
    final uri = config.resolveUrl(_crashReportsPath);
    await dio.postUri<Object?>(
      uri,
      data: report.toJson(),
      options: Options(
        headers: <String, Object?>{
          'Content-Type': 'application/json; charset=utf-8',
          'Accept': 'application/json',
          'User-Agent': config.userAgent,
        },
        sendTimeout: _uploadTimeout,
        receiveTimeout: _uploadTimeout,
      ),
    );
  };
}

/// Manages voluntary crash reporting: captures errors and logcat locally,
/// prompts the user, and uploads ONLY when the user explicitly confirms Yes.
class CrashReportController extends Notifier<CrashReportState> {
  Future<void>? _inFlightEnrichment;
  bool _isHandlingError = false;
  int _captureEpoch = 0;

  @override
  CrashReportState build() => CrashReportState.idle;

  /// Persists the server URL and channel into Android's native crash bridge
  /// so fatal native crashes can prompt in the isolated `:crash` process.
  Future<void> configureNativeBridge() async {
    final config = ref.read(tshopConfigProvider);
    final services = ref.read(appServicesProvider);
    await services.configureCrashReporter(
      serverBaseUrl: config.catalogBaseUrl,
      channel: config.channel.wireValue,
      userAgent: config.userAgent,
    );
  }

  /// Checks for a pending native Android crash recorded before process exit
  /// and opens the voluntary dialog if one exists.
  Future<void> checkPendingNativeCrash() async {
    if (state.isVisible) {
      return;
    }
    final services = ref.read(appServicesProvider);
    final raw = await services.readPendingCrashReport();
    if (raw == null || state.isVisible) {
      return;
    }
    final parsed = CrashReport.fromNativeMap(raw);
    if (parsed == null) {
      await services.clearPendingCrashReport();
      return;
    }
    state = CrashReportState(
      phase: CrashPromptPhase.prompt,
      pendingReport: parsed,
      fromNativePending: true,
    );
  }

  /// Records a Flutter or Dart crash and displays the voluntary confirmation
  /// dialog. Never transmits any network request until [sendPendingCrash] is
  /// called by the user.
  void reportError(
    Object error,
    StackTrace? stackTrace, {
    CrashKind kind = CrashKind.dart,
  }) {
    if (_isHandlingError || state.isVisible) {
      return;
    }
    _isHandlingError = true;
    try {
      final config = ref.read(tshopConfigProvider);
      final talker = ref.read(talkerProvider);
      final message = _formatErrorMessage(error);
      final stackText = stackTrace?.toString().trim();
      talker.error('Captured ${kind.wireValue} crash for voluntary prompt', error, stackTrace);

      final initialReport = CrashReport(
        crashKind: kind,
        errorSummary: buildCrashSummary(message),
        errorMessage: message,
        stackTrace: (stackText != null && stackText.isNotEmpty) ? stackText : null,
        logcatSource: LogcatSource.none,
        channel: config.channel.wireValue,
        platform: _currentPlatformName(),
        occurredAt: DateTime.now().toUtc(),
      );

      final epoch = ++_captureEpoch;
      state = CrashReportState(
        phase: CrashPromptPhase.prompt,
        pendingReport: initialReport,
        isCapturingLogcat: true,
      );

      _inFlightEnrichment = _enrichPendingReport(epoch);
      unawaited(_inFlightEnrichment);
    } finally {
      _isHandlingError = false;
    }
  }

  /// Sends the currently pending crash report to the tShop server.
  ///
  /// Must ONLY be invoked when the user explicitly taps/confirms "Yes".
  Future<void> sendPendingCrash() async {
    if (state.pendingReport == null || state.phase == CrashPromptPhase.sending) {
      return;
    }

    state = state.copyWith(
      phase: CrashPromptPhase.sending,
      clearUploadError: true,
    );

    final pendingCapture = _inFlightEnrichment;
    if (pendingCapture != null) {
      try {
        await pendingCapture.timeout(_enrichmentAwaitTimeout);
      } on Object {
        // Proceed with whatever crash details and logs we already have.
      }
    }

    final report = state.pendingReport;
    if (report == null) {
      state = CrashReportState.idle;
      return;
    }

    try {
      await ref.read(crashReportSenderProvider)(report);
      if (state.fromNativePending) {
        await ref.read(appServicesProvider).clearPendingCrashReport();
      }
      state = state.copyWith(
        phase: CrashPromptPhase.sent,
        isCapturingLogcat: false,
        clearUploadError: true,
      );
    } on Object catch (error, stackTrace) {
      ref
          .read(talkerProvider)
          .warning(
            'Failed to upload voluntary crash report',
            error,
            stackTrace,
          );
      state = state.copyWith(
        phase: CrashPromptPhase.failed,
        isCapturingLogcat: false,
        uploadError: _describeUploadFailure(error),
      );
    }
  }

  /// Dismisses the pending crash report without sending anything to the server.
  Future<void> dismissPendingCrash() async {
    final shouldClearNative = state.fromNativePending;
    _captureEpoch++;
    _inFlightEnrichment = null;
    state = CrashReportState.idle;
    if (shouldClearNative) {
      await ref.read(appServicesProvider).clearPendingCrashReport();
    }
  }

  Future<void> _enrichPendingReport(int epoch) async {
    final services = ref.read(appServicesProvider);
    final logBuffer = ref.read(crashLogBufferProvider);

    DeviceInfo? deviceInfo;
    try {
      deviceInfo = await services.deviceInfo();
    } on Object {
      deviceInfo = null;
    }

    var logcatCapture = LogcatCapture.empty;
    try {
      logcatCapture = await services.captureLogcat();
    } on Object {
      logcatCapture = LogcatCapture.empty;
    }

    var resolvedLogcat = logcatCapture.output.trim();
    var resolvedSource = LogcatSource.parse(logcatCapture.source);
    if (resolvedLogcat.isEmpty) {
      final buffered = logBuffer.dump().trim();
      if (buffered.isNotEmpty) {
        resolvedLogcat = buffered;
        resolvedSource = LogcatSource.talker;
      } else {
        resolvedSource = LogcatSource.none;
      }
    }

    if (epoch != _captureEpoch) {
      return;
    }
    final current = state.pendingReport;
    if (current == null) {
      return;
    }

    final enriched = current.copyWith(
      logcat: resolvedLogcat.isNotEmpty ? resolvedLogcat : null,
      logcatSource: resolvedSource,
      appVersionName: deviceInfo != null && deviceInfo.appVersionName.isNotEmpty ? deviceInfo.appVersionName : null,
      appVersionCode: deviceInfo != null && deviceInfo.appVersionCode > 0 ? deviceInfo.appVersionCode : null,
      appPackageName: deviceInfo != null && deviceInfo.appPackageName.isNotEmpty ? deviceInfo.appPackageName : null,
      androidSdkInt: deviceInfo != null && deviceInfo.sdkInt > 0 ? deviceInfo.sdkInt : null,
      deviceManufacturer: deviceInfo != null && deviceInfo.deviceManufacturer.isNotEmpty ? deviceInfo.deviceManufacturer : null,
      deviceModel: deviceInfo != null && deviceInfo.deviceModel.isNotEmpty ? deviceInfo.deviceModel : null,
      deviceBoard: deviceInfo != null && deviceInfo.deviceBoard.isNotEmpty ? deviceInfo.deviceBoard : null,
      supportedAbis: deviceInfo?.supportedAbis ?? const <String>[],
      hasPServiceBridge: deviceInfo?.hasPServiceBridge ?? false,
    );

    state = state.copyWith(
      pendingReport: enriched,
      isCapturingLogcat: false,
    );
  }
}

/// Provides the [CrashReportSender] transport.
final crashReportSenderProvider = Provider<CrashReportSender>(
  (ref) => createDioCrashReportSender(
    dio: ref.watch(dioProvider),
    config: ref.watch(tshopConfigProvider),
  ),
);

/// Provides the voluntary crash reporting controller and current prompt state.
final crashReportControllerProvider = NotifierProvider<CrashReportController, CrashReportState>(
  CrashReportController.new,
);

String _formatErrorMessage(Object error) {
  final text = error.toString().trim();
  return text.isEmpty ? error.runtimeType.toString() : text;
}

String _currentPlatformName() {
  if (kIsWeb) {
    return 'web';
  }
  return switch (defaultTargetPlatform) {
    TargetPlatform.android => 'android',
    TargetPlatform.linux => 'linux',
    TargetPlatform.macOS => 'macos',
    TargetPlatform.windows => 'windows',
    TargetPlatform.iOS => 'ios',
    TargetPlatform.fuchsia => 'fuchsia',
  };
}

String _describeUploadFailure(Object error) {
  if (error is DioException) {
    final code = error.response?.statusCode;
    if (code != null) {
      return 'Server returned HTTP $code.';
    }
    return error.message ?? 'Could not reach the tShop server.';
  }
  return error.toString();
}
