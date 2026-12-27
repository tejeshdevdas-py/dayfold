# Performance checks

Dayfold indexes tasks and projects once per saved snapshot. It also caches view membership and date formatters, limits initial rendering and appends tasks as they approach the viewport. Search scans an index of all active and completed tasks, including rows that have yet to render.

## 100,000 tasks in version 4.0

Run `npm run test:scale` for the data model and `node tests/large-browser.cjs` for the Chromium check. The fixture alternates 100,000 lightweight tasks with unique UUIDs between Inbox and Anytime. On a Windows x64 test run, the compact snapshot contained about 1.31 million UTF-16 characters. Chrome saved it, reloaded, opened a 50,000-task list with fewer than 200 rows in the DOM, found task 99,999 by title and retained the edit after another reload. That run took 4.23 seconds including browser startup. This is a reproducible workload, not a capacity guarantee. Large attachments, notes, browser quotas, older devices and the 8 MiB server limit can reduce capacity. Large writes still serialize the planner on the main thread.

## 100 rendering configurations in version 1.0

[Raw trials](tuning.jsonl) cover all combinations of five initial list sizes, five scroll batch sizes and four search result sizes. Each configuration ran three times. The five lowest median scores ran nine more times each. The selected configuration, iteration 92, starts with 32 tasks and adds 16 at a time. Search displays 12 results before offering more.

Each run used a synthetic planner with 1,200 tasks across 12 projects. The test switched to Anytime, reached row 124, opened search, filtered results, reached result 46 and located the last task by title. It also loaded every group in Today and checked ordering, duplicates, the 816 expected task IDs by count and the 136 evening rows. The score adds synchronous interaction times plus the slowest append in each trial to discourage large pauses.

## Before and after

A separate nine-run check compared the selected configuration with the earlier build that constructed all rows immediately. Measurements are median elapsed milliseconds for synthetic browser actions through forced layout in headless Chrome 159 on Windows at 1280 × 800. They exclude network and display paint. Hardware and browser load affect the results.

| Operation | Earlier build | Selected build |
| --- | ---: | ---: |
| Switch to Anytime | 185.6 ms | 7.4 ms |
| Load additional rows to reach task 124 | 0 ms | 17.2 ms |
| Open search | 143.7 ms | 13.7 ms |
| Filter by partial title | 11.9 ms | 0.7 ms |
| Load additional results to reach result 46 | 0 ms | 1.9 ms |
| Locate the final task by title | 1.0 ms | 0.4 ms |

The earlier build had already paid the cost of constructing every row on view entry. The separate append measurements show the cost of reaching deeper rows with the new implementation. The last two records in the [trial log](tuning.jsonl) describe the preselection settings and the earlier build during tuning. [The follow-up log](verification.jsonl) records the table above.

## Version 2.0 check

The [second 100-configuration run](tuning-v2.jsonl) used the same 1,200-task workload with the reminder and account controls installed. The existing settings scored 28.7 ms in the final nine trials. The five shortlisted alternatives scored 34.3 to 46.5 ms on retest, so the existing settings stayed in place. The final median was 4.9 ms to switch to Anytime and 8.6 ms to open search. These are local interaction times. They do not measure cloud latency. The two versions were measured separately and machine load varied during the experiment.

## Version 3.0 check

The [third 100-configuration run](tuning-v3.jsonl) used the same 1,200 tasks with the new planner tools enabled. Each candidate ran three times. The five finalists and the previous settings were measured over nine further trials each. Three finalists tied at 30.4 ms, compared with 32.5 ms for the previous settings.

Iteration 71 renders 16 rows initially, appends 16 at a time and shows 24 search results per batch. Of the tied finalists it had the quickest median navigation (3.9 ms) and smallest median worst append (2.0 ms). Opening search took 10.0 ms. Reaching task 124 cost 12.9 ms in additional rendering, compared with 11.1 ms for the previous settings. This choice favors opening a list and limiting pauses during scrolling.

A separate check under different load measured 5.4 ms for navigation, 13.5 ms for search and 19.2 ms to append through task 124. Small differences between runs are sensitive to browser and machine load. The tests measure local interactions, excluding network, paint and cloud sync.

## Repeat the experiment

Install the development dependencies and browser as described in the README. Run `npm run tune` to exercise all 100 configurations locally. It uses a temporary loopback server and a fresh browser context. Candidate code exists only in the test browser. Set `VERIFY_ONLY=1` to measure the current build alone. An optional directory argument containing an earlier compatible `app.js` and `model.js` enables a paired comparison.

Run `npm run benchmark` for a separate, deterministic model workload. It validates 100 generated planners with 500 to 8,000 tasks each and evaluates ten list views per planner. Pass a compatible baseline model file with `npm run benchmark -- path/to/model.js` to verify every normalized snapshot and the ordered task IDs from all 1,000 lists. The release comparison used Node 26.12.1 and matched across 310,000 tasks.
