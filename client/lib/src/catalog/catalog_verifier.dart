import 'dart:convert';

import 'package:crypto/crypto.dart';
import 'package:cryptography/cryptography.dart';
import 'package:flutter/foundation.dart';
import 'package:tshop/src/catalog/catalog_models.dart';
import 'package:tshop/src/config/tshop_config.dart';

/// Supported pointer schema version.
const int supportedPointerSchemaVersion = 1;

/// Development Ed25519 key identifier trusted in Dev builds.
const String devSigningKeyId = 'tshop-dev-1';

/// Base64 raw 32-byte Ed25519 public key for [devSigningKeyId].
const String devSigningPublicKeyBase64 = 'PG5qENnTcJnK4l2/yE8TMIH2W6ElxZ/b8OdNDdd3EF8=';

/// Staging Ed25519 key identifier burned into Staging builds.
const String stagingSigningKeyId = 'tshop-2026-11-30';

/// Base64 raw 32-byte Ed25519 public key for [stagingSigningKeyId].
const String stagingSigningPublicKeyBase64 = 'iG11H92PIst5XqlMPa6zhWwmS6esMtZ8yKKGE59FBOo=';

/// Production Ed25519 key identifier burned into Release builds.
const String releaseSigningKeyId = 'tshop-prod-2026-12';

/// Base64 raw 32-byte Ed25519 public key for [releaseSigningKeyId].
const String releaseSigningPublicKeyBase64 = 'zwoBRwDFgoGkECk3Fzt1+8OYX2EwYcHy3YUSag0EPhY=';

const int _ed25519PublicKeyLength = 32;
const int _ed25519SignatureLength = 64;

/// Failure reasons raised by [CatalogVerifier].
enum CatalogVerificationFailure {
  /// Pointer `schemaVersion` is unsupported by this client.
  unsupportedSchemaVersion,

  /// Pointer `keyId` is not present in the trusted public key map.
  unknownKeyId,

  /// Trusted public key could not be decoded as a 32-byte Ed25519 key.
  invalidKeyEncoding,

  /// Pointer signature could not be decoded as a 64-byte Ed25519 signature.
  invalidSignatureEncoding,

  /// Ed25519 signature did not verify against canonical pointer bytes.
  invalidSignature,

  /// Pointer `generatedAt` is older than the previously verified catalog.
  downgradeDetected,

  /// Catalog payload SHA-256 digest does not match `catalogSha256`.
  checksumMismatch,

  /// Catalog payload length does not match expected byte size.
  sizeMismatch,
}

/// Exception thrown when pointer or catalog verification fails.
class CatalogVerificationException implements Exception {
  /// Creates a [CatalogVerificationException] with [failure] and [message].
  const CatalogVerificationException(this.failure, this.message);

  /// Categorized verification failure reason.
  final CatalogVerificationFailure failure;

  /// Human-readable diagnostic message.
  final String message;

  @override
  String toString() => 'CatalogVerificationException(${failure.name}): $message';
}

/// Verifies signed `pointer.json` documents and catalog payload digests.
class CatalogVerifier {
  /// Creates a [CatalogVerifier] with [trustedKeys] (`keyId` -> base64 raw
  /// 32-byte Ed25519 public key).
  ///
  /// Defaults to [defaultTrustedCatalogKeys].
  CatalogVerifier({Map<String, String>? trustedKeys})
    : trustedKeys = Map<String, String>.unmodifiable(
        trustedKeys ?? defaultTrustedCatalogKeys(),
      );

  /// Trusted signing keys keyed by `keyId`.
  final Map<String, String> trustedKeys;

  static final Ed25519 _ed25519 = Ed25519();

  /// Produces the canonical UTF-8 JSON bytes signed by `pointer.json`.
  ///
  /// Keys are sorted lexicographically excluding `signature`, using
  /// [CatalogPointer.generatedAtRaw] verbatim.
  static Uint8List canonicalPointerBytes(CatalogPointer pointer) {
    final canonicalMap = <String, Object>{
      'catalogSha256': pointer.catalogSha256,
      'catalogSize': pointer.catalogSize,
      'catalogUrl': pointer.catalogUrl,
      'generatedAt': pointer.generatedAtRaw,
      'keyId': pointer.keyId,
      'minClientVersionCode': pointer.minClientVersionCode,
      'schemaVersion': pointer.schemaVersion,
      'statsUrl': pointer.statsUrl,
    };
    return Uint8List.fromList(utf8.encode(jsonEncode(canonicalMap)));
  }

  /// Verifies [pointer]'s schema version, signing key, Ed25519 signature, and
  /// anti-downgrade timestamp against [previousGeneratedAt].
  Future<void> verifyPointer(
    CatalogPointer pointer, {
    DateTime? previousGeneratedAt,
  }) async {
    if (pointer.schemaVersion != supportedPointerSchemaVersion) {
      throw CatalogVerificationException(
        CatalogVerificationFailure.unsupportedSchemaVersion,
        'Unsupported pointer schemaVersion: ${pointer.schemaVersion}.',
      );
    }

    final encodedPublicKey = trustedKeys[pointer.keyId];
    if (encodedPublicKey == null) {
      throw CatalogVerificationException(
        CatalogVerificationFailure.unknownKeyId,
        'Untrusted signing keyId: ${pointer.keyId}.',
      );
    }

    final publicKeyBytes = _decodeBase64Fixed(
      encodedPublicKey,
      expectedLength: _ed25519PublicKeyLength,
      failure: CatalogVerificationFailure.invalidKeyEncoding,
      label: 'public key for ${pointer.keyId}',
    );
    final signatureBytes = _decodeBase64Fixed(
      pointer.signature,
      expectedLength: _ed25519SignatureLength,
      failure: CatalogVerificationFailure.invalidSignatureEncoding,
      label: 'pointer signature',
    );

    final publicKey = SimplePublicKey(
      publicKeyBytes,
      type: KeyPairType.ed25519,
    );
    final signature = Signature(signatureBytes, publicKey: publicKey);
    final isValid = await _ed25519.verify(
      canonicalPointerBytes(pointer),
      signature: signature,
    );
    if (!isValid) {
      throw const CatalogVerificationException(
        CatalogVerificationFailure.invalidSignature,
        'Ed25519 signature verification failed for pointer.json.',
      );
    }

    if (previousGeneratedAt != null && pointer.generatedAt.isBefore(previousGeneratedAt)) {
      throw CatalogVerificationException(
        CatalogVerificationFailure.downgradeDetected,
        'Pointer generatedAt (${pointer.generatedAtRaw}) is older than '
        'last verified catalog '
        '(${previousGeneratedAt.toUtc().toIso8601String()}).',
      );
    }
  }

  /// Verifies that raw catalog [bytes] match [expectedSha256] (case-insensitive
  /// hex) and optional [expectedSize].
  void verifyCatalogBytes(
    Uint8List bytes,
    String expectedSha256, {
    int? expectedSize,
  }) {
    if (expectedSize != null && bytes.length != expectedSize) {
      throw CatalogVerificationException(
        CatalogVerificationFailure.sizeMismatch,
        'Catalog size mismatch: expected $expectedSize bytes, '
        'got ${bytes.length}.',
      );
    }
    final actualSha256 = sha256.convert(bytes).toString().toLowerCase();
    final normalizedExpected = expectedSha256.toLowerCase();
    if (actualSha256 != normalizedExpected) {
      throw CatalogVerificationException(
        CatalogVerificationFailure.checksumMismatch,
        'Catalog SHA-256 mismatch: expected $normalizedExpected, '
        'got $actualSha256.',
      );
    }
  }
}

/// Returns the default trusted Ed25519 signing keys for the active [channel].
///
/// Channels are strictly isolated:
/// - [TshopChannel.dev] trusts [devSigningKeyId] only.
/// - [TshopChannel.staging] trusts [stagingSigningKeyId] only.
/// - [TshopChannel.release] trusts [releaseSigningKeyId] only.
///
/// Any [extraKeys] injected at build time are merged on top of the channel map.
Map<String, String> defaultTrustedCatalogKeys({
  TshopChannel? channel,
  bool? isReleaseMode,
  Map<String, String> extraKeys = const <String, String>{},
}) {
  final effectiveChannel = channel ?? ((isReleaseMode ?? kReleaseMode) ? TshopChannel.release : TshopChannel.dev);
  final builtIn = switch (effectiveChannel) {
    TshopChannel.dev => const <String, String>{
      devSigningKeyId: devSigningPublicKeyBase64,
    },
    TshopChannel.staging => const <String, String>{
      stagingSigningKeyId: stagingSigningPublicKeyBase64,
    },
    TshopChannel.release => const <String, String>{
      releaseSigningKeyId: releaseSigningPublicKeyBase64,
    },
  };
  return Map<String, String>.unmodifiable(<String, String>{
    ...builtIn,
    ...extraKeys,
  });
}

Uint8List _decodeBase64Fixed(
  String encoded, {
  required int expectedLength,
  required CatalogVerificationFailure failure,
  required String label,
}) {
  try {
    final decoded = base64Decode(encoded);
    if (decoded.length != expectedLength) {
      throw CatalogVerificationException(
        failure,
        'Invalid $label length: expected $expectedLength bytes, '
        'got ${decoded.length}.',
      );
    }
    return decoded;
  } on FormatException catch (error) {
    throw CatalogVerificationException(
      failure,
      'Invalid base64 encoding for $label: ${error.message}',
    );
  }
}
