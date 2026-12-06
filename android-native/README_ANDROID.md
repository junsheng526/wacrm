# wacrm Native Android App (`android-native/`)

100% native Kotlin + Jetpack Compose + Material 3 Android companion app for **wacrm** (Shared WhatsApp Inbox, Realtime Messaging, Media & Templates, AI Auto-Reply Takeover, Contact Tags/Notes, Appointment Quick-Booking, and Firebase Push Notifications).

---

## 1. Prerequisites

- **Android Studio:** Ladybug (2024.2.1) or Meerkat (2024.3.1)+
- **JDK:** Java 17 (`JAVA_HOME` pointing to JDK 17)
- **Android SDK:** Compile & Target SDK **35** (Android 15), Min SDK **26** (Android 8.0+)
- **Backend:** Running `wacrm` Next.js deployment + Supabase project with migrations applied

---

## 2. Configure `local.properties`

`local.properties` is gitignored and read into `BuildConfig` at Gradle sync/build time.

```bash
cd android-native
cp local.properties.example local.properties
```

Edit `android-native/local.properties`:

```properties
# Optional if ANDROID_HOME is already set in your environment:
# sdk.dir=C\:\\Users\\YourUser\\AppData\\Local\\Android\\Sdk

# Supabase project URL & public anon key:
SUPABASE_URL=https://your-project-ref.supabase.co
SUPABASE_ANON_KEY=your-supabase-anon-key

# Deployed wacrm Next.js backend URL (no trailing slash):
# Use http://10.0.2.2:3000 when testing against localhost from an Android Emulator.
API_BASE_URL=https://your-wacrm-domain.com
```

> **Note:** Cleartext HTTP is blocked in production (`network_security_config.xml`) except for `10.0.2.2`, `127.0.0.1`, and `localhost` for local emulator testing.

---

## 3. Configure Firebase Push Notifications (FCM)

The `com.google.gms.google-services` plugin is applied **conditionally** in `app/build.gradle.kts` (`if (file("google-services.json").exists())`), so fresh clones compile out of the box without Firebase config.

To enable push notifications end-to-end:

1. Create/open your project in the [Firebase Console](https://console.firebase.google.com/).
2. Register an Android app with package name **`com.wacrm.android`**.
3. Download **`google-services.json`** and place it at:
   `android-native/app/google-services.json` (gitignored).
4. In Firebase Console → **Project Settings → Service Accounts**, generate a private key JSON and configure these environment variables on your `wacrm` Next.js server:
   - `FIREBASE_PROJECT_ID`
   - `FIREBASE_CLIENT_EMAIL`
   - `FIREBASE_PRIVATE_KEY` (keep `\n` escaped or wrapped in quotes in `.env.local`)

---

## 4. Apply Supabase Migrations

Ensure your Supabase Postgres database has applied the latest migrations, including:

- `supabase/migrations/063_bookings_and_google_calendar.sql` (bookings, availability RPCs, `system` timeline messages)
- `supabase/migrations/064_device_tokens.sql` (`device_tokens` table & RLS policies for Android FCM tokens)

Also ensure Realtime replication is enabled for `conversations` and `messages` in your Supabase project (`supabase_realtime` publication).

---

## 5. Build & Install APKs

### Debug APK

**macOS / Linux:**
```bash
cd android-native
./gradlew assembleDebug
```

**Windows (PowerShell):**
```powershell
cd android-native
.\gradlew.bat assembleDebug
```

Output APK:
`android-native/app/build/outputs/apk/debug/app-debug.apk`

Install onto a connected device or running emulator:
```bash
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

### Release APK

Configure a release `signingConfig` in `app/build.gradle.kts` (using keystore credentials via `local.properties` or CI secrets), then run:

```bash
./gradlew assembleRelease
```

Output APK:
`android-native/app/build/outputs/apk/release/app-release.apk`
