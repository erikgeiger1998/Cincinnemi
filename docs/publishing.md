# Publishing the apps

This takes the apps to the Apple App Store, Google Play and Google TV. The texts, the privacy
answers and the addresses that the stores ask for are in [store-listing.md](store-listing.md).
The website supplies the privacy policy, terms and support pages.

Rules and screen sizes change, so check the current store documentation when a number here
looks off. The steps below are the ones that matter.

## At a glance

| | Apple App Store | Google Play (phones, tablets) | Google TV |
| --- | --- | --- | --- |
| Account | Apple Developer Program, **99 USD a year** | Play Console, **25 USD once** | The same Play Console account |
| What you upload | `.ipa` from Xcode | `.aab` (App Bundle) | The same `.aab` |
| Review takes | Usually 1 to 2 days | Hours to a few days; a new account can take a week | Extra check for the TV listing |
| Reviewer needs | Server address and demo account | Server address and demo account | The same, and a working remote |

Before either store, you need the **demo server**: reviewers cannot reach your home network.
See [deploy/review-demo](../deploy/review-demo/README.md). About 20 minutes and 4 to 6 euro a
month, only until the apps are approved.

## 0. Before anything

1. **A public contact email.** Both stores publish it. Make a dedicated address, such as
   `support@your-domain`, instead of your personal one.
2. **The website is online** at its GitHub Pages address (Settings → Pages → GitHub Actions).
   You need these addresses in the store forms: `privacy.html`, `support.html`, `terms.html`,
   and `support.html#delete` for account deletion.
3. **The demo server is running** and you have played something on it from a real phone with
   the real app. Keep `credentials.txt`.
4. **Screenshots.** The kit in `store-assets/` is ready (see "The image kit" below). Check a few
   against the real app on a phone, an iPad and a Google TV before you upload.
5. **The version.** `apps/mobile/pubspec.yaml` has `version: 0.5.0+2`: the name (`0.5.0`) is
   what people see, and the number after the `+` must **go up with every upload** to either
   store. Raise it before each build.

## 1. Google Play

### The account

Create a Play Console account at <https://play.google.com/console> and pay the fee. Google
verifies your identity, which takes a day or two. **A personal account created recently must
first run a closed test with at least 12 testers for 14 days before it may publish** (check the
current rule in the Play Console help). Plan for it: start the test early, with friends and
family, who install the app from the test link.

### The signing key

Google Play needs apps signed with a key that is yours. This is done once, and the key must
never be lost or shared.

```bash
keytool -genkey -v -keystore ~/cincinnemi-upload.jks -keyalg RSA -keysize 2048 -validity 10000 -alias upload
```

Back the `.jks` file up in two places, with its passwords. Then tell the build about it:

```bash
cp apps/mobile/android/key.properties.example apps/mobile/android/key.properties
```

Edit `key.properties` with the path and the passwords. Git ignores it. Play App Signing then
holds the real signing key, and your key only uploads.

### The build

```bash
cd apps/mobile
flutter build appbundle --release
```

The file is `build/app/outputs/bundle/release/app-release.aab`. Without `key.properties`, the
build still works but is signed with a debug key, which Google Play rejects.

### The Play Console

1. **Create app:** name `Cincinnemi`, app (not game), free, and accept the declarations.
2. **Set up your app → App access:** choose "All or some functionality is restricted" and add
   the demo account and the steps from the review notes below.
3. **Ads:** no ads. **Content rating:** answer the questionnaire; the app has no content of
   its own, no user-to-user features and no web browsing. **Target audience:** adults and
   teenagers, not children.
4. **Data safety:** no data collected or shared; data is encrypted in transit when https is
   used; deletion is by the server operator (store-listing.md has the wording).
5. **Privacy policy:** the website's `privacy.html`.
6. **Store listing:** the texts from store-listing.md, the icon, the feature graphic and the
   phone screenshots, all from the image kit below.
7. **Testing → Closed testing:** upload the `.aab`, add testers by email, and start the test.
   Fix what they report. After 14 days with 12 testers, apply for production access.
8. **Production:** create a release, upload the `.aab` again if the version number changed,
   add release notes, and send it for review.

## 2. Google TV and Android TV

The same app and the same listing, with the television added. The manifest already declares
the leanback launcher, the TV banner and that no touch screen is needed.

1. In the Play Console, open **Release → Setup → Advanced settings → Form factors** and add
   **Android TV** (this is also how Google TV apps are listed).
2. Add **TV screenshots**, 1920 × 1080, at least one and ideally three or more, and the
   **TV banner**, 1280 × 720 (`store-assets/google-play/tv-banner-1280x720.png`). The banner
   shown on the television's home screen comes from the app itself
   (`apps/mobile/android/app/src/main/res/drawable-xhdpi/tv_banner.png`).
3. Google reviews television apps against its TV quality list: the app must work completely
   with a remote's arrow keys, must not need a touch screen, must show a launcher icon and
   banner, and must work in landscape.

**One honest warning:** the television layout has been tried on an LG television in the web
interface, but **the Android app on a Google TV device has not been tried by us**. The most
likely reason for a television rejection is a screen the remote cannot reach. Before you send
it, install the APK on a real Google TV or Android TV (or a Chromecast with Google TV or an
Nvidia Shield), connect to the demo server, and use only the remote for everything: sign in,
play, wind, open the subtitle menu, go back. Tell me what does not work and I will fix it.

Take TV screenshots with the device itself, for example:

```bash
adb exec-out screencap -p > tv-home.png
```

## 3. Apple App Store

### The account

Enrol in the Apple Developer Program at <https://developer.apple.com/programs/> with your Apple
ID. As an individual, your name is shown as the seller. Approval takes a day or two.

### The app record

1. In **App Store Connect** (<https://appstoreconnect.apple.com>) choose **Apps → New App**:
   platform iOS, name `Cincinnemi`, language English, bundle ID `com.ggproduction.cincinnemi`
   (register it first under **Certificates, Identifiers & Profiles → Identifiers**), and an SKU
   such as `cincinnemi-ios`.
2. **App Privacy:** choose **Data Not Collected**, and the privacy policy URL.
3. **Age rating:** answer the questionnaire; the app has no content of its own.
4. **Category:** Entertainment (or Photo & Video).
5. **Prices and availability:** free, in the countries you want.
6. **App Information:** subtitle, the support URL, the marketing URL (the website).
7. **Version page:** description, keywords and promotional text from store-listing.md, and the
   screenshots (below).
8. **App Review Information:** tick **Sign-in required**, enter the demo account, add a contact
   name, **a phone number** and an email (all three are required), and paste the review notes.

### The build

Open `apps/mobile/ios/Runner.xcworkspace` in Xcode, choose the **Runner** target, and under
**Signing & Capabilities** select your team and leave "Automatically manage signing" on.
**Do not commit the project file after this**: it now holds your team number.

```bash
cd apps/mobile
flutter build ipa --release
```

Then upload `build/ios/ipa/*.ipa` with Apple's **Transporter** app, or in Xcode choose
**Product → Archive → Distribute App → App Store Connect → Upload**. The build appears in
App Store Connect after a few minutes. Select it on the version page.

Encryption: the app only uses the standard encryption of https, and says so in its settings, so
the export question is already answered. The privacy declaration Apple asks for
(`PrivacyInfo.xcprivacy`) is part of the app.

### TestFlight

Before the review, add yourself under **TestFlight** and install the build on your phone and
iPad. Connect to the demo server and play something. This is the best way to catch trouble.

### Screenshots

Apple wants real screens of the app in use. The ready-made set is in `store-assets/apple/`
(see "The image kit" below). Apple's accepted sizes change between iPhone generations, so
check the upload box in App Store Connect: it names the sizes it takes and rejects the rest.
Show the demo films, not your own.

## The image kit

The folder `store-assets/` (not in git, it is large) holds every image, at its exact size. The
screens are the real app running against the fictional demo library, with the headline and
frame added. Nothing shows anyone's films.

| Slot | Folder or file |
| --- | --- |
| App Store, iPhone (portrait, 1179 × 2556) | `apple/iphone-6.1in-portrait-1179x2556/` (7) |
| App Store, iPhone (landscape, 2556 × 1179) | `apple/iphone-6.1in-landscape-2556x1179/` (2) |
| App Store, iPad (2732 × 2048) | `apple/ipad-13in-landscape-2732x2048/` (6) |
| App Store, iPhone Duo (2034 × 1398) | `apple/iphone-duo-landscape-2034x1398/` (5) |
| App Store, header and search banner (5244 × 2950) | `apple/app-store-header-5244x2950.png`, `apple/app-store-search-banner-5244x2950.png` |
| Google Play, phone (1080 × 1920) | `google-play/phone-1080x1920/` (7) |
| Google Play, 7 and 10 inch tablets | `google-play/tablet-7in-1920x1200/`, `google-play/tablet-10in-2560x1600/` (6 each) |
| Google Play, TV screenshots (1920 × 1080) | `google-play/tv-1920x1080/` (6, as the app draws them) |
| Google Play, feature graphic and icon | `google-play/feature-graphic-1024x500.png`, `google-play/app-icon-512x512.png` |
| Google Play, TV banner (1280 × 720) | `google-play/tv-banner-1280x720.png` |

Upload one set per slot, in file-name order. Apple takes an orientation per size, so use the
portrait iPhone set, or the landscape one, not both in the same size box.

These were made from a web build of the app, which draws the same screens as the phone and
television apps with the same fonts. Before the store review, compare two or three of them with
what the app shows on a real device. If anything differs, the real device wins and the
screenshot has to be retaken.

## 4. The review notes

Paste this in App Store Connect and in Google Play's "App access". Replace the address and the
details.

```
Cincinnemi is a client app for Cincinnemi, a free, open-source media server that people run on
their own computer. The app contains no content itself: it plays the person's own videos from
their own server. On first launch it asks for the address of the server.

To test it:
1. Open the app. On the first screen, type the server address:  https://cincin-test.aeghome49.ro
   and press Connect.
2. Sign in with   Username: reviewer   Password: <password>
3. The library has a few films and a show. Open "Big Buck Bunny" and press Play. Try the
   player's buttons: subtitles, audio, quality, and the timeline.

The demo server is ours and stays online during the review. The films are generated clips
and short films published under a Creative Commons licence (credited in each description).

Support: https://<your-site>/support.html     Privacy: https://<your-site>/privacy.html
```

## 5. Why apps get rejected, and what we did about it

| Reviewer concern | What covers it |
| --- | --- |
| "Cannot sign in" or "server not reachable" (Apple 2.1, Google "broken functionality") | The demo server, which must stay online and be tested from a phone before every submission |
| "Minimum functionality" (Apple 4.2) | The app has a full player, subtitles, profiles and search; the review notes explain that it is a client |
| Privacy policy missing or wrong (Apple 5.1.1, Google user data) | The website's privacy policy, the privacy declaration in the app, and the matching store forms |
| Piracy concerns | The app has no built-in content, search or catalog, and the listing never promises free films |
| Trademarks in the listing | The texts do not name other media servers or services, and the keywords do not either |
| Metadata that does not match the app | Screenshots show the app itself, with the demo library |
| A television screen the remote cannot reach (Google TV) | Test on a real Google TV before sending |

## 6. After approval

- Update the version, upload a new build with a higher build number, and send it again.
- Keep an eye on the support address and the store reviews; answer politely and quickly.
- The demo server can stay as it is for later updates, or be switched off between them.

## What the store apps leave out

The apps for Google Play, Apple and LG cannot request films. The phone and Android TV app has
no code for it, and the LG app opens the server with `store=1`, which leaves out Discover,
Requests, the Radarr search and the Radarr settings. Requests are made in a web browser. Keep
it that way: a feature that reviewers cannot see can get an app and its developer account
removed.

## 7. LG Content Store (optional)

LG televisions can also get the app from the LG Content Store instead of a developer-mode
install. Register as a seller at <https://seller.lgappstv.com>, package the app from
`apps/webos` (`ares-package`), and submit it with the same review notes and demo server. It is
reviewed against LG's own checklist and takes a few weeks, so start it after the phone apps.
