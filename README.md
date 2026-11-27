# Trail Planner beta v0.1126 (Android)

Plan multi-day hikes from your Suunto routes: campsites, daily distance, climbing and time,
your own pace, and a PDF for your emergency contact.

## Build and install (about 15 minutes the first time)

1. Install **Android Studio** (free): https://developer.android.com/studio
2. Unzip this folder, then in Android Studio choose **File > Open** and pick the `TrailPlanner` folder.
   Let it finish "Gradle sync". The first sync downloads the build tools and needs internet.
3. On your phone: **Settings > About phone**, tap **Build number** 7 times to turn on Developer options.
   Then **Settings > System > Developer options > USB debugging** on.
4. Plug the phone in, accept the prompt on the phone, pick it in the device list at the top of
   Android Studio, and press **Run** (the green triangle). Trail Planner installs and opens.

No cable? Use **Build > Build App Bundle(s) / APK(s) > Build APK(s)**, then copy
`app/build/outputs/apk/debug/app-debug.apk` to the phone and open it (allow "install unknown apps").

## Getting routes in

- **From the Suunto app:** open your route, tap **Share**, and pick **Trail Planner**.
  If Suunto shares a link, the app fetches the route from it. If that fails, open the link,
  download the GPX, and share or open the file with Trail Planner.
- **From a link:** tap **From link** at the top and paste it.
- **From a file:** **Import route**, or open any GPX/FIT file and choose Trail Planner.

## Sending the plan

**Export PDF** opens Android's share menu: text or email it to your emergency contact, or save it
to Drive or Files. **Save trip file** works the same way, for backing up a plan.

## Beta notes

- Your trips and pace live on this phone only. Use **Save trip file** to keep a copy.
- Fetching routes from share links is experimental: Suunto doesn't publish a way to do this,
  so it may stop working if they change their share pages. Downloading the GPX always works.
- PDF export works offline: the PDF library is bundled into the app on the first build.
- No background map yet; the route is drawn on a 1 km grid.

## Updating the planner

The whole planner is one file: `app/src/main/assets/index.html`. Replace it and press Run again.
Version is set in `app/build.gradle` (`versionName '0.1126'`, `versionCode 1126`);
raise both for each new beta.
