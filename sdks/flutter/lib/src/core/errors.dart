/// Error returned by the OpenRTC server or raised by the SDK.
class OpenRTCException implements Exception {
  OpenRTCException(this.code, this.message);

  /// Protocol error code (`bad_request`, `forbidden`, `call_not_found`, …) or SDK code
  /// (`connection_failed`, `connection_closed`, `timeout`, `not_initialized`, `permission_denied`).
  final String code;
  final String message;

  @override
  String toString() => 'OpenRTCException($code): $message';
}
