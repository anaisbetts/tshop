import 'dart:async';

import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:tshop/src/logging/app_talker.dart';
import 'package:tshop/src/settings/settings_store.dart';

/// Platform-appropriate [SettingsStore] (overridable in tests).
final settingsStoreProvider = Provider<SettingsStore>(
  (ref) => createDefaultSettingsStore(),
);

/// Optional pre-loaded [UserSettings] injected during app startup so
/// synchronous providers reflect persisted preferences on the first frame.
final initialUserSettingsProvider = Provider<UserSettings?>((ref) => null);

/// Manages the Privacy Mode setting controlling whether APK downloads fetch
/// directly from upstream URLs instead of tShop's counted download host.
class PrivacyModeNotifier extends Notifier<bool> {
  Future<void>? _hydrationFuture;
  Future<void> _persistChain = Future<void>.value();
  bool _userUpdated = false;

  @override
  bool build() {
    _userUpdated = false;
    _persistChain = Future<void>.value();

    final initial = ref.watch(initialUserSettingsProvider);
    if (initial != null) {
      _hydrationFuture = null;
      return initial.privacyMode;
    }

    final store = ref.watch(settingsStoreProvider);
    _hydrationFuture = _hydrate(store);
    return false;
  }

  /// Waits for any in-flight startup hydration and returns the effective
  /// Privacy Mode setting.
  Future<bool> readEffective() async {
    final pending = _hydrationFuture;
    if (pending != null) {
      await pending;
    }
    return state;
  }

  /// Waits for any queued persistence writes to finish.
  Future<void> flushPersistence() => _persistChain;

  /// Updates whether Privacy Mode is enabled and persists the change.
  void setEnabled({required bool enabled}) {
    _userUpdated = true;
    if (state == enabled) {
      return;
    }
    state = enabled;
    _enqueuePersist(enabled);
  }

  /// Toggles Privacy Mode and persists the updated value.
  void toggle() => setEnabled(enabled: !state);

  Future<void> _hydrate(SettingsStore store) async {
    try {
      final persisted = await store.read();
      if (!ref.mounted || _userUpdated) {
        return;
      }
      if (state != persisted.privacyMode) {
        state = persisted.privacyMode;
      }
    } on Object catch (error, stackTrace) {
      if (ref.mounted) {
        ref.read(talkerProvider).warning('Failed to read persisted Privacy Mode setting', error, stackTrace);
      }
    }
  }

  void _enqueuePersist(bool enabled) {
    final store = ref.read(settingsStoreProvider);
    _persistChain = _persistChain.then((_) async {
      try {
        final existing = await store.read();
        await store.write(existing.copyWith(privacyMode: enabled));
      } on Object catch (error, stackTrace) {
        if (ref.mounted) {
          ref.read(talkerProvider).warning('Failed to persist Privacy Mode setting', error, stackTrace);
        }
      }
    });
    unawaited(_persistChain);
  }
}

/// Whether Privacy Mode is enabled (`false` by default).
final privacyModeProvider = NotifierProvider<PrivacyModeNotifier, bool>(
  PrivacyModeNotifier.new,
);
