# App store listings

What to enter in App Store Connect and the Google Play Console. The website at
`https://erikgeiger1998.github.io/Cincinnemi/` (or the address GitHub Pages shows once it is
switched on) holds the pages both stores ask for.

## Addresses

| Field | Address |
| --- | --- |
| Marketing / website | the site's home page |
| Support URL | `support.html` |
| Privacy policy URL | `privacy.html` |
| Terms of use / EULA (optional) | `terms.html` |
| Account and data deletion URL (Google Play) | `support.html#delete` |

The policies name GitHub Issues and GitHub's private report form as the contact. Both
stores also ask for a contact email in the listing form, and that field is not public on
the page, so use an address you check.

## Texts

**Name:** Cincinnemi

**App Store subtitle (30 characters):** Your media server, on screen

**Google Play short description (80 characters):** Your own cinema: stream your movies and shows from your own Cincinnemi server.

**Promotional text (170 characters):** Point Cincinnemi at the films and shows you already own and watch them on your phone, tablet and television, in a design made for the couch.

**Keywords (100 characters):** media server,home cinema,movies,tv shows,stream,self-hosted,subtitles,library,player,nas

**Full description:**

Cincinnemi is the app for your own Cincinnemi media server: the films and shows you already
own, on your phone, tablet and television, in a design made for the couch.

Connect to your server with one address, choose your profile and press play. Continue where
you stopped on any device, find something with a search that understands accents and
original titles, and watch with subtitles you control: size, height, colour and timing.

• Posters, wide artwork, trailers and descriptions in your language
• Continue watching, your list, new additions and rows for every category
• Profiles with their own history and choices, for the whole household
• Subtitles in your language, found for the film you are watching
• Choose the video quality for slower connections
• Move along the timeline and see a picture of the film at that place
• On Google TV, a layout made for the remote, with a side menu and large text
• No account with the developer, no advertising and no tracking

Cincinnemi needs a Cincinnemi server, which is free, open-source software that you run
yourself. It does not provide any films or shows.

## Questionnaires

**Apple: App Privacy ("nutrition label").** Data not collected. The app stores the server
address and a sign-in token on the device only, and talks only to the server the person
types in. There is no analytics, advertising or tracking.

**Google Play: Data safety.** Data collected: none. Data shared: none. Data is encrypted
in transit when the server uses https, which the app requires outside the home network.
Users can request deletion: the developer holds no data, and deletion on a server is done
by its operator (see the deletion page).

**Permissions.** Android: internet. iOS: local network, to reach a server at home. The
reason is already in the app's `NSLocalNetworkUsageDescription`.

**Age rating.** The app contains no content of its own. It plays media from a server the
person chooses, and it does not browse the web. Answer the questionnaires for the app
itself, and say that user-chosen media is played from the person's own server.

**Export compliance (Apple).** The app uses only the system's standard encryption for
https. Choose the exemption for that.

**Content rights.** The screenshots show fictional demonstration titles with artwork
drawn for the project. See `website/demo`.

## Review notes

Reviewers cannot see anything without a server. Run the demonstration library from
`website/demo` on a server they can reach over `https://`, create a demo account, and put
the address, username and password in the review notes. Say that the app is only a client:
it opens when given a server address, and the server is free software that anyone can run.
