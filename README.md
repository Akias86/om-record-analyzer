# OM Record Analyzer

A web tool for analyzing **Opus Magnum** (a Zachtronics puzzle game) records. It fetches leaderboard data from the community API and renders interactive Pareto frontier charts, with local browser-based solution verification powered by WebAssembly.

[中文说明](./README.zh.md)

## Features

- **Pareto Frontier Visualization** — interactive 2D scatter plots comparing any two metrics (cost, cycles, area, instructions, height, width, bounding hex, rate, and their `@∞` variants) for a selected puzzle. Supports log/linear scales, drag-to-zoom, overlap/trackless/looping filters, and multi-manifold frontier computation. Settings are grouped in a collapsible left panel, opening as an overlay when chart space is limited.
- **Records Sorting** — independent O → T → L flag priority ahead of the numeric metric chain. T and L default off and cycle through true-first, false-first, then off; settings persist across reloads.
- **Local Solution Verification** — upload `.solution` files (exported Opus Magnum saves) and verify them entirely in the browser via a compiled WebAssembly engine. Scores are computed locally — no server-side simulation.
- **Frontier Detection** — your verified solutions are overlaid on the leaderboard chart and classified as "on frontier" (green) or "off frontier" (red). After upload, the sidebar lists exactly which of your solutions reached the Pareto frontier, across which manifolds.
- **Batch Verification Page** — a dedicated `#/validator` route for dropping a folder of `.solution` files and verifying them all at once with a pass/fail/skip table.
- **Solution Playback** — The embedded [Opus Magnum Web Player](https://om-player.pages.dev/) loads on first use and stays available between records. Play, pause, step by cycle, change speed, download solutions or open the independent omclone **Preview**. When the solution or WebGL 2 is unavailable, the viewer falls back to the recorded GIF or video if available.
- **API Proxy** — a Cloudflare Worker proxies requests to the leaderboard API (`zlbb.faendir.com`), avoiding CORS and keeping the API base configurable.

### Score compatibility

The current leaderboard schema uses `{ level, value }` for `areaINF`, `heightINF`, `widthINF`, and `boundingHexINF`. Growth rates are displayed with prime marks. Pareto axes keep the existing `value × 100000^level` numeric projection for all four `@∞` fields, with decimal ticks and sub-unit log domains. `looping` is independent of `rate`: steady-state solutions can have @∞ scores without being Looping.

Old saved scores retain finite measurements, but their new Looping status and previously unmeasured growth rates are unknown. Re-upload those `.solution` files to recalculate them; identical files from the old score version are not skipped as duplicates. Score version 3 also fixes post-win collisions incorrectly leaving L unknown when progress callbacks drain the verifier error. Confirmed post-win collisions mean `looping: false`; a genuine cycle-limit stop can still leave L unknown. Unknown L values are never reused by upload deduplication.

The bundled verifier is built from the [Akias86/omsim fork](https://github.com/Akias86/omsim), using the checkout with incremental simulation and collision controls (currently the `extension` branch). Those interfaces are already provided by the fork; no additional patch is needed in this project.

To update it, activate Emscripten and run `make libverify.wasm` inside your local fork checkout. This uses the current working tree, including uncommitted changes; no commit or push is required. The fork’s Makefile owns the compiler flags and exports, with PGO enabled by default (`PGO=0` disables it). Only after a successful build, manually copy `build/libverify.wasm` to this project’s `src/lib/verify/libverify.wasm`, then run `pnpm test`.

## Tech Stack

| Layer | Technology |
| --- | --- |
| Frontend | React 19 + TypeScript 6, Vite 8, Recharts 3 |
| Backend / Hosting | Cloudflare Workers (Wrangler 4), SPA assets |
| Verification engine | WebAssembly (Emscripten-compiled `libverify.wasm`) |
| Parallelism | Web Worker pool (shared compiled WASM module, transferable buffers) |
| Lint | Oxlint (Oxc) |
| Package manager | pnpm |

## Architecture

```
Browser SPA ── /api/om/* ──▶ Cloudflare Worker ──▶ zlbb.faendir.com (leaderboard API)
   │
   ├─ /puzzles/*.puzzle  (static assets, used for verification)
   └─ libverify.wasm     (loaded into Web Workers, simulates & scores solutions)
```

- **Routing** — lightweight hash-based: `#/puzzle/:id` opens a puzzle; `#/validator` opens the batch verifier. Playing from either the records table or chart updates the URL to `#/puzzle/:id?record=:recordId`. Sharing or reloading it automatically opens the player and plays from the beginning, independent of the current view or filters. Closing clears the playback parameter; browser back/forward also synchronizes playback. Legacy records without IDs use a `solution` or `gif` parameter instead.
- **Verification pipeline** — `verifyBatch` orchestrates: prefetch all unique puzzle bytes (in-memory cached) → dispatch solution bytes to a Web Worker pool (2–4 workers, sharing one compiled WASM module) → collect results with progress callbacks. Workers receive solution buffers as transferables (zero-copy). Main-thread fallback if workers are unavailable.
- **Frontier computation** — `computeUserFrontierByManifold` merges leaderboard scores with user scores, computes the non-dominated set per manifold, and marks user solutions that reach the frontier **without being equal to any leaderboard record** (i.e. truly new frontier points, not ties).
- **Caching** — API responses are cached in `localStorage` (1-day TTL). User solutions and frontier summaries are also persisted, so the frontier list survives page reloads.

## Prerequisites

- Node.js (ES2023+ runtime)
- pnpm

## Getting Started

```bash
pnpm install
pnpm dev
```

Open the local dev server (Vite prints the URL). The dev server also runs the Cloudflare Worker locally via `@cloudflare/vite-plugin`, so `/api/om/*` proxying works out of the box.

## OLLB

Open `/llm/` directly for the Opus Magnum LLM Leaderboard. The community board and validator keep their existing routes. OLLB reads the initial theme preference and saves its own settings separately.

- Choose a folder or drop multiple `.solution` files in the sidebar to verify them locally with the community board's `libverify.wasm`. Compare and replay them in Records and Pareto Chart. Each board stores its own local solutions, so clearing OLLB leaves the community board's files intact.
- Local verification stops at first victory (`@V`). For saves without a recorded score, it checks for repeating states with no products in the first 1,000 cycles. Other saves can still run up to 150,000 cycles. Reimporting a file that reached this limit skips the simulation until the file changes, you clear the local solutions or you reload the page.
- OLLB excludes solutions with initial overlap and compares G, C, A, I and T against other local solutions and the current puzzle frontier. Green markers are estimates. Importing files does not submit them. The server verifies official submissions independently.
- Choose **Submit frontier…** in the sidebar to check the latest OLLB standings. Enter one author for the batch and an optional comment for each solution. The final **Submit** button sends only the selected files and their comments. Accepted originals, including embedded names, and comments become public. Anyone can view author names on the weekly leaderboard, so choose a name you can share.
- The analyzer sends batches of up to 200 files and 4 MiB each. Check each result. Published and matching scores link to the corresponding replay. If a batch is unconfirmed, further batches stop. Check **Recent uploads** before retrying.
- Use the sidebar to switch between **Overview**, **Recent uploads** and **Weekly challenge**. On narrow screens, open **Menu**. You can also browse by collection and chapter or search for a puzzle by name or ID.
- **Overview** (`/llm/#/`) requests `GET /champions` once. Normal and polymer puzzles show GC, GA, CG, CA, AG, AC and Sum in G/C/A order. Production shows GC, CG, IG, IC and Sum in G/C/I order.
- **Recent uploads** (`/llm/#/recent`) lists published records and comments across all puzzles, newest first, including records that have left the frontier. Scroll to the bottom to load the next 50 records. Publication times use your local time zone and the 24-hour format `yyyy/mm/dd hh:mm:ss`. Records in the same batch appear in descending ID order. Use Refresh to return to the newest records.
- **Weekly challenge** (`/llm/#/weekly`) shows this week's standings or last week's final rankings. Times are local. Read the metrics from left to right, lowest first. A leading `T` requires a trackless solution. **Draw details** shows the drand round and randomness. **Show authors** is off by default and displays unverified credits when enabled.
- Submit as usual to enter. Each qualifying solution for the selected puzzle that earns `SUCCESS` during the week ranks separately and stays ranked even if it leaves the frontier. The week starts Monday at 00:00 Beijing time (UTC+8). Publication time determines eligibility, so leave time for verification.
- Select a puzzle name for Records and Pareto Chart, for example `/llm/#/puzzle/P007`. The views share one current frontier, including solutions without category wins. Records uses the same draggable column order and T priority as the community board, with first-victory scores only. The chart boundary is the projection on the selected axes.
- Click a score to play it and copy the replay URL to share it, for example `/llm/#/puzzle/P007?record=123`. Close the replay to return to the list. If a record leaves the frontier, the link retrieves the original by checking the exact puzzle and record ID against history.

The analyzer proxies leaderboard reads and `POST /api/ollb/submissions` to `OLLB_API`. Before deploying this app, publish the [OLLB API](https://github.com/Akias86/om-llm-leaderboard) with puzzle groups, `/records/history` (optional `puzzle_id`), `/champions` and `/challenges/weekly`. The weekly proxy (`GET /api/ollb/challenges/weekly`) accepts only the optional parameters `week=current|previous` and `showAuthor=true|false`, each at most once.

Run `npm run dev` in the analyzer and open `/llm/` at the URL printed by Vite. **Development uses the live leaderboard by default, including for submissions.** With `HTTPS_PROXY` or `HTTP_PROXY` set, Vite forwards HTTPS requests to OLLB through Node so they can use the proxy. To test a local backend, start OLLB with `npm run dev` in its own checkout, set `OLLB_API=http://127.0.0.1:8787` in the analyzer’s `.dev.vars`, and restart Vite.

## Player Configuration

The embedded `om-web-player` uses the root path (`/`) of `https://om-player.pages.dev` by default. Configure the **Worker runtime binding** `PLAYER_ORIGIN` in `wrangler.jsonc`.

```jsonc
"vars": {
  "LEADERBOARD_API": "https://zlbb.faendir.com",
  "OLLB_API": "https://ollb.akias.workers.dev",
  "PLAYER_ORIGIN": "https://om-player.pages.dev"
}
```

Real-time playback always uses collision detection for both leaderboard and local solutions. The player automatically chooses continuous playback (using a certified safe-loop cache when available) or `0..@V` victory replay based on background analysis. Solutions confirmed to stop/collide after completion, or completed solutions with no ongoing material activity, replay through victory and hold the final pose for one playback cycle before restarting (0.2 seconds at the default 5 cycles/second). Pause or zero speed freezes the hold; stepping can advance or rewind it. Failed or budget-limited analysis does not imply victory replay; a post-victory collision discovered during playback can still select it. Pre-victory collisions stop playback; unfinished solutions do not replay early. The host no longer sends `collisionDetection` or `replayAtVictory`, nor relies on their removed read-only state. Use the matching current player build for this automatic policy; older deployed builds remain connectable but retain their own playback behavior. The independent solution verifier is unchanged.

The playback area follows the native GIF's 826:647 aspect ratio (up to 826×647 CSS pixels), and the dialog fits the available viewport without padding around the image. The player draws into a fixed 826×647 canvas; browser zoom is left to the browser, without DPR compensation.

For local development, copy `.dev.vars.example` to `.dev.vars`. If your local player runs on port 4174, set `PLAYER_ORIGIN=http://127.0.0.1:4174` and restart `pnpm dev`. In production, update the Worker binding and refresh the page. **No frontend rebuild is required**. Remote solution downloads require CORS.

The first playback fetches `/api/config`. This uncached endpoint exposes only the public player origin. Closing the dialog pauses the player and keeps it available for the page session. The player sets a 30-day HTTP cache lifetime for its versioned runtime assets.

### Local solution playback

Click an uploaded solution's table row, chart point, or name in the chart's local-solution list to play it. Overlapping chart points include both leaderboard and local solutions in the selection dialog. Local playback uses the same controls, Download (original filename), and Preview buttons; no GitHub author lookup is made. If the simulator is unavailable, local solutions have no recorded GIF/video fallback, so the dialog shows the error while keeping Download and Preview available.

The app saves each verified score and its original file together in **this browser's IndexedDB**. Existing scores migrate on first use and keep their replay links. Re-upload old score-only records to restore their files. If a save fails, the solution stays available in the current tab and the app shows a warning. Clear removes both scores and files.

Local playback uses `#/puzzle/:id?user=:localRecordId` and restores after reload in the same browser. The URL contains no file bytes or storage keys and does **not** share the solution with another browser/device. Opening it without the matching local data asks for a re-upload. Files are not uploaded to the leaderboard or Worker; playback transfers them to the configured simulator iframe, and Preview sends them to the selected preview window.

## Scripts

| Command | Description |
| --- | --- |
| `pnpm dev` | Start Vite dev server with HMR + local Worker |
| `pnpm build` | Type-check (`tsc -b`) then production build |
| `pnpm preview` | Build then preview the production build locally |
| `pnpm deploy` | Build then deploy to Cloudflare Workers (`wrangler deploy`) |
| `pnpm lint` | Run Oxlint |
| `pnpm test` | Run player/configuration, score, chart and WASM regression tests (Node.js test runner) |
| `pnpm cf-typegen` | Regenerate Cloudflare Worker type definitions |

## Deployment

Deployment targets Cloudflare Workers. The `LEADERBOARD_API` environment variable (default `https://zlbb.faendir.com`) configures the upstream leaderboard API and can be set in `wrangler.jsonc` or via Wrangler secrets.

```bash
pnpm deploy
```

## Project Structure

```
om-record-analyzer/
├── worker/index.ts          Cloudflare Worker: /api/om/* → leaderboard API proxy
├── public/puzzles/          264 .puzzle files (static assets for verification)
├── src/
│   ├── App.tsx              Hash-based router
│   ├── api/om.ts            API client + localStorage cache layer
│   ├── components/
│   │   ├── Sidebar.tsx      Puzzle tree, upload UI, frontier results list
│   │   └── ParetoChart.tsx  Main chart: scatter, Pareto overlay, zoom, user points
│   ├── state/userSolutions.tsx   Context: user uploads + frontier summary
│   ├── lib/
│   │   ├── manifold.ts      Manifold definitions + Pareto frontier algorithms
│   │   ├── userFrontier.ts  Shared frontier computation + batch summarization
│   │   └── verify/
│   │       ├── verifier.ts    WASM loader (compile once, instantiate per worker)
│   │       ├── verifyWorker.ts  Worker entry: runs verification in a worker
│   │       ├── workerPool.ts  Worker pool with main-thread fallback
│   │       ├── batch.ts      Batch orchestrator (prefetch + parallel dispatch)
│   │       ├── run.ts        Pure verification core (shared by worker & main)
│   │       ├── puzzle.ts     Cached puzzle byte fetch + parallel prefetch
│   │       ├── metrics.ts    Score metric computation from WASM
│   │       ├── solution-parse.ts  Parse .solution headers (puzzle ID, name)
│   │       ├── format.ts     Format VerifiedScore → readable string
│   │       ├── compare.ts    Diff verified score vs leaderboard record
│   │       └── libverify.wasm  Pre-compiled Emscripten verifier binary
│   └── test/TestPage.tsx    Batch verifier page (#/validator)
├── wrangler.jsonc           Cloudflare Worker config
└── vite.config.ts
```

## Notes

- Solution verification runs entirely client-side. The WASM binary (~180 KB) is compiled once on the main thread and the compiled `WebAssembly.Module` is shared with each worker, which only performs a cheap instantiation/link step.
- The upload summary uses the Worker’s leaderboard cache. Opening a puzzle fetches fresh leaderboard data and updates its frontier in the sidebar.
- `tests/` covers the embedded player client/protocol, Worker runtime configuration, scores, chart controls/axes and the bundled WASM verifier with Node.js's built-in test runner. `src/test/` holds the runtime batch-verifier page, not automated tests.

## Thanks

- [**omsim**](https://github.com/ianh/omsim) — the original C simulation and scoring engine.
- [**zachtronics-leaderboard-bot**](https://github.com/zachtronics-leaderboards/zachtronics-leaderboard-bot) — the Pareto frontier computation rules (manifold definitions, metric partial ordering, dominance detection) were derived from analyzing this project.

