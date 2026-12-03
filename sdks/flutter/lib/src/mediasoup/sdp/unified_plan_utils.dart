// Dart port of mediasoup-client 3.26 `handlers/sdp/unifiedPlanUtils.ts`.
// ISC License, Copyright © 2015, Iñaki Baz Castillo <ibc@aliax.net>.
// See ../LICENSE.mediasoup-client.

import '../utils.dart';
import 'common_utils.dart';

List<Json> getRtpEncodings({required Map<String, dynamic> offerMediaObject, required List<dynamic> codecs}) {
  final ssrcs = <int>{};
  for (final line in sdpList(offerMediaObject['ssrcs'])) {
    final ssrc = line['id'];
    if (ssrc is int && ssrc != 0) ssrcs.add(ssrc);
  }
  if (ssrcs.isEmpty) throw StateError('no a=ssrc lines found');

  final ssrcToRtxSsrc = <int, int?>{};
  for (final line in sdpList(offerMediaObject['ssrcGroups'])) {
    if (line['semantics'] != 'FID') continue;
    final parts = line['ssrcs'].toString().split(RegExp(r'\s+'));
    final ssrc = int.parse(parts[0]);
    final rtxSsrc = int.parse(parts[1]);
    if (ssrcs.contains(ssrc)) {
      ssrcs.remove(ssrc);
      ssrcs.remove(rtxSsrc);
      ssrcToRtxSsrc[ssrc] = rtxSsrc;
    }
  }
  for (final ssrc in ssrcs) {
    ssrcToRtxSsrc[ssrc] = null;
  }
  final encodings = <Json>[];
  ssrcToRtxSsrc.forEach((ssrc, rtxSsrc) {
    final encoding = <String, dynamic>{'ssrc': ssrc};
    if (rtxSsrc != null && codecs.length > 1) encoding['rtx'] = {'ssrc': rtxSsrc};
    encodings.add(encoding);
  });
  return encodings;
}
