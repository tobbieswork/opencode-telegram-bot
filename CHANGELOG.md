# Changelog

## [1.64.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.63.0...opencode-telegram-bot-v1.64.0) (2027-01-01)


### Features

* /health probe opencode-launch — ClickFix agent-as-payload detection ([424f54a](https://github.com/tobbieswork/opencode-telegram-bot/commit/424f54a25891d64ccec3cc3397b15cdac9eba921))
* /health probe opencode-launch — ClickFix agent-as-payload detection ([e855599](https://github.com/tobbieswork/opencode-telegram-bot/commit/e855599f0bee46e5d7da529ead793a6e2f861ae6))
* /vpn command — VPN status, connect, disconnect from Telegram ([fa742a3](https://github.com/tobbieswork/opencode-telegram-bot/commit/fa742a3c42d0141515dcf43f4a7d32953324a234))
* add /vpn command for VPN status and control ([323b103](https://github.com/tobbieswork/opencode-telegram-bot/commit/323b1032223bf0579fd578ad3409c91598ba7be7))
* add health-watch periodic system health check script ([b777e8d](https://github.com/tobbieswork/opencode-telegram-bot/commit/b777e8d221d9e637f490d76ba08ab0059f01759b))
* add health-watch periodic system health check script ([19950ea](https://github.com/tobbieswork/opencode-telegram-bot/commit/19950eaafbc72aa52ddcabda043b45d2a29d9095))
* agent-exfil honeypot, sandbox git-push ban, MCP pool-pressure canary ([d3ddf2e](https://github.com/tobbieswork/opencode-telegram-bot/commit/d3ddf2e77e1d5ff0cae3e7cfe69bb0e1262cffb0))
* agent-exfil honeypot, sandbox git-push ban, MCP pool-pressure canary ([fbd189f](https://github.com/tobbieswork/opencode-telegram-bot/commit/fbd189f4aba0c068a11956b7de5219d4605d6f22))
* hardening increments batch 2 (honeytoken encodings, IPI demarcation, secret-env scrub, bidi egress guard) ([f683b99](https://github.com/tobbieswork/opencode-telegram-bot/commit/f683b99ae35ff65e2e9155d8cb7cff192c71a150))
* hardening increments batch 2 (honeytoken encodings, IPI demarcation, secret-env scrub, bidi egress guard) ([d3ae8ea](https://github.com/tobbieswork/opencode-telegram-bot/commit/d3ae8eac23d7bb16d4d5572e5624989e49ae0a86))
* office room answers through the bot's real card-tap path (B3) ([dff8a10](https://github.com/tobbieswork/opencode-telegram-bot/commit/dff8a101cde00eb44307eb92aa6f4a667739030a))
* **office:** /office command with Mini App button + office_open audit (O4) ([8fa886d](https://github.com/tobbieswork/opencode-telegram-bot/commit/8fa886d5e441028c82b119d31b4bd5d848939b54))
* **office:** A2 — per-conv activity map into the office snapshot ([e48930c](https://github.com/tobbieswork/opencode-telegram-bot/commit/e48930c9b93ddb89fb37389a4d60f1207f614fe1))
* **office:** activity bubbles + LAST ERROR panel (A3) ([bad426b](https://github.com/tobbieswork/opencode-telegram-bot/commit/bad426bf9f78223feb996e2b24493c1a4a69759c))
* **office:** activity bubbles + tappable LAST ERROR panel (A3/A4/A5 app) ([7fa19af](https://github.com/tobbieswork/opencode-telegram-bot/commit/7fa19af49dd4c2b6a2b42e5ffc861ee8038fdcad))
* **office:** answer waiting prompts from the question panel (B4) ([b9a7aba](https://github.com/tobbieswork/opencode-telegram-bot/commit/b9a7aba3452508df2942d033c69692fb5640e8d3))
* **office:** answer waiting prompts from the question panel (B4) ([8ce37dc](https://github.com/tobbieswork/opencode-telegram-bot/commit/8ce37dc2d795b7780119de0e847974370fdb88ab))
* **office:** build the office snapshot (O2) ([21bc1cb](https://github.com/tobbieswork/opencode-telegram-bot/commit/21bc1cb12bb2c2e8c342c9e47518b1637e3cd385))
* **office:** carry per-conv activity labels into the office snapshot ([cae8247](https://github.com/tobbieswork/opencode-telegram-bot/commit/cae82473f7edfaec5484d2e2187a604810803a68))
* **office:** in-app diagnostics panel for launch-path verification ([94c75ee](https://github.com/tobbieswork/opencode-telegram-bot/commit/94c75ee5dde3195c04f333b35e21c0c6c93f9212))
* **office:** in-room desk paging with ◀/▶ arrows (R3.4) ([a091d6a](https://github.com/tobbieswork/opencode-telegram-bot/commit/a091d6a3cb9e2baa03e09b89b5489804a49d5916))
* **office:** in-room desk paging with ◀/▶ controls (R3.4) ([22409b7](https://github.com/tobbieswork/opencode-telegram-bot/commit/22409b7bf92a7d3eaaaca46fd75e0649f473a154))
* **office:** office HTTP server, config and startup wiring (O3) ([3bcd9bc](https://github.com/tobbieswork/opencode-telegram-bot/commit/3bcd9bc9e3b5d29ef5e96cb1f638078f47202d39))
* **office:** office task bridge — bot.officeTask (C2) ([1aacaa7](https://github.com/tobbieswork/opencode-telegram-bot/commit/1aacaa797a2452a96d3909990be86ac3f97b12fa))
* **office:** office view Mini App — pixel-art room for Manager + worker sessions ([1869330](https://github.com/tobbieswork/opencode-telegram-bot/commit/1869330d57cca8926264876ae790da75824735bd))
* **office:** POST /api/office/answer write endpoint (B2) ([1172021](https://github.com/tobbieswork/opencode-telegram-bot/commit/1172021e4cca099c284d7c7c9a803795fa8388e8))
* **office:** POST /api/office/answer write endpoint (spec B2) ([fe41d74](https://github.com/tobbieswork/opencode-telegram-bot/commit/fe41d74a84721496762196ec1c52128d5916c2f6))
* **office:** POST /api/office/task — manager tasks from the office (spec C1) ([b228b8e](https://github.com/tobbieswork/opencode-telegram-bot/commit/b228b8ec84edeab1a1c9822345f6399bb0e9e333))
* **office:** POST /api/office/task — the second write route (spec C1) ([20c549f](https://github.com/tobbieswork/opencode-telegram-bot/commit/20c549f0a02ebdacf1808c19c83143fc8383884b))
* **office:** scheduled workers show their task on the office desk ([cddc3a0](https://github.com/tobbieswork/opencode-telegram-bot/commit/cddc3a090cfe0f454d14d6231992273967bcd8e2))
* **office:** send the full desk list (up to SESSION_CAP) for client paging ([1ca557f](https://github.com/tobbieswork/opencode-telegram-bot/commit/1ca557f808359fd69b93626bfcaeaee06f44bb02))
* **office:** show scheduled workers' task on the office desk ([b03c746](https://github.com/tobbieswork/opencode-telegram-bot/commit/b03c746b5100c649f528ac619b8baa839a4e38bb))
* **office:** snapshot prompt for waiting desks (B1) ([309caf9](https://github.com/tobbieswork/opencode-telegram-bot/commit/309caf91a5135dfaebf2afad118414c4114acc77))
* **office:** snapshot prompt for waiting desks (interactions B1) ([e0e4530](https://github.com/tobbieswork/opencode-telegram-bot/commit/e0e4530cde01530736364648ee6a112ee0c09b13))
* **office:** snapshot v2 — activity labels, errorDetail, canWrite (interactions A1) ([c9497c7](https://github.com/tobbieswork/opencode-telegram-bot/commit/c9497c7f1a5c4e2368a88e2bcb2c33e40cd1bb5d))
* **office:** snapshot v2 — activity, errorDetail, canWrite (interactions A1) ([746c588](https://github.com/tobbieswork/opencode-telegram-bot/commit/746c5883d8ecce20d3a786081ba02140954c3f0e))
* **office:** taller portrait room with carpets, plants and a lounge ([63e118d](https://github.com/tobbieswork/opencode-telegram-bot/commit/63e118d13483e620eab116a74f1969cb03569507))
* **office:** taller portrait room with carpets, plants and a lounge ([8a6dd83](https://github.com/tobbieswork/opencode-telegram-bot/commit/8a6dd83a8c195f385122bf58acd9a8e593cbf7c0))
* **office:** trace the last write outcome in the diagnostics panel ([78ad8e9](https://github.com/tobbieswork/opencode-telegram-bot/commit/78ad8e9a8eb575440b76e907d81094d289ccbc02))
* **office:** trace the last write outcome in the diagnostics panel ([3d58e8f](https://github.com/tobbieswork/opencode-telegram-bot/commit/3d58e8f142c3cc96228954d408755af2df773a84))
* **office:** verify Mini App initData (O1) ([0533ab2](https://github.com/tobbieswork/opencode-telegram-bot/commit/0533ab2ccf98535f307233360738ed42baf43e78))
* **office:** walking BOT character + real wall-screen values (O6) ([7f989d9](https://github.com/tobbieswork/opencode-telegram-bot/commit/7f989d9d55d2dd7088d4c8d264d12ea504a43c97))
* **office:** web room app — desks, statuses, polling, detail panel (O5) ([dbd7164](https://github.com/tobbieswork/opencode-telegram-bot/commit/dbd7164813742a540701e4d55267cb960d15c06a))
* **office:** whiteboard + task box for giving the Manager a task (C3) ([8e92690](https://github.com/tobbieswork/opencode-telegram-bot/commit/8e92690c661c594f947465f087bd5f7b007551ed))
* **office:** whiteboard + task box for giving the Manager a task (C3) ([518c46a](https://github.com/tobbieswork/opencode-telegram-bot/commit/518c46afa4b65d3e98fa4bafa1cb34b961bf74fa))
* voice → transcript via Qwen3-ASR sidecar (P2) ([e099098](https://github.com/tobbieswork/opencode-telegram-bot/commit/e09909819f40c4c4f3990e93e7d10cbc8c5d9881))
* voice → transcript via Qwen3-ASR sidecar (P2) ([c3e5537](https://github.com/tobbieswork/opencode-telegram-bot/commit/c3e5537d5bb35e1dabd008a68c5232e98279b13d))
* wire the real office task bridge (bot.officeTask, C2) ([7a11a89](https://github.com/tobbieswork/opencode-telegram-bot/commit/7a11a89ccbf90f4af83c75a08528e7b4b8dbc76b))
* worker report contract now requires "key decisions + why" ([36c9187](https://github.com/tobbieswork/opencode-telegram-bot/commit/36c9187bb43ba3612bc472cda6acab09eaea2d83))
* worker report contract requires key decisions + why; retry ENETUNREACH ([648e112](https://github.com/tobbieswork/opencode-telegram-bot/commit/648e1126878401a0dca2f8366ee5d13a298ebf9c))


### Bug Fixes

* auto-purge stale finished worker topics at startup ([261aead](https://github.com/tobbieswork/opencode-telegram-bot/commit/261aead35f9e41517cba16f4770cef86a3b26780))
* auto-purge stale finished worker topics at startup ([23cc8e4](https://github.com/tobbieswork/opencode-telegram-bot/commit/23cc8e42fb626f69497a9000670253a4d51375e6))
* block force-push in the bot's own git() choke point ([fe05c00](https://github.com/tobbieswork/opencode-telegram-bot/commit/fe05c00a13ed21f9d1fdccb3f42e99aa2b711ecc))
* block force-push in the bot's own git() choke point ([dbb7f53](https://github.com/tobbieswork/opencode-telegram-bot/commit/dbb7f53334074727c6d8460bd24a1293bf52e165))
* close sandbox exec follow-up gaps — blocked names as arguments + git value flags ([7ef6744](https://github.com/tobbieswork/opencode-telegram-bot/commit/7ef67445dddaccc5d9eee4573a2862fa92529f43))
* close sandbox exec follow-up gaps — blocked names as arguments + git value flags ([60cb7d8](https://github.com/tobbieswork/opencode-telegram-bot/commit/60cb7d8c1d5efe2e11ec7f36a2a1fb8909eb1bd0))
* close sandbox read-then-exfiltrate chain (egress tools + ~ home refs) ([dbdc096](https://github.com/tobbieswork/opencode-telegram-bot/commit/dbdc09690fe6a719510375d18863a931d1a83741))
* close sandbox read-then-exfiltrate chain (egress tools + ~ home refs) ([e2dc3b7](https://github.com/tobbieswork/opencode-telegram-bot/commit/e2dc3b7baf3986287b77146dcf2295cd879159e3))
* detect /etc/resolv.conf bypassing systemd-resolved in DNS heal ([2c44b26](https://github.com/tobbieswork/opencode-telegram-bot/commit/2c44b26bfe2f89776f79fccd7ed6ef9e0b094a3c))
* DNS resilience — bypass detection, fallback resolver, recovery notice ([ad83155](https://github.com/tobbieswork/opencode-telegram-bot/commit/ad83155b24552a7cdbf0dd06ed881ce9567fd254))
* harden sandbox exec — block wrapped git push and package managers ([13c1b31](https://github.com/tobbieswork/opencode-telegram-bot/commit/13c1b3116d82143778be013d71dc491130c678f1))
* harden sandbox exec — block wrapped git push and package managers ([0d7f04e](https://github.com/tobbieswork/opencode-telegram-bot/commit/0d7f04e039a3b43238cf8dee3bb2d4e5934ca1ae))
* in-process DNS fallback resolver (self-heal without sudo) ([e710f89](https://github.com/tobbieswork/opencode-telegram-bot/commit/e710f8941725d227c90b6a7b85e311e4061a584f))
* office taskbox mobile send — top-anchor card, trace dead taps, surface send errors ([5a7e319](https://github.com/tobbieswork/opencode-telegram-bot/commit/5a7e31915d87c2368b5fc7768f2eb8ed28771a36))
* office taskbox mobile send — top-anchor card, trace dead taps, surface send errors ([1d633d5](https://github.com/tobbieswork/opencode-telegram-bot/commit/1d633d52fb1d3a30e11bab7953a45640dd9b33ff))
* **office:** base64url-encode start param — forum conv keys contain ":" (wave 3.5) ([8b90e71](https://github.com/tobbieswork/opencode-telegram-bot/commit/8b90e71ceb0ac5564892042abf8f9a08ec0e283c))
* **office:** conv "0" falls back to the user's own office; show offline reason ([f85f0da](https://github.com/tobbieswork/opencode-telegram-bot/commit/f85f0dab447307b1bc74dbd8842e8b7a04f30fbd))
* **office:** conv "0" root resolution + launch-path diagnostics ([7bf30ef](https://github.com/tobbieswork/opencode-telegram-bot/commit/7bf30efc77de3125b5c944abf76af4ea1c8ecaf6))
* **office:** resolve conv "0" against the user's own root conv ([9cbeb67](https://github.com/tobbieswork/opencode-telegram-bot/commit/9cbeb678d0882a6b847adbafe11fcf6a6c190b62))
* **office:** resolve topic conv keys to chat root; read ?startapp= in plain browser ([42219bf](https://github.com/tobbieswork/opencode-telegram-bot/commit/42219bf5d923ffbf6020250cb8e7308c34ba7c59))
* **office:** serve the user's own manager office when no start param is sent ([0295764](https://github.com/tobbieswork/opencode-telegram-bot/commit/02957647e7d2d5cf34614435269ce625294aacbd))
* **office:** show the reason next to the OFFLINE badge ([3a2cca4](https://github.com/tobbieswork/opencode-telegram-bot/commit/3a2cca46fc0f35ad033a4af2fda3e1e7e8266a01))
* **office:** topic conv-key fallback + ?startapp= read in plain browser ([6aa4d40](https://github.com/tobbieswork/opencode-telegram-bot/commit/6aa4d402f3d5192c0a78d9ea77c0b9510be2595c))
* **office:** verify Bot API 7.2 initData via Ed25519 signature ([9c2c1ad](https://github.com/tobbieswork/opencode-telegram-bot/commit/9c2c1ad14198d01f2676b1835c00bea0ce64a0a9))
* opencode-launch — unreadable environ is unverified, not clean ([0b3bc93](https://github.com/tobbieswork/opencode-telegram-bot/commit/0b3bc93ec2e7fc93fa89219bb51ced97ff9f20ff))
* opencode-launch probe — unreadable environ is unverified, not clean ([440fb6d](https://github.com/tobbieswork/opencode-telegram-bot/commit/440fb6dfc7b46f6e57c30b383c48036653595ab0))
* reject all $ forms in sandbox exec (F3 $VAR command-word escape) ([0fcb14c](https://github.com/tobbieswork/opencode-telegram-bot/commit/0fcb14c906c34eb46638bb251b62a0a98a4b81d7))
* reject all $ forms in sandbox exec (F3 $VAR command-word escape) ([dfd81c5](https://github.com/tobbieswork/opencode-telegram-bot/commit/dfd81c599c9bff22837e7ccb860af2e506ba9a08))
* **release:** verify PR head content before auto-merge ([2efda69](https://github.com/tobbieswork/opencode-telegram-bot/commit/2efda69720c3171727cd0ead1b3bae16a4569559))
* **release:** verify PR head content before auto-merge ([af03d0c](https://github.com/tobbieswork/opencode-telegram-bot/commit/af03d0cd9201b2b8301be876b92e7caa3d166d72))
* review follow-ups — F7 sandbox binaries + ASR loopback guard ([27d1d3f](https://github.com/tobbieswork/opencode-telegram-bot/commit/27d1d3f8b1076bc7cd025634dc535da61aab4f08))
* review follow-ups — F7 sandbox binaries, ASR loopback guard, service env prefix, state re-read ([5968174](https://github.com/tobbieswork/opencode-telegram-bot/commit/5968174a8ef61414eef79eddb1d9ece0ccc1a4d4))
* sandbox exec F5 — path arguments must resolve inside the worktree ([8de9f31](https://github.com/tobbieswork/opencode-telegram-bot/commit/8de9f31b1ae338ed1710b13ccec44b44a98fb15d))
* sandbox exec F5+F6 — path containment + backslash escape ([6ded1be](https://github.com/tobbieswork/opencode-telegram-bot/commit/6ded1bea95366e6d60fb7bc845ebf9913240880b))
* sandbox exec F6 — backslash escapes bypassed the name blocklist ([6ee5826](https://github.com/tobbieswork/opencode-telegram-bot/commit/6ee5826383d50c0518684d8cb0419538797bcbed))
* send one recovery notice per DNS incident ([6e5bd62](https://github.com/tobbieswork/opencode-telegram-bot/commit/6e5bd621d30216337116a2f2f66451671302fae9))
* surface DNS resilience state in /health ([303214d](https://github.com/tobbieswork/opencode-telegram-bot/commit/303214d98df3ee6be750afada64d188f742d8be1))
* transport classifier — retry on raw ENETUNREACH errno ([e2fa975](https://github.com/tobbieswork/opencode-telegram-bot/commit/e2fa9754952dec73e9b6b3fc79c1e03196bd1aa1))
* **ux-file:** make report temp-file sequence process-wide ([2ca3dd3](https://github.com/tobbieswork/opencode-telegram-bot/commit/2ca3dd36b2b367f86071aa180394cd1e2f5d91f3))
* **ux-file:** make report temp-file sequence process-wide ([c380a01](https://github.com/tobbieswork/opencode-telegram-bot/commit/c380a012caadf5ef17afa9389d70917e8038f85b))

## [1.63.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.62.3...opencode-telegram-bot-v1.63.0) (2026-11-30)


### Features

* add dast-sprint phase (authenticated IDOR/BOLA) + /sprint command ([#396](https://github.com/tobbieswork/opencode-telegram-bot/issues/396)) ([e10f088](https://github.com/tobbieswork/opencode-telegram-bot/commit/e10f088961bc5be9753c3522b61ad69c90104096))

## [1.62.3](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.62.2...opencode-telegram-bot-v1.62.3) (2026-11-29)


### Bug Fixes

* serialize /security run state transitions per run (lost-update race) ([#392](https://github.com/tobbieswork/opencode-telegram-bot/issues/392)) ([b363281](https://github.com/tobbieswork/opencode-telegram-bot/commit/b363281f39447a434f42238459c746f6df29ba1b))

## [1.62.2](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.62.1...opencode-telegram-bot-v1.62.2) (2026-11-29)


### Bug Fixes

* skip setModel when the stored model is no longer in the live catalog ([#390](https://github.com/tobbieswork/opencode-telegram-bot/issues/390)) ([8c602d6](https://github.com/tobbieswork/opencode-telegram-bot/commit/8c602d6383f04ae43065113eec6c2b9db948832f))

## [1.62.1](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.62.0...opencode-telegram-bot-v1.62.1) (2026-11-29)


### Bug Fixes

* disable autoSelectFamily — IPv6-unreachable breaks happy-eyeballs fetch ([#388](https://github.com/tobbieswork/opencode-telegram-bot/issues/388)) ([6e0e75d](https://github.com/tobbieswork/opencode-telegram-bot/commit/6e0e75d1629ddbf90921dafc71004f4df4e5505e))

## [1.62.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.61.0...opencode-telegram-bot-v1.62.0) (2026-11-29)


### Features

* /security DAST phase — target/RoE validation + two-step confirm (security-team-agent T8) ([#386](https://github.com/tobbieswork/opencode-telegram-bot/issues/386)) ([561898a](https://github.com/tobbieswork/opencode-telegram-bot/commit/561898afcf5b1cfeb95f159a888727e826b21b93))

## [1.61.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.60.2...opencode-telegram-bot-v1.61.0) (2026-11-29)


### Features

* /security command + run state machine (security-team-agent T7) ([#384](https://github.com/tobbieswork/opencode-telegram-bot/issues/384)) ([5edd331](https://github.com/tobbieswork/opencode-telegram-bot/commit/5edd33170e8fe117589e77d5bb55d9a503a1c8f7))

## [1.60.2](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.60.1...opencode-telegram-bot-v1.60.2) (2026-11-28)


### Bug Fixes

* **browse:** resolve symlinks before the root-containment check ([#370](https://github.com/tobbieswork/opencode-telegram-bot/issues/370)) ([d224567](https://github.com/tobbieswork/opencode-telegram-bot/commit/d22456723ab8bb829bd793339e3b876917f8d300))

## [1.60.1](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.60.0...opencode-telegram-bot-v1.60.1) (2026-11-26)


### Bug Fixes

* report /cmd signal-kills distinctly instead of exit 1 ([2836133](https://github.com/tobbieswork/opencode-telegram-bot/commit/2836133f447d8c13d27e9fe8a82beef6e6d97d2f))
* report /cmd signal-kills distinctly instead of exit 1 ([bc1daea](https://github.com/tobbieswork/opencode-telegram-bot/commit/bc1daea514d0f923d01a9ba0daa2104e6fded968))

## [1.60.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.59.2...opencode-telegram-bot-v1.60.0) (2026-11-26)


### Features

* add /cmd shell command with two-step confirmation ([c8ef4c5](https://github.com/tobbieswork/opencode-telegram-bot/commit/c8ef4c5181cf9606f8b432b23f98f32ddfff5b3f))
* add /cmd shell command with two-step confirmation ([69614c5](https://github.com/tobbieswork/opencode-telegram-bot/commit/69614c5360d898cfec1aea76511bbf1d3473b7a3))

## [1.59.2](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.59.1...opencode-telegram-bot-v1.59.2) (2026-11-25)


### Bug Fixes

* **callback:** guard against InaccessibleMessage (Bot API 10.5) ([062279d](https://github.com/tobbieswork/opencode-telegram-bot/commit/062279d84005681fb1c32b40b8cacfedde3195e5))
* **callback:** guard against InaccessibleMessage (Bot API 10.5) ([9dfb8ff](https://github.com/tobbieswork/opencode-telegram-bot/commit/9dfb8ff14073b7500182f56b8d3dd5c0bc10f3c8))

## [1.59.1](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.59.0...opencode-telegram-bot-v1.59.1) (2026-11-22)


### Bug Fixes

* **redact:** mask HuggingFace, npm, and Stripe secret formats ([c80c622](https://github.com/tobbieswork/opencode-telegram-bot/commit/c80c62256163b20d3971990e2ca087f241a68b17))
* **redact:** mask HuggingFace, npm, Stripe secret formats ([d3505f5](https://github.com/tobbieswork/opencode-telegram-bot/commit/d3505f55be8837d92e92c48be18f09cf70d68efb))

## [1.59.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.58.0...opencode-telegram-bot-v1.59.0) (2026-11-21)


### Features

* raise /schedule every cap 168h→720h ([ed76f1e](https://github.com/tobbieswork/opencode-telegram-bot/commit/ed76f1e29108b82ea994766670d850facbd690c8))
* raise /schedule every cap from 168h to 720h (30 days) ([1b9bd67](https://github.com/tobbieswork/opencode-telegram-bot/commit/1b9bd671df0bf030fed3b6895b67487d049c16e0))

## [1.58.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.57.2...opencode-telegram-bot-v1.58.0) (2026-11-21)


### Features

* fold Telegram reply-quotes into the Manager prompt ([c42e989](https://github.com/tobbieswork/opencode-telegram-bot/commit/c42e9894397d024aa398cbcd37ec3905d7299091))
* fold Telegram reply-quotes into the Manager prompt ([e5dc79d](https://github.com/tobbieswork/opencode-telegram-bot/commit/e5dc79d962fa2d8528438efeea9bac507dd2a40c))

## [1.57.2](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.57.1...opencode-telegram-bot-v1.57.2) (2026-11-20)


### Bug Fixes

* block script interpreters and shells in sandbox exec ([5aef3ff](https://github.com/tobbieswork/opencode-telegram-bot/commit/5aef3ff99d3c1cc99f360df7a0c0d76fd9522c95))
* block script interpreters and shells in sandbox exec ([dfe37a2](https://github.com/tobbieswork/opencode-telegram-bot/commit/dfe37a28d26402929a387c22e4ca41be662860c8))
* unique report temp-file names (per-process sequence) ([dd5648b](https://github.com/tobbieswork/opencode-telegram-bot/commit/dd5648b05c475ee64f96af7220789c5336d93537))

## [1.57.1](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.57.0...opencode-telegram-bot-v1.57.1) (2026-11-20)


### Bug Fixes

* cache dashboard health probes (60s TTL) ([aaaa75e](https://github.com/tobbieswork/opencode-telegram-bot/commit/aaaa75e82164574770320dce67076bfbf76a5ffe))
* cache dashboard health probes (60s TTL) ([e366a5e](https://github.com/tobbieswork/opencode-telegram-bot/commit/e366a5e33ee9b6a930cf4a4c94550d8ce7610604))

## [1.57.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.56.0...opencode-telegram-bot-v1.57.0) (2026-11-20)


### Features

* read-only web dashboard with Login with Telegram (OIDC) ([189e790](https://github.com/tobbieswork/opencode-telegram-bot/commit/189e790492bd91d4233c0dee8a27d0e5499179c4))
* read-only web dashboard with Login with Telegram (OIDC) ([9c21872](https://github.com/tobbieswork/opencode-telegram-bot/commit/9c218724c5f73d16df2aaf76eac26c179f1178e2))

## [1.56.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.55.0...opencode-telegram-bot-v1.56.0) (2026-11-20)


### Features

* background workers (W0–W4) — topic-less workers + manager auto-decision ([fe2f753](https://github.com/tobbieswork/opencode-telegram-bot/commit/fe2f75392d83bb137270b8440356821cdac27536))
* manager bg/live policy + E2E smoke for background workers (W4) ([6edd12c](https://github.com/tobbieswork/opencode-telegram-bot/commit/6edd12c558c856d4df1c35ca60a35a599082a745))

## [1.55.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.54.2...opencode-telegram-bot-v1.55.0) (2026-11-20)


### Features

* log MCP bridge token at startup ([b54289b](https://github.com/tobbieswork/opencode-telegram-bot/commit/b54289b3bbbe21ae70f673a7c895ba21c457b3a1))
* log MCP bridge token at startup ([d66fce4](https://github.com/tobbieswork/opencode-telegram-bot/commit/d66fce4b39eed7597803aa0cd3144d9a291a99cf))

## [1.54.2](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.54.1...opencode-telegram-bot-v1.54.2) (2026-11-20)


### Bug Fixes

* **spec:** exclude S6.4 marker commits from Accept's commit selection ([6c3f9fa](https://github.com/tobbieswork/opencode-telegram-bot/commit/6c3f9facf05c5e0f38199e3a055e6dd9b54d40fc))
* **spec:** exclude S6.4 marker commits from Accept's commit selection ([69d16d3](https://github.com/tobbieswork/opencode-telegram-bot/commit/69d16d3ab50909042d298aadc9708dbb21a6830f))

## [1.54.1](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.54.0...opencode-telegram-bot-v1.54.1) (2026-11-20)


### Bug Fixes

* a completed canonical check with no recorded exit is a pass, not a fail ([ee0c8ce](https://github.com/tobbieswork/opencode-telegram-bot/commit/ee0c8cebb579ba2de18b28954f86036f5dd6564d))
* completed canonical check with no recorded exit is a pass ([8b3fb83](https://github.com/tobbieswork/opencode-telegram-bot/commit/8b3fb832c9fbde4447da2cbc2d410c4c0cb77a87))

## [1.54.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.53.0...opencode-telegram-bot-v1.54.0) (2026-11-20)


### Features

* chaptered on-demand diff view for large /wt diffs ([bc0f359](https://github.com/tobbieswork/opencode-telegram-bot/commit/bc0f359f09735d7e1bda6554250687a87032c774))
* chaptered on-demand diff view for large /wt diffs ([2bd2695](https://github.com/tobbieswork/opencode-telegram-bot/commit/2bd26959d61d95a80a22ee561127285ae2e4f256))

## [1.53.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.52.0...opencode-telegram-bot-v1.53.0) (2026-11-20)


### Features

* group /board workers by urgency ([af5a989](https://github.com/tobbieswork/opencode-telegram-bot/commit/af5a98977926c443bef1d69e741186dc4995d443))
* group /board workers by urgency (needs-you / in-progress / idle) ([360e8ad](https://github.com/tobbieswork/opencode-telegram-bot/commit/360e8ad58bb15bf9af5ace88c4900a86a2b6920b))

## [1.52.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.51.1...opencode-telegram-bot-v1.52.0) (2026-11-20)


### Features

* frame redo notes as review decisions (heading + verify-before-fix) ([0550124](https://github.com/tobbieswork/opencode-telegram-bot/commit/05501244e73a6a5de8940fb6b06fec084499b9b0))
* frame redo notes as review decisions (heading + verify-before-fix) ([6d187a6](https://github.com/tobbieswork/opencode-telegram-bot/commit/6d187a654961eb32f4b765b76aec1264725d31c1))

## [1.51.1](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.51.0...opencode-telegram-bot-v1.51.1) (2026-11-20)


### Bug Fixes

* re-peek worker before st.set to stop stale-spread clobber (3 sites) ([f5f9d82](https://github.com/tobbieswork/opencode-telegram-bot/commit/f5f9d8217b5dc95050dbfd5ed5834a6105a2492a))
* re-peek worker before st.set to stop stale-spread clobber (3 sites) ([9eb7822](https://github.com/tobbieswork/opencode-telegram-bot/commit/9eb782236cc5a3344217b66cea9bb1881b3fa209))

## [1.51.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.50.0...opencode-telegram-bot-v1.51.0) (2026-11-19)


### Features

* cancel button + clearer prompt for spec redo-note mode ([c055ce9](https://github.com/tobbieswork/opencode-telegram-bot/commit/c055ce9400ecaf03c4138fe6a3768392bf5c93dd))
* cancel button + clearer prompt for spec redo-note mode ([4097ab4](https://github.com/tobbieswork/opencode-telegram-bot/commit/4097ab444ddeedde40461792ebad433e7dd21469))

## [1.50.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.49.0...opencode-telegram-bot-v1.50.0) (2026-11-19)


### Features

* add disk probe to /health ([0eaccac](https://github.com/tobbieswork/opencode-telegram-bot/commit/0eaccacb41260b65a1ad59b9dbf0d08d25e681d7))
* nightly state backup to private repo with 7-generation pruning ([bc32011](https://github.com/tobbieswork/opencode-telegram-bot/commit/bc32011c8b68458bcbb473e5aa72e5caf825b27b))
* rotate audit log to dated archives with 14-file retention ([9f265ea](https://github.com/tobbieswork/opencode-telegram-bot/commit/9f265ea1800595222ac29f98a74a9919e6080355))
* scale hardening T1-T4 (state backup, audit archive, health disk probe, data-flow doc) ([96c3c0f](https://github.com/tobbieswork/opencode-telegram-bot/commit/96c3c0ff9889111d74d2753545a3140e5da8619e))

## [1.49.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.48.1...opencode-telegram-bot-v1.49.0) (2026-11-19)


### Features

* ocr-hardening T5 (input-fingerprint re-run guard) ([3536cc8](https://github.com/tobbieswork/opencode-telegram-bot/commit/3536cc898a49f464c6215bf34b3cb149e6f0a138))

## [1.48.1](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.48.0...opencode-telegram-bot-v1.48.1) (2026-11-19)


### Bug Fixes

* give the S8 smoke fixture no-op gate scripts (typecheck + test:unit) ([747ba31](https://github.com/tobbieswork/opencode-telegram-bot/commit/747ba316d80522a27882d58253f39e3c5ef771ba))
* S8 smoke fixture needs no-op gate scripts for T1's accept gate ([2b3b9e5](https://github.com/tobbieswork/opencode-telegram-bot/commit/2b3b9e573d7ae35c28ecd6d66482bc6d1a4d2bdd))

## [1.48.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.47.2...opencode-telegram-bot-v1.48.0) (2026-11-19)


### Features

* fixed spec-worker report schema (brief + host parse + checkpoint card) ([439e36c](https://github.com/tobbieswork/opencode-telegram-bot/commit/439e36c7d301eb1aa48081f176cd4e9285478e00))
* host-side accept gate (typecheck + test:unit) in specAccept ([aa2dfb1](https://github.com/tobbieswork/opencode-telegram-bot/commit/aa2dfb174661b982cbad52e9ddcf0cce9a0952f5))
* ocr-hardening T1-T5 (accept gate, report schema, tool discipline, review guardrail, re-run guard) ([e1a7d11](https://github.com/tobbieswork/opencode-telegram-bot/commit/e1a7d11afc943946ce101db693fae1ae70856743))
* review-code skill coverage guardrail + citation check ([f298704](https://github.com/tobbieswork/opencode-telegram-bot/commit/f298704e2683334fc31d7199e8e165e14423e75d))
* tool-discipline budget lines in the spec worker brief ([6e252b0](https://github.com/tobbieswork/opencode-telegram-bot/commit/6e252b0a2958f79f10c162f502fcd0a04073a81e))

## [1.47.2](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.47.1...opencode-telegram-bot-v1.47.2) (2026-11-19)


### Bug Fixes

* register the spcauto: callback (Auto-run next button was dead) ([6f03d4a](https://github.com/tobbieswork/opencode-telegram-bot/commit/6f03d4a5c1df9ce930dead86f28ce275fbb437a6))
* register the spcauto: callback (Auto-run next button was dead) ([551a4d1](https://github.com/tobbieswork/opencode-telegram-bot/commit/551a4d12781651c7864fdd6266c77ba8312feb39))

## [1.47.1](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.47.0...opencode-telegram-bot-v1.47.1) (2026-11-18)


### Bug Fixes

* chunk &gt;4096-char sendMessage text (no more ❌ Lỗi on long replies) ([aa3e224](https://github.com/tobbieswork/opencode-telegram-bot/commit/aa3e224b2b53683f7727ea3110059dd84c3f7d5f))
* chunk &gt;4096-char sendMessage text into well-formed HTML chunks ([9e8ab5b](https://github.com/tobbieswork/opencode-telegram-bot/commit/9e8ab5b6e484a1049e3c553c5f1bf0d97e061de4))

## [1.47.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.46.2...opencode-telegram-bot-v1.47.0) (2026-11-18)


### Features

* callback-registry spec — all 35 prefixes in the typed registry ([f67625e](https://github.com/tobbieswork/opencode-telegram-bot/commit/f67625e61faf8b2342c300e888216cb2b15ef0b2))
* migrate the remaining 14 callback prefixes and remove the legacy chain (T6) ([6d2de8f](https://github.com/tobbieswork/opencode-telegram-bot/commit/6d2de8f466ade606f3608e5f5d3f006b5479bedd))

## [1.46.2](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.46.1...opencode-telegram-bot-v1.46.2) (2026-11-18)


### Bug Fixes

* specAccept refuses runs whose newest worker commit predates the run start ([7562fd3](https://github.com/tobbieswork/opencode-telegram-bot/commit/7562fd3361b5a3e1b4dacd374cfb7f07b3fa61d3))
* specAccept refuses runs whose newest worker commit predates the run start ([858fd78](https://github.com/tobbieswork/opencode-telegram-bot/commit/858fd78f7305ccdd4943e1e309e4b6190c5a1e8a))

## [1.46.1](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.46.0...opencode-telegram-bot-v1.46.1) (2026-11-18)


### Bug Fixes

* scope checkpoint outcome to canonical verify checks ([2471e1a](https://github.com/tobbieswork/opencode-telegram-bot/commit/2471e1aaa13579d86a04f3962276c04daec33227))
* scope checkpoint outcome to canonical verify checks ([7433b76](https://github.com/tobbieswork/opencode-telegram-bot/commit/7433b761b5fdd7e3040897fb691165f389ad9ef8))

## [1.46.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.45.1...opencode-telegram-bot-v1.46.0) (2026-11-18)


### Features

* auto-hide stale quick-reply keyboards ([0102fd0](https://github.com/tobbieswork/opencode-telegram-bot/commit/0102fd0eee5853f4b43058167243311afcf28f66))
* auto-hide stale quick-reply keyboards ([d0ac632](https://github.com/tobbieswork/opencode-telegram-bot/commit/d0ac63240d2e231e21367a2a678822536320975b))

## [1.45.1](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.45.0...opencode-telegram-bot-v1.45.1) (2026-11-18)


### Bug Fixes

* correct Vietnamese wording "hẵng" to "hãy" ([5157517](https://github.com/tobbieswork/opencode-telegram-bot/commit/51575173e8aadb83073b9732b017b06d920ee254))
* correct Vietnamese wording "hẵng" to "hãy" in task-running toasts ([696e456](https://github.com/tobbieswork/opencode-telegram-bot/commit/696e4562aeac60dbb5511c6d8ef3e6475f68112b))

## [1.45.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.44.3...opencode-telegram-bot-v1.45.0) (2026-11-18)


### Features

* T2 — typed callback registry with registry-first dispatch ([2994d21](https://github.com/tobbieswork/opencode-telegram-bot/commit/2994d21db58ff7b8cfac1e0454e3df7b6f9730fd))

## [1.44.3](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.44.2...opencode-telegram-bot-v1.44.3) (2026-11-18)


### Bug Fixes

* watch smoke scenario races fast turns (tap /watch mid-turn) ([67bda46](https://github.com/tobbieswork/opencode-telegram-bot/commit/67bda46fd4b7dbf5708f2a0faecdae33331a1b9d))
* watch smoke scenario taps /watch mid-turn (poll sessionState, not a fixed 2.5s sleep) ([b9e006b](https://github.com/tobbieswork/opencode-telegram-bot/commit/b9e006bb1d1c039522ced92da7a402ccd4310359))

## [1.44.2](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.44.1...opencode-telegram-bot-v1.44.2) (2026-11-18)


### Bug Fixes

* spec_auto tool reports refused accepts ([9c120df](https://github.com/tobbieswork/opencode-telegram-bot/commit/9c120df9e679c4dd8a6f0870e4461926068d2c75))
* spec_auto tool reports refused accepts (specAuto returns the accept result) ([0f422f8](https://github.com/tobbieswork/opencode-telegram-bot/commit/0f422f82c191a19b0e492ea73eae2a37b0e8bf15))

## [1.44.1](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.44.0...opencode-telegram-bot-v1.44.1) (2026-11-18)


### Bug Fixes

* spec manager tools get the real Bot via a Host back-reference (this.h is a Host object, not the Bot) ([dc68eb6](https://github.com/tobbieswork/opencode-telegram-bot/commit/dc68eb6884edb00d3469d00c1c4be450cca89237))
* spec manager tools need the real Bot (Host back-reference) ([df60dc3](https://github.com/tobbieswork/opencode-telegram-bot/commit/df60dc3eb510227b63e34f26d39266c6f704fbb0))

## [1.44.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.43.0...opencode-telegram-bot-v1.44.0) (2026-11-18)


### Features

* expose the spec pipeline to the Manager via MCP tools ([7ff69b5](https://github.com/tobbieswork/opencode-telegram-bot/commit/7ff69b560ee851e8a390ee47f93d869b4474d4de))
* expose the spec pipeline to the Manager via MCP tools (spec_list, spec_run, spec_accept, spec_auto) ([bcf9ef9](https://github.com/tobbieswork/opencode-telegram-bot/commit/bcf9ef9a29003ef5ed156762e107e0c2f386ce43))

## [1.43.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.42.1...opencode-telegram-bot-v1.43.0) (2026-11-18)


### Features

* /spec list — split specs into in-progress and done groups ([da97219](https://github.com/tobbieswork/opencode-telegram-bot/commit/da9721903dbadcd5340ca050e7e15273c58751af))
* /spec list — split specs into in-progress and done groups ([599202d](https://github.com/tobbieswork/opencode-telegram-bot/commit/599202df6c439210358c1acf3263828dfecc0324))

## [1.42.1](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.42.0...opencode-telegram-bot-v1.42.1) (2026-11-18)


### Bug Fixes

* question relay — submit card keeps questions + labels; typed answer no longer requires a reply ([7b7fc00](https://github.com/tobbieswork/opencode-telegram-bot/commit/7b7fc001e98be57f4e1ad2169063a5d49900ba5b))
* question relay — submit card keeps questions + labels; typed answer no longer requires a reply ([85a3f48](https://github.com/tobbieswork/opencode-telegram-bot/commit/85a3f489361429dc20bbebf151ec37dbc04f61c5))

## [1.42.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.41.2...opencode-telegram-bot-v1.42.0) (2026-11-18)


### Features

* auto run-next mode for spec checkpoints (S6.5) ([f638f62](https://github.com/tobbieswork/opencode-telegram-bot/commit/f638f626ef2a0c9562bdb63c2fe59701aed8e48d))
* auto run-next mode for spec checkpoints (S6.5) ([6f35e1c](https://github.com/tobbieswork/opencode-telegram-bot/commit/6f35e1c94bbeb295a033bb5ce2709eec3289553e))

## [1.41.2](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.41.1...opencode-telegram-bot-v1.41.2) (2026-11-17)


### Bug Fixes

* S8 smoke scenario — re-pin working directory before /spec ([9b32b98](https://github.com/tobbieswork/opencode-telegram-bot/commit/9b32b98662631327ddb143f1a7308277555e9463))
* S8 smoke scenario — re-pin working directory before /spec ([5947324](https://github.com/tobbieswork/opencode-telegram-bot/commit/5947324bea66d76ece8665d86fcab7b53c514965))

## [1.41.1](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.41.0...opencode-telegram-bot-v1.41.1) (2026-11-17)


### Bug Fixes

* un-draft spec PRs via gh pr ready ([4cd9b1c](https://github.com/tobbieswork/opencode-telegram-bot/commit/4cd9b1c17b3fce897bbacb46bbd38f192f5aceb2))
* un-draft spec PRs via gh pr ready (REST PATCH silently ignores draft:false) ([c6551ff](https://github.com/tobbieswork/opencode-telegram-bot/commit/c6551ff99a73d76be010e14c63b6e02d28519f98))

## [1.41.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.40.1...opencode-telegram-bot-v1.41.0) (2026-11-17)


### Features

* Throwaway E2E spec ([1a0e9cb](https://github.com/tobbieswork/opencode-telegram-bot/commit/1a0e9cb6a09a40df45b18fe2180a347a1cf95c94))

## [1.40.1](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.40.0...opencode-telegram-bot-v1.40.1) (2026-11-17)


### Bug Fixes

* write gh api request body to a temp file (--input takes a path) ([030888e](https://github.com/tobbieswork/opencode-telegram-bot/commit/030888e86ce254d331732fbf5c04dee05350a89e))
* write gh api request body to a temp file (--input takes a path) ([5a1189b](https://github.com/tobbieswork/opencode-telegram-bot/commit/5a1189b1016dd9cd250e16f7762bc9cd186315f9))

## [1.40.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.39.0...opencode-telegram-bot-v1.40.0) (2026-11-17)


### Features

* spec PR flow (draft PR, ready, post-merge clean up) ([b21fc74](https://github.com/tobbieswork/opencode-telegram-bot/commit/b21fc74eb96f248224086f3dd74de3670fe4729b))
* **spec:** S7 pull-request flow (draft PR, ready, post-merge clean up) ([8c94ad4](https://github.com/tobbieswork/opencode-telegram-bot/commit/8c94ad43f48bf18d01aece8e43bda297d9743e38))

## [1.39.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.38.1...opencode-telegram-bot-v1.39.0) (2026-11-17)


### Features

* add S6 checkpoint controls (accept, redo with note, stop) ([#254](https://github.com/tobbieswork/opencode-telegram-bot/issues/254)) ([6a38bc0](https://github.com/tobbieswork/opencode-telegram-bot/commit/6a38bc03f278da5ddd8febcf1671f9de3bb1c135))

## [1.38.1](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.38.0...opencode-telegram-bot-v1.38.1) (2026-11-17)


### Bug Fixes

* spec re-run frees the name of a finished previous worker ([#251](https://github.com/tobbieswork/opencode-telegram-bot/issues/251)) ([798ef0b](https://github.com/tobbieswork/opencode-telegram-bot/commit/798ef0b0ded2ca10f0ae1b0a590e9ac6b1277a80))

## [1.38.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.37.2...opencode-telegram-bot-v1.38.0) (2026-11-17)


### Features

* retry-aware checkpoint classification (last occurrence per check wins) ([#249](https://github.com/tobbieswork/opencode-telegram-bot/issues/249)) ([8387d1e](https://github.com/tobbieswork/opencode-telegram-bot/commit/8387d1e03545b260f4790989c7b3ec1d50c77e87))

## [1.37.2](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.37.1...opencode-telegram-bot-v1.37.2) (2026-11-16)


### Bug Fixes

* retry the spec worker launch across network blips ([#246](https://github.com/tobbieswork/opencode-telegram-bot/issues/246)) ([1a3b520](https://github.com/tobbieswork/opencode-telegram-bot/commit/1a3b520abcd9d79f6d8cff4944ae879f85caeebc))
* spec name gate + correct double-spawn guard in specRunSpawn ([#248](https://github.com/tobbieswork/opencode-telegram-bot/issues/248)) ([73910a3](https://github.com/tobbieswork/opencode-telegram-bot/commit/73910a3d480bc565ff116803f9c22a5a2d247623))

## [1.37.1](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.37.0...opencode-telegram-bot-v1.37.1) (2026-11-16)


### Bug Fixes

* spec tap survives a failed callback answer ([#244](https://github.com/tobbieswork/opencode-telegram-bot/issues/244)) ([f0f6228](https://github.com/tobbieswork/opencode-telegram-bot/commit/f0f6228288c247d4e33b5693cb1233c09ede7072))

## [1.37.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.36.0...opencode-telegram-bot-v1.37.0) (2026-11-16)


### Features

* checkpoint card for finished spec runs (spec-to-tasks S5) ([#242](https://github.com/tobbieswork/opencode-telegram-bot/issues/242)) ([fae8b17](https://github.com/tobbieswork/opencode-telegram-bot/commit/fae8b17cef93eefd4a37b151e80c99ef4e8e3589))

## [1.36.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.35.0...opencode-telegram-bot-v1.36.0) (2026-11-16)


### Features

* one-shot maintenance hook to delete orphaned topics at startup ([60dd8b0](https://github.com/tobbieswork/opencode-telegram-bot/commit/60dd8b0c64517c86584abab82a0d1ec16c6e75f0))
* one-shot maintenance hook to delete orphaned topics at startup ([0674cc9](https://github.com/tobbieswork/opencode-telegram-bot/commit/0674cc957234eea48c0f97cdea48ae52594f372b))

## [1.35.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.34.0...opencode-telegram-bot-v1.35.0) (2026-11-16)


### Features

* run spec tasks on a dedicated branch (spec-to-tasks S4) ([#237](https://github.com/tobbieswork/opencode-telegram-bot/issues/237)) ([4775787](https://github.com/tobbieswork/opencode-telegram-bot/commit/4775787bd25c002812cc3f7ef47969773117dd9d))

## [1.34.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.33.0...opencode-telegram-bot-v1.34.0) (2026-11-16)


### Features

* spec task prompt builder (spec-to-tasks S3) ([#233](https://github.com/tobbieswork/opencode-telegram-bot/issues/233)) ([af1c2da](https://github.com/tobbieswork/opencode-telegram-bot/commit/af1c2da7f138dbb57025df6279234af07441dbf6))

## [1.33.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.32.0...opencode-telegram-bot-v1.33.0) (2026-11-16)


### Features

* /spec list and detail (spec-to-tasks S2) ([#230](https://github.com/tobbieswork/opencode-telegram-bot/issues/230)) ([cc00ab1](https://github.com/tobbieswork/opencode-telegram-bot/commit/cc00ab16ade649f4066ecfa9dd9af82524c46832))

## [1.32.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.31.1...opencode-telegram-bot-v1.32.0) (2026-11-16)


### Features

* show per-style descriptions in the /style list ([#227](https://github.com/tobbieswork/opencode-telegram-bot/issues/227)) ([612b641](https://github.com/tobbieswork/opencode-telegram-bot/commit/612b641ce1a5bf5c48beb9fb3c8eb51d60bf8fa8))

## [1.31.1](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.31.0...opencode-telegram-bot-v1.31.1) (2026-11-16)


### Bug Fixes

* spec parser — expand reqId ranges, multi-line requirements, fence-aware scanning ([#225](https://github.com/tobbieswork/opencode-telegram-bot/issues/225)) ([da3ca13](https://github.com/tobbieswork/opencode-telegram-bot/commit/da3ca135b6e23a7160cd1be1d1d9529902c806ba))

## [1.31.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.30.5...opencode-telegram-bot-v1.31.0) (2026-11-16)


### Features

* spec parser for the spec-to-tasks flow (S1) ([#223](https://github.com/tobbieswork/opencode-telegram-bot/issues/223)) ([d9cd9d5](https://github.com/tobbieswork/opencode-telegram-bot/commit/d9cd9d5bf885fc076e91f0fe8eaff992be812cf1))

## [1.30.5](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.30.4...opencode-telegram-bot-v1.30.5) (2026-11-16)


### Bug Fixes

* decode added reaction by diffing old and new lists ([#216](https://github.com/tobbieswork/opencode-telegram-bot/issues/216)) ([9cb0567](https://github.com/tobbieswork/opencode-telegram-bot/commit/9cb0567533bb42a395540397308bf164e504501b))
* keep permission prompts retryable when the reply or card send fails ([#218](https://github.com/tobbieswork/opencode-telegram-bot/issues/218)) ([ab61303](https://github.com/tobbieswork/opencode-telegram-bot/commit/ab613034403c2b0ab9b064418a4a1309262b9604))
* stop the running turn and validate the target in /use ([#217](https://github.com/tobbieswork/opencode-telegram-bot/issues/217)) ([316e1fb](https://github.com/tobbieswork/opencode-telegram-bot/commit/316e1fb43588cbe426bc1de48e8e81fb777088df))

## [1.30.4](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.30.3...opencode-telegram-bot-v1.30.4) (2026-11-16)


### Bug Fixes

* escape the /models footer id placeholder ([#213](https://github.com/tobbieswork/opencode-telegram-bot/issues/213)) ([8cd7cde](https://github.com/tobbieswork/opencode-telegram-bot/commit/8cd7cde97ada4790324a0f54e6c2cf0dd0326c36))

## [1.30.3](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.30.2...opencode-telegram-bot-v1.30.3) (2026-11-16)


### Bug Fixes

* escape untrusted text in HTML-mode messages ([#210](https://github.com/tobbieswork/opencode-telegram-bot/issues/210)) ([ec9d626](https://github.com/tobbieswork/opencode-telegram-bot/commit/ec9d62644ff76c5e06c8f16ceaa6ee58adfa0184))
* only reset event-loop backoff after the first real event ([#208](https://github.com/tobbieswork/opencode-telegram-bot/issues/208)) ([72b4019](https://github.com/tobbieswork/opencode-telegram-bot/commit/72b4019f2cb5b56c2d45622065745627fbc5d660))
* protect markdown link URLs from emphasis passes ([#209](https://github.com/tobbieswork/opencode-telegram-bot/issues/209)) ([fd9bd7d](https://github.com/tobbieswork/opencode-telegram-bot/commit/fd9bd7da89b92e9f54b2919e635dd05ea5e4f0bd))
* schedule every-Nh correctly for N &gt;= 24 ([#207](https://github.com/tobbieswork/opencode-telegram-bot/issues/207)) ([0bdfc80](https://github.com/tobbieswork/opencode-telegram-bot/commit/0bdfc801f427fe78caf6534b798769585f23ab11)), closes [#153](https://github.com/tobbieswork/opencode-telegram-bot/issues/153)
* serialize worktree isolation decision per repo ([#211](https://github.com/tobbieswork/opencode-telegram-bot/issues/211)) ([85dda22](https://github.com/tobbieswork/opencode-telegram-bot/commit/85dda221c281b30f386dc628f25bb6ec8e3713c2))

## [1.30.2](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.30.1...opencode-telegram-bot-v1.30.2) (2026-11-16)


### Bug Fixes

* announce merged for PRs previously seen open ([#202](https://github.com/tobbieswork/opencode-telegram-bot/issues/202)) ([d05f837](https://github.com/tobbieswork/opencode-telegram-bot/commit/d05f837d7acab98c5bf99ebb6d3b521ba8dc6d84))
* preserve corrupt state files and log save errors ([#203](https://github.com/tobbieswork/opencode-telegram-bot/issues/203)) ([a9c9111](https://github.com/tobbieswork/opencode-telegram-bot/commit/a9c911171034f318ff82e16be72c29c2cb732acf))
* purge worktrees whose directory is already gone ([#204](https://github.com/tobbieswork/opencode-telegram-bot/issues/204)) ([5acaa7e](https://github.com/tobbieswork/opencode-telegram-bot/commit/5acaa7e45331ff50b37b9c77058d3e90eb0d9248))
* refuse worktree removal when another conv still uses it ([#205](https://github.com/tobbieswork/opencode-telegram-bot/issues/205)) ([46b4672](https://github.com/tobbieswork/opencode-telegram-bot/commit/46b4672f02de6572ce94aa14956eb7211db0eeb8))

## [1.30.1](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.30.0...opencode-telegram-bot-v1.30.1) (2026-11-15)


### Bug Fixes

* mask JWT bearer tokens in the redact guard ([#200](https://github.com/tobbieswork/opencode-telegram-bot/issues/200)) ([8e1321a](https://github.com/tobbieswork/opencode-telegram-bot/commit/8e1321a33a92dc284168e3098cd5b42e438ed02e))

## [1.30.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.29.2...opencode-telegram-bot-v1.30.0) (2026-11-14)


### Features

* accept style numbers in /style ([#198](https://github.com/tobbieswork/opencode-telegram-bot/issues/198)) ([2630c86](https://github.com/tobbieswork/opencode-telegram-bot/commit/2630c86c373f4cf0ac92fe22a21aae9c3dafdc85))

## [1.29.2](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.29.1...opencode-telegram-bot-v1.29.2) (2026-11-14)


### Bug Fixes

* make /style usage hint HTML-safe so the command responds ([#196](https://github.com/tobbieswork/opencode-telegram-bot/issues/196)) ([4060876](https://github.com/tobbieswork/opencode-telegram-bot/commit/406087667065b80cda080bfe0bd0d5629c0ac396))

## [1.29.1](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.29.0...opencode-telegram-bot-v1.29.1) (2026-11-14)


### Bug Fixes

* classify provider 5xx as a transient wait-and-retry error ([#194](https://github.com/tobbieswork/opencode-telegram-bot/issues/194)) ([a43e684](https://github.com/tobbieswork/opencode-telegram-bot/commit/a43e6846d25d6366a30022a7ac24da97a569a41b))

## [1.29.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.28.0...opencode-telegram-bot-v1.29.0) (2026-11-14)


### Features

* add /style output-style command (per-user, 5 styles) ([#192](https://github.com/tobbieswork/opencode-telegram-bot/issues/192)) ([d2479fe](https://github.com/tobbieswork/opencode-telegram-bot/commit/d2479fe835b6b69dfc50a6439edb0ae9bca50ddc))

## [1.28.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.27.0...opencode-telegram-bot-v1.28.0) (2026-11-13)


### Features

* add Watch button to the Working indicator line ([#190](https://github.com/tobbieswork/opencode-telegram-bot/issues/190)) ([0f2ba6b](https://github.com/tobbieswork/opencode-telegram-bot/commit/0f2ba6b6a86506935fac5a8ee6cc7458de4dd120))

## [1.27.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.26.0...opencode-telegram-bot-v1.27.0) (2026-11-13)


### Features

* treat caption-less stickers as their emoji (Bot API 7.0+) ([f99e60c](https://github.com/tobbieswork/opencode-telegram-bot/commit/f99e60c1ce5e0b2b7a9e77666d9f9e6700e321fc))
* treat caption-less stickers as their emoji (Bot API 7.0+) ([09f26dc](https://github.com/tobbieswork/opencode-telegram-bot/commit/09f26dc8fb3cb67cc21d0878a0d5312e08d8fa89))

## [1.26.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.25.0...opencode-telegram-bot-v1.26.0) (2026-11-13)


### Features

* private-chat topic deep-links + 3 next-step/rotation review nits ([b913e76](https://github.com/tobbieswork/opencode-telegram-bot/commit/b913e7642a82ba6d5a1f39d72381c39ae9d56e19))
* private-chat topic deep-links + 3 next-step/rotation review nits ([0f377cd](https://github.com/tobbieswork/opencode-telegram-bot/commit/0f377cd10e67db1c94046057a33fe26508e6cdb1))

## [1.25.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.24.0...opencode-telegram-bot-v1.25.0) (2026-11-13)


### Features

* /watch live update loop, auto-stops and card buttons ([e82cc12](https://github.com/tobbieswork/opencode-telegram-bot/commit/e82cc12a88146b12378ba1890e769c61c6dc8bb3))
* add /watch command and config ([a68af4b](https://github.com/tobbieswork/opencode-telegram-bot/commit/a68af4b70bf72ef26d649ffeac3770396d402e04))
* add /watch pure core and W0 findings ([3e3548b](https://github.com/tobbieswork/opencode-telegram-bot/commit/3e3548b1dc033f2ab3f0eb5532d5e0e95ab4a3d4))
* wire the /watch card's "Stop task" button (W4) ([17a608b](https://github.com/tobbieswork/opencode-telegram-bot/commit/17a608bb4d8d97716db6fe82f21674f5b8a4e690))
* wire the /watch card's "Stop task" button (W4) ([ca9de90](https://github.com/tobbieswork/opencode-telegram-bot/commit/ca9de905b31314b8513c4411558b224aceea4ad3))

## [1.24.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.23.1...opencode-telegram-bot-v1.24.0) (2026-11-13)


### Features

* retry transport-level Telegram API failures ([a96ac2e](https://github.com/tobbieswork/opencode-telegram-bot/commit/a96ac2ed71cb83d5c26de613fe04c2df3c48ab62))
* retry transport-level Telegram API failures ([269ae5c](https://github.com/tobbieswork/opencode-telegram-bot/commit/269ae5cb4f5b549e29c28cedb134d2eca5721e0c))

## [1.23.1](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.23.0...opencode-telegram-bot-v1.23.1) (2026-11-12)


### Bug Fixes

* workers mirror their task language (EN tasks pinned to English) ([e63bae1](https://github.com/tobbieswork/opencode-telegram-bot/commit/e63bae19173f3bcc362556a6e21bcc0b3aeb91b8))
* workers mirror their task language (EN tasks pinned to English) ([f50c65d](https://github.com/tobbieswork/opencode-telegram-bot/commit/f50c65d9dc016414d616fa6da2dd64d5f3733ef2))

## [1.23.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.22.2...opencode-telegram-bot-v1.23.0) (2026-11-12)


### Features

* manager board offers per-worker topic-jump buttons ([7262e2e](https://github.com/tobbieswork/opencode-telegram-bot/commit/7262e2ea9d59d0427a3afd789d2e7318f9419831))
* manager board offers per-worker topic-jump buttons ([e429aa6](https://github.com/tobbieswork/opencode-telegram-bot/commit/e429aa6143b2c1e2a2fd8704375a7fb285101829))

## [1.22.2](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.22.1...opencode-telegram-bot-v1.22.2) (2026-11-12)


### Bug Fixes

* worker Review button uses git fingerprints like the plain-session row ([04836d3](https://github.com/tobbieswork/opencode-telegram-bot/commit/04836d3dce027583aaa49fea9828424b5b289e3b))
* worker Review button uses git fingerprints like the plain-session row ([559d22b](https://github.com/tobbieswork/opencode-telegram-bot/commit/559d22be222b5e76d36a32c1d45c0359c2b978cd))

## [1.22.1](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.22.0...opencode-telegram-bot-v1.22.1) (2026-11-12)


### Bug Fixes

* stop the Review button showing after every long build turn ([ffae229](https://github.com/tobbieswork/opencode-telegram-bot/commit/ffae229e3feae5ab103d34363894fa7f43204651))

## [1.22.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.21.4...opencode-telegram-bot-v1.22.0) (2026-11-12)


### Features

* load the bot token from a systemd credential or file ([7b06539](https://github.com/tobbieswork/opencode-telegram-bot/commit/7b06539270af78ed8edf60a18365960ada983376))

## [1.21.4](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.21.3...opencode-telegram-bot-v1.21.4) (2026-11-12)


### Bug Fixes

* stop claiming an overflowed session can't continue ([e44355b](https://github.com/tobbieswork/opencode-telegram-bot/commit/e44355bcb8d2f0c5edd1d71c87e443f15cd8fb8b))
* stop claiming an overflowed session can't continue ([e4e6e8f](https://github.com/tobbieswork/opencode-telegram-bot/commit/e4e6e8f8b37949461a8aaac2122539b6680651c2))

## [1.21.3](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.21.2...opencode-telegram-bot-v1.21.3) (2026-11-12)


### Bug Fixes

* auto-reject permission prompts when the reminder budget is exhausted ([8a220f0](https://github.com/tobbieswork/opencode-telegram-bot/commit/8a220f09339c8e9e6d3e6e0dc91f0ce584d35117))
* auto-reject permission prompts when the reminder budget is exhausted ([bcfdc6a](https://github.com/tobbieswork/opencode-telegram-bot/commit/bcfdc6aeb86b660f28c10080f94cc9b447984084))

## [1.21.2](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.21.1...opencode-telegram-bot-v1.21.2) (2026-11-12)


### Bug Fixes

* **quick-replies:** re-pin sessions when the instruction text changes ([d5f7239](https://github.com/tobbieswork/opencode-telegram-bot/commit/d5f72399d0347d2a12471a16c80561d7a182490c))
* **quick-replies:** re-pin sessions when the instruction text changes ([7fecf72](https://github.com/tobbieswork/opencode-telegram-bot/commit/7fecf7278755c97b0d31ab6385b463181de0ada3))

## [1.21.1](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.21.0...opencode-telegram-bot-v1.21.1) (2026-11-12)


### Bug Fixes

* **quick-replies:** tuned instruction — explicit triggers + worked example ([a79b4f3](https://github.com/tobbieswork/opencode-telegram-bot/commit/a79b4f3396f64d49ca5737e4359de17464d0e6f9))
* **quick-replies:** tuned instruction — explicit triggers + worked example ([4315889](https://github.com/tobbieswork/opencode-telegram-bot/commit/4315889de54938793368b473c291035303d0b081))

## [1.21.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.20.1...opencode-telegram-bot-v1.21.0) (2026-11-12)


### Features

* quick replies — model-written next-step buttons ([a3a8431](https://github.com/tobbieswork/opencode-telegram-bot/commit/a3a8431440e83ad0f247e938d7f4af4c5b865c0a))
* **quick-replies:** R1 extractOptionsMarker parser ([00cc030](https://github.com/tobbieswork/opencode-telegram-bot/commit/00cc0309bfea876920efdcd5c329448287c8406d))
* **quick-replies:** R2 config + [OPTIONS] instruction pin ([5d8a950](https://github.com/tobbieswork/opencode-telegram-bot/commit/5d8a950fcb94f3c9cf6ce02f130295bda9003364))
* **quick-replies:** R3 tap routing, rendering, precedence, audit ([b71524c](https://github.com/tobbieswork/opencode-telegram-bot/commit/b71524c8f2533f92ce93b1ddfc86433d98d7f67f))

## [1.20.1](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.20.0...opencode-telegram-bot-v1.20.1) (2026-11-12)


### Bug Fixes

* escape English placeholders in /board, /spawn, /kill HTML messages ([b8da154](https://github.com/tobbieswork/opencode-telegram-bot/commit/b8da15410d8b4d7b345886b0db4cc3fb3deaecae))
* escape English placeholders in /board, /spawn, /kill HTML messages ([5db3fb3](https://github.com/tobbieswork/opencode-telegram-bot/commit/5db3fb34334e49764a04eac0dffa285a5b611b70))

## [1.20.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.19.0...opencode-telegram-bot-v1.20.0) (2026-11-12)


### Features

* add next-step Board and New-session-keep-context buttons ([b99f000](https://github.com/tobbieswork/opencode-telegram-bot/commit/b99f000c701034b13a8581420ed750f080a1d9bb))
* add next-step Review button for writing workers ([c724bae](https://github.com/tobbieswork/opencode-telegram-bot/commit/c724baea262a3486ce32a775b1e4592aa196b930))
* add next-step suggestion engine (decide, rule table, registry) ([0da85ff](https://github.com/tobbieswork/opencode-telegram-bot/commit/0da85ff99a76ef4c9070a430eb080a180221b024))
* add nextstep_shown/nextstep_tap audit events + tap-rate script ([c2ccfaf](https://github.com/tobbieswork/opencode-telegram-bot/commit/c2ccfaf1305b7eadcdd24df3d080d92c673afb7e))
* add OPENCODE_TG_NEXT_STEPS / NEXT_MIN_SECS config for next-step buttons ([7557cb7](https://github.com/tobbieswork/opencode-telegram-bot/commit/7557cb745e7b60b6c7646a98dbc34dd9200371b7))
* next-step buttons (review / board / new-keep) on turn end ([56dd5ce](https://github.com/tobbieswork/opencode-telegram-bot/commit/56dd5ce56301d4e0f5374adc36219d79f9082ae9))
* wire next-step Review button for plain sessions ([a0e5592](https://github.com/tobbieswork/opencode-telegram-bot/commit/a0e55929a5be586794849a3aa68b491255fff69c))


### Bug Fixes

* show the Review button when the session report lists no files ([9b06005](https://github.com/tobbieswork/opencode-telegram-bot/commit/9b0600573d7f92a10752b607ad1e45c8cf516094))

## [1.19.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.18.0...opencode-telegram-bot-v1.19.0) (2026-11-12)


### Features

* queue and steer for messages sent while a turn is running ([#133](https://github.com/tobbieswork/opencode-telegram-bot/issues/133)) ([9d2baa2](https://github.com/tobbieswork/opencode-telegram-bot/commit/9d2baa28c5cd66b142ce35bc5abb4724fab13cf9))

## [1.18.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.17.1...opencode-telegram-bot-v1.18.0) (2026-11-10)


### Features

* add /health command for background subsystem status ([7667cb4](https://github.com/tobbieswork/opencode-telegram-bot/commit/7667cb41ea9824f47b292777145c0be7066bce9d))
* add append-only audit log for prompts, spawns and dispatches ([a572833](https://github.com/tobbieswork/opencode-telegram-bot/commit/a5728331d302a0727bae383a077d3efc1929789d))
* Phase 1 foundations (doc-sync, audit log, /health) ([e5e0735](https://github.com/tobbieswork/opencode-telegram-bot/commit/e5e073590e29702d766d7c49cfe0f36966c08286))

## [1.17.1](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.17.0...opencode-telegram-bot-v1.17.1) (2026-11-10)


### Bug Fixes

* stop leaked typing indicator on advisor thread/followup ([8a4e2c8](https://github.com/tobbieswork/opencode-telegram-bot/commit/8a4e2c89f20bb4da4465b2d24e720b17c8bc32c4))
* stop leaked typing indicator on advisor thread/followup ([c60f88e](https://github.com/tobbieswork/opencode-telegram-bot/commit/c60f88e5ac3a7433fc6a953589cc214cf2cdb94d))

## [1.17.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.16.2...opencode-telegram-bot-v1.17.0) (2026-11-08)


### Features

* **i18n:** localize remaining user-facing strings to EN ([e6ba143](https://github.com/tobbieswork/opencode-telegram-bot/commit/e6ba1434583f458b09a801bd54a8404a66804b0f))
* **i18n:** localize remaining user-facing strings to EN ([f669fdb](https://github.com/tobbieswork/opencode-telegram-bot/commit/f669fdb40f1e6b4bdb077a3bf2f5a769fd695f13))
* language-aware /autocomplete menu, /help card and command grid ([8df8f55](https://github.com/tobbieswork/opencode-telegram-bot/commit/8df8f55c066e8942098097aa98ab8c8670e41052))

## [1.16.2](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.16.1...opencode-telegram-bot-v1.16.2) (2026-11-08)


### Bug Fixes

* **sandbox:** block newline injection in exec + remove process.cwd() fallback ([#123](https://github.com/tobbieswork/opencode-telegram-bot/issues/123)) ([ed8b76b](https://github.com/tobbieswork/opencode-telegram-bot/commit/ed8b76b36bde9711072681eae2ac007440b40a48))

## [1.16.1](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.16.0...opencode-telegram-bot-v1.16.1) (2026-11-08)


### Bug Fixes

* **security:** redact secrets in sendContentSmart temp file body ([#121](https://github.com/tobbieswork/opencode-telegram-bot/issues/121)) ([b925719](https://github.com/tobbieswork/opencode-telegram-bot/commit/b925719a6311518feebf7185f44c22dec155829b))

## [1.16.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.15.0...opencode-telegram-bot-v1.16.0) (2026-11-07)


### Features

* **ux:** long worker reports sent as .md file attachment ([#119](https://github.com/tobbieswork/opencode-telegram-bot/issues/119)) ([8b8c3d2](https://github.com/tobbieswork/opencode-telegram-bot/commit/8b8c3d22f1be33dd175c02640e001c87566170ee))

## [1.15.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.14.0...opencode-telegram-bot-v1.15.0) (2026-11-07)


### Features

* **mcp:** register run_script tool in MCP bridge (zero-context wiring) ([#117](https://github.com/tobbieswork/opencode-telegram-bot/issues/117)) ([a06d0ea](https://github.com/tobbieswork/opencode-telegram-bot/commit/a06d0eaf4e35dac933537173461ad9ced9e29a1d))

## [1.14.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.13.1...opencode-telegram-bot-v1.14.0) (2026-11-07)


### Features

* **sandbox:** zero-context-cost worker script pipeline (3 slices) ([#115](https://github.com/tobbieswork/opencode-telegram-bot/issues/115)) ([1b2769c](https://github.com/tobbieswork/opencode-telegram-bot/commit/1b2769ca171c1dcb280eba2ec076600ef30e05de))

## [1.13.1](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.13.0...opencode-telegram-bot-v1.13.1) (2026-11-07)


### Bug Fixes

* type-safe STRINGS keys + user feedback on choice tap failure ([#113](https://github.com/tobbieswork/opencode-telegram-bot/issues/113)) ([9da3ae2](https://github.com/tobbieswork/opencode-telegram-bot/commit/9da3ae2ffa143468be5238e42695dfe3dc4907d2))

## [1.13.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.12.0...opencode-telegram-bot-v1.13.0) (2026-11-06)


### Features

* overnight improvements (anti-overflow, DoD re-inject, /usage footer, constraint-pinning) ([#110](https://github.com/tobbieswork/opencode-telegram-bot/issues/110)) ([baadb0c](https://github.com/tobbieswork/opencode-telegram-bot/commit/baadb0c9fe32192dae9d4c736deb9fff776b7c38))
* per-user language + perm relay + worker HTML + choice buttons + secret redaction ([#111](https://github.com/tobbieswork/opencode-telegram-bot/issues/111)) ([f7c2fb7](https://github.com/tobbieswork/opencode-telegram-bot/commit/f7c2fb7fd27e51272839c04946ae0445ce881694))

## [1.12.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.11.1...opencode-telegram-bot-v1.12.0) (2026-11-02)


### Features

* deep-link button to worker forum topic on spawn ([becb883](https://github.com/tobbieswork/opencode-telegram-bot/commit/becb8833e2ac3ec88775a826e7a760225a2814c1))
* deep-link button to worker forum topic on spawn ([58cff64](https://github.com/tobbieswork/opencode-telegram-bot/commit/58cff64161f3f9475d983da54a74aa44046ff01f))

## [1.11.1](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.11.0...opencode-telegram-bot-v1.11.1) (2026-11-02)


### Bug Fixes

* downloadFile — handle write-stream errors (crash/hang on ENOSPC) ([c4a85be](https://github.com/tobbieswork/opencode-telegram-bot/commit/c4a85be7b129eba644e8f4c7f070b312d0990a2d))
* rotation floor probe (limit 200) + downloadFile error handling ([65f7257](https://github.com/tobbieswork/opencode-telegram-bot/commit/65f72579e4ad6447943c5eef2aa918c64d200b44))

## [1.11.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.10.0...opencode-telegram-bot-v1.11.0) (2026-10-31)


### Features

* accept document/photo uploads into the session ([2123e2d](https://github.com/tobbieswork/opencode-telegram-bot/commit/2123e2d6d0e08fe9294aa201e6f16a6e59cd5666))
* accept document/photo uploads into the session (OPENCODE_TG_UPLOADS) ([35bb29e](https://github.com/tobbieswork/opencode-telegram-bot/commit/35bb29e8b026a9f377a967c7257468b4a5c78028))

## [1.10.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.9.2...opencode-telegram-bot-v1.10.0) (2026-10-31)


### Features

* check advisor session exists before resume ([#100](https://github.com/tobbieswork/opencode-telegram-bot/issues/100)) ([769d502](https://github.com/tobbieswork/opencode-telegram-bot/commit/769d50215d13f2673f26d84b15d46f5cf7b3780e))
* **new:** /new shows a 3-button card, drop the --keep flag ([#99](https://github.com/tobbieswork/opencode-telegram-bot/issues/99)) ([bb263c5](https://github.com/tobbieswork/opencode-telegram-bot/commit/bb263c54ed3df54fd85779d05b43b8ab7a174100))

## [1.9.2](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.9.1...opencode-telegram-bot-v1.9.2) (2026-10-31)


### Bug Fixes

* **rotation:** guard the 10-min tick against re-entrancy ([#97](https://github.com/tobbieswork/opencode-telegram-bot/issues/97)) ([703489f](https://github.com/tobbieswork/opencode-telegram-bot/commit/703489fcd3d7e26e23c654e038ca2b543717c413))

## [1.9.1](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.9.0...opencode-telegram-bot-v1.9.1) (2026-10-30)


### Bug Fixes

* **ask:** guard /ask against silent-drop on unexpected throw ([#105](https://github.com/tobbieswork/opencode-telegram-bot/issues/105)) ([#95](https://github.com/tobbieswork/opencode-telegram-bot/issues/95)) ([8875354](https://github.com/tobbieswork/opencode-telegram-bot/commit/8875354ceac126bec3e78875571539bd6b2bb407))

## [1.9.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.8.0...opencode-telegram-bot-v1.9.0) (2026-10-30)


### Features

* /review bot command + stronger review-code skill ([#88](https://github.com/tobbieswork/opencode-telegram-bot/issues/88)) ([121577f](https://github.com/tobbieswork/opencode-telegram-bot/commit/121577fb8b4ff35b47f1c6bb2082c521a5af6d40))

## [1.8.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.7.0...opencode-telegram-bot-v1.8.0) (2026-10-30)


### Features

* **advisor:** Claude + Gemini advisor with one-command setup; remove Mac node ([#89](https://github.com/tobbieswork/opencode-telegram-bot/issues/89)) ([cfaa8a4](https://github.com/tobbieswork/opencode-telegram-bot/commit/cfaa8a49bd41ae0d397fc087f9659438f2032e07))

## [1.7.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.6.0...opencode-telegram-bot-v1.7.0) (2026-10-30)


### Features

* **rotation:** add /rotation + rotation-history / durability tracking (Part 1) ([#91](https://github.com/tobbieswork/opencode-telegram-bot/issues/91)) ([7829c94](https://github.com/tobbieswork/opencode-telegram-bot/commit/7829c94fbbb5a90810fc97312b5ade883f61563a))

## [1.6.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.5.0...opencode-telegram-bot-v1.6.0) (2026-10-30)


### Features

* **manager:** auto-rotate Manager session on context-floor drift ([#86](https://github.com/tobbieswork/opencode-telegram-bot/issues/86)) ([2b450c5](https://github.com/tobbieswork/opencode-telegram-bot/commit/2b450c599246af3ff858d2f2b9655d86ec3604fe))

## [1.5.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.4.1...opencode-telegram-bot-v1.5.0) (2026-10-30)


### Features

* add /review command + review-code skill to project ([#84](https://github.com/tobbieswork/opencode-telegram-bot/issues/84)) ([7605bb1](https://github.com/tobbieswork/opencode-telegram-bot/commit/7605bb19d8529779a263ee49d6a200fdb1b684c9))

## [1.4.1](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.4.0...opencode-telegram-bot-v1.4.1) (2026-10-29)


### Bug Fixes

* graceful shutdown drains in-flight turns before exit on restart ([#82](https://github.com/tobbieswork/opencode-telegram-bot/issues/82)) ([74ba3d7](https://github.com/tobbieswork/opencode-telegram-bot/commit/74ba3d75e3aedf1c2d52a0fb31dadcca4e5f9862))

## [1.4.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.3.5...opencode-telegram-bot-v1.4.0) (2026-10-29)


### Features

* **advisor:** Claude advisor — manager consults Claude on the Mac over Tailscale ([#80](https://github.com/tobbieswork/opencode-telegram-bot/issues/80)) ([cc3b6c2](https://github.com/tobbieswork/opencode-telegram-bot/commit/cc3b6c2bbfe4aa0bbb898f55bf6c7887ae6e65d5))

## [1.3.5](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.3.4...opencode-telegram-bot-v1.3.5) (2026-10-29)


### Bug Fixes

* **node:** đổi branch code sang node-code/&lt;id&gt; (xung đột ref) + plist 0600 ([#75](https://github.com/tobbieswork/opencode-telegram-bot/issues/75)) ([f7ddffc](https://github.com/tobbieswork/opencode-telegram-bot/commit/f7ddffc87bd1d7634f2a1ef54c963217f071a445))

## [1.3.4](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.3.3...opencode-telegram-bot-v1.3.4) (2026-10-29)


### Bug Fixes

* **bridge:** self-heal tg-bridge after OpenCode context reload ([#76](https://github.com/tobbieswork/opencode-telegram-bot/issues/76)) ([d943bde](https://github.com/tobbieswork/opencode-telegram-bot/commit/d943bdeb5a3454783a1ca8b1f8d0b643c8535769))

## [1.3.3](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.3.2...opencode-telegram-bot-v1.3.3) (2026-10-29)


### Bug Fixes

* **node:** daemon clone SSH→HTTPS + MAC_NODE_GIT_TOKEN (launchd has no ssh-agent) ([#73](https://github.com/tobbieswork/opencode-telegram-bot/issues/73)) ([b904505](https://github.com/tobbieswork/opencode-telegram-bot/commit/b9045056253391b1b9c14eb274d891b5ee4b650d))

## [1.3.2](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.3.1...opencode-telegram-bot-v1.3.2) (2026-10-29)


### Bug Fixes

* **node:** install.sh warns when node comes from an fnm multishell path ([#71](https://github.com/tobbieswork/opencode-telegram-bot/issues/71)) ([3524a42](https://github.com/tobbieswork/opencode-telegram-bot/commit/3524a42d5ceadb25e4e05d90c41b94773157435d))

## [1.3.1](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.3.0...opencode-telegram-bot-v1.3.1) (2026-10-29)


### Bug Fixes

* **node:** sửa install.sh của Mac node daemon (REPO_ROOT sai) + hardening ([#69](https://github.com/tobbieswork/opencode-telegram-bot/issues/69)) ([478e478](https://github.com/tobbieswork/opencode-telegram-bot/commit/478e47808d903d73e8fca16fdb634c6fab5c10ca))

## [1.3.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.2.5...opencode-telegram-bot-v1.3.0) (2026-10-29)


### Features

* **node:** Mac node — Claude CLI on Mac, task queue over git ([#67](https://github.com/tobbieswork/opencode-telegram-bot/issues/67)) ([dbd7bbd](https://github.com/tobbieswork/opencode-telegram-bot/commit/dbd7bbdcd535944378da52c048cab92c514e088e))

## [1.2.5](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.2.4...opencode-telegram-bot-v1.2.5) (2026-10-29)


### Bug Fixes

* **release:** validate release id is numeric before using it ([#65](https://github.com/tobbieswork/opencode-telegram-bot/issues/65)) ([1db266f](https://github.com/tobbieswork/opencode-telegram-bot/commit/1db266fe4876cef237c7d3f667f5299fbe8d2665))

## [1.2.4](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.2.3...opencode-telegram-bot-v1.2.4) (2026-10-29)


### Bug Fixes

* **release:** normalize step waits for anchor tag before rev-parse ([#63](https://github.com/tobbieswork/opencode-telegram-bot/issues/63)) ([ae8bc9d](https://github.com/tobbieswork/opencode-telegram-bot/commit/ae8bc9de1872b12d5aa31709e256ae58a62d5b9d))

## [1.2.3](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.2.2...opencode-telegram-bot-v1.2.3) (2026-10-29)


### Bug Fixes

* **release:** push trigger no-op as owner PAT, not the creating app ([#61](https://github.com/tobbieswork/opencode-telegram-bot/issues/61)) ([50c3001](https://github.com/tobbieswork/opencode-telegram-bot/commit/50c300122f62ccfa4f9602646f515ce77cbe3af2))

## [1.2.2](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.2.1...opencode-telegram-bot-v1.2.2) (2026-10-29)


### Bug Fixes

* **release:** trigger no-op via PATCH /git/refs/heads/{branch} ([#59](https://github.com/tobbieswork/opencode-telegram-bot/issues/59)) ([055df8b](https://github.com/tobbieswork/opencode-telegram-bot/commit/055df8b998ab7704a27d1bcfe6cd5b7a924d2b70))

## [1.2.1](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.2.0...opencode-telegram-bot-v1.2.1) (2026-10-28)


### Bug Fixes

* **release:** keep anchor tag + API updateRef + clean /status tag ([b7fc9af](https://github.com/tobbieswork/opencode-telegram-bot/commit/b7fc9af1292c416c2cdcb780bfb9c9a74fbefb6b))
* **release:** keep anchor tag + API updateRef + clean /status tag ([c69221b](https://github.com/tobbieswork/opencode-telegram-bot/commit/c69221b3f09a9a08cb78dc0192c5d7bbcbc4533d))
* **release:** monorepo config + normalize tag to v-prefixed ([72ab9a1](https://github.com/tobbieswork/opencode-telegram-bot/commit/72ab9a181eb2c9af9598b79c8ece791be7f00cdd))
* **release:** monorepo config + normalize tag to v-prefixed ([2e9de8e](https://github.com/tobbieswork/opencode-telegram-bot/commit/2e9de8e0a8c0a77a74018407507a38c22e9eb244))
* **release:** push no-op via git instead of git.updateRef ([c22f097](https://github.com/tobbieswork/opencode-telegram-bot/commit/c22f0973dedcc39f2c40650ddee4fcc13692cb9e))
* **release:** single-repo config for clean tag names ([103787f](https://github.com/tobbieswork/opencode-telegram-bot/commit/103787f662a306b3e7720dfb5e6d761834b3fffe))
* **release:** single-repo config format for clean v-prefixed tags ([7785b50](https://github.com/tobbieswork/opencode-telegram-bot/commit/7785b50ffe93141c085169aef226efe830e1744d))
* **release:** trigger no-op via git push ([f96e49d](https://github.com/tobbieswork/opencode-telegram-bot/commit/f96e49d53ca2b876da2949b5119cce7567a3466c))

## [1.2.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.1.0...opencode-telegram-bot-v1.2.0) (2026-10-28)


### Features

* "Thêm vào note" button on busy reply (regular + manager) ([27b0e3f](https://github.com/tobbieswork/opencode-telegram-bot/commit/27b0e3f4bb8e46bf85596d98883895349d53b073))
* /context — session snapshot (usage, files touched, last prompt) ([592ae94](https://github.com/tobbieswork/opencode-telegram-bot/commit/592ae94c33adf805623eb81e2bc2eb136778c0cb))
* /help command menu — tappable buttons for every arg-less command ([13ad46f](https://github.com/tobbieswork/opencode-telegram-bot/commit/13ad46f93852c1a7016af3085e8a33eee69ecff1))
* /mode command with inline button picker (build/plan/general/explore) ([f25dc28](https://github.com/tobbieswork/opencode-telegram-bot/commit/f25dc283d56e82854cd30b01a24216e90eee687f))
* /new confirm button + note above new in / menu ([2b46048](https://github.com/tobbieswork/opencode-telegram-bot/commit/2b46048e9fb11509e1a2ff460233065a197089a3))
* /new confirm button + note above new in / menu ([121bead](https://github.com/tobbieswork/opencode-telegram-bot/commit/121bead8d2fa903fcaeefa371f0666dcb0e92b36))
* /note scratchpad command (jot info while agent is busy) ([a72bb48](https://github.com/tobbieswork/opencode-telegram-bot/commit/a72bb483ee14b3c2704573e83bf619ee7ec2da7d))
* /note scratchpad command for jotting info while the agent is busy ([ec6e3b5](https://github.com/tobbieswork/opencode-telegram-bot/commit/ec6e3b5cd782840a147105a1f2d30694ac30efb4))
* /prune worker topics + auto-close finished topics ([be0cb07](https://github.com/tobbieswork/opencode-telegram-bot/commit/be0cb07d4c42fa45a2f9095908e13e25758f6a6e))
* /schedule — run automated prompts on a schedule ([#32](https://github.com/tobbieswork/opencode-telegram-bot/issues/32)) ([947a967](https://github.com/tobbieswork/opencode-telegram-bot/commit/947a967fe86c31cf585561170e7b464bab7445c6))
* /usage — per-session context pressure ([d7f20fc](https://github.com/tobbieswork/opencode-telegram-bot/commit/d7f20fcc59825e1502de043bc27b94a4be5b5227))
* /usage liveness — active-first report, dead collapse, --all ([0bbe034](https://github.com/tobbieswork/opencode-telegram-bot/commit/0bbe0347a6e8446fc2972287b4f86ceb47640d13))
* /usage liveness — active-first report, dead collapse, --all ([77ff07e](https://github.com/tobbieswork/opencode-telegram-bot/commit/77ff07e2f45d47d5f936d7560c6d01c2fbb04f12))
* 🔥 spawn goes through the manager — it crafts the task with full context ([8edeee8](https://github.com/tobbieswork/opencode-telegram-bot/commit/8edeee84a3e44327be9d30ed20c49ac7097fb075))
* 🔥 spawn goes through the manager — it crafts the task with full context ([c3e1b99](https://github.com/tobbieswork/opencode-telegram-bot/commit/c3e1b990fe74ac061cc5c0bf52c299a8cee744cb))
* add "Thêm vào note" button to busy reply ([3710c00](https://github.com/tobbieswork/opencode-telegram-bot/commit/3710c00f47f3abf86738846ff7db6ce47d4276b3))
* add "Thêm vào note" button to manager busy reply ([c7ade80](https://github.com/tobbieswork/opencode-telegram-bot/commit/c7ade8083d53a33899a27ff41f0cdb9f5125cd8a))
* add /usage command for per-session context pressure ([ee84558](https://github.com/tobbieswork/opencode-telegram-bot/commit/ee8455884648292644226845ef79f3cd61c9ae6a))
* answer OpenCode permission prompts from Telegram ([7da3698](https://github.com/tobbieswork/opencode-telegram-bot/commit/7da3698d85c80dea3bdf9f95a1b44985e5f900b4))
* auto-respawn workers that die from context overflow ([683fd0e](https://github.com/tobbieswork/opencode-telegram-bot/commit/683fd0e1205c4d71df705880f6b3a2729ce9eac2))
* auto-respawn workers that die from context overflow ([64405c8](https://github.com/tobbieswork/opencode-telegram-bot/commit/64405c829f2bdd8526c3634652cb956a54d4d9f7))
* **btw:** /btw side-question on a throwaway session ([75c7bec](https://github.com/tobbieswork/opencode-telegram-bot/commit/75c7bec8a12e87bd8c1aa76cf3a315f2ec141d3c))
* **btw:** /btw side-question on throwaway session ([29b2a84](https://github.com/tobbieswork/opencode-telegram-bot/commit/29b2a840d4c2383da38227f32481fa05c303515f))
* button pickers for arg-required commands ([4bbbeee](https://github.com/tobbieswork/opencode-telegram-bot/commit/4bbbeee1a8ef84c076172b747d4bdba65f757774))
* command menu, media captions, and live tool activity line ([ec07dbb](https://github.com/tobbieswork/opencode-telegram-bot/commit/ec07dbbb73482f8929201e8dca5c58867c48f273))
* continue button, reboot self-heal fixes + blog posts 4-5 ([97f6aca](https://github.com/tobbieswork/opencode-telegram-bot/commit/97f6acaae909691e5fd3f17fe65b9d24636302ec))
* group-chat streaming preview via self-editing message ([fec093c](https://github.com/tobbieswork/opencode-telegram-bot/commit/fec093c74103537761fc75b5b0212a360efc568b))
* group-chat streaming preview via self-editing message ([052cd7c](https://github.com/tobbieswork/opencode-telegram-bot/commit/052cd7ca9d390cb84621474ff3ce5a7916aac7c9))
* live streaming drafts (sendMessageDraft, pilot flag) ([a2a8329](https://github.com/tobbieswork/opencode-telegram-bot/commit/a2a83291e7d96c3af9cc322fc20d3e7af988d675))
* live streaming drafts for in-progress replies (pilot flag, default off) ([11e8df9](https://github.com/tobbieswork/opencode-telegram-bot/commit/11e8df9c9ab74e3e97607d8d1d8f60cef24890c6))
* mode picker explains each mode; hide redundant agent commands ([4807d61](https://github.com/tobbieswork/opencode-telegram-bot/commit/4807d6155b1cc7eb3b397a69729d0715d24cfa19))
* nút Chạy tiếp khi session fail ([d0ca925](https://github.com/tobbieswork/opencode-telegram-bot/commit/d0ca92521efeb5c0d76a24873551b07e1c8cdb7b))
* one-tap plan-to-build handoff after a successful plan turn ([6f7a97b](https://github.com/tobbieswork/opencode-telegram-bot/commit/6f7a97b1735697beb1b27d8af6aefaf443d586e3))
* parallel sessions in forum topics, with a Manager agent ([89bc18e](https://github.com/tobbieswork/opencode-telegram-bot/commit/89bc18e4b7737812cd47872e66e06b3a132a4afa))
* parallel sessions in forum topics, with a Manager agent ([0be7b58](https://github.com/tobbieswork/opencode-telegram-bot/commit/0be7b58225950187684c630b0d54bd182ba1f96c))
* persist typing until reply, /variants (default xhigh), full /models, orphan-reply recovery ([0ab9b5e](https://github.com/tobbieswork/opencode-telegram-bot/commit/0ab9b5e4bf4515b89072c28036428ebb7aece61d))
* PR watcher — one line per new PR event (merged/comment/CI/review) ([77c1c56](https://github.com/tobbieswork/opencode-telegram-bot/commit/77c1c56ad753ea580d1111b079bf40aadd342458))
* PR watcher — one Telegram line per new PR event on a watched repo ([67f742b](https://github.com/tobbieswork/opencode-telegram-bot/commit/67f742b55d2ffecd533d5cf0c322abc9f9d90c44))
* reaction spawn trigger 🚀 → 🔥 ([cf47f1c](https://github.com/tobbieswork/opencode-telegram-bot/commit/cf47f1c4484832919983be1bc6d13c5091ed2489))
* reaction spawn trigger 🚀 → 🔥 (user preference) ([d4eaad4](https://github.com/tobbieswork/opencode-telegram-bot/commit/d4eaad4e034d3ce8e21555711fc3d4a141495471))
* **release:** auto-fire synchronize on release PR ([817ee76](https://github.com/tobbieswork/opencode-telegram-bot/commit/817ee76ca24f9103b1face7ddf02ebda022b6252))
* **release:** auto-fire synchronize on the release PR ([48281c5](https://github.com/tobbieswork/opencode-telegram-bot/commit/48281c5739f83069c7f6a66104fd672e1659823f))
* render markdown tables for Telegram (aligned block or list) + format tests ([c40c04e](https://github.com/tobbieswork/opencode-telegram-bot/commit/c40c04e5f70b867b3090bb66aa41d9c8ce85c3b0))
* retroactively close finished worker topics at startup ([f9a57ba](https://github.com/tobbieswork/opencode-telegram-bot/commit/f9a57baef9dec818a4d11a673aec56dc4cc6979b))
* self-heal stale VPN DNS in the Telegram polling loop ([2c45a5a](https://github.com/tobbieswork/opencode-telegram-bot/commit/2c45a5ae393e1c681d0e6003b0b503b65f7a0062))
* self-heal stale VPN DNS in the Telegram polling loop ([133482f](https://github.com/tobbieswork/opencode-telegram-bot/commit/133482f69e2438e66eb83c1cd102fba738af160c))
* send final model replies as native rich Markdown (opt-in) ([d98b6c1](https://github.com/tobbieswork/opencode-telegram-bot/commit/d98b6c163976d1b8c68762463e4f111fc4016fb8))
* send final model replies as native rich Markdown behind OPENCODE_TG_RICH ([fa93cbf](https://github.com/tobbieswork/opencode-telegram-bot/commit/fa93cbf497f060a61723b47fe8461a2390e0d02f))
* show session titles in /use picker buttons ([4f021b3](https://github.com/tobbieswork/opencode-telegram-bot/commit/4f021b307665d2ad47294dfccd9467a1c8793e8b))
* single-source command catalog for menu, /help card and button grid ([e514172](https://github.com/tobbieswork/opencode-telegram-bot/commit/e51417257c08b0aae83374bfca969389ec0c9b15))
* single-source command catalog for menu, /help card and button grid ([c13122c](https://github.com/tobbieswork/opencode-telegram-bot/commit/c13122c4e4590fb7feaf1bf0b51d488f7d73f0a3))
* **status:** show deployed git version in /status ([ce91ad1](https://github.com/tobbieswork/opencode-telegram-bot/commit/ce91ad1e4205a2a972a2e04e2e59df970acd4078))
* telegram reaction UX (🚀 spawn, 👍/👎 worker report, bot body language) ([0a4b37a](https://github.com/tobbieswork/opencode-telegram-bot/commit/0a4b37a1630f98148b65fd6f375aad12d01bff7b))
* telegram reaction UX (🚀 spawn, 👍/👎 worker report, bot body language) ([1f8d4bb](https://github.com/tobbieswork/opencode-telegram-bot/commit/1f8d4bb795a510a44e4bd2eac56aea855fcafd2b))
* Telegram reply handling, clearer errors, language guard, reminders ([0ff49e8](https://github.com/tobbieswork/opencode-telegram-bot/commit/0ff49e8a8b1aa6fd345e4d34b7f9002dacfaa57b))
* Telegram reply handling, clearer errors, language guard, reminders ([63ffd6f](https://github.com/tobbieswork/opencode-telegram-bot/commit/63ffd6f9b79a25ba6d618c4f22d089ff3d04dec1))
* uptime monitor with two-step reboot button ([47c874c](https://github.com/tobbieswork/opencode-telegram-bot/commit/47c874c38738108f7a87e4738504fa450239f5f1))
* uptime monitor with two-step reboot button ([fb261db](https://github.com/tobbieswork/opencode-telegram-bot/commit/fb261dbe42c8839e4aa6d548bdee5dc7c5c53592))


### Bug Fixes

* /note empty hint contained raw HTML tag ([146dc18](https://github.com/tobbieswork/opencode-telegram-bot/commit/146dc186bd2e7ab3d752a937aedcc042ea6ed6ca))
* /note empty hint had raw HTML tag ([4ef0334](https://github.com/tobbieswork/opencode-telegram-bot/commit/4ef03345c673aca4857e77765653fcc32e8b5c45))
* /note timestamps now use local time (GMT+7) instead of UTC ([2264bb7](https://github.com/tobbieswork/opencode-telegram-bot/commit/2264bb7ae1883cc57dcd89656130e0cbeb6b110f))
* /note timestamps use local time instead of UTC ([b1b4c5b](https://github.com/tobbieswork/opencode-telegram-bot/commit/b1b4c5b97c3e0d2c6043ef5eed27a440a8e6e90c))
* /status shows the model the session actually runs on ([8c0d704](https://github.com/tobbieswork/opencode-telegram-bot/commit/8c0d7041e9ac255fb9efd3ad9fb3faa85b4b6a85))
* add ~/.opencode/bin to service PATH so bot can auto-spawn OpenCode after reboot ([12ecbb0](https://github.com/tobbieswork/opencode-telegram-bot/commit/12ecbb0744bdd241e3e98202e3b88316a373cf3b))
* **btw:** render reply with rich GFM ([d73b9f8](https://github.com/tobbieswork/opencode-telegram-bot/commit/d73b9f8a64848e3213ff14df4a6b49753ee32956))
* **btw:** render reply with rich GFM instead of escaped plain text ([8e4f8db](https://github.com/tobbieswork/opencode-telegram-bot/commit/8e4f8db5b54dde2160c038e230ea947bcab97deb))
* **ci:** split typecheck into its own job — matches branch protection ([95af964](https://github.com/tobbieswork/opencode-telegram-bot/commit/95af9642df513b70516a255c3181c1fe581967cc))
* clean up state, session and worktree when a topic is deleted in the UI ([2a01816](https://github.com/tobbieswork/opencode-telegram-bot/commit/2a01816bf6cd887034dd271a7ebaa3dab5f43b53))
* clean up topic orphans + restore Manager busy-block ([bc41af4](https://github.com/tobbieswork/opencode-telegram-bot/commit/bc41af41f16827bc6d661dbcf02d4acf2906bb48))
* complete the command surface — /reboot as text, /agents in menu+help ([5f37e0c](https://github.com/tobbieswork/opencode-telegram-bot/commit/5f37e0c8249d99436f0f24d85413c51f1e67bea0))
* complete the command surface — /reboot as text, /agents in menu+help ([36bc088](https://github.com/tobbieswork/opencode-telegram-bot/commit/36bc088a75434f47d4d13ece23c4d552e1a1b96f))
* fall back to Service.ensure() when discover() returns undefined after reboot ([a8bcf3a](https://github.com/tobbieswork/opencode-telegram-bot/commit/a8bcf3ab85a7d32b8a9f456e34fffc1b0685d3ff))
* guard 🔥 on user's own message — confirm, don't spawn duplicate worker ([4e694da](https://github.com/tobbieswork/opencode-telegram-bot/commit/4e694da7228c99be49546c3ed95fdcbf35d11d20))
* guard 🔥 on user's own message — no duplicate spawn ([03f8e65](https://github.com/tobbieswork/opencode-telegram-bot/commit/03f8e6546b7ef80dfcbf84b89670181e031e18b9))
* harden reminders, usage-cap message and docs (review round 2) ([358b859](https://github.com/tobbieswork/opencode-telegram-bot/commit/358b859d82190ee26d88597d444dc5e40c8ca263))
* harden the multi-session layer (review findings) ([b510d3f](https://github.com/tobbieswork/opencode-telegram-bot/commit/b510d3f7a9f2da403faeb44a73cad3181dcc6a36))
* harden topic-delete purge (concurrency, false positives, restart) — review round 2 ([d1dab2f](https://github.com/tobbieswork/opencode-telegram-bot/commit/d1dab2fbf7cfd6360765436385c0d18fe3958191))
* interrupt manager turns when their topic is purged ([321c0e6](https://github.com/tobbieswork/opencode-telegram-bot/commit/321c0e6d534f302c0d1569d65b23375a387a6a47))
* keep reminder schedule across restarts, one failure classifier, retry language removal ([bcf2738](https://github.com/tobbieswork/opencode-telegram-bot/commit/bcf2738ce3b8daa5e98598b16544fa6348740fc6))
* let OpenCode reach the Manager bridge on its first connect ([c623e50](https://github.com/tobbieswork/opencode-telegram-bot/commit/c623e50e23778f6b1ef64124b9455cea29afa9ce))
* lịch chạy im lặng khi OPENCODE_TG_ALLOW_ANY=1 ([677a0b1](https://github.com/tobbieswork/opencode-telegram-bot/commit/677a0b124ee60cd666cf6c66695106a6bdfacb04))
* mint reboot token inside the timer; expire confirm button ([f05b8fd](https://github.com/tobbieswork/opencode-telegram-bot/commit/f05b8fdf12c71d879f7962e6316ebba7b0597d3c))
* observe topic deletion via send failure, harden purge and busy flag ([8687a1f](https://github.com/tobbieswork/opencode-telegram-bot/commit/8687a1f9f1d0bbcd473945279015d63ae935a004))
* overflow recovery default off, consistent classification, full-history follow-ups ([87eaf17](https://github.com/tobbieswork/opencode-telegram-bot/commit/87eaf17feed238b6a42095b5151caff9c3091188))
* relay out-of-band replies and show typing when the session is busy ([967242e](https://github.com/tobbieswork/opencode-telegram-bot/commit/967242ed28723690578402c1522d16deb800e0e1))
* **release:** add manifest + switch to googleapis action ([513859c](https://github.com/tobbieswork/opencode-telegram-bot/commit/513859c66cb03fc0de5fe53409f118ddd9a095e0))
* **release:** add release-please manifest ([858bc0b](https://github.com/tobbieswork/opencode-telegram-bot/commit/858bc0bbc1efb7e85dc0a9ae42f56f8bc2cc3d64))
* **release:** approve app-created release PR with owner token ([c9889a6](https://github.com/tobbieswork/opencode-telegram-bot/commit/c9889a6ecac1b84d54775a3860f33a25796ea390))
* **release:** approve release PR with owner token before merge ([cf798b6](https://github.com/tobbieswork/opencode-telegram-bot/commit/cf798b61e26496674072b3da2ecc06497b2484a5))
* **release:** check tags via API — runners have no origin remote ([14edb55](https://github.com/tobbieswork/opencode-telegram-bot/commit/14edb55adc0b13f80722459a41081d0b04d0360d))
* **release:** guard bootstrap tag check via API ([e09626d](https://github.com/tobbieswork/opencode-telegram-bot/commit/e09626d6692832d1c84726f2a7112300c35648eb))
* **release:** match release PR author via REST login ([59eea03](https://github.com/tobbieswork/opencode-telegram-bot/commit/59eea0373ec1814ea1629087649169e9af736a17))
* **release:** match release PR author via REST login ([872bad3](https://github.com/tobbieswork/opencode-telegram-bot/commit/872bad3928673fdd3d279beed18279b4a04c29d3))
* **release:** merge release PR via gh --admin instead of github-script ([90a7b6d](https://github.com/tobbieswork/opencode-telegram-bot/commit/90a7b6d283313e21b0df7fef85a0df0d03389db6))
* **release:** unblock app-created release PRs via pull_request_target ([e35b837](https://github.com/tobbieswork/opencode-telegram-bot/commit/e35b8374ac0d5d8a608e6e693e3ce8826c096d69))
* **release:** unblock release PRs (pull_request_target) ([a070412](https://github.com/tobbieswork/opencode-telegram-bot/commit/a070412b8f835d857400f47e07980b1c0cc161df))
* reminder persistence across restarts, single failure classifier ([390b716](https://github.com/tobbieswork/opencode-telegram-bot/commit/390b71626af4bc52fd5e91e741cda6fbda06fe21))
* restart DNS only when the stale VPN DNS is confirmed; IP from env ([eed28e9](https://github.com/tobbieswork/opencode-telegram-bot/commit/eed28e9fba29d4bfe97b3a8c90648adfc8cb5f73))
* restore the "⏳ still working" block for the Manager chat ([c659db1](https://github.com/tobbieswork/opencode-telegram-bot/commit/c659db110f85ec0302cbb0d024d8283510423cf9))
* scheduler — tick no longer clobbers concurrent edits; one run at a time; per-run timeout ([#35](https://github.com/tobbieswork/opencode-telegram-bot/issues/35)) ([00b5a9d](https://github.com/tobbieswork/opencode-telegram-bot/commit/00b5a9dd9e08f6267a38056fa92c50b27842fa93))
* scheduler isAllowed must respect allowAny (silent schedule skip in ALLOW_ANY mode) ([d5d373b](https://github.com/tobbieswork/opencode-telegram-bot/commit/d5d373b7dffdd33d9bb5e2592b96e9cfcb336e00))
* stop duplicate question cards — reminders edit in place ([4d91024](https://github.com/tobbieswork/opencode-telegram-bot/commit/4d91024c0835661c7e1a358dbb3b8ea69b9d6e58))
* stop duplicate question cards — reminders now edit in place ([a48db15](https://github.com/tobbieswork/opencode-telegram-bot/commit/a48db1545fdd6084caf411cc870783c4c144bef9))
* untrack node_modules symlink (bot crash-loop) ([ca5d46e](https://github.com/tobbieswork/opencode-telegram-bot/commit/ca5d46ea2b6e694dd14d8a92f03a9a9baa0a955c))
* untrack node_modules symlink committed by mistake ([d3efdf9](https://github.com/tobbieswork/opencode-telegram-bot/commit/d3efdf9a6f0b862c999577be50522a3b8d4bbaa0))
* **usage:** order-independent newest-assistant scan + fmtTok boundary (prep) ([b351450](https://github.com/tobbieswork/opencode-telegram-bot/commit/b351450deb6d0a50429dab4b0b703014161dbb19))
* **usage:** order-safe newest-step scan, cache.write, REST budget, help indent ([59a0c05](https://github.com/tobbieswork/opencode-telegram-bot/commit/59a0c05ef9d7e5832b724088c77154f66384e4e9))

## [1.1.0](https://github.com/tobbieswork/opencode-telegram-bot/compare/opencode-telegram-bot-v1.0.0...opencode-telegram-bot-v1.1.0) (2026-10-28)


### Features

* "Thêm vào note" button on busy reply (regular + manager) ([27b0e3f](https://github.com/tobbieswork/opencode-telegram-bot/commit/27b0e3f4bb8e46bf85596d98883895349d53b073))
* /context — session snapshot (usage, files touched, last prompt) ([592ae94](https://github.com/tobbieswork/opencode-telegram-bot/commit/592ae94c33adf805623eb81e2bc2eb136778c0cb))
* /help command menu — tappable buttons for every arg-less command ([13ad46f](https://github.com/tobbieswork/opencode-telegram-bot/commit/13ad46f93852c1a7016af3085e8a33eee69ecff1))
* /mode command with inline button picker (build/plan/general/explore) ([f25dc28](https://github.com/tobbieswork/opencode-telegram-bot/commit/f25dc283d56e82854cd30b01a24216e90eee687f))
* /note scratchpad command (jot info while agent is busy) ([a72bb48](https://github.com/tobbieswork/opencode-telegram-bot/commit/a72bb483ee14b3c2704573e83bf619ee7ec2da7d))
* /note scratchpad command for jotting info while the agent is busy ([ec6e3b5](https://github.com/tobbieswork/opencode-telegram-bot/commit/ec6e3b5cd782840a147105a1f2d30694ac30efb4))
* /prune worker topics + auto-close finished topics ([be0cb07](https://github.com/tobbieswork/opencode-telegram-bot/commit/be0cb07d4c42fa45a2f9095908e13e25758f6a6e))
* /schedule — run automated prompts on a schedule ([#32](https://github.com/tobbieswork/opencode-telegram-bot/issues/32)) ([947a967](https://github.com/tobbieswork/opencode-telegram-bot/commit/947a967fe86c31cf585561170e7b464bab7445c6))
* /usage — per-session context pressure ([d7f20fc](https://github.com/tobbieswork/opencode-telegram-bot/commit/d7f20fcc59825e1502de043bc27b94a4be5b5227))
* /usage liveness — active-first report, dead collapse, --all ([0bbe034](https://github.com/tobbieswork/opencode-telegram-bot/commit/0bbe0347a6e8446fc2972287b4f86ceb47640d13))
* /usage liveness — active-first report, dead collapse, --all ([77ff07e](https://github.com/tobbieswork/opencode-telegram-bot/commit/77ff07e2f45d47d5f936d7560c6d01c2fbb04f12))
* 🔥 spawn goes through the manager — it crafts the task with full context ([8edeee8](https://github.com/tobbieswork/opencode-telegram-bot/commit/8edeee84a3e44327be9d30ed20c49ac7097fb075))
* 🔥 spawn goes through the manager — it crafts the task with full context ([c3e1b99](https://github.com/tobbieswork/opencode-telegram-bot/commit/c3e1b990fe74ac061cc5c0bf52c299a8cee744cb))
* add "Thêm vào note" button to busy reply ([3710c00](https://github.com/tobbieswork/opencode-telegram-bot/commit/3710c00f47f3abf86738846ff7db6ce47d4276b3))
* add "Thêm vào note" button to manager busy reply ([c7ade80](https://github.com/tobbieswork/opencode-telegram-bot/commit/c7ade8083d53a33899a27ff41f0cdb9f5125cd8a))
* add /usage command for per-session context pressure ([ee84558](https://github.com/tobbieswork/opencode-telegram-bot/commit/ee8455884648292644226845ef79f3cd61c9ae6a))
* answer OpenCode permission prompts from Telegram ([7da3698](https://github.com/tobbieswork/opencode-telegram-bot/commit/7da3698d85c80dea3bdf9f95a1b44985e5f900b4))
* auto-respawn workers that die from context overflow ([683fd0e](https://github.com/tobbieswork/opencode-telegram-bot/commit/683fd0e1205c4d71df705880f6b3a2729ce9eac2))
* auto-respawn workers that die from context overflow ([64405c8](https://github.com/tobbieswork/opencode-telegram-bot/commit/64405c829f2bdd8526c3634652cb956a54d4d9f7))
* **btw:** /btw side-question on a throwaway session ([75c7bec](https://github.com/tobbieswork/opencode-telegram-bot/commit/75c7bec8a12e87bd8c1aa76cf3a315f2ec141d3c))
* **btw:** /btw side-question on throwaway session ([29b2a84](https://github.com/tobbieswork/opencode-telegram-bot/commit/29b2a840d4c2383da38227f32481fa05c303515f))
* button pickers for arg-required commands ([4bbbeee](https://github.com/tobbieswork/opencode-telegram-bot/commit/4bbbeee1a8ef84c076172b747d4bdba65f757774))
* command menu, media captions, and live tool activity line ([ec07dbb](https://github.com/tobbieswork/opencode-telegram-bot/commit/ec07dbbb73482f8929201e8dca5c58867c48f273))
* continue button, reboot self-heal fixes + blog posts 4-5 ([97f6aca](https://github.com/tobbieswork/opencode-telegram-bot/commit/97f6acaae909691e5fd3f17fe65b9d24636302ec))
* group-chat streaming preview via self-editing message ([fec093c](https://github.com/tobbieswork/opencode-telegram-bot/commit/fec093c74103537761fc75b5b0212a360efc568b))
* group-chat streaming preview via self-editing message ([052cd7c](https://github.com/tobbieswork/opencode-telegram-bot/commit/052cd7ca9d390cb84621474ff3ce5a7916aac7c9))
* live streaming drafts (sendMessageDraft, pilot flag) ([a2a8329](https://github.com/tobbieswork/opencode-telegram-bot/commit/a2a83291e7d96c3af9cc322fc20d3e7af988d675))
* live streaming drafts for in-progress replies (pilot flag, default off) ([11e8df9](https://github.com/tobbieswork/opencode-telegram-bot/commit/11e8df9c9ab74e3e97607d8d1d8f60cef24890c6))
* mode picker explains each mode; hide redundant agent commands ([4807d61](https://github.com/tobbieswork/opencode-telegram-bot/commit/4807d6155b1cc7eb3b397a69729d0715d24cfa19))
* nút Chạy tiếp khi session fail ([d0ca925](https://github.com/tobbieswork/opencode-telegram-bot/commit/d0ca92521efeb5c0d76a24873551b07e1c8cdb7b))
* one-tap plan-to-build handoff after a successful plan turn ([6f7a97b](https://github.com/tobbieswork/opencode-telegram-bot/commit/6f7a97b1735697beb1b27d8af6aefaf443d586e3))
* parallel sessions in forum topics, with a Manager agent ([89bc18e](https://github.com/tobbieswork/opencode-telegram-bot/commit/89bc18e4b7737812cd47872e66e06b3a132a4afa))
* parallel sessions in forum topics, with a Manager agent ([0be7b58](https://github.com/tobbieswork/opencode-telegram-bot/commit/0be7b58225950187684c630b0d54bd182ba1f96c))
* persist typing until reply, /variants (default xhigh), full /models, orphan-reply recovery ([0ab9b5e](https://github.com/tobbieswork/opencode-telegram-bot/commit/0ab9b5e4bf4515b89072c28036428ebb7aece61d))
* PR watcher — one line per new PR event (merged/comment/CI/review) ([77c1c56](https://github.com/tobbieswork/opencode-telegram-bot/commit/77c1c56ad753ea580d1111b079bf40aadd342458))
* PR watcher — one Telegram line per new PR event on a watched repo ([67f742b](https://github.com/tobbieswork/opencode-telegram-bot/commit/67f742b55d2ffecd533d5cf0c322abc9f9d90c44))
* reaction spawn trigger 🚀 → 🔥 ([cf47f1c](https://github.com/tobbieswork/opencode-telegram-bot/commit/cf47f1c4484832919983be1bc6d13c5091ed2489))
* reaction spawn trigger 🚀 → 🔥 (user preference) ([d4eaad4](https://github.com/tobbieswork/opencode-telegram-bot/commit/d4eaad4e034d3ce8e21555711fc3d4a141495471))
* render markdown tables for Telegram (aligned block or list) + format tests ([c40c04e](https://github.com/tobbieswork/opencode-telegram-bot/commit/c40c04e5f70b867b3090bb66aa41d9c8ce85c3b0))
* retroactively close finished worker topics at startup ([f9a57ba](https://github.com/tobbieswork/opencode-telegram-bot/commit/f9a57baef9dec818a4d11a673aec56dc4cc6979b))
* self-heal stale VPN DNS in the Telegram polling loop ([2c45a5a](https://github.com/tobbieswork/opencode-telegram-bot/commit/2c45a5ae393e1c681d0e6003b0b503b65f7a0062))
* self-heal stale VPN DNS in the Telegram polling loop ([133482f](https://github.com/tobbieswork/opencode-telegram-bot/commit/133482f69e2438e66eb83c1cd102fba738af160c))
* send final model replies as native rich Markdown (opt-in) ([d98b6c1](https://github.com/tobbieswork/opencode-telegram-bot/commit/d98b6c163976d1b8c68762463e4f111fc4016fb8))
* send final model replies as native rich Markdown behind OPENCODE_TG_RICH ([fa93cbf](https://github.com/tobbieswork/opencode-telegram-bot/commit/fa93cbf497f060a61723b47fe8461a2390e0d02f))
* show session titles in /use picker buttons ([4f021b3](https://github.com/tobbieswork/opencode-telegram-bot/commit/4f021b307665d2ad47294dfccd9467a1c8793e8b))
* single-source command catalog for menu, /help card and button grid ([e514172](https://github.com/tobbieswork/opencode-telegram-bot/commit/e51417257c08b0aae83374bfca969389ec0c9b15))
* single-source command catalog for menu, /help card and button grid ([c13122c](https://github.com/tobbieswork/opencode-telegram-bot/commit/c13122c4e4590fb7feaf1bf0b51d488f7d73f0a3))
* **status:** show deployed git version in /status ([ce91ad1](https://github.com/tobbieswork/opencode-telegram-bot/commit/ce91ad1e4205a2a972a2e04e2e59df970acd4078))
* telegram reaction UX (🚀 spawn, 👍/👎 worker report, bot body language) ([0a4b37a](https://github.com/tobbieswork/opencode-telegram-bot/commit/0a4b37a1630f98148b65fd6f375aad12d01bff7b))
* telegram reaction UX (🚀 spawn, 👍/👎 worker report, bot body language) ([1f8d4bb](https://github.com/tobbieswork/opencode-telegram-bot/commit/1f8d4bb795a510a44e4bd2eac56aea855fcafd2b))
* Telegram reply handling, clearer errors, language guard, reminders ([0ff49e8](https://github.com/tobbieswork/opencode-telegram-bot/commit/0ff49e8a8b1aa6fd345e4d34b7f9002dacfaa57b))
* Telegram reply handling, clearer errors, language guard, reminders ([63ffd6f](https://github.com/tobbieswork/opencode-telegram-bot/commit/63ffd6f9b79a25ba6d618c4f22d089ff3d04dec1))
* uptime monitor with two-step reboot button ([47c874c](https://github.com/tobbieswork/opencode-telegram-bot/commit/47c874c38738108f7a87e4738504fa450239f5f1))
* uptime monitor with two-step reboot button ([fb261db](https://github.com/tobbieswork/opencode-telegram-bot/commit/fb261dbe42c8839e4aa6d548bdee5dc7c5c53592))


### Bug Fixes

* /note empty hint contained raw HTML tag ([146dc18](https://github.com/tobbieswork/opencode-telegram-bot/commit/146dc186bd2e7ab3d752a937aedcc042ea6ed6ca))
* /note empty hint had raw HTML tag ([4ef0334](https://github.com/tobbieswork/opencode-telegram-bot/commit/4ef03345c673aca4857e77765653fcc32e8b5c45))
* /note timestamps now use local time (GMT+7) instead of UTC ([2264bb7](https://github.com/tobbieswork/opencode-telegram-bot/commit/2264bb7ae1883cc57dcd89656130e0cbeb6b110f))
* /note timestamps use local time instead of UTC ([b1b4c5b](https://github.com/tobbieswork/opencode-telegram-bot/commit/b1b4c5b97c3e0d2c6043ef5eed27a440a8e6e90c))
* /status shows the model the session actually runs on ([8c0d704](https://github.com/tobbieswork/opencode-telegram-bot/commit/8c0d7041e9ac255fb9efd3ad9fb3faa85b4b6a85))
* add ~/.opencode/bin to service PATH so bot can auto-spawn OpenCode after reboot ([12ecbb0](https://github.com/tobbieswork/opencode-telegram-bot/commit/12ecbb0744bdd241e3e98202e3b88316a373cf3b))
* **btw:** render reply with rich GFM ([d73b9f8](https://github.com/tobbieswork/opencode-telegram-bot/commit/d73b9f8a64848e3213ff14df4a6b49753ee32956))
* **btw:** render reply with rich GFM instead of escaped plain text ([8e4f8db](https://github.com/tobbieswork/opencode-telegram-bot/commit/8e4f8db5b54dde2160c038e230ea947bcab97deb))
* **ci:** split typecheck into its own job — matches branch protection ([95af964](https://github.com/tobbieswork/opencode-telegram-bot/commit/95af9642df513b70516a255c3181c1fe581967cc))
* clean up state, session and worktree when a topic is deleted in the UI ([2a01816](https://github.com/tobbieswork/opencode-telegram-bot/commit/2a01816bf6cd887034dd271a7ebaa3dab5f43b53))
* clean up topic orphans + restore Manager busy-block ([bc41af4](https://github.com/tobbieswork/opencode-telegram-bot/commit/bc41af41f16827bc6d661dbcf02d4acf2906bb48))
* complete the command surface — /reboot as text, /agents in menu+help ([5f37e0c](https://github.com/tobbieswork/opencode-telegram-bot/commit/5f37e0c8249d99436f0f24d85413c51f1e67bea0))
* complete the command surface — /reboot as text, /agents in menu+help ([36bc088](https://github.com/tobbieswork/opencode-telegram-bot/commit/36bc088a75434f47d4d13ece23c4d552e1a1b96f))
* fall back to Service.ensure() when discover() returns undefined after reboot ([a8bcf3a](https://github.com/tobbieswork/opencode-telegram-bot/commit/a8bcf3ab85a7d32b8a9f456e34fffc1b0685d3ff))
* guard 🔥 on user's own message — confirm, don't spawn duplicate worker ([4e694da](https://github.com/tobbieswork/opencode-telegram-bot/commit/4e694da7228c99be49546c3ed95fdcbf35d11d20))
* guard 🔥 on user's own message — no duplicate spawn ([03f8e65](https://github.com/tobbieswork/opencode-telegram-bot/commit/03f8e6546b7ef80dfcbf84b89670181e031e18b9))
* harden reminders, usage-cap message and docs (review round 2) ([358b859](https://github.com/tobbieswork/opencode-telegram-bot/commit/358b859d82190ee26d88597d444dc5e40c8ca263))
* harden the multi-session layer (review findings) ([b510d3f](https://github.com/tobbieswork/opencode-telegram-bot/commit/b510d3f7a9f2da403faeb44a73cad3181dcc6a36))
* harden topic-delete purge (concurrency, false positives, restart) — review round 2 ([d1dab2f](https://github.com/tobbieswork/opencode-telegram-bot/commit/d1dab2fbf7cfd6360765436385c0d18fe3958191))
* interrupt manager turns when their topic is purged ([321c0e6](https://github.com/tobbieswork/opencode-telegram-bot/commit/321c0e6d534f302c0d1569d65b23375a387a6a47))
* keep reminder schedule across restarts, one failure classifier, retry language removal ([bcf2738](https://github.com/tobbieswork/opencode-telegram-bot/commit/bcf2738ce3b8daa5e98598b16544fa6348740fc6))
* let OpenCode reach the Manager bridge on its first connect ([c623e50](https://github.com/tobbieswork/opencode-telegram-bot/commit/c623e50e23778f6b1ef64124b9455cea29afa9ce))
* lịch chạy im lặng khi OPENCODE_TG_ALLOW_ANY=1 ([677a0b1](https://github.com/tobbieswork/opencode-telegram-bot/commit/677a0b124ee60cd666cf6c66695106a6bdfacb04))
* mint reboot token inside the timer; expire confirm button ([f05b8fd](https://github.com/tobbieswork/opencode-telegram-bot/commit/f05b8fdf12c71d879f7962e6316ebba7b0597d3c))
* observe topic deletion via send failure, harden purge and busy flag ([8687a1f](https://github.com/tobbieswork/opencode-telegram-bot/commit/8687a1f9f1d0bbcd473945279015d63ae935a004))
* overflow recovery default off, consistent classification, full-history follow-ups ([87eaf17](https://github.com/tobbieswork/opencode-telegram-bot/commit/87eaf17feed238b6a42095b5151caff9c3091188))
* relay out-of-band replies and show typing when the session is busy ([967242e](https://github.com/tobbieswork/opencode-telegram-bot/commit/967242ed28723690578402c1522d16deb800e0e1))
* **release:** add manifest + switch to googleapis action ([513859c](https://github.com/tobbieswork/opencode-telegram-bot/commit/513859c66cb03fc0de5fe53409f118ddd9a095e0))
* **release:** add release-please manifest ([858bc0b](https://github.com/tobbieswork/opencode-telegram-bot/commit/858bc0bbc1efb7e85dc0a9ae42f56f8bc2cc3d64))
* **release:** approve app-created release PR with owner token ([c9889a6](https://github.com/tobbieswork/opencode-telegram-bot/commit/c9889a6ecac1b84d54775a3860f33a25796ea390))
* **release:** approve release PR with owner token before merge ([cf798b6](https://github.com/tobbieswork/opencode-telegram-bot/commit/cf798b61e26496674072b3da2ecc06497b2484a5))
* **release:** check tags via API — runners have no origin remote ([14edb55](https://github.com/tobbieswork/opencode-telegram-bot/commit/14edb55adc0b13f80722459a41081d0b04d0360d))
* **release:** guard bootstrap tag check via API ([e09626d](https://github.com/tobbieswork/opencode-telegram-bot/commit/e09626d6692832d1c84726f2a7112300c35648eb))
* **release:** unblock app-created release PRs via pull_request_target ([e35b837](https://github.com/tobbieswork/opencode-telegram-bot/commit/e35b8374ac0d5d8a608e6e693e3ce8826c096d69))
* **release:** unblock release PRs (pull_request_target) ([a070412](https://github.com/tobbieswork/opencode-telegram-bot/commit/a070412b8f835d857400f47e07980b1c0cc161df))
* reminder persistence across restarts, single failure classifier ([390b716](https://github.com/tobbieswork/opencode-telegram-bot/commit/390b71626af4bc52fd5e91e741cda6fbda06fe21))
* restart DNS only when the stale VPN DNS is confirmed; IP from env ([eed28e9](https://github.com/tobbieswork/opencode-telegram-bot/commit/eed28e9fba29d4bfe97b3a8c90648adfc8cb5f73))
* restore the "⏳ still working" block for the Manager chat ([c659db1](https://github.com/tobbieswork/opencode-telegram-bot/commit/c659db110f85ec0302cbb0d024d8283510423cf9))
* scheduler — tick no longer clobbers concurrent edits; one run at a time; per-run timeout ([#35](https://github.com/tobbieswork/opencode-telegram-bot/issues/35)) ([00b5a9d](https://github.com/tobbieswork/opencode-telegram-bot/commit/00b5a9dd9e08f6267a38056fa92c50b27842fa93))
* scheduler isAllowed must respect allowAny (silent schedule skip in ALLOW_ANY mode) ([d5d373b](https://github.com/tobbieswork/opencode-telegram-bot/commit/d5d373b7dffdd33d9bb5e2592b96e9cfcb336e00))
* stop duplicate question cards — reminders edit in place ([4d91024](https://github.com/tobbieswork/opencode-telegram-bot/commit/4d91024c0835661c7e1a358dbb3b8ea69b9d6e58))
* stop duplicate question cards — reminders now edit in place ([a48db15](https://github.com/tobbieswork/opencode-telegram-bot/commit/a48db1545fdd6084caf411cc870783c4c144bef9))
* untrack node_modules symlink (bot crash-loop) ([ca5d46e](https://github.com/tobbieswork/opencode-telegram-bot/commit/ca5d46ea2b6e694dd14d8a92f03a9a9baa0a955c))
* untrack node_modules symlink committed by mistake ([d3efdf9](https://github.com/tobbieswork/opencode-telegram-bot/commit/d3efdf9a6f0b862c999577be50522a3b8d4bbaa0))
* **usage:** order-independent newest-assistant scan + fmtTok boundary (prep) ([b351450](https://github.com/tobbieswork/opencode-telegram-bot/commit/b351450deb6d0a50429dab4b0b703014161dbb19))
* **usage:** order-safe newest-step scan, cache.write, REST budget, help indent ([59a0c05](https://github.com/tobbieswork/opencode-telegram-bot/commit/59a0c05ef9d7e5832b724088c77154f66384e4e9))
