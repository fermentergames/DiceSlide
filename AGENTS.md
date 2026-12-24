# Project notes for future sessions

- Puzzle mode is intentionally hidden from the mode menu and deferred until much later. Do not re-expose it or make puzzle-mode feature, balance, UI, or generation changes unless the user explicitly asks for puzzle work. The puzzle code and tests remain in the repository for that later pass.
- Enemy rebalance tuning for Endless/lab lives in `src/game/balance.ts` (`MAJOR_ENEMY_BONUS`) and `src/game/waveDirector.ts`; Classic and puzzle base stats stay in `ENEMY_STATS` and are intentionally left unchanged.
