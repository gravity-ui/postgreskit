# Changelog

## [4.0.2](https://github.com/gravity-ui/postgreskit/compare/v4.0.1...v4.0.2) (2026-12-04)


### chore

* prepare release 4.0.2 ([#53](https://github.com/gravity-ui/postgreskit/issues/53)) ([7958719](https://github.com/gravity-ui/postgreskit/commit/79587199594a81c226d86524598b952f80d1a001))

## [4.0.1](https://github.com/gravity-ui/postgreskit/compare/v4.0.0...v4.0.1) (2026-12-04)


### chore

* prepare release 4.0.1 ([#51](https://github.com/gravity-ui/postgreskit/issues/51)) ([648fc85](https://github.com/gravity-ui/postgreskit/commit/648fc8518cb23126748b52d1f921f1f79e36e1bf))

## [4.0.0](https://github.com/gravity-ui/postgreskit/compare/v3.6.0...v4.0.0) (2026-12-04)


### ⚠ BREAKING CHANGES

* Remove balancingStrategy. Set latencyToleranceMs directly in dispatcherOptions.

### Features

* replace round-robin with latency-window balancing ([#49](https://github.com/gravity-ui/postgreskit/issues/49)) ([0e2fc7b](https://github.com/gravity-ui/postgreskit/commit/0e2fc7b88772e0c6570562878d3f5c40db1d2928))

## [3.6.0](https://github.com/gravity-ui/postgreskit/compare/v3.5.1...v3.6.0) (2026-11-20)


### Features

* add round-robin connection balancing ([#45](https://github.com/gravity-ui/postgreskit/issues/45)) ([7e2965b](https://github.com/gravity-ui/postgreskit/commit/7e2965b49ff491a5e3d68bef9ed0b81493a1c815))

## [3.5.1](https://github.com/gravity-ui/postgreskit/compare/v3.5.0...v3.5.1) (2026-11-10)


### Bug Fixes

* clear healthcheck deadline timers ([#43](https://github.com/gravity-ui/postgreskit/issues/43)) ([61771f2](https://github.com/gravity-ui/postgreskit/commit/61771f23d844bc4dad617cd73bbb74e2914baece))

## [3.5.0](https://github.com/gravity-ui/postgreskit/compare/v3.4.0...v3.5.0) (2026-10-29)


### Features

* add healthcheck status log suppression ([#41](https://github.com/gravity-ui/postgreskit/issues/41)) ([efbd1f6](https://github.com/gravity-ui/postgreskit/commit/efbd1f66a94e89ddf14014658a215f80ef11e9f9))

## [3.4.0](https://github.com/gravity-ui/postgreskit/compare/v3.3.1...v3.4.0) (2026-09-14)


### Features

* add database healthcheck callback ([#39](https://github.com/gravity-ui/postgreskit/issues/39)) ([0f7aa0c](https://github.com/gravity-ui/postgreskit/commit/0f7aa0c3999fe2526c34f52677cd0cb47a1be5f1))

## [3.3.1](https://github.com/gravity-ui/postgreskit/compare/v3.3.0...v3.3.1) (2026-08-26)


### Bug Fixes

* **core:** add onKnexCreated to props initDB func ([#37](https://github.com/gravity-ui/postgreskit/issues/37)) ([908c1df](https://github.com/gravity-ui/postgreskit/commit/908c1dfefd8cd8db7564466f025c5491c78d98da))

## [3.3.0](https://github.com/gravity-ui/postgreskit/compare/v3.2.0...v3.3.0) (2026-08-26)


### Features

* **dispatcher:** add new onKnexCreated callback ([#35](https://github.com/gravity-ui/postgreskit/issues/35)) ([3a2bd56](https://github.com/gravity-ui/postgreskit/commit/3a2bd560cd7b1c2dc2a29ec359526b830bc9ffe5))

## [3.2.0](https://github.com/gravity-ui/postgreskit/compare/v3.1.0...v3.2.0) (2026-08-11)


### Features

* add proxy topology mode for SPQR-compatible routing ([#33](https://github.com/gravity-ui/postgreskit/issues/33)) ([267d953](https://github.com/gravity-ui/postgreskit/commit/267d95365565ec38a21a3061b38cbec6dc7ba2e3))

## [3.1.0](https://github.com/gravity-ui/postgreskit/compare/v3.0.0...v3.1.0) (2025-09-22)


### Features

* add cancelOnTimeout and useLimitInFirst params to getModel ([#29](https://github.com/gravity-ui/postgreskit/issues/29)) ([b6863d5](https://github.com/gravity-ui/postgreskit/commit/b6863d5ab12c2cf21c2054a54111a30ad0246b72))

## [3.0.0](https://github.com/gravity-ui/postgreskit/compare/v2.0.0...v3.0.0) (2025-03-07)


### ⚠ BREAKING CHANGES

* terminate on signal without exit process ([#27](https://github.com/gravity-ui/postgreskit/issues/27))

### Features

* terminate on signal without exit process ([#27](https://github.com/gravity-ui/postgreskit/issues/27)) ([90c0b50](https://github.com/gravity-ui/postgreskit/commit/90c0b50c3b78a45a5696a827e1087ba04da3caf8))

## [2.0.0](https://github.com/gravity-ui/postgreskit/compare/v1.3.1...v2.0.0) (2024-09-19)


### ⚠ BREAKING CHANGES

* update knex major and other dependencies ([#22](https://github.com/gravity-ui/postgreskit/issues/22))

### Features

* update knex major and other dependencies ([#22](https://github.com/gravity-ui/postgreskit/issues/22)) ([f194404](https://github.com/gravity-ui/postgreskit/commit/f19440468a8feda81bf5f6a371dc710a0b1de0f3))

## [1.3.1](https://github.com/gravity-ui/postgreskit/compare/v1.3.0...v1.3.1) (2024-06-03)


### Bug Fixes

* merging default options ([#20](https://github.com/gravity-ui/postgreskit/issues/20)) ([ae0c234](https://github.com/gravity-ui/postgreskit/commit/ae0c2341b76521ff1c466fe58b272d017450aa39))

## [1.3.0](https://github.com/gravity-ui/postgreskit/compare/v1.2.0...v1.3.0) (2024-05-22)


### Features

* add onlyOne option to migrate and rollback helpers ([#18](https://github.com/gravity-ui/postgreskit/issues/18)) ([b0cbb09](https://github.com/gravity-ui/postgreskit/commit/b0cbb099e048e16383fcb8bcf9b708f221e7391d))

## [1.2.0](https://github.com/gravity-ui/postgreskit/compare/v1.1.1...v1.2.0) (2024-04-22)


### Features

* change default min pool connections ([#15](https://github.com/gravity-ui/postgreskit/issues/15)) ([83c1bfe](https://github.com/gravity-ui/postgreskit/commit/83c1bfe418f0006edf946b0cbd9d343ef9176dfd))

## [1.1.1](https://github.com/gravity-ui/postgreskit/compare/v1.1.0...v1.1.1) (2024-01-09)


### Bug Fixes

* **CoreBaseModel:** declare BaseModel ([#7](https://github.com/gravity-ui/postgreskit/issues/7)) ([e03fef4](https://github.com/gravity-ui/postgreskit/commit/e03fef499aade2218367cf1157325bd60b90519d))

## [1.1.0](https://github.com/gravity-ui/postgreskit/compare/v1.0.0...v1.1.0) (2024-01-09)


### Features

* refact attach db to Model ([#5](https://github.com/gravity-ui/postgreskit/issues/5)) ([7e3a323](https://github.com/gravity-ui/postgreskit/commit/7e3a3232c0eaa4ca20ad3c8e4a89b3640e9951cd))

## 1.0.0 (2023-07-18)


### Features

* publish package ([#2](https://github.com/gravity-ui/postgreskit/issues/2)) ([89c599d](https://github.com/gravity-ui/postgreskit/commit/89c599d4ca35faba4d4cced1c9146aa1947901b1))
* publish package ([#3](https://github.com/gravity-ui/postgreskit/issues/3)) ([d17c561](https://github.com/gravity-ui/postgreskit/commit/d17c561e69051fdb64af43f9ebf36410f2a0978a))
