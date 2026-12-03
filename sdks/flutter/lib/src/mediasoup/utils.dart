// Dart port of mediasoup-client 3.26 `utils.ts` / `scalabilityModes.ts`.
// ISC License, Copyright © 2015, Iñaki Baz Castillo <ibc@aliax.net>.
// See LICENSE.mediasoup-client in this directory.

/// JSON-like object used for RTP capabilities / parameters (mirrors the JS objects 1:1).
typedef Json = Map<String, dynamic>;

/// Deep clone of JSON-like data (maps, lists, scalars). `null` values are dropped
/// from maps, mirroring `JSON.parse(JSON.stringify(x))` dropping `undefined`.
T deepClone<T>(T value) => _clone(value) as T;

dynamic _clone(dynamic v) {
  if (v is Map) {
    final out = <String, dynamic>{};
    v.forEach((k, val) {
      if (val != null) out[k.toString()] = _clone(val);
    });
    return out;
  }
  if (v is List) return v.map(_clone).toList();
  return v;
}

/// Removes `null` entries recursively (for comparing with JSON produced by JS).
dynamic stripNulls(dynamic v) => _clone(v);

class ScalabilityMode {
  const ScalabilityMode(this.spatialLayers, this.temporalLayers);
  final int spatialLayers;
  final int temporalLayers;
}

final _scalabilityModeRegex = RegExp(r'^[LS]([1-9]\d{0,1})T([1-9]\d{0,1})');

ScalabilityMode parseScalabilityMode(String? mode) {
  final m = _scalabilityModeRegex.firstMatch(mode ?? '');
  if (m == null) return const ScalabilityMode(1, 1);
  return ScalabilityMode(int.parse(m.group(1)!), int.parse(m.group(2)!));
}

/// JS truthiness for the scalar values we deal with.
bool truthy(dynamic v) {
  if (v == null) return false;
  if (v is bool) return v;
  if (v is num) return v != 0 && !v.isNaN;
  if (v is String) return v.isNotEmpty;
  return true;
}
