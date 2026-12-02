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
4. **Screenshots.** Take them on a real phone, a real iPad and a real television, with the
   demo server's films (not the web interface). See the sizes below.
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
6. **Store listing:** the texts from store-listing.md, the icon (512 × 512, from
   `docs/brand/icon.png`), a feature graphic (1024 × 500, such as `docs/brand/social-preview.jpg`
   cropped), and 2 to 8 phone screenshots (at least 1080 pixels on the short side).
7. **Testing → Closed testing:** upload the `.aab`, add testers by email, and start the test.
   Fix what they report. After 14 days with 12 testers, apply for production access.
8. **Production:** create a release, upload the `.aab` again if the version number changed,
   add release notes, and send it for review.

## 2. Google TV and Android TV

The same app and the same listing, with the television added. The manifest already declares
the leanback launcher, the TV banner and that no touch screen is needed.

1. In the Play Console, open **Release → Setup → Advanced settings → Form factors** and add
   **Android TV** (this is also how Google TV apps are listed).
2. Add **TV screenshots**, 1920 × 1080, at least one and ideally three or more, and keep the
   banner `apps/mobile/android/app/src/main/res/drawable-xhdpi/tv_banner.png` (320 × 180).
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

Apple wants real screens of the app in use: the home page, a title, the player. Upload the set
for the largest iPhone (6.9 inch, 1320 × 2868, or 6.5 inch, 1284 × 2778 or 1242 × 2688) and the
largest iPad (13 inch, 2064 × 2752), because the app supports iPad. Screenshots from a real
iPhone Pro Max and a real iPad Pro already have these sizes. Show the demo films, not your own.

## 4. The review notes

Paste this in App Store Connect and in Google Play's "App access". Replace the address and the
details.

```
Cincinnemi is a client app for Cincinnemi, a free, open-source media server that people run on
their own computer. The app contains no content itself: it plays the person's own videos from
their own server. On first launch it asks for the address of the server.

To test it:
1. Open the app. On the first screen, type the server address:  demo.example.com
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

## 7. LG Content Store (optional)

LG televisions can also get the app from the LG Content Store instead of a developer-mode
install. Register as a seller at <https://seller.lgappstv.com>, package the app from
`apps/webos` (`ares-package`), and submit it with the same review notes and demo server. It is
reviewed against LG's own checklist and takes a few weeks, so start it after the phone apps.
