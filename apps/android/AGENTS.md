# The Android app

Kotlin and Jetpack Compose with Material 3, Android 14 and later, for phones, tablets and foldables. No Google Play services, Firebase or analytics.

- `kit`: everything without a screen, in plain Kotlin: the API, the outbox, what's kept on the device. Its tests run without a phone.
- `app`: the app.

It does what the iPhone app does, and its code has the same shape and names, so read `apps/ios/AGENTS.md` too. What changes in one often has to change in the other.

## Rules

- It should look like a good Android app and not like an iPhone's. Use Material's components, bars and menus as they are, with the colours in `Theme.kt`.
- A change shows at once, goes through the outbox (`Store.make`) and can be undone. The outbox sends in order, and survives the app being closed.
- What a page says is untrusted. `ReaderText` draws it as native text, never as HTML in a web view.
- Never keep the password. The session is encrypted with a key in Android's Keystore.
- A request with the session never follows a redirect, or another site would get it.
- Any app can open an `aruvi://` link, so `Navigator.enter` only goes places and never changes anything.
- An older Aruvi has to keep working: read what's new as optional.
- Icons come from Vadivam, by the lists in `Symbols.kt`. The app's own icon is `res/drawable/icon_foreground.xml`.
- Words come from the iPhone app's catalog (`apps/ios/Shared/Localizable.xcstrings`), which the build turns into Android's. "Read later" is `R.string.read_later`. What only Android says is in `strings.json`, in all seven languages.
- Look at each screen in light, dark, the largest text and on a tablet before calling it done.

## Commands

It needs a JDK 21 and the Android SDK, with `JAVA_HOME` and `ANDROID_HOME` set.

- `./gradlew :kit:test` needs nothing else. `./gradlew :app:lintDebug` is Android's own lint, where a warning is an error.
- `./test.sh flows` signs in, saves, undoes and highlights on an open emulator, against a local Aruvi: `pnpm dev`, then `pnpm seed`. `PORT` says where it is, and `SERIAL` which emulator.
- `./test.sh offline` puts a relay between the app and its Aruvi and cuts it. It signs out at the end.
- `./test.sh outside` tries what isn't a page of the app: `aruvi://` links, the tile and the widget.
- `PICTURES=<folder> ./test.sh tour` takes a picture of every page, and checks that each control has a name for TalkBack and room for a finger.

## Google Play

- `./release.sh` builds the bundle for the store and an APK, checks what's in them, and signs them when it's given the upload key. Its first lines say how. Keep the key out of the repository: whoever loses it can't update the app without Google's help.
- `./gradlew :app:assembleRehearsal` is the store's build, shrunk the same way, that may also reach an Aruvi on this machine. Try it before a release, as shrinking can break what the other tests don't see.
- `store/pictures.sh` takes the listing's pictures, of the sample library: run `node tooling/scripts/sample.ts` first. `pnpm --dir apps/web brand` draws the icon and banner. What the store gets is in `store`: see its `README.md`.
