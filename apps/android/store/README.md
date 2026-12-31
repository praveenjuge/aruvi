# Google Play

Each release sends what's here to the [Play Console](https://play.google.com/console), so change it here and not there.

- `listing.json`: name and short description.
- `description.txt`, and `whats-new.txt`: write that one again for each release that changes the app.
- `phone`, `tablet-7`, `tablet-10`: the pictures, in the order of their names. `pictures.sh` takes them again. `pnpm --dir apps/web brand` draws the icon and banner.
- `review-notes.txt`: what the reviewers were told. The console has it with the test server's address.

`tooling/scripts/stores/google.ts` does the sending, and `tooling/scripts/test/stores.test.ts` holds the texts to Google's limits.

## Only in the Play Console

Change these there, and here too.

- **Package:** `com.praveenjuge.aruvi`, which can never change. **Category:** Productivity. **Price:** free, no ads, no purchases.
- **Website:** https://aruvi.praveenjuge.com. **Privacy policy:** https://aruvi.praveenjuge.com/privacy#apps
- **Government, finance or health app:** no.
- **Sign-in details:** all of it needs a sign-in. Google won't save them without the password.
- **Advertising ID:** not used.
- **Countries:** all but mainland China. The closed test and production each have their own list.
- **Content rating:** "All other app types", and no throughout. The app shows what people saved, and features nothing itself. Nobody sees anyone else's content in the app.
- **Audience:** 18 and over. The app isn't made for children.

The contact email, trader status, the reviewers' sign-in and the test server's address are only there, because this repository is public.

### Data safety

Google counts everything that leaves the phone, whoever's server it goes to, so this says more than Apple's form.

- **Collects or shares data:** collects. It shares none, since it only goes where the person sends it.
- **Encrypted in transit:** yes, HTTPS only. **Can ask for deletion:** yes.
- **Account creation:** user name and password. **Processed ephemerally:** no, for all of it.
- **Delete account link:** https://aruvi.praveenjuge.com/privacy#delete-your-account

| Data | Required | Why |
| --- | --- | --- |
| Email address | Yes | Account management |
| Photos | No | App functionality: pictures someone saves |
| Files and documents | No | App functionality: files someone saves |
| Other user-generated content | No | App functionality: links, notes, tags and highlights |
| In-app search history | No | App functionality: a search is sent to be answered |

None of it is for analytics, advertising or anything else.

## Before everyone can get it

A personal developer account made after 13 November 2023 has to run a [closed test](https://support.google.com/googleplay/android-developer/answer/14151465) first: at least 12 people, opted in for 14 days in a row. Until then `PLAY_TRACK` is `alpha`, the closed test. After that, `production`.
