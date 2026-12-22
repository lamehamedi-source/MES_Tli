# OpenCV's Java classes are called from its native library
-keep class org.opencv.** { *; }
# the app's serialized documents (settings, inspections)
-keep,includedescriptorclasses class panelinspect.app.**$$serializer { *; }
-keepclassmembers class panelinspect.app.** { *** Companion; }
-keepclasseswithmembers class panelinspect.app.** { kotlinx.serialization.KSerializer serializer(...); }
