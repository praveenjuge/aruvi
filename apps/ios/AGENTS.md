# The iPhone, iPad and Mac app

Swift 6 and SwiftUI, iOS 27 and later, Apple's own frameworks only. The Mac app is a real one from the same code. What the three do differently is in `Shared/Platform.swift`.

- `Kit`: everything without a screen: the API, the outbox, what's kept on the device, the reader's text. Tested by `Tests`.
- `App`, `Share`, `Widget`: the app, its share sheet and its widget. `Shared` is in all three.
- `project.yml` makes the Xcode project. Run `generate.sh` after changing it, adding a file or changing the version. Never commit `Aruvi.xcodeproj` or a team id: yours goes in `Local.xcconfig`.

## Rules

- It should look like one of Apple's own apps. Use the system's lists, bars, sheets, menus and colours, with green only as the tint. No drawn backgrounds, fields or buttons.
- A change shows at once, goes through the outbox (`Store.make`) and can be undone. The outbox sends in order, and survives the app being closed.
- What a page says is untrusted. It's drawn as native text, never as HTML.
- Never keep the password. The session lives in the Keychain, shared with the share sheet and widget.
- An older Aruvi has to keep working: read what's new as optional, and check `api` before sending something new.
- Icons come from Vadivam, by the list in `scripts/icons.txt`. Run `scripts/icons.sh` after changing it (`brew install swiftdraw`). Give what's in a menu `.inMenu()`, which draws them at the size menus need.
- Someone has to see it without doing anything first: say so in a flow test when a control matters, such as the search field.
- A field in a form is `FormField`, and a button that fills a row has `.wholeRow()`: a Mac draws the plain ones its own way.
- Look at each screen in light, dark and the largest text before calling it done.

## Known limits

- On an iPad, ⌘, can open the system's Settings app instead of the app's own until something in the window has been picked.

## Tests

- `./test.sh unit` needs nothing else.
- `./test.sh flows` signs in, saves, undoes and goes offline against a local Aruvi: `pnpm dev`, then `pnpm seed`. `PORT` says where it is.
- `./test.sh mac` opens the Mac app's window at many sizes and measures it, and checks the colours. It has an id and a home of its own, so it leaves a library someone uses alone.
- `./test.sh tour` and `./test.sh signin` take pictures of every screen into `PICTURES`.
- `./test.sh build` builds once. `BUILT=1` runs on that, so several simulators can go at the same time.
- `PICTURES=<folder> ./test.sh mac` also keeps a picture of every Mac page.

## The App Store

- `./release.sh` builds the iPhone, iPad and Mac apps as the store wants them, then `scripts/check-release.py` looks for what must not be in them: a missing privacy file, plain http, test sign-ins, paths from this machine. `./release.sh ios signed` also signs and runs `scripts/check-signing.py`, and `validate` asks Apple if it would take the build. The release workflow is what uploads.
- `PrivacyInfo.xcprivacy` in `Shared` and `Kit` says which of Apple's listed calls the app makes and why. Add to it when it makes another.
- `store/pictures.sh` takes the listing's pictures, of the sample library: run `node tooling/scripts/sample.ts` first. What the store gets is in `store`: see its `README.md`.
