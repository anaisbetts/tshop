/// Shared explanation shown whenever an app is already installed from another
/// source (such as the Play Store) and cannot be replaced in place by tShop.
const String otherSourceFailureMessage =
    'Already installed from another source (like the Play Store). '
    'Uninstall the existing app first, then install from tShop.';

/// Canonical reason why an app installation failed.
///
/// Each [wireValue] matches `INSTALL_FAILURE_REASONS` in `@tshop/shared` and
/// `InstallFailureClassifier.kt` on Android.
enum InstallFailureReason {
  /// App is already installed with a different signing certificate (e.g. Play Store).
  otherSource(
    wireValue: 'other_source',
    chipLabel: 'Other source',
    defaultUserMessage: otherSourceFailureMessage,
  ),

  /// Conflicts with another installed app (provider or permission collision).
  conflict(
    wireValue: 'conflict',
    chipLabel: 'App conflict',
    defaultUserMessage: 'Conflicts with another app already installed on this device.',
  ),

  /// A newer version of this app is already installed.
  versionDowngrade(
    wireValue: 'version_downgrade',
    chipLabel: 'Newer version',
    defaultUserMessage: 'A newer version is already installed. Uninstall it first if you want to install this version.',
  ),

  /// The user dismissed or declined Android's installation prompt.
  userCancelled(
    wireValue: 'user_cancelled',
    chipLabel: 'Cancelled',
    defaultUserMessage: 'Install was cancelled.',
  ),

  /// Android's "Install unknown apps" permission has not been granted to tShop.
  permissionRequired(
    wireValue: 'permission_required',
    chipLabel: 'Permission needed',
    defaultUserMessage: 'Allow "Install unknown apps" for tShop in Android Settings to continue.',
  ),

  /// No compatible APK variant or Android rejected the APK for ABI/SDK reasons.
  incompatible(
    wireValue: 'incompatible',
    chipLabel: 'Incompatible',
    defaultUserMessage: "This app isn't compatible with this device or Android version.",
  ),

  /// Insufficient free storage space on the device.
  storage(
    wireValue: 'storage',
    chipLabel: 'Not enough space',
    defaultUserMessage: 'Not enough storage space to install this app. Free up space and retry.',
  ),

  /// Android rejected the APK as malformed, corrupted, or unparseable.
  invalidApk(
    wireValue: 'invalid_apk',
    chipLabel: 'Invalid APK',
    defaultUserMessage: "Android couldn't install this APK because the package is invalid or corrupted.",
  ),

  /// Android or Play Protect blocked installation.
  blocked(
    wireValue: 'blocked',
    chipLabel: 'Install blocked',
    defaultUserMessage: 'Install was blocked by Android or Play Protect.',
  ),

  /// Android's package installer timed out.
  timeout(
    wireValue: 'timeout',
    chipLabel: 'Timed out',
    defaultUserMessage: 'Install timed out waiting for Android. Tap Retry to try again.',
  ),

  /// Downloaded APK failed SHA-256 or byte-length verification.
  verificationFailed(
    wireValue: 'verification_failed',
    chipLabel: 'Verification failed',
    defaultUserMessage: 'Downloaded APK failed SHA-256 verification. Tap Retry to try again.',
  ),

  /// Network or HTTP failure while downloading the APK.
  downloadFailed(
    wireValue: 'download_failed',
    chipLabel: 'Download failed',
    defaultUserMessage: 'Download failed. Check your connection and tap Retry.',
  ),

  /// Generic platform installer failure.
  installerError(
    wireValue: 'installer_error',
    chipLabel: 'Install failed',
    defaultUserMessage: "Android couldn't complete the install. Tap Retry to try again.",
  ),

  /// Unclassified failure.
  unknown(
    wireValue: 'unknown',
    chipLabel: 'Install failed',
    defaultUserMessage: 'Installation failed. Tap Retry to try again.',
  );

  const InstallFailureReason({
    required this.wireValue,
    required this.chipLabel,
    required this.defaultUserMessage,
  });

  /// Canonical wire identifier sent to `/analytics/install-failure`.
  final String wireValue;

  /// Concise chip label for Library and Browse status badges.
  final String chipLabel;

  /// Clear plain-English explanation shown when no more specific detail exists.
  final String defaultUserMessage;

  /// Parses a canonical [wireValue], returning `null` if empty or unrecognized.
  static InstallFailureReason? tryParse(String? raw) {
    final normalized = raw?.trim().toLowerCase() ?? '';
    if (normalized.isEmpty) {
      return null;
    }
    for (final value in InstallFailureReason.values) {
      if (value.wireValue == normalized) {
        return value;
      }
    }
    return null;
  }

  /// Infers an [InstallFailureReason] from an Android error message when the
  /// native layer did not supply an explicit wire code.
  static InstallFailureReason inferFromMessage(
    String? message, {
    bool aborted = false,
    bool installedOnDevice = false,
  }) {
    if (aborted) {
      return InstallFailureReason.userCancelled;
    }
    final upper = message?.trim().toUpperCase() ?? '';
    if (upper.isEmpty) {
      return InstallFailureReason.installerError;
    }
    if (upper.contains('INSTALL_FAILED_UPDATE_INCOMPATIBLE') ||
        upper.contains('INSTALL_FAILED_SHARED_USER_INCOMPATIBLE') ||
        upper.contains('INSTALL_PARSE_FAILED_INCONSISTENT_CERTIFICATES') ||
        upper.contains('SIGNATURES DO NOT MATCH') ||
        upper.contains('INCONSISTENT CERTIFICATES') ||
        upper.contains('ANOTHER SOURCE') ||
        upper.contains('PLAY STORE')) {
      return InstallFailureReason.otherSource;
    }
    if (upper.contains('INSTALL_FAILED_VERSION_DOWNGRADE') || upper.contains('NEWER VERSION')) {
      return InstallFailureReason.versionDowngrade;
    }
    if (upper.contains('INSTALL_FAILED_CONFLICTING_PROVIDER') ||
        upper.contains('INSTALL_FAILED_DUPLICATE_PERMISSION') ||
        upper.contains('INSTALL_FAILED_DUPLICATE_PACKAGE')) {
      return InstallFailureReason.conflict;
    }
    if (upper.contains('CONFLICT')) {
      return installedOnDevice ? InstallFailureReason.otherSource : InstallFailureReason.conflict;
    }
    if (upper.contains('INSUFFICIENT_STORAGE') || upper.contains('STORAGE')) {
      return InstallFailureReason.storage;
    }
    if (upper.contains('NO_MATCHING_ABIS') ||
        upper.contains('ABI_INCOMPATIBLE') ||
        upper.contains('OLDER_SDK') ||
        upper.contains('DEPRECATED_SDK') ||
        upper.contains('INCOMPATIBLE')) {
      return InstallFailureReason.incompatible;
    }
    if (upper.contains('INVALID_APK') || upper.contains('INSTALL_PARSE_FAILED') || upper.contains('CORRUPT')) {
      return InstallFailureReason.invalidApk;
    }
    if (upper.contains('BLOCKED') || upper.contains('USER_RESTRICTED') || upper.contains('VERIFICATION_FAILURE')) {
      return InstallFailureReason.blocked;
    }
    if (upper.contains('TIMEOUT') || upper.contains('TIMED OUT')) {
      return InstallFailureReason.timeout;
    }
    if (upper.contains('ABORTED') || upper.contains('CANCEL')) {
      return InstallFailureReason.userCancelled;
    }
    return InstallFailureReason.installerError;
  }
}

/// Returns `true` when [raw] looks like an untranslated Android error code
/// (`INSTALL_FAILED_*` or `INSTALL_PARSE_FAILED_*`) that should be replaced
/// with [InstallFailureReason.defaultUserMessage].
bool looksLikeRawAndroidInstallError(String raw) {
  final upper = raw.toUpperCase();
  return upper.contains('INSTALL_FAILED_') || upper.contains('INSTALL_PARSE_FAILED_');
}
