import 'package:flutter/foundation.dart';
import 'package:tshop/src/settings/settings_store_stub.dart'
    if (dart.library.io) 'package:tshop/src/settings/settings_store_io.dart'
    as settings_impl;

/// Persisted user preferences for the tShop client.
@immutable
class UserSettings {
  /// Creates a [UserSettings] snapshot.
  const UserSettings({
    this.privacyMode = false,
  });

  /// Parses [UserSettings] from decoded JSON, falling back to safe defaults for
  /// missing or malformed fields.
  factory UserSettings.fromJson(Map<String, dynamic> json) {
    final rawPrivacy = json['privacyMode'];
    return UserSettings(
      privacyMode: rawPrivacy is bool && rawPrivacy,
    );
  }

  /// Whether Privacy Mode is enabled (`false` by default).
  ///
  /// When enabled, APK downloads fetch directly from each variant's upstream
  /// URL instead of tShop's download host and never fall back to tShop on
  /// failure.
  final bool privacyMode;

  /// Returns a copy with updated fields.
  UserSettings copyWith({
    bool? privacyMode,
  }) {
    return UserSettings(
      privacyMode: privacyMode ?? this.privacyMode,
    );
  }

  /// Serializes this settings snapshot to JSON.
  Map<String, Object> toJson() {
    return <String, Object>{
      'privacyMode': privacyMode,
    };
  }

  @override
  bool operator ==(Object other) {
    return identical(this, other) || other is UserSettings && other.privacyMode == privacyMode;
  }

  @override
  int get hashCode => privacyMode.hashCode;

  @override
  String toString() => 'UserSettings(privacyMode: $privacyMode)';
}

/// Persistence abstraction for [UserSettings].
abstract interface class SettingsStore {
  /// Reads the persisted [UserSettings], returning defaults if none exist.
  Future<UserSettings> read();

  /// Persists [settings], replacing any previously stored copy.
  Future<void> write(UserSettings settings);
}

/// Ephemeral in-memory [SettingsStore] used on web and in tests.
class InMemorySettingsStore implements SettingsStore {
  /// Creates an [InMemorySettingsStore] initialized with [initial].
  InMemorySettingsStore({UserSettings initial = const UserSettings()}) : _settings = initial;

  UserSettings _settings;

  /// Latest persisted snapshot held in memory.
  UserSettings get current => _settings;

  @override
  Future<UserSettings> read() async => _settings;

  @override
  Future<void> write(UserSettings settings) async {
    _settings = settings;
  }
}

/// Creates the platform-appropriate [SettingsStore].
///
/// Uses local app-support storage on native platforms and an in-memory store on
/// web.
SettingsStore createDefaultSettingsStore() => settings_impl.createPlatformSettingsStore();
