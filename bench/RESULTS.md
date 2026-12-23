# Token benchmark

The 2026-12-23 run compared OpenCode 2.6.6 with CozyCode 0.1.0 on Windows x64. Each pair used the same model, fixture, permissions and prompt. Both sides used a fresh session and the same generation settings. The order alternated.

![Provider token counts by profile](../assets/token-summary.svg)

## Results by profile

Change is (CozyCode − OpenCode) / OpenCode. Negative values mean fewer tokens. A pass requires correct files, a correct final answer and the required tool evidence. All completed runs count, including failures.

| Profile | Build | Pass | Requests | Input | Output | Total | Change |
|---|---|---:|---:|---:|---:|---:|---:|
| Clean profile | OpenCode | 4/4 | 16 | 36,549 | 1,138 | 37,687 | — |
| Clean profile | CozyCode | 4/4 | 15 | 31,040 | 1,020 | 32,060 | -14.9% |
| Large personal catalog | OpenCode | 4/4 | 15 | 144,606 | 1,031 | 145,637 | — |
| Large personal catalog | CozyCode | 4/4 | 14 | 33,506 | 992 | 34,498 | -76.3% |

Each model ran each task once per build and profile. The clean profile has no added personal skills. The stress case adds 72 unrelated, synthetic skills with 28,434 characters of descriptions. The latter is a test of catalog compression. A profile with few skills will behave differently.

## First request

These are the summed input tokens for just the first request of each run. This separates initial context size from later decisions about tools and retries.

| Profile | OpenCode | CozyCode | Change |
|---|---:|---:|---:|
| Clean profile | 8,105 | 7,377 | -9.0% |
| Large personal catalog | 37,654 | 8,650 | -77.0% |

## Matched pairs

| Model | Profile | Task | Run | OpenCode | CozyCode | Change | Pass, stock / Cozy |
|---|---|---|---:|---:|---:|---:|---|
| `deepseek-v4.1-flash-fast` | clean | lookup | 1 | 6,144 | 7,920 | +28.9% | yes / yes |
| `deepseek-v4.1-flash-fast` | clean | edit | 1 | 10,008 | 8,897 | -11.1% | yes / yes |
| `deepseek-v4.1-flash-fast` | catalog | lookup | 1 | 28,387 | 6,880 | -75.8% | yes / yes |
| `deepseek-v4.1-flash-fast` | catalog | edit | 1 | 39,987 | 10,375 | -74.1% | yes / yes |
| `minimax-m3.1-flash` | clean | lookup | 1 | 11,321 | 6,217 | -45.1% | yes / yes |
| `minimax-m3.1-flash` | clean | edit | 1 | 10,214 | 9,026 | -11.6% | yes / yes |
| `minimax-m3.1-flash` | catalog | lookup | 1 | 37,884 | 6,946 | -81.7% | yes / yes |
| `minimax-m3.1-flash` | catalog | edit | 1 | 39,379 | 10,297 | -73.9% | yes / yes |

## What happened before the final reply

| Build | Runs | Tool calls | Tool errors | Local notices¹ | Earlier model text¹ | Either¹ | ≥1 s early¹ |
|---|---:|---:|---:|---:|---:|---:|---:|
| OpenCode | 8 | 38 | 0 | 0 | 4 | 4 | 4 |
| CozyCode | 8 | 34 | 0 | 8 | 6 | 8 | 8 |

¹ Each feedback column counts runs. Local notices describe completed tool activity. Earlier model text is a separate response before the last one. A run can contain both. The last column counts runs where either type arrived at least one second before the final CLI text event. These are complete JSON event arrival times in the test harness. Tool cards, private reasoning and the time to the first streamed token are excluded.

## Interpretation

- Counts come from the API's streamed usage records. The sum includes cached input and provider-reported completion tokens. It never adds a reasoning breakdown twice. Unreported optional details are null.
- More steps can outweigh a smaller initial request. Different models can select different tools on the same task. Cache discounts and latency vary, so these figures do not predict your bill or response time.
- The benchmark limits operations to fixture reads, searches, skill loading and an edit of the specified file. It does not measure arbitrary shell use, production repositories, or Claude Code performance.
- [Task definitions](fixtures.mjs), [per-request results](results.json), [method and rerun instructions](README.md). The JSON contains no prompts, responses, configuration secrets or local paths.
