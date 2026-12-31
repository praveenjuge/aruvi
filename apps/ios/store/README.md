# App Store

One record covers iPhone, iPad and Mac. Each release sends what's here to [App Store Connect](https://appstoreconnect.apple.com), so change it here and not there.

- `listing.json`: name, subtitle, promotional text, keywords and addresses.
- `description.txt`, and `whats-new.txt`: write that one again for each release that changes the app.
- `iphone`, `ipad` and `mac`: the pictures, in the order of their names. `pictures.sh` takes them again.
- `review-notes.txt`: what the reviewers were told. App Store Connect has it with the test server's address, and each version takes it over from the one before.

`tooling/scripts/stores/apple.ts` does the sending, and `tooling/scripts/test/stores.test.ts` holds the texts to Apple's limits.

## Only in App Store Connect

Apple keeps these from one version to the next. Change them there, and here too.

- **SKU:** aruvi. **Categories:** Productivity, then News.
- **Price:** free, everywhere but mainland China, which asks for a security assessment first.
- **Release:** by itself, once approved.
- **App Privacy:** Data Not Collected. Apple counts what the developer or a partner can reach. What someone saves goes to the server they signed in to, which Aruvi's makers can't reach, and the app holds no analytics or other company's code.
- **Age rating:** 4+, with no or none to every question. The ones to think about: **Unrestricted web access** is no, as a saved page opens in Safari's own view with no address bar. **User-generated content, social media and messaging** are no, as a library is private to its owner.
- **Content rights:** no third-party content. What it shows is the person's own private library.
- **Encryption:** only HTTPS and what the system has, so it's exempt. The builds say so.
- **Account deletion:** **Delete account** in the app's Settings.
- **EU:** listed as a trader.

The reviewers' sign-in, the test server's address and the contact details are only there, because this repository is public.
