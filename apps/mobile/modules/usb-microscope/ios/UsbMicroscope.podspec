Pod::Spec.new do |s|
  s.name           = 'UsbMicroscope'
  s.version        = '0.2.0'
  s.summary        = 'Local Expo native module for USB UVC microscope discovery and permissions on iPadOS 17+.'
  s.description    = 'Discovers external UVC cameras via AVFoundation on iPadOS 17+ and emits connect/disconnect events.'
  s.author         = 'RedBrick Software, Inc.'
  s.homepage       = 'https://github.com/redbricksoftware/max-scope'
  s.license        = 'MIT'
  s.platforms      = { :ios => '15.1' }
  s.source         = { :git => 'https://github.com/redbricksoftware/max-scope.git', :tag => s.version.to_s }
  s.static_framework = true
  s.swift_version  = '5.4'

  s.dependency 'ExpoModulesCore'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES'
  }

  s.source_files = '**/*.{h,m,mm,swift,hpp,cpp}'
end
