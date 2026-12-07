# Library covers: load time, 2026-12-05

Measured by `scripts/perf-covers.mjs`: the theme preview in headless Chrome at 390x844 (device scale 2), network throttled to the Lighthouse slow 4G profile (150 ms round trip, 1.6 Mbit/s down), CPU 4x slower, synthetic data (24 locations, 18 with a ~30 KB synthetic photo, the rest illustrated). Each run uses a fresh browser profile and the cold load starts with an empty cache. Median of 7 runs. Nothing leaves the machine.

Before is main at run start (58cf62c). After is this branch. Both were measured with the same script.

```sh
node --experimental-strip-types scripts/perf-covers.mjs --runs 7                 # this checkout
node --experimental-strip-types scripts/perf-covers.mjs --runs 7 --repo ../base  # another checkout
```

## Result

| metric (ms unless noted) | before, cold | after, cold | before, warm | after, warm |
|---|---|---|---|---|
| cardsShown (grid in the page: app boot) | 7881 | 7878 | 8403 | 7585 |
| firstCover (first cover painted) | 7881 | 7878 | 8403 | 7585 |
| aboveFold (both above-the-fold covers painted) | 11939 | 9394 | 12937 | 9069 |
| photo wait (aboveFold - cardsShown) | 3767 | 2900 | 3633 | 2733 |
| photo requests to the network (count) | 18 | 6 | 18 | 0 |
| photo bytes transferred | 546144 | 273294 | 546144 | 0 |
| photos served from cache (count) | 0 | 0 | 0 | 6 |
| layout shift (cls) | 0.0428 | 0.0428 | 0.0428 | 0.0428 |

## Reading it

- **What improved:** the photo wait for the two above-the-fold covers fell from 3767 to 2900 ms cold and from 3633 to 2733 ms warm. Before, all 18 photos were requested at once and shared the link with the two that matter. Now the first row is eager at high priority and the rest are lazy, so a cold load asks for 6 photos and moves 267 KB instead of 533 KB. A warm load makes no photo request at all (before: 18) because the response is cached privately for a year and the URL carries `thumbnail_version`.
- **What did not change:** `firstCover` equals `cardsShown` in both columns. An illustrated cover is markup, so the first cover is on screen as soon as the grid is, and that time is app boot (module and API waterfall over the throttled link), which this task does not touch. `cls` is 0.0428 before and after, so the shift is not coming from the photos. The photo boxes already had their size fixed by CSS, and the explicit width and height attributes guard against a stylesheet change. This run did not trace what does shift.
- **Noise:** this machine was not quiet. Cold `cardsShown` ranged 6764–11668 ms before and 4373–12994 ms after, so the boot times above are not comparable between the two columns. Photo wait is the metric that isolates this change: 2366–6016 ms before and 633–4117 ms after across the 7 runs (cold), which overlap. Treat the median gap as direction, and the request and byte counts, which do not vary with load, as the firm result.
