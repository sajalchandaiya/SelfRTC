// SelfRTC: receives VoIP pushes (PushKit) and reports them to CallKit right away, as iOS requires
// (an app that gets a VoIP push without reporting a call is terminated). Starts by itself at app
// launch, so no AppDelegate code is needed. Tokens and payloads are forwarded to JS through
// react-native-voip-push-notification; answer / decline come back through react-native-callkeep.

#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>
#import <PushKit/PushKit.h>
#import <CallKit/CallKit.h>
#import <CommonCrypto/CommonDigest.h>
#import <RNCallKeep/RNCallKeep.h>
#import <RNVoipPushNotification/RNVoipPushNotificationManager.h>

@interface SelfRTCPushKit : NSObject <PKPushRegistryDelegate>
@property (nonatomic, strong) PKPushRegistry *registry;
@end

@implementation SelfRTCPushKit

static SelfRTCPushKit *sharedInstance;

+ (void)load {
  [[NSNotificationCenter defaultCenter] addObserverForName:UIApplicationDidFinishLaunchingNotification
                                                    object:nil
                                                     queue:[NSOperationQueue mainQueue]
                                                usingBlock:^(NSNotification *note) {
    sharedInstance = [SelfRTCPushKit new];
    sharedInstance.registry = [[PKPushRegistry alloc] initWithQueue:dispatch_get_main_queue()];
    sharedInstance.registry.delegate = sharedInstance;
    sharedInstance.registry.desiredPushTypes = [NSSet setWithObject:PKPushTypeVoIP];
  }];
}

// Same derivation as callkitUuid() in JS: UUID call ids as-is, else a SHA-1 name-based UUID.
+ (NSString *)callkitUuid:(NSString *)callId {
  if ([[NSUUID alloc] initWithUUIDString:callId] != nil) return callId.lowercaseString;
  NSData *data = [[@"selfrtc-call:" stringByAppendingString:callId] dataUsingEncoding:NSUTF8StringEncoding];
  unsigned char digest[CC_SHA1_DIGEST_LENGTH];
  CC_SHA1(data.bytes, (CC_LONG)data.length, digest);
  digest[6] = (digest[6] & 0x0f) | 0x50;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  NSMutableString *h = [NSMutableString string];
  for (int i = 0; i < 16; i++) {
    [h appendFormat:@"%02x", digest[i]];
    if (i == 3 || i == 5 || i == 7 || i == 9) [h appendString:@"-"];
  }
  return h;
}

- (void)pushRegistry:(PKPushRegistry *)registry didUpdatePushCredentials:(PKPushCredentials *)credentials forType:(PKPushType)type {
  [RNVoipPushNotificationManager didUpdatePushCredentials:credentials forType:(NSString *)type];
}

- (void)pushRegistry:(PKPushRegistry *)registry didInvalidatePushTokenForType:(PKPushType)type {
  [RNVoipPushNotificationManager didInvalidatePushTokenForType:(NSString *)type];
}

- (void)pushRegistry:(PKPushRegistry *)registry
    didReceiveIncomingPushWithPayload:(PKPushPayload *)payload
                              forType:(PKPushType)type
                withCompletionHandler:(void (^)(void))completion {
  NSDictionary *d = payload.dictionaryPayload;
  NSString *(^str)(NSString *) = ^NSString *(NSString *key) {
    id v = d[key];
    return v == nil ? @"" : [NSString stringWithFormat:@"%@", v];
  };
  NSString *callId = str(@"callId");
  if (callId.length == 0) callId = [NSUUID UUID].UUIDString;
  NSString *uuid = [SelfRTCPushKit callkitUuid:callId];
  NSString *identity = str(@"callerIdentity");
  NSString *name = str(@"callerName").length > 0 ? str(@"callerName") : (identity.length > 0 ? identity : @"Unknown");
  BOOL video = [str(@"video") isEqualToString:@"true"];
  double ringUntil = [str(@"ringUntil") doubleValue];
  BOOL ringing = [str(@"type") isEqualToString:@"call.incoming"] &&
                 (ringUntil <= 0 || ringUntil > [[NSDate date] timeIntervalSince1970] * 1000);

  [RNVoipPushNotificationManager addCompletionHandler:uuid completionHandler:completion];
  [RNVoipPushNotificationManager didReceiveIncomingPushWithPayload:payload forType:(NSString *)type];

  [RNCallKeep reportNewIncomingCall:uuid
                             handle:identity.length > 0 ? identity : name
                         handleType:@"generic"
                           hasVideo:video
                localizedCallerName:name
                    supportsHolding:NO
                       supportsDTMF:NO
                   supportsGrouping:NO
                 supportsUngrouping:NO
                        fromPushKit:YES
                            payload:d
              withCompletionHandler:nil];
  if (!ringing) {
    // Cancel / missed / expired: iOS still requires reporting a call; end it right away.
    [RNCallKeep endCallWithUUID:uuid reason:2];
    return;
  }
  // Stop ringing when the call times out on the server. iOS gets no push when the caller cancels,
  // and the app may be suspended, so don't rely on JS for this.
  double remainingMs = ringUntil > 0 ? ringUntil - [[NSDate date] timeIntervalSince1970] * 1000 : 30000;
  remainingMs = MIN(MAX(remainingMs, 5000), 120000);
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(remainingMs * NSEC_PER_MSEC)), dispatch_get_main_queue(), ^{
    NSUUID *target = [[NSUUID alloc] initWithUUIDString:uuid];
    for (CXCall *call in [CXCallObserver new].calls) {
      if ([call.UUID isEqual:target] && !call.hasConnected && !call.hasEnded) {
        [RNCallKeep endCallWithUUID:uuid reason:3]; // unanswered
      }
    }
  });
}

@end
