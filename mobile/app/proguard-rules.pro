-keepattributes *Annotation*, Signature, InnerClasses, EnclosingMethod
-keep class com.tropaai.mobile.data.** { *; }
-keep class com.tropaai.mobile.auth.** { *; }

# Keep AndroidX Credential Manager Play Services provider (reflection-loaded)
-if class androidx.credentials.CredentialManager
-keep class androidx.credentials.playservices.** { *; }
-keep class com.google.android.libraries.identity.googleid.** { *; }

# Keep Firebase Auth models & exception metadata
-keep class com.google.firebase.auth.** { *; }
-dontwarn com.google.firebase.auth.**

