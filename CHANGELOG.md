# Changelog

## [0.2.1](https://github.com/praveenjuge/aruvi/compare/v0.2.0...v0.2.1) (2026-12-29)


### Bug Fixes

* a library that's in use moves to a new version in 30 seconds instead of five minutes ([e6e34fa](https://github.com/praveenjuge/aruvi/commit/e6e34fae4f3e304bac39f5bcf9171f316457e852))
* automatic updates no longer stop when GitHub is busy ([eb41c08](https://github.com/praveenjuge/aruvi/commit/eb41c088b04e1599d6260c1d512bcc4c96773646))
* install the aruvi command from npm with npm install -g aruvi-cli ([2dbb2ec](https://github.com/praveenjuge/aruvi/commit/2dbb2ec67016762df2428a2b08aac987afcea241))

## [0.2.0](https://github.com/praveenjuge/aruvi/compare/v0.1.0...v0.2.0) (2026-12-29)


### ⚠ BREAKING CHANGES

* Aruvi no longer works with OpenAI, Anthropic, Ollama or other providers. Cloudflare's own AI is on from the start and needs no key; an admin can switch it off in Settings.
* there's no Docker image or server binary any more, and files no longer go to a disk or an S3 bucket of your own. Deploy Aruvi to Cloudflare with the button in the README. `aruvi serve`, `health`, `doctor` and `backup` are gone; Cloudflare keeps a daily copy instead.
* Aruvi no longer saves links on private networks or serves Prometheus metrics
* new accounts need an invite link, and ARUVI_DISABLE_SIGNUP no longer does anything.
* passkeys no longer sign you in. Use your email and password; two-step sign-in still works.

### Features

* a deploy command for Cloudflare, and copies that update themselves ([076f762](https://github.com/praveenjuge/aruvi/commit/076f7624456b79cb8fd575f96ad752c62d480e87))
* a Deploy to Cloudflare button in the README ([0d5e1b5](https://github.com/praveenjuge/aruvi/commit/0d5e1b5a0ca12f9d819c187b0206d1d50df71a6b))
* a large import carries on by itself when a day's writing is used up ([d5109c6](https://github.com/praveenjuge/aruvi/commit/d5109c6b607ac8bd8369466b0695a36775de5293))
* a new library shows where to start, and new guides for bringing your bookmarks, agent recipes and Tailscale ([16e948a](https://github.com/praveenjuge/aruvi/commit/16e948a52e950b0fca75cb19f77b554fd78ab071))
* add personal API tokens, webhooks, and read-only access for agents ([14d7864](https://github.com/praveenjuge/aruvi/commit/14d78649de2a8ec062877a3de84c4549576b0336))
* add rules that tag, file, pin or archive new saves, and your own AI instructions ([0c5a241](https://github.com/praveenjuge/aruvi/commit/0c5a24151cb326e5a663660a3930fbb8b3c7609c))
* an open tab no longer keeps Aruvi awake on Cloudflare ([4165b7e](https://github.com/praveenjuge/aruvi/commit/4165b7ee67704c664ac7e9942870a22fb8be4fc0))
* Aruvi no longer saves links on private networks or serves Prometheus metrics ([aae57dc](https://github.com/praveenjuge/aruvi/commit/aae57dc2e7e42500a94da015d8ebdca64113a5b8))
* Aruvi runs only on Cloudflare ([1ac51ce](https://github.com/praveenjuge/aruvi/commit/1ac51ce0a06773206c2911a0407f78ad9d908754))
* daily database backups and `aruvi backup`, Prometheus metrics, and an opt-in update notice for the admin ([1fb8be0](https://github.com/praveenjuge/aruvi/commit/1fb8be0ada7943bb18416f69ce3481073e291ecc))
* find broken links, read a gone page from the Wayback Machine, and save pages as the browser shows them ([c958911](https://github.com/praveenjuge/aruvi/commit/c95891198b5f89c94d57344a014a559e1961c190))
* follow sites by RSS and share an item, folder or tag with a link ([2e63119](https://github.com/praveenjuge/aruvi/commit/2e6311994a3aa1537616aa007bbeab17864af7a3))
* highlight passages as you read, add notes to them, and have pages read aloud ([9317525](https://github.com/praveenjuge/aruvi/commit/93175258090ed216b50178b30d8772b5d9598d66))
* import JSON exports and address lists up to 50,000 links, pull in GitHub stars and Hacker News favourites, and import a browser's bookmarks from the extension ([56444b0](https://github.com/praveenjuge/aruvi/commit/56444b062dd890971ce63db4c072873061235bc7))
* invite links that let one person in while sign-ups are off, and two-step sign-in with an authenticator app and backup codes ([affc9a7](https://github.com/praveenjuge/aruvi/commit/affc9a71df4ddbac10b9805dc24385ea06124569))
* nested tags with a / and links between items with [[their title]] ([9524e74](https://github.com/praveenjuge/aruvi/commit/9524e74811d3bf9ebafe1241e93f23330320c904))
* on Cloudflare, a daily copy of the database goes to the bucket, and a new Aruvi with the same bucket starts from it ([a63a73f](https://github.com/praveenjuge/aruvi/commit/a63a73f89ff606a993cd05f230f9c8653fc18762))
* on Cloudflare, the admin sees what the account has left and can go back to an earlier day ([e8a2dfd](https://github.com/praveenjuge/aruvi/commit/e8a2dfd473f9b2404c8e86631b4a3a12ece49a9c))
* only people you invite can join, and forgotten passwords can be reset ([4e74345](https://github.com/praveenjuge/aruvi/commit/4e74345c7a1d181773669a8453c1f4205eccfaff))
* read Read later offline, and fit item actions on a phone ([d51d52f](https://github.com/praveenjuge/aruvi/commit/d51d52fe30881b061cae54166b8f196a58b31d69))
* set reminders that bring items back to Read later, and shuffle through old saves and highlights ([a2866d4](https://github.com/praveenjuge/aruvi/commit/a2866d445ebb277869b75bb015246cda89c7b22d))
* sign in with your email and password only; passkeys are gone ([9618202](https://github.com/praveenjuge/aruvi/commit/96182029deef4e58908c3de3025bca2c3304b483))
* suggested folders, AI reading of scanned PDFs, image alt text, an Ollama preset and an installable agent skill ([aa4102b](https://github.com/praveenjuge/aruvi/commit/aa4102bf660e117b97c4d162c2f31ea1e47cd842))
* summaries, tags and search by meaning always use Cloudflare's AI ([674dba6](https://github.com/praveenjuge/aruvi/commit/674dba65c39a19b713c3eb31e4b4b058701844d6))
* summaries, tags and search by meaning work from the start on Cloudflare, with no keys to set up ([063a561](https://github.com/praveenjuge/aruvi/commit/063a5615e27c50ef3f75430c327479d6b5825c49))
* sync your library to a Markdown folder, export Logseq pages, CSV and EPUB, and read Read later in e-reader apps over OPDS ([33651f2](https://github.com/praveenjuge/aruvi/commit/33651f2b71b239c39549d8f0dd72f7757c55aab5))
* the web app in Spanish, German, French, Portuguese, Japanese and Tamil, picked in Settings or from the browser ([cd24e10](https://github.com/praveenjuge/aruvi/commit/cd24e103ea99a5a4b8ea32140b7b2351618d3ec8))
* turn on automatic updates in a copy on Cloudflare from the admin page ([6075506](https://github.com/praveenjuge/aruvi/commit/6075506d0aaaacd5e41ee7a335e87dc79856a08b))


### Bug Fixes

* a wide table in an article scrolls instead of stretching the page ([ab7d01a](https://github.com/praveenjuge/aruvi/commit/ab7d01a9622dcc982e7dbd8c5c6023a8c725bfe1))
* on Cloudflare, search and related items leave out what isn't about the same thing ([cf5fe5c](https://github.com/praveenjuge/aruvi/commit/cf5fe5c9ba93b50c49b32b2b0769518c12918445))
* say more clearly how to turn on automatic updates ([e7b758b](https://github.com/praveenjuge/aruvi/commit/e7b758b79cd212bf28535ab4f00b2ed40ae07a41))


### Performance Improvements

* large files are written to storage as they arrive ([ae7063e](https://github.com/praveenjuge/aruvi/commit/ae7063e955703800cfca23faf1ff153ef620c5e8))
* search by meaning and related items read the library's vectors once, not on every search ([6939f46](https://github.com/praveenjuge/aruvi/commit/6939f46283c7d9573aed477d79190fd4a26875e0))

## 0.1.0 (2026-12-09)


### Features

* release automatically with Release Please ([0d9be2f](https://github.com/praveenjuge/aruvi/commit/0d9be2fd98e121f45a87e37dd894b834e7eb4b3c))
