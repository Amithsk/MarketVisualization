# Offline Replay Coach eval

This suite uses local fixtures only. It does not open a database connection, call OpenAI, or enter the normal Replay request path.

From `IntradayTradeStockAnalyser` in PowerShell, run:

```powershell
& .\backend\IntradayTradeStockAnalyserenv\Scripts\python.exe -m unittest -v backend.tests.test_replay_coach_offline_eval; $backendExit = $LASTEXITCODE; node frontend/tests/replay-coach-offline-eval.cjs; $frontendExit = $LASTEXITCODE; if ($backendExit -ne 0 -or $frontendExit -ne 0) { exit 1 }
```

The Python evaluator calls `ActiveTradeCandleReviewService.build` with the minimal 1 December BHARTIARTL/analysis-128 fixture. It reports candle timing, teaching, hindsight, and add-shares checks. `FAIL` is intentional for known teaching gaps; `NOT EVALUATED` means the current service interface does not provide enough deterministic inputs or output to judge that criterion.

The Node evaluator server-renders `IndependentPlan` from `ReplayCoachPanel.tsx`. It checks display accuracy only. It does not assert that a production best-plan qualification implementation exists: the signal-only display may pass while that capability remains `NOT IMPLEMENTED`.
