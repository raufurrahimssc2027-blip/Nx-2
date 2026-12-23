# Nexora Education ProGuard / R8 keep rules
# Keep custom Capacitor plugin and WebView JavaScript bridge intact if minification is ever enabled.
-keepattributes *Annotation*,Signature,SourceFile,LineNumberTable

-keep class com.nexora.education.NexoraAppUpdatePlugin { *; }
-keepclassmembers class com.nexora.education.MainActivity$NexoraDeviceInfo {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class com.getcapacitor.** { *; }
-keep class com.capacitorjs.** { *; }
-keep class com.codetrixstudio.capacitor.GoogleAuth.** { *; }
