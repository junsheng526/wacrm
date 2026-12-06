# Keep Kotlinx Serialization generated serializers & companion classes
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.SerializationKt
-keep,includedescriptorclasses class com.wacrm.android.data.model.**$$serializer { *; }
-keepclassmembers class com.wacrm.android.data.model.** {
    *** Companion;
}
-keepclasseswithmembers class com.wacrm.android.data.model.** {
    kotlinx.serialization.KSerializer serializer(...);
}

# Keep Supabase SDK serialized session & realtime payloads
-keep,includedescriptorclasses class io.github.jan.supabase.**$$serializer { *; }
-keepclassmembers class io.github.jan.supabase.** {
    *** Companion;
}

# OkHttp / Ktor
-dontwarn okhttp3.**
-dontwarn okio.**
-dontwarn io.ktor.**
-dontwarn org.slf4j.**
