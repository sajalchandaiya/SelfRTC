require "json"

package = JSON.parse(File.read(File.join(__dir__, "package.json")))

Pod::Spec.new do |s|
  s.name         = "SelfRTCReactNative"
  s.version      = package["version"]
  s.summary      = "SelfRTC PushKit → CallKit glue: rings calls while the app is killed or the phone is locked."
  s.homepage     = package["homepage"]
  s.license      = package["license"]
  s.author       = "SelfRTC contributors"
  s.platforms    = { :ios => "15.1" }
  s.source       = { :git => "https://github.com/sajalchandaiya/SelfRTC.git", :tag => "v#{s.version}" }
  s.source_files = "ios/**/*.{h,m}"
  s.frameworks   = "PushKit", "CallKit"
  s.dependency "RNCallKeep"
  s.dependency "RNVoipPushNotification"
end
