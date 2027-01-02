# Changelog

## [0.4.6](https://github.com/praveenjuge/aruvi/compare/v0.4.5...v0.4.6) (2027-01-02)


### Bug Fixes

* **security:** a hostile page or feed can't freeze a library, leave scripts in a snapshot or command your terminal ([9ef5076](https://github.com/praveenjuge/aruvi/commit/9ef507655668211debd72a04c90c9ae264d60d91))
* **security:** agents can't delete for good, and a disconnected one stays out ([802f2d3](https://github.com/praveenjuge/aruvi/commit/802f2d3ed979e1b302b676f162b689a466938722))
* **security:** changes to rules, feeds and AI settings show in Activity and can be undone ([6caeb66](https://github.com/praveenjuge/aruvi/commit/6caeb66021520a3e9e68f0031b44303e542f7e41))
* **security:** connecting a device warns about links from other people, and asks if you started it ([71dda20](https://github.com/praveenjuge/aruvi/commit/71dda204a359b9704e5470e5a9c5273764ab34b3))
* **security:** page text is marked as untrusted in every tool that gives it to agents ([9e5060b](https://github.com/praveenjuge/aruvi/commit/9e5060b7e25e334c45c16eec52fc2a4ee8cf590f))
* **security:** the update workflow names its GitHub Actions by commit ([d22ea8a](https://github.com/praveenjuge/aruvi/commit/d22ea8a8fa464b55f4ddb151dc3f9610cce40d79))

## [0.4.5](https://github.com/praveenjuge/aruvi/compare/v0.4.4...v0.4.5) (2027-01-01)


### Bug Fixes

* the Android app's testers get what came out in 0.4.4. Nothing else changed

## [0.4.4](https://github.com/praveenjuge/aruvi/compare/v0.4.3...v0.4.4) (2027-01-01)


### Bug Fixes

* a long tag fits on a phone ([f129c76](https://github.com/praveenjuge/aruvi/commit/f129c76352c329b06b7ecbd306cdc988315c2596))
* a page with a broken link or redirect in it no longer stops a save ([b694946](https://github.com/praveenjuge/aruvi/commit/b69494667932c9dfe666c20384afa5405fbc96e6))
* a wrong password or too many tries is explained in your own language ([ad437e2](https://github.com/praveenjuge/aruvi/commit/ad437e259aec54532429c8fe62238fa1413b6058))


### Performance Improvements

* a large library opens, counts and searches much faster ([5319cb8](https://github.com/praveenjuge/aruvi/commit/5319cb83e8f17b6a8a89bafedce1f7e928b6c3c2))

## [0.4.3](https://github.com/praveenjuge/aruvi/compare/v0.4.2...v0.4.3) (2026-12-31)


### Features

* get ready for the iPhone, Mac and Android apps on their way: they stay signed in for a year, and never save the same thing twice ([9a3611f](https://github.com/praveenjuge/aruvi/commit/9a3611f9c14fc051a20fac2fd3f1f778b9225f2a))


## [0.4.2](https://github.com/praveenjuge/aruvi/compare/v0.4.1...v0.4.2) (2026-12-30)


### Features

* a calmer look, with one View menu and pages for folders and tags ([3e250dc](https://github.com/praveenjuge/aruvi/commit/3e250dc58adb47885092f1200a341dd7bbd12562))
* a new logo, a bookmark crossed by a wave ([04e5499](https://github.com/praveenjuge/aruvi/commit/04e5499bfaa61cbb5b8b6667bcb4757ad976d932))
* a new logo, a bookmark made of two currents ([3a68622](https://github.com/praveenjuge/aruvi/commit/3a6862255b0a9678d2086a445e058f5cbcedb843))
* **extension:** a simpler popup, with notes that save themselves ([d82d14d](https://github.com/praveenjuge/aruvi/commit/d82d14db9c9e68622464b5b9583798c05b25a850))
* **extension:** move the account into a menu in the header, and leave importing bookmarks to the app ([f8a0e23](https://github.com/praveenjuge/aruvi/commit/f8a0e23f65711befc24c1ec77c80e95e5e883cb0))


### Bug Fixes

* a smaller logo in the sidebar, in line with what's under it ([c4efb17](https://github.com/praveenjuge/aruvi/commit/c4efb17352038e58b21af6aa969cfc1f7e7acaf6))
* **extension:** give the folder's arrow room from the edge ([8d0b511](https://github.com/praveenjuge/aruvi/commit/8d0b51184fb37264a37b6659ec745eab12080298))
* **extension:** keep the popup's margins with a long email, and prepare the store listings ([a76d002](https://github.com/praveenjuge/aruvi/commit/a76d0023c9a569d5d5f1301311e2ebaafc561d9d))


### Performance Improvements

* **extension:** make the browser extension eight times smaller ([03eae1d](https://github.com/praveenjuge/aruvi/commit/03eae1d0f0b6e3a634efe37fb4bac835a9d11e9f))


### Miscellaneous Chores

* release 0.4.2 ([88b74e1](https://github.com/praveenjuge/aruvi/commit/88b74e14a15b5611bfc8efdb63cf062427d2b4bb))

## [0.4.1](https://github.com/praveenjuge/aruvi/compare/v0.4.0...v0.4.1) (2026-12-30)


### Bug Fixes

* a deploy starts over once when the connection to Cloudflare drops during the upload ([8a69466](https://github.com/praveenjuge/aruvi/commit/8a694665896d383d51b2cc7d8b4334e5a499048b))
* links to a page that only forwards to another save the page it forwards to ([08e0f8e](https://github.com/praveenjuge/aruvi/commit/08e0f8e2c51c9a7577ca715b5f35f0708c4f82e6))

## [0.4.0](https://github.com/praveenjuge/aruvi/compare/v0.3.0...v0.4.0) (2026-12-30)


### ⚠ BREAKING CHANGES

* Accounts with two-step sign-in on no longer ask for a code.
* Aruvi now needs a domain on Cloudflare that can send email. See https://aruvi.praveenjuge.com/email.
* Aruvi has to be installed anew; a library from 0.3.0 can't move over. Tokens, agents and devices moved from /api/v1/me to /api/v1/account, and shared links are longer.
* `POST /tags/rename` is now `POST /tags/merge` with one tag, and `POST /tags/delete` takes `names`. The tools `rename_tag` and `delete_tag` are `merge_tags` and `delete_tags`.

### Features

* a calmer page for each item, with its details beside the text and out of the way once you close them ([527bd51](https://github.com/praveenjuge/aruvi/commit/527bd51c36ed21d69f0b3a3a8d7bd99d75fce972))
* each person's library is a database of its own, so one person's never slows or reaches another's ([56a0a18](https://github.com/praveenjuge/aruvi/commit/56a0a188f410cecca5fb727b9e96e0a511210331))
* let anyone join if you want, and give each person the same room for files and daily AI ([576ca0b](https://github.com/praveenjuge/aruvi/commit/576ca0b49840f2c72e0f59d0c9e01c114e0910ab))
* redesign Settings around what you want to do ([8f0172b](https://github.com/praveenjuge/aruvi/commit/8f0172b994b8ba7dc320c34bd3fe6ac82c0249d6))
* remove two-step sign-in ([18983ae](https://github.com/praveenjuge/aruvi/commit/18983aed1c9460def806b4d56e20a377cd184788))
* set up email from Aruvi's first page, instead of typing addresses you can't see while deploying ([94eafa3](https://github.com/praveenjuge/aruvi/commit/94eafa34e87a6951801d72c90f981d877283b5b6))
* sign in with an email you've confirmed, and let people create their own accounts ([b0b5933](https://github.com/praveenjuge/aruvi/commit/b0b593353cd329351484d69f2b6e357ce67b220a))
* the API and agents rename and delete tags with one call each, for one tag or many ([6a02b29](https://github.com/praveenjuge/aruvi/commit/6a02b29eec9827807763c36db56d63084e0cd42d))
* the first page sets up all of Aruvi in four steps, and says which address is missing or mistyped ([893dee2](https://github.com/praveenjuge/aruvi/commit/893dee236f88d4fd571be0189f051ea6f50decec))
* updates bring their own scripts, so every copy also gets fixes to how it updates ([dc0e321](https://github.com/praveenjuge/aruvi/commit/dc0e321e6921b347d0b38fd1d8190f73ccaedeae))


### Bug Fixes

* a sign-in that doesn't work always says "Wrong email or password", in your language ([7c5ef84](https://github.com/praveenjuge/aruvi/commit/7c5ef84a69dbe6c8c526c1f37b9bdc8fb356273b))
* files and links with a percent sign in their name can be saved ([3ec812d](https://github.com/praveenjuge/aruvi/commit/3ec812d78ac65ccc786171efde395680f6ca4030))
* on a phone, search no longer covers the sort and view buttons, Admin fits the screen, and fields don't zoom in ([54d8684](https://github.com/praveenjuge/aruvi/commit/54d8684fce92cddbc4d0e8a62aee9d4940ef3435))
* **security:** only the admin themselves can do the admin's work, never their agents or API tokens, and open tabs disconnect as soon as you sign out ([e82cced](https://github.com/praveenjuge/aruvi/commit/e82cced84e98a18982acd1b5cb44e92c18a70adf))
* **security:** only the sign-in endpoints Aruvi uses are open, deleting an account always asks for its password, made-up tokens can't lock agents out, and a wrong password doesn't tell who has an account ([4658bd2](https://github.com/praveenjuge/aruvi/commit/4658bd2f6b4203295b6309d7877a028d2acedbb0))
* Settings says where to run the command that connects Claude Code, and how to connect other agents ([ba8abcc](https://github.com/praveenjuge/aruvi/commit/ba8abccdeb10925d6937c4db6a28714b359c3f91))
* someone who leaves gives back none of the day's writing and AI, so joining again and again can't use up everyone's ([47b4e06](https://github.com/praveenjuge/aruvi/commit/47b4e06d1480d3fbc9a4bf3f9c9c96e571d919fc))
* the sign-in page says when Cloudflare refused an email, instead of that email isn't set up ([0e9ab7c](https://github.com/praveenjuge/aruvi/commit/0e9ab7c86126d6701ee1374369278ed9c294a0eb))
* the sign-up form says how long a password must be before you send it ([44f1180](https://github.com/praveenjuge/aruvi/commit/44f1180e2c3ba87e34275c138d776f320478fb84))

## [0.3.0](https://github.com/praveenjuge/aruvi/compare/v0.2.1...v0.3.0) (2026-12-30)


### Features

* change your password in Settings, which signs out your other devices ([bfe5a20](https://github.com/praveenjuge/aruvi/commit/bfe5a20bf1b6f0e9141c8827a0426f720d6a64bd))
* open tabs say when a new version of Aruvi is ready ([638a5cc](https://github.com/praveenjuge/aruvi/commit/638a5cc33c8cfdf0f111d1bd0bbc0d9b39e76337))
* Settings, Admin says when the last backup was made, and each backup is read back to check it ([3da8467](https://github.com/praveenjuge/aruvi/commit/3da8467a9dd6563f92919031ab6440b490d9ad7e))
* updates either install by themselves or wait for you, with no separate check to turn on ([fd24a2c](https://github.com/praveenjuge/aruvi/commit/fd24a2c29fcff5187936513caee1327f9f72ccf1))


### Bug Fixes

* a page's formulas keep their fractions and signs, and a summary the AI got wrong is asked for again ([be827cd](https://github.com/praveenjuge/aruvi/commit/be827cda994778a9c0b4066a8ccbcabd2305d5bb))
* a tab that's only left open hears about a new version in minutes ([6eee34f](https://github.com/praveenjuge/aruvi/commit/6eee34fb7f20c0318092446631556b953ed20a18))
* activity older than a year is removed, so the database stops growing on its own ([3da8467](https://github.com/praveenjuge/aruvi/commit/3da8467a9dd6563f92919031ab6440b490d9ad7e))
* background work that keeps failing waits longer between tries ([3da8467](https://github.com/praveenjuge/aruvi/commit/3da8467a9dd6563f92919031ab6440b490d9ad7e))
* files left behind by an upload that was cut short are cleaned up ([3da8467](https://github.com/praveenjuge/aruvi/commit/3da8467a9dd6563f92919031ab6440b490d9ad7e))
* files of older versions no longer pile up in the browser ([efeadf2](https://github.com/praveenjuge/aruvi/commit/efeadf2660ca0b8f52805bbb2d4767157e2bbcd1))
* mark links as broken when their site's address no longer exists ([971d246](https://github.com/praveenjuge/aruvi/commit/971d24655c0e62590ae80caf112fc8a8ca6e94a5))
* open the app offline even after a visit to the API reference or a saved file ([046f7ae](https://github.com/praveenjuge/aruvi/commit/046f7aea252d26dfa46f4ea4f202344ecc88be04))
* signing out lets go of items kept for offline at once ([efeadf2](https://github.com/praveenjuge/aruvi/commit/efeadf2660ca0b8f52805bbb2d4767157e2bbcd1))
* snapshots of pages without an html tag keep their text ([3da8467](https://github.com/praveenjuge/aruvi/commit/3da8467a9dd6563f92919031ab6440b490d9ad7e))


### Performance Improvements

* an Aruvi nobody is using leaves its database alone until there's work to do ([30af121](https://github.com/praveenjuge/aruvi/commit/30af12198b8ea5533b8d64985bf84fc21a2e2546))
* archiving, moving and pinning no longer rewrite an item's search entry ([cefd460](https://github.com/praveenjuge/aruvi/commit/cefd460ba2d6a34d4774eda446642e3914f1dcb6))
* make the server half the size, with the API reference served as a file ([9bd297b](https://github.com/praveenjuge/aruvi/commit/9bd297b571731dfe5a94ad64959ccb27bf56f72a))
* page snapshots are kept zipped, and use the page that was just read instead of asking its site again ([3da8467](https://github.com/praveenjuge/aruvi/commit/3da8467a9dd6563f92919031ab6440b490d9ad7e))
* save large files in one step, without a copy in between ([f14cd6f](https://github.com/praveenjuge/aruvi/commit/f14cd6ffb86252c180486d1db1f58ca24b647a2f))
* saved files come straight from the bucket, so PDFs jump to any page without loading the whole file ([3da8467](https://github.com/praveenjuge/aruvi/commit/3da8467a9dd6563f92919031ab6440b490d9ad7e))
* signing in no longer loads a library of its own ([efeadf2](https://github.com/praveenjuge/aruvi/commit/efeadf2660ca0b8f52805bbb2d4767157e2bbcd1))
* the app opens faster, with its code, Settings aside, and your session loading at once ([efeadf2](https://github.com/praveenjuge/aruvi/commit/efeadf2660ca0b8f52805bbb2d4767157e2bbcd1))
* the hourly link check and links between notes read only the rows they need ([3da8467](https://github.com/praveenjuge/aruvi/commit/3da8467a9dd6563f92919031ab6440b490d9ad7e))
* the Worker is 14% smaller, so a sleeping library wakes with less to read ([be827cd](https://github.com/praveenjuge/aruvi/commit/be827cda994778a9c0b4066a8ccbcabd2305d5bb))

## [0.2.1](https://github.com/praveenjuge/aruvi/compare/v0.2.0...v0.2.1) (2026-12-29)


### Bug Fixes

* a library that's in use moves to a new version in 30 seconds instead of five minutes ([e6e34fa](https://github.com/praveenjuge/aruvi/commit/e6e34fae4f3e304bac39f5bcf9171f316457e852))
* automatic updates no longer stop when GitHub is busy ([eb41c08](https://github.com/praveenjuge/aruvi/commit/eb41c088b04e1599d6260c1d512bcc4c96773646))
* install the aruvi command from npm with npm install -g aruvi-cli ([2dbb2ec](https://github.com/praveenjuge/aruvi/commit/2dbb2ec67016762df2428a2b08aac987afcea241))

## [0.2.0](https://github.com/praveenjuge/aruvi/compare/v0.1.0...v0.2.0) (2026-12-29)


### ⚠ BREAKING CHANGES

* Aruvi runs only on Cloudflare. There's no Docker image or server binary any more, and files no longer go to a disk or an S3 bucket of your own. `aruvi serve`, `health`, `doctor` and `backup` are gone. Put it on Cloudflare with the button in the README; a new Aruvi starts empty, so export your links from the old one first.
* AI is Cloudflare's own, on from the start with no key. OpenAI, Anthropic, Ollama and other providers no longer work; an admin can switch AI off in Settings.
* new accounts need an invite link, and ARUVI_DISABLE_SIGNUP no longer does anything.
* passkeys no longer sign you in. Use your email and password.
* Aruvi no longer saves links on private networks.

### On Cloudflare

* a button in the README puts Aruvi on your own Cloudflare account ([0d5e1b5](https://github.com/praveenjuge/aruvi/commit/0d5e1b5a0ca12f9d819c187b0206d1d50df71a6b), [1ac51ce](https://github.com/praveenjuge/aruvi/commit/1ac51ce0a06773206c2911a0407f78ad9d908754))
* copies can update themselves; turn it on in Settings › Admin ([076f762](https://github.com/praveenjuge/aruvi/commit/076f7624456b79cb8fd575f96ad752c62d480e87), [6075506](https://github.com/praveenjuge/aruvi/commit/6075506d0aaaacd5e41ee7a335e87dc79856a08b), [e7b758b](https://github.com/praveenjuge/aruvi/commit/e7b758b79cd212bf28535ab4f00b2ed40ae07a41))
* a daily copy of the database goes to your bucket, and a new Aruvi with the same bucket starts from it ([a63a73f](https://github.com/praveenjuge/aruvi/commit/a63a73f89ff606a993cd05f230f9c8653fc18762))
* the admin sees what the account has left, and can go back to an earlier day ([e8a2dfd](https://github.com/praveenjuge/aruvi/commit/e8a2dfd473f9b2404c8e86631b4a3a12ece49a9c))
* a large import carries on by itself when a day's writing is used up ([d5109c6](https://github.com/praveenjuge/aruvi/commit/d5109c6b607ac8bd8369466b0695a36775de5293))
* summaries, tags and search by meaning work from the start, with no keys to set up ([063a561](https://github.com/praveenjuge/aruvi/commit/063a5615e27c50ef3f75430c327479d6b5825c49))
* an open tab no longer keeps Aruvi awake ([4165b7e](https://github.com/praveenjuge/aruvi/commit/4165b7ee67704c664ac7e9942870a22fb8be4fc0))

### Features

* highlight passages as you read, add notes to them, and have pages read aloud ([9317525](https://github.com/praveenjuge/aruvi/commit/93175258090ed216b50178b30d8772b5d9598d66))
* set reminders that bring items back to Read later, and shuffle through old saves and highlights ([a2866d4](https://github.com/praveenjuge/aruvi/commit/a2866d445ebb277869b75bb015246cda89c7b22d))
* read Read later offline, and fit item actions on a phone ([d51d52f](https://github.com/praveenjuge/aruvi/commit/d51d52fe30881b061cae54166b8f196a58b31d69))
* find broken links, read a gone page from the Wayback Machine, and save pages as the browser shows them ([c958911](https://github.com/praveenjuge/aruvi/commit/c95891198b5f89c94d57344a014a559e1961c190))
* follow sites by RSS and share an item, folder or tag with a link ([2e63119](https://github.com/praveenjuge/aruvi/commit/2e6311994a3aa1537616aa007bbeab17864af7a3))
* add rules that tag, file, pin or archive new saves, and your own AI instructions ([0c5a241](https://github.com/praveenjuge/aruvi/commit/0c5a24151cb326e5a663660a3930fbb8b3c7609c))
* nested tags with a / and links between items with [[their title]] ([9524e74](https://github.com/praveenjuge/aruvi/commit/9524e74811d3bf9ebafe1241e93f23330320c904))
* suggested folders, AI reading of scanned PDFs, image alt text and a skill for coding agents ([aa4102b](https://github.com/praveenjuge/aruvi/commit/aa4102bf660e117b97c4d162c2f31ea1e47cd842))
* import JSON exports and address lists up to 50,000 links, pull in GitHub stars and Hacker News favourites, and import a browser's bookmarks from the extension ([56444b0](https://github.com/praveenjuge/aruvi/commit/56444b062dd890971ce63db4c072873061235bc7))
* sync your library to a Markdown folder, export Logseq pages, CSV and EPUB, and read Read later in e-reader apps over OPDS ([33651f2](https://github.com/praveenjuge/aruvi/commit/33651f2b71b239c39549d8f0dd72f7757c55aab5))
* add personal API tokens, webhooks, and read-only access for agents ([14d7864](https://github.com/praveenjuge/aruvi/commit/14d78649de2a8ec062877a3de84c4549576b0336))
* only people you invite can join, forgotten passwords can be reset, and two-step sign-in works with an authenticator app ([4e74345](https://github.com/praveenjuge/aruvi/commit/4e74345c7a1d181773669a8453c1f4205eccfaff), [affc9a7](https://github.com/praveenjuge/aruvi/commit/affc9a71df4ddbac10b9805dc24385ea06124569))
* the web app in Spanish, German, French, Portuguese, Japanese and Tamil, picked in Settings or from the browser ([cd24e10](https://github.com/praveenjuge/aruvi/commit/cd24e103ea99a5a4b8ea32140b7b2351618d3ec8))
* a new library shows where to start, and there are guides for bringing your bookmarks and for agents ([16e948a](https://github.com/praveenjuge/aruvi/commit/16e948a52e950b0fca75cb19f77b554fd78ab071))

### Bug Fixes

* a wide table in an article scrolls instead of stretching the page ([ab7d01a](https://github.com/praveenjuge/aruvi/commit/ab7d01a9622dcc982e7dbd8c5c6023a8c725bfe1))

### Performance Improvements

* large files are written to storage as they arrive ([ae7063e](https://github.com/praveenjuge/aruvi/commit/ae7063e955703800cfca23faf1ff153ef620c5e8))
* search by meaning and related items read the library's vectors once, not on every search ([6939f46](https://github.com/praveenjuge/aruvi/commit/6939f46283c7d9573aed477d79190fd4a26875e0))

## 0.1.0 (2026-12-09)


The first release.
