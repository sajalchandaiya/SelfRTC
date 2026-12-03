import 'dart:io';

/// DEV ONLY (example app): accept the self-signed certificate that `npm run dev:lan` creates, but only
/// for private-network hosts (192.168.x.x, 10.x.x.x, 172.16-31.x.x, localhost). Never ship this.
void allowSelfSignedOnPrivateNetwork() => HttpOverrides.global = _PrivateNetworkCerts();

class _PrivateNetworkCerts extends HttpOverrides {
  static final _private = RegExp(r'^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)');

  @override
  HttpClient createHttpClient(SecurityContext? context) =>
      super.createHttpClient(context)..badCertificateCallback = (cert, host, port) => _private.hasMatch(host);
}
