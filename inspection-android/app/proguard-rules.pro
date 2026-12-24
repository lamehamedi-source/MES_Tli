# OpenCV's Java classes are called from its native library
-keep class org.opencv.** { *; }
# the app's serialized documents (settings, inspections)
-keep,includedescriptorclasses class panelinspect.app.**$$serializer { *; }
-keepclassmembers class panelinspect.app.** { *** Companion; }
-keepclasseswithmembers class panelinspect.app.** { kotlinx.serialization.KSerializer serializer(...); }
# the scan model (vision module) is stored inside the inspections
-keep,includedescriptorclasses class panelinspect.vision.**$$serializer { *; }
-keepclassmembers class panelinspect.vision.** { *** Companion; }
-keepclasseswithmembers class panelinspect.vision.** { kotlinx.serialization.KSerializer serializer(...); }
