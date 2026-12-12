import 'package:material_ui/material_ui.dart';
import 'package:tshop/src/install/app_install_state.dart';
import 'package:tshop/src/theme/tshop_tokens.dart';

/// Colour role of a [TshopChip].
enum TshopChipTone {
  /// Neutral: category, size.
  plain,

  /// Green: Installed, ready to confirm.
  good,

  /// Orange: Update, downloading.
  accent,

  /// Red: failed, missing hardware.
  bad,
}

/// Small pill that states a fact about the focused app.
class TshopChip extends StatelessWidget {
  /// Creates a chip.
  const TshopChip(this.label, {super.key, this.tone = TshopChipTone.plain});

  /// Chip text.
  final String label;

  /// Colour role.
  final TshopChipTone tone;

  @override
  Widget build(BuildContext context) {
    final tokens = context.tshop;
    final (fill, ink) = switch (tone) {
      TshopChipTone.plain => (tokens.chip, tokens.ink2),
      TshopChipTone.good => (
        TshopBrand.good.withValues(alpha: 0.14),
        tokens.goodInk,
      ),
      TshopChipTone.accent => (
        TshopBrand.accent.withValues(alpha: 0.16),
        tokens.accentInk,
      ),
      TshopChipTone.bad => (
        TshopBrand.bad.withValues(alpha: 0.14),
        tokens.badInk,
      ),
    };
    return Container(
      height: 22,
      padding: const EdgeInsets.symmetric(horizontal: 10),
      decoration: BoxDecoration(
        color: fill,
        borderRadius: BorderRadius.circular(TshopMetrics.pillRadius),
      ),
      child: Center(
        widthFactor: 1,
        child: Text(
          label,
          maxLines: 1,
          style: Theme.of(context).textTheme.labelSmall?.copyWith(color: ink),
        ),
      ),
    );
  }
}

/// The focused app's unmet-hardware warning, download size, or install status.
TshopChip? appStatusChip(
  ResolvedAppState state, {
  List<String> unmetCapabilityLabels = const [],
}) {
  final unmet = unmetCapabilityLabels.isNotEmpty ? unmetCapabilityLabels : state.unmetCapabilities;
  if (unmet.isNotEmpty) {
    return TshopChip('Needs ${unmet.join(', ')}', tone: TshopChipTone.bad);
  }
  switch (state.status) {
    case AppCatalogStatus.available:
      final variant = state.selectedVariant ?? state.entry.release?.variants.firstOrNull;
      return variant == null ? null : TshopChip(formatByteSize(variant.sizeBytes));
    case AppCatalogStatus.installed:
      return const TshopChip('Installed', tone: TshopChipTone.good);
    case AppCatalogStatus.updateAvailable:
      final version = state.entry.release?.versionName;
      return TshopChip(version == null || version.isEmpty ? 'Update available' : 'Update to $version', tone: TshopChipTone.accent);
    case AppCatalogStatus.landing:
      return const TshopChip('From the publisher');
    case AppCatalogStatus.otherSource:
      return const TshopChip('Other source');
    case AppCatalogStatus.queued:
      return const TshopChip('Queued', tone: TshopChipTone.accent);
    case AppCatalogStatus.downloading:
      final percent = ((state.activeTask?.progress ?? 0).clamp(0, 1) * 100).round();
      return TshopChip('Downloading $percent%', tone: TshopChipTone.accent);
    case AppCatalogStatus.verifying:
      return const TshopChip('Verifying…', tone: TshopChipTone.accent);
    case AppCatalogStatus.installing:
      return const TshopChip('Installing…', tone: TshopChipTone.accent);
    case AppCatalogStatus.awaitingConfirm:
      return const TshopChip('Confirm with Android', tone: TshopChipTone.good);
    case AppCatalogStatus.failed:
      return TshopChip(state.activeTask?.failureChipLabel ?? 'Install failed', tone: TshopChipTone.bad);
  }
}

/// Orange count bubble, e.g. on the Library tab.
class TshopCountBadge extends StatelessWidget {
  /// Creates a badge showing [count].
  const TshopCountBadge(this.count, {super.key});

  /// Number to show.
  final int count;

  @override
  Widget build(BuildContext context) {
    return Container(
      height: 16,
      constraints: const BoxConstraints(minWidth: 16),
      padding: const EdgeInsets.symmetric(horizontal: 4),
      decoration: BoxDecoration(
        color: TshopBrand.accent,
        borderRadius: BorderRadius.circular(TshopMetrics.pillRadius),
      ),
      child: Center(
        widthFactor: 1,
        child: Text(
          '$count',
          style: const TextStyle(
            color: TshopBrand.accentInk,
            fontSize: 10,
            fontWeight: FontWeight.w800,
            height: 1,
          ),
        ),
      ),
    );
  }
}
