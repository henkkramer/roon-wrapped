# Roon Wrapped

Turn a Roon Server’s listening history into an interactive, self-hosted dashboard. Look back at a year of music, compare listeners, follow an album from the first song to the last and open the plays behind a result.

[Installation guide](INSTALL.md) · [Try the demo](#try-the-demo) · [Visual tour](#visual-tour) · [50 new ways to explore](docs/ROUND-THREE.md) · [How listening is counted](#how-listening-is-counted)

![Wrapped dashboard with fictional listening data, music age and five most-played tracks](docs/wrapped-demo.png)

## Try the demo

Clone the repository using **Code → HTTPS** and open the `roon-wrapped` directory. Docker Compose can start a separate preview with fictional profiles, records and listening history. You can try it without authorizing an extension or configuring a database.

```sh
docker compose -f compose.demo.yaml up -d --build
```

Open [the demo on this computer](http://127.0.0.1:3121/). Stop it with `docker compose -f compose.demo.yaml down`.

To check the running demo from a terminal, use `sh scripts/check-install.sh --demo`.

## Connect your Roon Server

Use a 64-bit Linux host with Docker Compose v2, an x86-64 or ARM64 processor, and network access to Roon Server. The setup script needs OpenSSL.

```sh
sh scripts/setup.sh
docker compose config --quiet
docker compose up -d --build
```

1. Enter your server’s network hostname or IPv4 address and the time zone for listening statistics when setup prompts you.
2. In Roon, open **Settings → Extensions** and enable **Roon Wrapped**.
3. Open [the dashboard on this computer](http://127.0.0.1:3120/). Select **All time** to see the full imported history. Check **Listening Console** for import progress.

Run `sh scripts/check-install.sh` to verify the running services and dashboard calculations without installing Node.js on the host. A new database can pass this check before the first sync.

**Share only with trusted household members.** The dashboard and Admin have no login or password. Anyone who can reach the web port can view every profile, change album groups and move plays between listeners. The default configuration limits access to the host. See the [installation guide](INSTALL.md) for private phone access, backups and upgrades.

## Explore your library

| Tab | What to try |
| --- | --- |
| Wrapped | Swipe through up to ten stories backed by your plays. Find your music age, first songs, favorite openers, milestones and comeback tracks. Play the household quiz, explore Sunday recaps or export a poster. |
| Record Room | Open a date’s soundtrack on the cover calendar. Follow an artist’s history, look up forgotten favorites and see which discoveries stuck. |
| Rhythm Atlas | Drill from year to month, week, day and hour. Compare two periods or profiles, follow an artist ranking race and see changes in genre shares. |
| Listening Console | Choose a date range, inspect individual plays and see which came from the latest import or the archive. |

The initial selection is the current year and all profiles. Change a filter and move between tabs to keep exploring that selection. **Clear extra filters** keeps the listener, year and view. **Reset dashboard** returns to the household overview. Story evidence opens in chronological order. On a phone, expand a play’s timestamp for its album, duration and source. If an import changes the history, close the expired result and select it again.

### Played an album under the wrong profile?

Open **Admin → Move plays** (`/?admin=1&panel=plays`) to select those plays and move them to another listener. Preview the changes before saving. **Change log** lets you find, undo or redo a correction without losing later work. These edits affect Wrapped only. Roon stays read-only.

![Three fictional plays selected in Admin for a move from Alex to Sam](docs/admin-demo.png)

### Have three copies of the same record?

Group the editions under **Admin → Album editions**. Wrapped combines clear song matches across copies, including vinyl track prefixes, remasters and Dolby mixes. Wrapped keeps live and studio recordings separate when matching automatically. Picked the wrong main edition? Open **Manage groups** to switch it, separate a copy or dissolve the group.

![Switching the main edition of Glass Houses to a verified eight-track edition](docs/manage-groups-demo.png)

**Review songs → Match songs** puts close calls side by side. Accept a match, keep a song separate or leave it for later. You can review several decisions together before saving.

<details>
<summary>See the song suggestions and change log</summary>

![Three possible song matches, with one accepted, one kept separate and one still open](docs/song-matches-demo.png)

![The change log explains which later group edit depends on an earlier one](docs/change-log-demo.png)

</details>

### Catch up on new plays

Open the sync status next to **Refresh** to see listening history, album details, genres, tracklists and artwork. **Refresh** puts new plays first, even during a long scan. Use **Pause** to hold background work for everyone and **Continue** to resume it. Listening history stays available.

![Sync activity showing listening history first and progress on two background scans](docs/sync-activity-demo.png)

### What if the live label is missing?

In **Match songs**, select **Choose track** even if you see **No suggested track**. Pick a track from the linked album and check its disc and number. If you recognise the recording, choose **Override match**, then **Preview decisions** and **Save decisions**. The override applies only to that song and album link. You can undo it in **Change log**.

![A listener reviews a live recording with a missing live label on its linked album](docs/manual-track-demo.png)

### What if a bonus song is missing?

In **Match songs**, select **Choose track → Add to Album**. Preview your decision and save it. The song becomes a choice for future matches, even when the album has no tracklist. Wrapped keeps the original plays and leaves the disc and track number open.

![A listener adds the fictional song Paper Planets to Glass Houses in Wrapped](docs/add-to-album-demo.png)

**Admin → Tracklists** shows [nightly progress and manual retries](INSTALL.md#recover-album-tracklists). Wrapped checks missing lists and revisits every edition when you create or change a group. Your additions survive rescans.

### Did a moved album leave a dozen songs to fix?

Open **Admin → Review songs → Match albums**. Wrapped suggests a main edition using the artist, album name and shared song titles. Choose **Group editions**, then **Preview groups** to see how the songs line up. You can save several groups together and undo each one separately.

![Three fictional albums with suggested main editions and one group ready to preview](docs/album-links-demo.png)

Each group appears in **Album editions → Manage groups**. Change the main edition or split the group whenever you like. Clear song matches count together automatically. Open **Match songs** for close calls or **Check credits** to move an individual song.

<details>
<summary>What if a song already has the right track ID?</summary>

A song can still appear in the review queue after you link it to an album. If the saved tracklist confirms the same recording, Wrapped shows its disc and track number. Choose **Confirm** to finish the review. The title and play count stay the same.

![Four fictional songs with verified disc and track numbers ready to confirm](docs/linked-songs-demo.png)

</details>

### Which songs need a second look?

Open **Admin → Review songs → Album finder**. Wrapped compares each flagged song’s saved credits with the albums and tracklists it already has. Check the reason beside each suggestion. Pick an album, search for another one or choose **Use strong matches on page**. Preview the links before confirming them. You can then review the recordings in **Match songs**.

![Three songs in Album finder with one link selected and another waiting for an edition choice](docs/album-finder-demo.png)

For a grouped album, **Check credits** lists every disc of the verified main edition, including bonus tracks you haven’t played. If Wrapped can’t get the full list, it labels the available tracks by source. Tracks from other editions can help you identify a recording but can’t prove you heard the main edition in order.

**Admin → Review songs → Check credits** shows missing credits, unmatched album editions and tracklist mismatches. Selecting a song searches by title and shows a suggested album when available. Choose **Search by album title** to look up other editions. You can select a track immediately or save **Album only** and review the track later. If the credits are already right, choose **Keep as is**.

**Admin → Missing genres** explains each gap. Wrapped checks unknown genres after the nightly 03:00 history sync, even with the dashboard closed. You can [track progress, retry missing genres or confirm a full rescan](INSTALL.md#recover-missing-genres) after editing tags in Roon. Scans pause during playback.

**Admin → Artwork** explains [why a cover is missing](INSTALL.md#recover-album-covers). Wrapped checks missing covers during the same nightly window. You can also choose a saved cover and keep it through future scans.

<details>
<summary>See how to correct a track or fill a missing genre</summary>

![Selecting North Window automatically finds two possible albums](docs/song-search-demo.png)

![Choosing the right edition and track for North Window](docs/song-review-demo.png)

![A simulated nightly genre scan with 87 of 124 albums checked](docs/genre-recovery-demo.png)

![Choosing a local fallback for an album without genre tags](docs/genre-review-demo.png)

</details>

## Visual tour

These screenshots and short clips come from the [fictional demo household](#try-the-demo). The [feature guide](docs/ROUND-TWO.md) covers the games, 15 ways to rediscover records and 15 listening analyses.

### Is your busiest hour a daily habit?

Open **Rhythm Atlas → Listening habits → Peak hours**. Switch from **Listening time** to **Days with music**, then choose an hour. Did one marathon session tip the balance?

![An hourly listening wheel with the six busiest dates at 19:00](docs/peak-hours-demo.png)

Try [all 50 new views and games](docs/ROUND-THREE.md), including a missing-track quiz, a map of songs you play out of album order and saved comparisons that explain a change in totals.

### Did we play the whole album?

In **Record Room**, search for *After the Last Train* and open **Album journey**. The family has 31 track plays. All 12 tracks show up, but how many times did the record play in order?

<details>
<summary>See where a repeat broke the sequence</summary>

Twice from start to finish. On another evening, Alex played track three twice. Open the attempt to see exactly what happened.

![Album journey for After the Last Train, with two ordered runs and a repeated track](docs/album-journey-demo.png)

</details>

### Who stayed up for one more song?

In **Rhythm Atlas → Deep dives → Night listening**, choose when your night starts. The chart compares how much of each listener’s time falls between then and 04:00. Select a month to see the plays.

![Three listeners with different shares of listening time after 22:00](docs/after-dark-demo.png)

### Can you spot the lie?

Two claims came straight from the play history. One number is off. Make your pick before opening the answer.

![Family night quiz with three claims about Wildflower, Indie and Summer Static](docs/family-night-demo.png)

<details>
<summary>Reveal the answer</summary>

**C.** The family played *Summer Static* 351 times on **173** different days. The extra day was the lie.

</details>

### How many tiles would you need?

In **Wrapped → Family night**, put *Name that sleeve* on the big screen. Every tile you uncover costs a point.

![An album cover emerges one tile at a time beside four possible titles](docs/sleeve-reveal.gif)

### Pick tonight’s record

The **Record Room → Rediscover** lucky dip hides three albums behind clues. This family played one of them 113 times in April. Turn over a sleeve to see what it was.

![Three mystery records with Signals by Night Arcade revealed in the middle](docs/rediscover-demo.png)

### A weekly ritual or one very long Saturday?

In **Rhythm Atlas → Deep dives**, select any of the 168 hours of the week. The bars show listening time. The inner ring shows how many weeks you came back at that hour.

![A trip through seven time slots on the weekly listening wheel, with hours, plays and active weeks](docs/week-in-motion.gif)

<details>
<summary>See the cover calendar, Sunday recap, listening wheels and genre paths</summary>

**What was playing that day?** Open a date on the cover calendar to see its soundtrack.

![September cover calendar with an album sleeve for each listening day](docs/cover-calendar-demo.png)

**How was your week?** Compare two Sundays and the days leading up to them.

![Sunday recap comparing seven hours of listening with four the previous week](docs/sunday-demo.png)

**When do you tune in?** Compare hours of the day by time and play count.

Both wheel centers show total listening time and plays for your selection. Choose **Plays** to put the play count first. Hover over a bar or focus a period label to see its breakdown.

In **Listening over time**, select a period to zoom in or a colored bar to focus on one weekday in that period. Use the dates above the wheels to zoom back out. Select an hour in **When you tune in** to filter Rhythm Atlas in place. Select the × beside the hour or weekday to clear that filter. **View plays** opens the matching tracks in Listening Console.

![Listening time by month and hour, with 13:00 at the top and 01:00 at the bottom](docs/wheels-demo.png)

![Rhythm Atlas filtered to 19:00, with listening by month and weekday for that hour](docs/hour-filter-demo.png)

**What comes after Indie?** Follow the ribbons between consecutive songs in the same session.

![Genre paths linking Indie, Electronic, Folk, Rock, Soul and Ambient](docs/genre-paths-demo.png)

</details>

## How listening is counted

- **Saved history.** If a successful import leaves out earlier plays, Wrapped keeps them in its archive. This can include plays someone intentionally removed from Roon. Open **Listening Console → Where did my plays go?** to see how the latest import and archived plays add up for your selection. An archived play matched to a current album still counts once. [Learn how matching works](INSTALL.md#check-saved-history).
- **Time and plays.** Every imported history entry counts once, including repeats. Only known durations contribute to listening hours. Loom records the end of each play, so Wrapped subtracts its measured duration to estimate the start. Plays count on the local start date. Clock charts split time at hour and date boundaries. A 12-minute track starting at 23:59 counts as one start, with one minute on the first day and eleven on the next. The time view shows that track on both days with the relevant duration. Weeks begin on Monday. The default time zone is UTC. Set `LISTENING_TIMEZONE` before starting the services.
- **Comparisons.** Periods outside saved history and plays with missing durations are labelled. The app can’t infer silence before the first saved play. In **Compare & explore**, All time compares two equal spans of saved history.
- **Music age.** Add 16 to the difference between the period-end year and the median release year. Each eligible play gets one vote. Even-sized samples use the lower middle. Invalid years and releases later than the play are excluded.
- **Sessions.** The default long-session threshold is three plays and 30 measured minutes, with up to 60 seconds between tracks. Estimates group by profile and room when known. They exclude transition gaps, count overlap once and break on an unknown duration. Filters apply to the opener. A session can cross a period boundary.
- **Album journeys.** In **Record Room → Explore records → Album journeys**, choose **Only albums played in order** to list multi-track editions played from first to last in one estimated session. The tracklist must match that edition. A repeat, a missing duration or a gap over 60 seconds can break the sequence. Very short plays still count for order. The detail flags those plays and unknown rooms. A matching sequence can’t prove every second was heard.
- **Lookbacks.** Forgotten favorites have at least three recorded plays and default to six calendar months away. Discoveries track a later listening day within 30 or 90 days. First plays mean the earliest recorded play available.
- **Genres.** A play can match several tags. Charts that add up to the total use one primary genre per play. A fresh installation can show many plays under Unknown until the first nightly scan. **Genre lookup** in Listening Console shows how many albums have been checked and how many have tags. You can also supply a fallback in **Admin → Missing genres**.

## Data and privacy

The collector reads Roon’s Browse, Image and Transport services through the [Roon SDK](https://github.com/RoonLabs/node-roon-api). Its request allowlist excludes playback controls, queue edits and library changes. Live observations are separate from the history play count.

When Browse lacks complete, timestamped per-profile events, the collector uses the bundled [Loom history reader](https://github.com/noas-slopware/loom/releases/tag/v1.0.0-beta.5). The build checks its download against an architecture-specific SHA-256 digest. The collector runs isolated reader processes in dry-run mode with the public extension link and automatic approval disabled. The dashboard opens from its local cache. While visible, it can request a history update, check missing metadata for the active view and fetch visible covers. **Refresh** requests a new history check. Playback takes priority. Leave the tab visible to try again after two quiet minutes. **Status overdue** means Wrapped hasn’t heard from its collector recently. The dashboard still shows saved history. The collector also allows one nightly reconciliation by default. Use one collector per Roon Server and [adjust its workload](INSTALL.md#reduce-roon-server-load) if needed.

Visible dashboards receive updates as they happen. Pausing music updates the sync indicator and starts a local countdown. Hidden tabs close their event stream. All listeners share the prepared report until the data or listening date changes.

The browser reads from the dashboard’s own web service and PostgreSQL database. A [full backup](INSTALL.md#back-up-before-upgrading) preserves the archive, Admin changes, pairing state and `.env`. Keep it private. Posters are generated locally in the browser with profile names hidden by default.

Votes, scrapbook memories, [listening snapshots](INSTALL.md#saved-comparisons) and five-record challenges are saved in Wrapped’s database. Anyone with dashboard access can contribute as any profile. Use a trusted private network. The demo keeps contributions in memory until its service restarts.

## Development

Use Node.js 24 and npm. The development server starts with sample data. Leave ports 3120 and 3121 free when running it.

```sh
npm ci --allow-remote=root
npm run dev
```

For validation, use a separate terminal.

```sh
npm test
npm run build
# Set CHROMIUM_BIN to an installed Chromium executable if needed.
npm run test:browser
```

- With Docker and a local `postgres:16-alpine` image, run `node tests/album-metadata-storage.mjs` to check tracklists, scan recovery, live updates and reconnection in a temporary database. The test uses a simulated Roon Server on loopback. On Linux, run `WRAPPED_IDLE_TEST=1 node tests/album-metadata-storage.mjs` to include a 60-second idle CPU sample and dashboard lease renewal check.
- With a running dashboard, run `node tests/local-release.mjs`. Set `DASHBOARD_URL` to change the default origin of `http://127.0.0.1:3120`. Use `DASHBOARD_URL=http://127.0.0.1:3121 node tests/local-release.mjs` for the demo.
- Run `node tests/round-two.mjs` to exercise the 37 Round Two panels. Run `node tests/round-three.mjs` to check all 50 Round Three views and open play lists for both the household and one profile. Both read-only checks accept the same `DASHBOARD_URL`.
- The HTTP interface exposes `GET /api/report`, `GET /api/art/:key` and `GET /api/insights?view=firsts&year=all`. Supported views are `age`, `firsts`, `counts`, `stories`, `records`, `trends`, `studio`, `capsules`, `family`, `crates` and `patterns`. Options use the `opt.` prefix. To inspect evidence, pass its key as `inspect` with the original scope and options. The page number `part` starts at 1. `GET /api/sync` reads collector status. `GET /api/events` streams sync and scan status and the current report revision. Compare it with the `X-Wrapped-Revision` response header on reports and insights. The live dashboard sends same-origin POST requests to `/api/sync` for visible views and refresh requests. `/api/household` accepts contributions to Wrapped. Neither endpoint can change Roon.

Roon Wrapped is an independent community project. It is not affiliated with Roon Labs.
