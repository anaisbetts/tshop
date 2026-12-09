import 'dart:async';

import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:tshop/src/platform/app_services.dart';

/// User-selected override for on-screen face-button glyph labels.
enum PadGlyphOverride {
  /// Follow the live layout detected from the host device.
  auto,

  /// Always print `A`/`B`/`X`/`Y` (A confirms, B cancels).
  direct,

  /// Always print `B`/`A`/`Y`/`X` (B confirms, A cancels).
  swapped,
}

/// Streams live [ControllerLayoutInfo] updates from [AppServices].
class ControllerLayoutInfoNotifier extends Notifier<ControllerLayoutInfo> {
  @override
  ControllerLayoutInfo build() {
    final services = ref.watch(appServicesProvider);
    var disposed = false;
    var receivedStreamEvent = false;

    final subscription = services.controllerLayoutEvents.listen((info) {
      receivedStreamEvent = true;
      if (!disposed && state != info) {
        state = info;
      }
    });

    unawaited(
      services
          .controllerLayout()
          .then((info) {
            if (!disposed && !receivedStreamEvent && state != info) {
              state = info;
            }
          })
          .catchError((Object _) {
            // Fall back to defaultDirect if the host query fails.
          }),
    );

    ref.onDispose(() {
      disposed = true;
      unawaited(subscription.cancel());
    });

    return ControllerLayoutInfo.defaultDirect;
  }
}

/// Manages the optional user override for on-screen face-button glyphs.
class PadGlyphOverrideNotifier extends Notifier<PadGlyphOverride> {
  @override
  PadGlyphOverride build() => PadGlyphOverride.auto;

  /// Sets an explicit glyph [override].
  void setOverride(PadGlyphOverride override) {
    if (state == override) {
      return;
    }
    state = override;
  }

  /// Cycles through `auto` → `direct` → `swapped` → `auto`.
  void cycle() {
    state = switch (state) {
      PadGlyphOverride.auto => PadGlyphOverride.direct,
      PadGlyphOverride.direct => PadGlyphOverride.swapped,
      PadGlyphOverride.swapped => PadGlyphOverride.auto,
    };
  }
}

/// Live platform-detected controller layout snapshot.
final controllerLayoutInfoProvider = NotifierProvider<ControllerLayoutInfoNotifier, ControllerLayoutInfo>(
  ControllerLayoutInfoNotifier.new,
);

/// Optional manual override for face-button glyph labels (defaults to
/// [PadGlyphOverride.auto]).
final padGlyphOverrideProvider = NotifierProvider<PadGlyphOverrideNotifier, PadGlyphOverride>(
  PadGlyphOverrideNotifier.new,
);

/// Effective [PadFaceGlyphMode] applied to `PadLayoutScope`.
final padFaceGlyphModeProvider = Provider<PadFaceGlyphMode>((ref) {
  final override = ref.watch(padGlyphOverrideProvider);
  return switch (override) {
    PadGlyphOverride.auto => ref.watch(controllerLayoutInfoProvider).glyphMode,
    PadGlyphOverride.direct => PadFaceGlyphMode.direct,
    PadGlyphOverride.swapped => PadFaceGlyphMode.swapped,
  };
});

/// Whether the host requires an attached game controller and none is connected.
final controllerRequiredMissingProvider = Provider<bool>((ref) {
  return ref.watch(controllerLayoutInfoProvider).isControllerMissing;
});

/// Human-readable description of a [ControllerLayoutInfo] for Settings.
String describeControllerLayout(ControllerLayoutInfo info) {
  final sourceLabel = switch (info.source) {
    'moorechip-xbox' => 'AYN Xbox Style',
    'moorechip-nintendo' => 'AYN Nintendo Style',
    'external-nintendo' => 'External Nintendo',
    'external-standard' => 'External Controller',
    'demo' => 'Demo',
    _ => 'Default',
  };
  final confirmLetter = switch (info.glyphMode) {
    PadFaceGlyphMode.direct => 'A confirms',
    PadFaceGlyphMode.swapped => 'B confirms',
  };
  return '$sourceLabel ($confirmLetter)';
}

/// Human-readable label for a [PadGlyphOverride] option in Settings.
String describePadGlyphOverride(PadGlyphOverride override) {
  return switch (override) {
    PadGlyphOverride.auto => 'Auto',
    PadGlyphOverride.direct => 'A/B/X/Y (A confirms)',
    PadGlyphOverride.swapped => 'B/A/Y/X (B confirms)',
  };
}
