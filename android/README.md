# Rafiq Builders for Android

A small Android app (APK) that opens https://devlopersoftware9-dev.github.io/Rafiq-Builders/ full screen with its own
icon. The tools are not copied into it, so a change to the website shows in the app without a new APK.
A new APK is needed only when something in this folder changes.

What the app adds, because a WebView cannot do it alone (`app/src/main/assets/shim.js` and `MainActivity.java`):
- choosing files, and taking a cheque photo with the camera
- saving PDF, Excel, CSV and JSON files to Downloads, with Open and Share
- printing pages, reports and cheque PDFs through the Android print screen

Links outside the website open in the phone's browser. Choosing a computer folder (Bank Reconciliation) works only in
Chrome or Edge on a computer. What a tool keeps in the browser (cheque layouts, saved reconciliations) is kept
separately in the app: use the tools' export and import to move it.

## Building
Needs JDK 17+, Gradle 8.11+ and the Android SDK (platform 35).

    export ANDROID_HOME=... RB_KEYSTORE=/path/rafiqbuilders.jks RB_KEYSTORE_PASSWORD=...
    gradle assembleRelease

Raise `versionCode` and `versionName` in `app/build.gradle` first. The signing key is kept outside this public
repository. Every update must be signed with the same key, or phones refuse to install it over the old app.

Then copy `android/app/build/outputs/apk/release/app-release.apk` to `app/Rafiq-Builders.apk`, the file people download:
https://devlopersoftware9-dev.github.io/Rafiq-Builders/app/Rafiq-Builders.apk
