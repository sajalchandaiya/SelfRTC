import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:selfrtc_flutter/selfrtc_flutter.dart';
// ignore: implementation_imports
import 'package:selfrtc_flutter/src/calls/call.dart' show CallActions;

class _Actions implements CallActions {
  final added = <List<String>>[];
  @override
  Future<void> accept(Call call, {bool? video}) async {}
  @override
  Future<void> reject(Call call) async {}
  @override
  Future<void> cancel(Call call) async {}
  @override
  Future<void> hangup(Call call) async {}
  @override
  Future<void> add(Call call, List<String> identities) async => added.add(identities);
}

CallInfo _info(List<(String, String)> callees) => CallInfo.fromJson({
      'callId': 'c1',
      'caller': {'identity': 'ann', 'displayName': 'Ann'},
      'callees': [for (final c in callees) {'identity': c.$1, 'displayName': c.$1.toUpperCase(), 'state': c.$2}],
      'video': true,
      'state': 'active',
      'room': 'call-c1',
      'createdAt': 0,
      'ringUntil': 0,
    });

void main() {
  test('1:1 call is not a group; incoming shows the caller', () {
    final call = Call.internal(info: _info([('ben', 'ringing')]), direction: CallDirection.incoming, status: CallStatus.ringing, actions: _Actions())
      ..myIdentity = 'ben';
    expect(call.isGroup, isFalse);
    expect(call.remoteDisplayName, 'Ann');
    expect(call.ringingCallees, isEmpty); // I'm the one ringing
  });

  test('group call: names exclude me and people who declined; ringing callees listed', () {
    final call = Call.internal(
      info: _info([('ben', 'accepted'), ('cat', 'rejected'), ('dan', 'ringing'), ('eve', 'pending')]),
      direction: CallDirection.incoming,
      status: CallStatus.active,
      actions: _Actions(),
    )..myIdentity = 'ben';
    expect(call.isGroup, isTrue);
    expect(call.otherNames(), ['Ann', 'DAN', 'EVE']);
    expect(call.remoteDisplayName, 'Ann, DAN and EVE');
    expect(call.ringingCallees.map((c) => c.identity), ['dan', 'eve']);
  });

  test('addParticipants goes through the call actions', () async {
    final actions = _Actions();
    final call = Call.internal(info: _info([('ben', 'accepted')]), direction: CallDirection.outgoing, status: CallStatus.active, actions: actions)
      ..myIdentity = 'ann';
    await call.addParticipants(['cat', 'dan']);
    expect(actions.added, [
      ['cat', 'dan']
    ]);
  });

  testWidgets('AddPeopleSheet works without MaterialApp and splits IDs', (tester) async {
    List<String>? submitted;
    await tester.pumpWidget(Directionality(
      textDirection: TextDirection.ltr,
      child: MediaQuery(
        data: const MediaQueryData(size: Size(400, 800)),
        child: Material(
          child: AddPeopleSheet(onSubmit: (ids) async => submitted = ids, onCancel: () {}),
        ),
      ),
    ));
    await tester.tap(find.byKey(const Key('selfrtc-add-submit')));
    await tester.pump();
    expect(find.text('Enter at least one user ID.'), findsOneWidget);
    await tester.enterText(find.byKey(const Key('selfrtc-add-input')), 'carol, dave  eve');
    await tester.tap(find.byKey(const Key('selfrtc-add-submit')));
    await tester.pump();
    expect(submitted, ['carol', 'dave', 'eve']);
  });

  test('screen sharing availability', () {
    // Flutter test runs as a non-web host platform.
    expect(canShareScreen, isTrue);
  });
}
