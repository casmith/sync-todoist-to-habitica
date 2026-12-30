# Changelog

## [1.8.1](https://github.com/casmith/sync-todoist-to-habitica/compare/todoist-habitica-v1.8.0...todoist-habitica-v1.8.1) (2026-12-30)


### Bug Fixes

* **deps:** bump axios from 1.21.0 to 1.22.0 ([#220](https://github.com/casmith/sync-todoist-to-habitica/issues/220)) ([8fff2e9](https://github.com/casmith/sync-todoist-to-habitica/commit/8fff2e98450833b3914f553c2e0e33ba53c2b748))
* **deps:** bump uuid from 14.0.2 to 14.0.3 ([#221](https://github.com/casmith/sync-todoist-to-habitica/issues/221)) ([f3bbf97](https://github.com/casmith/sync-todoist-to-habitica/commit/f3bbf97b67856870d01d7ce0ecaaa0ee98f33371))
* use relative URLs consistently in Todoist client ([#224](https://github.com/casmith/sync-todoist-to-habitica/issues/224)) ([2407870](https://github.com/casmith/sync-todoist-to-habitica/commit/240787086eb485bdb0bb1bea1fb30432f2ac3d12))

## [1.8.0](https://github.com/casmith/sync-todoist-to-habitica/compare/todoist-habitica-v1.7.0...todoist-habitica-v1.8.0) (2026-12-18)


### Features

* add weekly goal scoring for Todoist and OpenTodo ([#217](https://github.com/casmith/sync-todoist-to-habitica/issues/217)) ([50fa87b](https://github.com/casmith/sync-todoist-to-habitica/commit/50fa87bead5b7a4ed79135145e7e27f3137ea58e))

## [1.7.0](https://github.com/casmith/sync-todoist-to-habitica/compare/todoist-habitica-v1.6.0...todoist-habitica-v1.7.0) (2026-12-17)


### Features

* score Habitica daily goal from OpenTodo completions ([#214](https://github.com/casmith/sync-todoist-to-habitica/issues/214)) ([8b860d6](https://github.com/casmith/sync-todoist-to-habitica/commit/8b860d66ad9fc9b23a65780421a67032af5b55fa))


### Bug Fixes

* stop re-updating OpenTodo todos that have no due date ([#208](https://github.com/casmith/sync-todoist-to-habitica/issues/208)) ([df9fe03](https://github.com/casmith/sync-todoist-to-habitica/commit/df9fe032c2bc655a3c519bd86e85b339198f8259))

## [1.6.0](https://github.com/casmith/sync-todoist-to-habitica/compare/todoist-habitica-v1.5.0...todoist-habitica-v1.6.0) (2026-12-10)


### Features

* sync OpenTodo subtasks as Habitica checklist items ([#209](https://github.com/casmith/sync-todoist-to-habitica/issues/209)) ([a583c43](https://github.com/casmith/sync-todoist-to-habitica/commit/a583c436ad241c4c245efa03b24881063dac283c))

## [1.5.0](https://github.com/casmith/sync-todoist-to-habitica/compare/todoist-habitica-v1.4.0...todoist-habitica-v1.5.0) (2026-12-10)


### Features

* score Habitica habits from OpenTodo habit check-ins ([#207](https://github.com/casmith/sync-todoist-to-habitica/issues/207)) ([3974de7](https://github.com/casmith/sync-todoist-to-habitica/commit/3974de7cb356741050d11c0950dc9f65c24db93d))


### Bug Fixes

* **deps:** bump axios from 1.20.0 to 1.21.0 ([#196](https://github.com/casmith/sync-todoist-to-habitica/issues/196)) ([3c5a114](https://github.com/casmith/sync-todoist-to-habitica/commit/3c5a114e5472d3a64555dd3aaf07ee97c4e1f165))
* **deps:** bump cross-spawn from 7.0.6 to 7.1.2 ([#198](https://github.com/casmith/sync-todoist-to-habitica/issues/198)) ([3082a33](https://github.com/casmith/sync-todoist-to-habitica/commit/3082a333cc697319d540e8b0b6b34c339dcdf97d))
* **deps:** bump follow-redirects from 1.16.1 to 1.16.3 ([#200](https://github.com/casmith/sync-todoist-to-habitica/issues/200)) ([45f077b](https://github.com/casmith/sync-todoist-to-habitica/commit/45f077bfe15c036d22a51ae73e1b99b5695fb068))
* **deps:** bump moment from 2.30.1 to 2.31.0 ([#191](https://github.com/casmith/sync-todoist-to-habitica/issues/191)) ([ba6c2b2](https://github.com/casmith/sync-todoist-to-habitica/commit/ba6c2b26f3944b01822a7a184f86b327ef63494a))

## [1.4.0](https://github.com/casmith/sync-todoist-to-habitica/compare/todoist-habitica-v1.3.1...todoist-habitica-v1.4.0) (2026-12-09)


### Features

* add daemon mode with HTTP-triggered, coalesced syncs ([#201](https://github.com/casmith/sync-todoist-to-habitica/issues/201)) ([a1a0c81](https://github.com/casmith/sync-todoist-to-habitica/commit/a1a0c81118814851998e87b676420d5f7c48156c))
* ignore OpenTodo projects by ID ([#204](https://github.com/casmith/sync-todoist-to-habitica/issues/204)) ([b6d9658](https://github.com/casmith/sync-todoist-to-habitica/commit/b6d96582d5fda4f10bfdf9d0a20d12ebec09ad36))
* sync OpenTodo tasks to Habitica, alongside or instead of Todoist ([#203](https://github.com/casmith/sync-todoist-to-habitica/issues/203)) ([f00f0ee](https://github.com/casmith/sync-todoist-to-habitica/commit/f00f0eee0075f60ab5929dfaa8b0cee58bdeff48))
* trigger daemon syncs from signed OpenTodo webhooks ([#205](https://github.com/casmith/sync-todoist-to-habitica/issues/205)) ([753ae4d](https://github.com/casmith/sync-todoist-to-habitica/commit/753ae4d167473694982798bcf779ec5fc40ccfd5))


### Bug Fixes

* **deps:** bump axios from 1.18.0 to 1.18.1 ([#170](https://github.com/casmith/sync-todoist-to-habitica/issues/170)) ([ab3039d](https://github.com/casmith/sync-todoist-to-habitica/commit/ab3039da7e83aabb23a3c84b035abd4332f1fecc))
* **deps:** bump axios from 1.18.1 to 1.19.0 ([#180](https://github.com/casmith/sync-todoist-to-habitica/issues/180)) ([7f7a08d](https://github.com/casmith/sync-todoist-to-habitica/commit/7f7a08d71df137791b37fad656d72586d084c009))
* **deps:** bump axios from 1.19.0 to 1.20.0 ([#184](https://github.com/casmith/sync-todoist-to-habitica/issues/184)) ([188c767](https://github.com/casmith/sync-todoist-to-habitica/commit/188c76750c9e536a4848fc73ccedae9e50d4caef))
* **deps:** bump brace-expansion ([#181](https://github.com/casmith/sync-todoist-to-habitica/issues/181)) ([9e9cfe1](https://github.com/casmith/sync-todoist-to-habitica/commit/9e9cfe1b902a31b79f91fa20962b3752b245e7c0))
* **deps:** bump brace-expansion ([#192](https://github.com/casmith/sync-todoist-to-habitica/issues/192)) ([020f3a3](https://github.com/casmith/sync-todoist-to-habitica/commit/020f3a3e4e3c4281cf06f8d26f348bea364abbb5))
* **deps:** bump follow-redirects from 1.16.0 to 1.16.1 ([#193](https://github.com/casmith/sync-todoist-to-habitica/issues/193)) ([1a87e28](https://github.com/casmith/sync-todoist-to-habitica/commit/1a87e28549c855f7912b56f57f3c10141a243a8e))
* **deps:** bump js-yaml ([#190](https://github.com/casmith/sync-todoist-to-habitica/issues/190)) ([acae33c](https://github.com/casmith/sync-todoist-to-habitica/commit/acae33c1acc5ac4264fb136b11e7ea2cc13ab97a))
* **deps:** bump uuid and istanbul-lib-processinfo ([#172](https://github.com/casmith/sync-todoist-to-habitica/issues/172)) ([0410a83](https://github.com/casmith/sync-todoist-to-habitica/commit/0410a83e31ea5c4e2a7785aa549e7843943bbbfc))
* **deps:** bump uuid from 14.0.0 to 14.0.1 ([#168](https://github.com/casmith/sync-todoist-to-habitica/issues/168)) ([09ce726](https://github.com/casmith/sync-todoist-to-habitica/commit/09ce726583a55171ee555b6803e91c20dce2bf90))
* **deps:** bump uuid from 14.0.1 to 14.0.2 ([#183](https://github.com/casmith/sync-todoist-to-habitica/issues/183)) ([8ed08bb](https://github.com/casmith/sync-todoist-to-habitica/commit/8ed08bb8ed9a73235434c033992a0d42960f3577))
* only treat Habitica tasks created by the Todoist sync as its own ([#202](https://github.com/casmith/sync-todoist-to-habitica/issues/202)) ([f859965](https://github.com/casmith/sync-todoist-to-habitica/commit/f859965f73c85b4e4a3d893dd5e8349100c39640))

## [1.3.1](https://github.com/casmith/sync-todoist-to-habitica/compare/todoist-habitica-v1.3.0...todoist-habitica-v1.3.1) (2026-06-19)


### Bug Fixes

* **deps:** bump axios from 1.16.1 to 1.17.0 ([#162](https://github.com/casmith/sync-todoist-to-habitica/issues/162)) ([2f75269](https://github.com/casmith/sync-todoist-to-habitica/commit/2f752692d60324776cde24149713d02fb351c109))
* **deps:** bump axios from 1.17.0 to 1.18.0 ([#166](https://github.com/casmith/sync-todoist-to-habitica/issues/166)) ([d1b04c8](https://github.com/casmith/sync-todoist-to-habitica/commit/d1b04c89978131085c6cd9304d9d5fe0b9401599))
* **deps:** bump form-data from 4.0.5 to 4.0.6 ([#167](https://github.com/casmith/sync-todoist-to-habitica/issues/167)) ([4a0b5ed](https://github.com/casmith/sync-todoist-to-habitica/commit/4a0b5ed4d5f0c8b4332a7d6bc6574e38cdcca6f4))

## [1.3.0](https://github.com/casmith/sync-todoist-to-habitica/compare/todoist-habitica-v1.2.1...todoist-habitica-v1.3.0) (2026-05-21)


### Features

* flag unmigratable legacy aliases as orphan candidates ([#156](https://github.com/casmith/sync-todoist-to-habitica/issues/156)) ([e0eef89](https://github.com/casmith/sync-todoist-to-habitica/commit/e0eef89056f7f0e23d09ccd2ff1d62d52b3b970c))


### Bug Fixes

* **deps:** bump axios from 1.16.0 to 1.16.1 ([#159](https://github.com/casmith/sync-todoist-to-habitica/issues/159)) ([a93cd6d](https://github.com/casmith/sync-todoist-to-habitica/commit/a93cd6dcab0e4c0c1ac6d4243ca28a9e1cab8b6e))

## [1.2.1](https://github.com/casmith/sync-todoist-to-habitica/compare/todoist-habitica-v1.2.0...todoist-habitica-v1.2.1) (2026-05-11)


### Bug Fixes

* paginate todoist listTasks to avoid false-positive orphans ([#154](https://github.com/casmith/sync-todoist-to-habitica/issues/154)) ([9cca3f5](https://github.com/casmith/sync-todoist-to-habitica/commit/9cca3f50b0f4fafb686d1c5376e2c83164654090))

## [1.2.0](https://github.com/casmith/sync-todoist-to-habitica/compare/todoist-habitica-v1.1.4...todoist-habitica-v1.2.0) (2026-05-11)


### Features

* log and optionally score/delete orphaned habitica tasks ([#152](https://github.com/casmith/sync-todoist-to-habitica/issues/152)) ([4081b14](https://github.com/casmith/sync-todoist-to-habitica/commit/4081b14ac6dae0ed9dafb2f068273d494a6aacaa)), closes [#150](https://github.com/casmith/sync-todoist-to-habitica/issues/150)

## [1.1.4](https://github.com/casmith/sync-todoist-to-habitica/compare/todoist-habitica-v1.1.3...todoist-habitica-v1.1.4) (2026-05-07)


### Bug Fixes

* **deps:** bump axios from 1.15.2 to 1.16.0 ([#148](https://github.com/casmith/sync-todoist-to-habitica/issues/148)) ([927cfaf](https://github.com/casmith/sync-todoist-to-habitica/commit/927cfaf467837e1f25c1bf7b84d3f519f34520b5))

## [1.1.3](https://github.com/casmith/sync-todoist-to-habitica/compare/todoist-habitica-v1.1.2...todoist-habitica-v1.1.3) (2026-04-26)


### Bug Fixes

* **deps:** bump axios from 1.15.1 to 1.15.2 ([#145](https://github.com/casmith/sync-todoist-to-habitica/issues/145)) ([e99b317](https://github.com/casmith/sync-todoist-to-habitica/commit/e99b31729300575ec051b4cac2f530398da7aaa9))

## [1.1.2](https://github.com/casmith/sync-todoist-to-habitica/compare/todoist-habitica-v1.1.1...todoist-habitica-v1.1.2) (2026-04-21)


### Bug Fixes

* unwrap paginated results in todoist listProjects ([e99df61](https://github.com/casmith/sync-todoist-to-habitica/commit/e99df61b15a2ebc509ff689f542c5b694882890d))

## [1.1.1](https://github.com/casmith/sync-todoist-to-habitica/compare/todoist-habitica-v1.1.0...todoist-habitica-v1.1.1) (2026-04-21)


### Bug Fixes

* error due to lodash still being imported ([4e23131](https://github.com/casmith/sync-todoist-to-habitica/commit/4e231317d4c104d16954791eb5346fd67e0bf223))

## [1.1.0](https://github.com/casmith/sync-todoist-to-habitica/compare/todoist-habitica-v1.0.0...todoist-habitica-v1.1.0) (2026-04-21)


### Features

* add dependabot ([0584a81](https://github.com/casmith/sync-todoist-to-habitica/commit/0584a8198d70b61df288cb622b1fcb12936aabba))
* add support for setting credentials via environment variables ([f794cbf](https://github.com/casmith/sync-todoist-to-habitica/commit/f794cbfbfe2967cbe2b49d3d0f4efc98065a91d6))
* always log the sync token ([b9902ec](https://github.com/casmith/sync-todoist-to-habitica/commit/b9902ec0bed848898bd4fe567b419bbbc3cbdc7d))
* conditionally load config ([7160a1e](https://github.com/casmith/sync-todoist-to-habitica/commit/7160a1edd059e4595c792f76e25def822185416f))
* implement frequency parsing for remaining recurring task patterns ([#130](https://github.com/casmith/sync-todoist-to-habitica/issues/130)) ([e304a81](https://github.com/casmith/sync-todoist-to-habitica/commit/e304a81055dcadc4e2af0d900fbdc53f1823e46a)), closes [#121](https://github.com/casmith/sync-todoist-to-habitica/issues/121)
* log last run sync token ([04da039](https://github.com/casmith/sync-todoist-to-habitica/commit/04da039f0b7ea038c5511e0b9340aa2eccec54c2))
* make daily goal task name configurable ([f04c51e](https://github.com/casmith/sync-todoist-to-habitica/commit/f04c51e0c7bdc32ca93e0c09a31745711f8fbe23)), closes [#106](https://github.com/casmith/sync-todoist-to-habitica/issues/106)
* migrate Todoist API from v9/v2 to v1 ([#84](https://github.com/casmith/sync-todoist-to-habitica/issues/84)) ([e4e8fd2](https://github.com/casmith/sync-todoist-to-habitica/commit/e4e8fd2ef33464bc1b9dd5d143a6202ecf8b4aa6))
* print lastRun after initial token is set ([554adef](https://github.com/casmith/sync-todoist-to-habitica/commit/554adefce5b696aec151151b172c1bec25c86ac8))
* print out lastRun ([aeadcfb](https://github.com/casmith/sync-todoist-to-habitica/commit/aeadcfb81ed47e28be4014b47ad1f6c59fe83b20))
* publish date-based version ([4d9703c](https://github.com/casmith/sync-todoist-to-habitica/commit/4d9703cb579fb038f602c8db561dfeb38c8f573b))
* replace preemptive 2s sleeps with 429 retry-after handling ([e0de581](https://github.com/casmith/sync-todoist-to-habitica/commit/e0de581d6dc8fc8a68c6ade0b279f9f6ba536183))
* separate clean-up pr workflow ([699e217](https://github.com/casmith/sync-todoist-to-habitica/commit/699e217d725576b742cbdbdbeb5adaf6b85c5a23))
* support initial sync token from command line ([e296a51](https://github.com/casmith/sync-todoist-to-habitica/commit/e296a5125904eceb5dba11fffbd441bd9e69ee48))
* support unmatched daily task via environment var ([870aca6](https://github.com/casmith/sync-todoist-to-habitica/commit/870aca62a9acd7ec0fa1e6139b7f208ba31a6d58))


### Bug Fixes

* **#23:** fix task getting deleted on rename ([edbbc5c](https://github.com/casmith/sync-todoist-to-habitica/commit/edbbc5ce643041fe91315871eda53ae98d2c5bea))
* add error handling to axios calls with concise error messages ([343c793](https://github.com/casmith/sync-todoist-to-habitica/commit/343c793ea870548255780030f6b384cf31a212d3))
* add sleep before updating tasks in habitica to prevent rate limiting ([5611dec](https://github.com/casmith/sync-todoist-to-habitica/commit/5611dec86507770e6ec92b95e1678a4530b95277))
* append git short hash to Docker tag to avoid overwrites ([0974c88](https://github.com/casmith/sync-todoist-to-habitica/commit/0974c88807ae93619cb3bdc4df2378ee6438da07))
* bad return ([31379a0](https://github.com/casmith/sync-todoist-to-habitica/commit/31379a0d8906bf51f9d62a0876f41f9cddc74bcb))
* **deps:** bump jsonfile from 6.2.0 to 6.2.1 ([#141](https://github.com/casmith/sync-todoist-to-habitica/issues/141)) ([4ab7de0](https://github.com/casmith/sync-todoist-to-habitica/commit/4ab7de09b5de038901b08803ea3e7b762066c46f))
* handle Todoist 5xx errors gracefully to avoid failed k8s cronjobs ([#127](https://github.com/casmith/sync-todoist-to-habitica/issues/127)) ([9c11e1b](https://github.com/casmith/sync-todoist-to-habitica/commit/9c11e1ba453b4ab3eeafe96aaa278f15c5df4a0e))
* make logging work properly when updating a task ([9435dfb](https://github.com/casmith/sync-todoist-to-habitica/commit/9435dfb127b72a9adf838eec1ab19b941cdf7217))
* override serialize-javascript to ^7.0.3 to resolve RCE vulnerability (GHSA-5c6j-r48x-rmvq) ([2b80334](https://github.com/casmith/sync-todoist-to-habitica/commit/2b8033404d55a70e2bcdad0ba5e4f4c7b7fb4d59))
* preserve original error context in habitica.js _requestError ([#125](https://github.com/casmith/sync-todoist-to-habitica/issues/125)) ([#137](https://github.com/casmith/sync-todoist-to-habitica/issues/137)) ([e4ec48d](https://github.com/casmith/sync-todoist-to-habitica/commit/e4ec48d122be9129097196054e0b71789b97ab6f))
* remove console.log calls that expose credentials and API data ([34f1463](https://github.com/casmith/sync-todoist-to-habitica/commit/34f1463165c74c0fe20ecfb2432b369fafdeaf9a)), closes [#101](https://github.com/casmith/sync-todoist-to-habitica/issues/101)
* replace console.log/warn calls with Winston logger in sync.js ([5cc31ef](https://github.com/casmith/sync-todoist-to-habitica/commit/5cc31efed07918aeeab2d69613e91d79ee87f792)), closes [#118](https://github.com/casmith/sync-todoist-to-habitica/issues/118)
* set tag for PR branches ([abf0dc0](https://github.com/casmith/sync-todoist-to-habitica/commit/abf0dc04eab8aaece8a3167eae28c5ad5e4e8d71))
