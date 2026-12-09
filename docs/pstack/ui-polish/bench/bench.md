# 500-row scroll and Insights render (benchmark-checklist)

Script: `bench.py --runs 5`. Raw: `bench.json`. App: e2e build of this branch in its own WKWebView, window frontmost, 1440 wide.

## Verdict

- Inbox scroll with 510 rows: 60.1 fps median, range 60.0 to 60.2, 5 runs, 0 frames over 20 ms, p95 frame 18 ms. Bound by the display's 60 Hz refresh, not by rendering: the median interval is the vsync interval (16.7 to 17 ms) and no frame missed it.
- Insights, route change to both charts drawn: 48 ms median, range 28 to 64 ms, 25 samples. The first sample of each run is the slowest (50 to 64 ms, cold service call). Chart drawing itself is 0.3 ms median for a 365-bar series (`charts-decision.md`, measured in Chromium, not WKWebView), so the 48 ms is the route change, the `ReadingService.Insights` call and React commit, not the SVG.

## Checklist

1. Limiter: scroll is capped by refresh rate; a faster renderer cannot show more than 60 fps here. Insights is dominated by the IPC round trip and render commit.
2. Tuning: e2e build, production frontend bundle, same as `verify-reader`. One configuration only, nothing compared, so no winner is claimed.
3. Limits: 181 frames in 3 s is 60.3 per second, matching the display. Nothing exceeds a physical limit.
4. Errors: every run asserts at least 500 rows on screen (510 each, after 16 Load more clicks through the real button) and 2 charts drawn. The first smoke run only reached 300 rows because the seed archives and finishes part of what it writes; that run was discarded and the script now refuses fewer than 500.
5. Repeatability: 5 fresh launches. Range is 0.2 fps for scroll and 28 to 64 ms for Insights.
6. Relevance: 500 rows is the brief's size. Insights at 48 ms is under one 100 ms perceptual step.
7. Did it happen: scrollHeight 45 858 px, the scroll position moved every frame and wrapped at the bottom; Insights waited for `[data-chart]` plus two frames.

Machine load was 7 to 8.4 on 8 cores throughout (a 6-day-old WebKit content process at 70% CPU and Mail). It could not be stopped. With a single configuration there is nothing to interleave, but the absolute Insights numbers may be higher than on an idle machine.
