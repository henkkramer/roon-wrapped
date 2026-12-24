# Install Roon Wrapped

Run these commands in a terminal on the computer that will host the dashboard. Roon Server can run on a different computer. The dashboard keeps its own copy of listening history and artwork. It never needs a mount of the Roon database or your music folders.

## 1. Prepare the host

- Use a 64-bit Linux host with an x86-64 or ARM64 processor for the live collector. Leave it on to capture live listening intervals.
- Install Git, Docker Engine and the Docker Compose v2 plugin. The setup script uses a POSIX shell and OpenSSL. The containers include Node.js, PostgreSQL and the history reader.
- Allow the host to download images, packages and the history reader during the build. For live use, the collector needs network access to Roon Server and you need access to its extension settings.

Check that the tools work and Docker is running.

```sh
git --version
openssl version
docker info
docker compose version
```

On the GitHub repository page, choose **Code → HTTPS** and copy the clone URL. Paste it when prompted.

```sh
printf 'Repository URL: '
read -r repository
git clone "$repository" roon-wrapped
cd roon-wrapped
```

Run the rest of the commands from this directory.

### Optional preview with fictional listening history

```sh
docker compose -f compose.demo.yaml up -d --build
sh scripts/check-install.sh --demo
```

Open [the demo](http://127.0.0.1:3121/) on the host. This separate configuration serves sample data without an `.env` file or a connection to Roon Server. If the demo port is busy, prefix the start command with `DEMO_PORT=3122` and use that port in the URL. Stop the demo with the same Compose file.

```sh
docker compose -f compose.demo.yaml down
```

## 2. Configure a live installation

Find the network address of **Roon Server**. Use a hostname that resolves from the Docker network or the server’s LAN IPv4 address. A stable address helps the collector reconnect. Even if both programs run on the same host, `localhost` inside the collector points to the collector itself. Leave off the protocol, path and port.

```sh
sh scripts/setup.sh
```

Enter the Roon Server address and a time zone when prompted. Setup generates a database password and creates `.env`. It leaves an existing file untouched. Keep that file private and retain it across updates. For unattended setup, supply `ROON_HOST` and `LISTENING_TIMEZONE` as environment variables before running the script.

<details>
<summary>Manual configuration and optional settings</summary>

For a fresh installation you can create `.env` manually instead of running setup. Skip this step if you already have an `.env` file.

```sh
umask 077
cp .env.example .env
chmod 600 .env
```

Edit `.env` in a text editor. Set `ROON_HOST` and `DB_PASSWORD`. Generate a unique password of at least 24 characters with a password manager using letters, digits, underscores and hyphens. The password becomes part of a database connection URL. If OpenSSL is installed, `openssl rand -hex 32` produces a suitable value.

| Setting | How to choose a value |
| --- | --- |
| `ROON_HOST` | Roon Server’s hostname or LAN IPv4 address. |
| `ROON_PORT` | Extension connection port. Leave the default `9330` unless your server uses another port. |
| `LISTENING_TIMEZONE` | An IANA time zone such as `America/Toronto` or `Asia/Tokyo`. The default is `UTC`. This determines day boundaries and listening hours for all viewers. |
| `WEB_BIND` | Defaults to `127.0.0.1`, which limits the published port to the dashboard host. |
| `WEB_PORT` | Host port for the live dashboard. Default `3120`. |
| `DB_PASSWORD` | Required for live use. The initial value belongs to the PostgreSQL volume. Keep the same password when reusing that volume. |
| `ROON_CORE_ID` | Optional check on the history reader’s server identity. Usually leave blank. |
| `ROON_EXTENSION_ID` | Defaults to `org.roon-wrapped.dashboard`. Keep this stable once authorized. Existing installations can retain a previous ID to preserve pairing. |

</details>

## 3. Start and authorize

```sh
docker compose config --quiet
docker compose up -d --build
docker compose ps
```

The first build can take several minutes. Expect the `db` service to become healthy and both `web` and `collector` to be running.

Once the services are running, verify the installation from the project directory.

```sh
sh scripts/check-install.sh
```

The check uses Node.js inside the web container. It checks which services are running and makes read-only requests to the dashboard's internal port. It compares totals across views and opens sample evidence when available. It works with a new, empty database and prints no listening records. If the web service is still starting, wait a few seconds and try again.

### Confirm the connection to Roon

The installation check can pass before Roon authorization or the first history import. Confirm both separately.

1. In a Roon app connected to the intended server, open **Settings → Extensions**. Enable **Roon Wrapped**. This authorizes the official extension to browse, read artwork and observe zones.
2. Open [the live dashboard](http://127.0.0.1:3120/) on the dashboard host. If you changed `WEB_PORT`, substitute that port.
3. Choose **All time** and **All profiles**. Open **Listening Console → Overview**. Open **About this history** below the plays for the latest import and genre checks. Check **Source** in the table or expand a timestamp on a phone. Select a listener to check their latest plays.

The collector checks whether Roon’s Browse API exposes complete, timestamped per-profile events. When it cannot use that source, it runs the bundled third-party Loom reader in isolated dry-run mode. The collector waits for the authorized zone subscription before starting either reader. This lets it defer expensive work during playback.

The dashboard displays cached reports straight away. Keep it visible during the first import. The status shows when a sync is running, waiting for quiet or finished. **Last synced** marks the most recent successful history pass across all profiles. Select **Refresh** to request a new check. The collector combines simultaneous requests and spaces history passes at least a minute apart. Profiles can appear one at a time.

Open the status beside **Refresh** for **Sync activity**. The first row shows listening history. Other rows show album details, genres, tracklists and artwork. Progress bars count albums checked in a manual or nightly scan. A completed scan can still leave gaps if Roon could not supply everything.

- **Refresh** requests listening history, even while a scan is running. The collector saves progress and gives history the next available turn after the current lookup. It still waits for two quiet minutes after playback and allows at least a minute between history checks. Keep the tab visible until the refresh finishes.
- **Pause** holds background work for everyone, including queued scans and new album and cover lookups. The setting survives page reloads and restarts. Listening history, including the nightly history pass, stays on.
- **Continue** releases the hold. Manual scans resume when playback is quiet. Scheduled scans use the nightly window. You can queue scans from Admin during a pause.

A visible dashboard also requests a history check when a new listening session ends. It does this once after playback stops and the quiet period has passed. On later visits, the collector checks history when the cache is stale or there has been playback since the last sync. With Loom, it compares the latest page and count. When new plays appear, it verifies the boundary against the old page before appending them. If this fails it stages a fresh copy. A full reconciliation in the nightly window also picks up changes to older entries. Play IDs and saved Roon data stay intact when Wrapped recalculates estimated start times from Loom completion timestamps and measured durations.

Open **Record Room → Rediscover → Still in the shrink wrap** to check how many dated library records are available. The managed Loom reader checks the library album index at most once a day while an album view is open. It fills in dates, credits, durations and tracklists in small batches. The number of dated albums can be lower than the library total. The [feature guide](docs/ROUND-TWO.md) explains what qualifies.

### Check saved history

When a successful import returns fewer plays, Wrapped automatically keeps omitted plays in its archive. **Deleting a play in Roon can leave a copy in Wrapped and its backups.** Wrapped cannot tell whether a removal was intentional. If a matching play returns, Wrapped counts it once.

Open **Listening Console → Where did my plays go?** for the selected listener and dates. The latest import plus archived plays gives the total. You can inspect which archived plays matched current albums and which kept their original details. Wrapped stores Loom and Roon History records separately and reports on one provider at a time. Switching providers can change the totals.

For a moved album, Wrapped can show archived Loom plays under a current edition. It needs one clear match with the same album title, artist and verified track order, compatible release years and similar album lengths. If the match becomes ambiguous, Wrapped uses the original details again. The saved play stays intact.

### Correct the dashboard

Choose **Admin** next to **Listening Console**. Open it at [the default local address](http://127.0.0.1:3120/?admin=1) or add `/?admin=1` to the dashboard host.

- **Album editions → Group editions.** Select two or more copies of a record and choose the main edition for everyone. A verified tracklist helps Wrapped identify songs. Existing groups also get song matching when you upgrade.
- **Album editions → Manage groups.** Find the record by title or artist and compare plays, example titles, library status and tracklists. Choose a different main edition or use **Separate** to remove individual copies. Keep at least two copies in the group. **Dissolve group** shows all the editions separately. Preview and confirm the change.
- **Review songs → Check credits.** Open [the song queue](http://127.0.0.1:3120/?admin=1&panel=songs) for songs with no confirmed album, missing credits or a tracklist mismatch. Selecting a song searches by title. A suggested album appears first when Wrapped finds one. You can search by album title, artist or song, select the exact track or choose **Album only · Match song later**. Check the performer on compilations. Use **Enter details** for an artist and album you cannot find, or **Keep as is** if the credits are right. Find past corrections under **Already reviewed**.
- **Rows per page.** Album finder, Match albums and Match songs share a setting in your browser. Choose 10, 25, 50 or 100 rows. Changing the size returns to page one and keeps the filters and selections in your current list. Page actions apply to the rows shown.
- **Review songs → Album finder.** Open [songs awaiting album links](http://127.0.0.1:3120/?admin=1&panel=album-finder). Wrapped checks saved song titles, album names, artists and available tracklists locally. Choose **Use album** or **Search albums** to override a suggestion. **Use strong matches on page** selects only clear matches with a verified track and matching performer. It skips ties and preserves your choices. Select up to 100 songs across pages and searches. Check **Preview links**, then **Confirm links**. The batch gets one entry in **Change log**. Undoing it restores the prior album links. Album groups stay intact. Review the recordings separately in **Match songs**.
- **Multi-disc albums.** In **Check credits**, select the album and look under **Match a track**. The main edition’s verified tracklist takes priority across all discs. If the full list is unavailable, you may see partial disc listings, songs from listening history and tracks from other grouped editions. These can help identify recordings. Only a verified list can establish album order. If a bonus disc is missing, check which edition is main under **Manage groups**.
- **Review songs → Match albums.** Open [albums awaiting a match](http://127.0.0.1:3120/?admin=1&panel=album-matches). Check the suggested main edition or use **Search albums**. Choose **Group editions** for each copy you want to include. Searching for one song still selects the whole edition. You can select up to 100 editions across pages and searches. Choose **Preview groups** and check the affected plays before confirming. To move one song, use **Check credits**.
- **Managing a match.** All copies pointing to the same main edition join one group in **Album editions → Manage groups**. Past and future plays for every listener follow the group. Individual song corrections stay in place. Each main edition gets its own change log entry, so you can undo just one group.
- **Earlier album matches.** Older versions linked individual songs. When those links point to one destination, **Songs linked earlier** lets you review the whole edition for grouping. Confirming replaces those batch links. Decisions you made for the same main edition still apply. Undo the grouping to restore the earlier links. Dissolving the group instead releases the original editions. Songs you moved individually or split across destinations keep their own links.
- **Review songs → Match songs.** [Review tracks](http://127.0.0.1:3120/?admin=1&panel=matches) for saved album links and close matches from grouped editions. **Confirm** accepts the same recording when the verified tracklist agrees with its ID, title and available credits. **Match** combines song totals across recordings. **Keep separate** keeps the original song identity on the chosen album. Use **Choose track** to see all available tracks on the linked album, even without a suggestion. If the album is wrong, change it under **Check credits → Already reviewed**.
- **Add a missing song.** Select **Choose track → Album track → Add to Album**, then click **Add to Album → Preview decisions → Save decisions**. This works even if the tracklist is empty. The song becomes a choice under **Added in Wrapped** for that album. Wrapped keeps the original recording and play counts. Only a verified list can supply track order. Undo the addition in **Change log**.
- **Override a song match.** Select the recording under **Album track**, then choose **Override match → Preview decisions → Save decisions**. Automatic matches keep live and studio recordings separate. A live album tag can identify a live song even when its title omits “Live”. If the labels disagree, the picker and preview show a warning. Only an individual override accepts that exception. Page actions skip open manual picks. An override applies to this song and its current album link for all listeners. You can undo it in **Change log**.
- **Review a batch.** Pick a track where several are possible. **Match remaining on page** skips rows without a suggested or selected track and preserves existing choices. If all the songs already match their tracklists, use **Confirm remaining on page**. Choose **Preview decisions** before saving. Undoing a batch of song decisions keeps the album links.

- **Missing genres.** Open [the genre queue](http://127.0.0.1:3120/?admin=1&panel=genres), filter by reason, select an album and choose or type a genre. The preview counts only plays that lack a genre. A local fallback applies across listeners until a usable Roon tag is available.
- **Move plays.** Choose the original listener and narrow the list by date or search. Select individual plays or **Choose a range**, then pick the new listener. The household total stays the same.

### How songs count across editions

Within a group, Wrapped looks for one clear song and artist match. For example, “A1 Blue Hour”, “Blue Hour (2015 Remaster)” and “Blue Hour (Dolby Atmos)” can share one total even when the deluxe edition has bonus tracks. A subtitle that could be part of the song’s name goes to review. Live labels and available Roon live flags keep concert performances separate from studio recordings. Older albums pick up those flags as their metadata refreshes.

Each play keeps its original date, duration and listener unless you explicitly move it. Song totals can combine even when a tracklist is incomplete. An ordered album run needs verified positions. A song match alone cannot establish the order.

### Undo, redo and rescans

Open [Admin → Change log](http://127.0.0.1:3120/?admin=1&panel=history) and search by artist, album, song or listener. Filter by edit date, type or status. Choose **Undo** or **Redo** to preview the effect on today’s history. The count shown beside each entry is the count when it was saved. New plays or later edits can change the preview. If a later group edit depends on the one you want to undo, the log explains which edit to reverse first.

Wrapped saves correction rules separately from imported plays. Scans leave groups, song edits, moved plays and cover choices in place. A later correction to the same item keeps priority when you redo an older one. A direct song correction takes priority over automatic matching. Decisions in **Match songs** apply to the album link or main edition you reviewed. Undoing the album link suspends its song decisions. Redoing the same link restores them. A new link starts a fresh review. Switching the main edition can produce new suggestions. Restoring it brings the saved decisions back when the recordings are still compatible. An explicit live or studio override stays with the recording and link you approved.

The log retains existing saved changes and keeps undone entries for redo going forward. It cannot restore corrections already discarded by an older release. Keep a [full backup](#back-up-before-upgrading). Switching history providers or changing edition identifiers can prevent a saved rule from finding its original item. Wrapped leaves the imported records and Roon untouched.

### Where genres come from

With Loom, Wrapped reads album tags from Roon and uses the first tag as the primary genre. If the original album has no tags, Wrapped can use a genre on the history row and then tags from the linked edition. A manual genre in Wrapped fills the remaining gaps. It never writes to Roon. Genre lookup counts show Roon's cached album tags, so a manual choice does not increase the number of albums tagged by Roon.

| Reason in Admin | What it means |
| --- | --- |
| Awaiting lookup | The next nightly scan can check this album even with the dashboard closed. |
| No tags returned | The reader returned a loaded album without usable tags. |
| Lookup failed | The album request failed or the reader did not return usable album data in time. |
| No current album link | Check the song credits and link the album where possible. Some sources lack a usable edition ID. |
| Previous check inconclusive | Older caches recorded an empty result for both failed and untagged lookups. A fresh check can distinguish them. |

### Recover missing genres

The first nightly scan after upgrading includes older inconclusive lookups and albums that have never been checked. It uses the linked editions in your listening history across all profiles. An album with a usable genre, including a manual fallback, is skipped. Albums with no current link need attention in **Admin → Review songs** first.

The nightly window starts at **03:00** in your listening time zone by default. After history sync, Wrapped checks missing genres one album at a time. Albums visible on screen, those last shown in Listening Console within a day and recent plays get priority. Failed checks can retry the next night. If Roon loaded the album but supplied no usable tags, Wrapped waits a week to check again. After three consecutive failed album responses the reader slows to one request every six seconds until it gets a complete reply. A disconnect stops the scan. Completed results stay saved and the next night prioritizes unchecked albums.

Open **Admin → Missing genres** to see how many albums were checked, how many remain and how many returned tags. Scan totals cover eligible album editions, so they can be smaller than the full list of missing genres. You can close the page during a scan. Use **Reload album list** when it finishes.

- **Retry missing genres** queues a check for unknown genres at the next quiet moment, including recently checked albums that returned no tags. It covers the household even when the list is filtered.
- **Rescan all albums** asks for confirmation before rechecking every linked edition in the household’s listening history. Use this after a major retagging in Roon. A successful response can replace existing tags. An empty or failed check keeps the last usable tags. Wrapped keeps manual fallback choices in the change log. New Roon tags take priority.

Both buttons start a single scan that can run outside the nightly window. Viewing a chart or refreshing history never starts a genre scan. Roon stays read-only.

### Recover album tracklists

Open [Admin → Tracklists](http://127.0.0.1:3120/?admin=1&panel=tracklists) to see the last scan or watch the current one. The managed Loom reader checks albums in your corrected history, including archived plays. It also checks every edition in a new or changed group, even a main edition with no plays. Changing the main edition or adding another copy makes the group eligible for the next scan.

Each night Wrapped skips unchanged verified lists. It retries failed lookups the next night and waits a week between checks of incomplete lists. A removed edition may stay unavailable. Wrapped keeps the last verified list when a lookup fails. If a later scan finds a song you added, the picker prefers the matching Roon entry. The addition stays in your change log.

- **Retry missing tracklists** skips the waiting period for incomplete lists. It also checks failed lookups and changed groups.
- **Rescan all tracklists** asks for confirmation before rechecking every eligible edition, including verified lists. Large libraries can take a while.

Both actions can run outside the nightly window. Scans pause for playback and resume when quiet. Your groups, song decisions and play counts stay intact. All additions live in Wrapped. Roon stays read-only.

### Recover album covers

Open [Admin → Artwork](http://127.0.0.1:3120/?admin=1&panel=artwork). Each missing cover has an explanation. Roon may have retired an old image reference, a request may have timed out, or the album may have no usable link. Choose a played album, search for a cover already saved in Wrapped, then preview and confirm. A manual cover stays in place through all scans until you replace or undo it.

Wrapped checks the local cache first. It can reuse another edition’s cover when artist, album, year and a song title agree and there is only one possible image. Automatic reuse never copies a manual choice. The nightly scan checks missing covers, tries saved references and can ask Loom for an updated image reference. Confirmed missing images and broken references normally wait a week for another automatic check.

- **Retry missing covers** queues a single household check at the next quiet moment, including recent misses.
- **Rescan all covers** asks for confirmation before rechecking eligible played albums, including albums with a working cover. It skips manual choices. A failed lookup keeps the last working cover.

You can close the page while the collector works. Open **Artwork** again to check progress and choose **Reload covers** to see the results.

## 4. Open the dashboard from another device

**The dashboard and Admin have no login or password.** Anyone who can reach the web port can view all profiles, pause or resume background syncs, change or undo corrections, submit votes and edit memories. The database password does not control browser access. Keep the default loopback binding and grant access only to trusted household members over a private connection. Keep the port off the public internet.

### Another computer

If the host accepts SSH, run the following command on the viewing computer, replacing `USER` and `HOST` with your SSH account and dashboard host. Leave the terminal open and browse to [the forwarded port](http://127.0.0.1:3120/).

```sh
ssh -N -L 127.0.0.1:3120:127.0.0.1:3120 USER@HOST
```

### Phone or tablet

Configure an authenticated reverse proxy or a private VPN service with a host-side proxy to `http://127.0.0.1:3120`. Connect the phone to that private network and open the proxy’s URL. On a phone, `127.0.0.1` refers to the phone itself.

Configure a reverse proxy to preserve the incoming Host header including any port, Origin, `X-Wrapped` and `X-Wrapped-Admin`. Allow same-origin JSON POST requests to `/api/household`, `/api/sync` and `/api/admin`.

## 5. Maintain the installation

### Reduce Roon Server load

Run **one collector per Roon Server**. Separate Wrapped installations each have their own cache and can repeat the same work. To pause a duplicate, run `docker compose stop collector` in its project directory. Its dashboard will continue to show saved history. A later `docker compose up -d` can start it again. Live observations are unavailable during a pause. The next sync can import plays retained in Roon history.

The collector subscribes to zone changes so it can observe playback without polling Roon. It runs one read job at a time, waits 15 seconds between profile readers and pauses heavy work during playback and for two minutes afterwards. A household import can take several minutes. A visible dashboard can request fresh history, tracklists, catalog details and cover images. Hiding or closing the last dashboard releases these requests. If the browser drops offline the request expires after 35 seconds. Work pauses between requests, so a call already in progress may finish.

**Paused for playback** means at least one Roon zone is playing. When the last zone pauses or stops, **Playback stopped** shows the quiet period. Open the dashboard’s sync details to see the remaining time. Wrapped pushes changes to the dashboard, which counts down locally. After a disconnect, the collector retries the configured host after 5, 10, 20 and 40 seconds, then once a minute. A confirmed zone subscription resets the delay. The collector reuses its saved pairing.

The collector keeps its lightweight connection check and saves a local health timestamp about every 20 seconds. A visible dashboard keeps one event stream open. The web service renews all visible dashboard requests together every 20 seconds. These signals do not fetch music from Roon. A dashboard that stays on the same albums or covers requests one small batch. Remaining covers can be retrieved on a different selection, a deliberate refresh or the nightly pass.

If you use a reverse proxy, preserve the original Host header and allow streaming responses on `/api/events`. Disable response buffering and caching on this path and allow more than 20 seconds between writes. Upgrade the web and collector services together. Startup installs change notifications in Wrapped’s PostgreSQL database.

The [tracklist scan](#recover-album-tracklists) runs alongside genre and cover recovery. Opening an album view can also fetch a small batch of overdue album details. Set `METADATA_INTERVAL_MINUTES=0` to pause metadata lookups.

By default, the collector runs one full history check followed by missing genre, cover and tracklist scans during **03:00–04:00** in `LISTENING_TIMEZONE`, even when the dashboard is closed. When several scans have work, they take turns about every two minutes. Requests are spaced at least 1.2 seconds apart within each scan. They slow down after repeated failures. Each scan keeps a work list and its progress in Wrapped so that switching jobs or restarting can reuse completed work. A profile correction, library update or new history sync can change which albums qualify. Nightly work stops at the end of the window. A large backlog may take several nights. Set `NIGHTLY_DURATION_MINUTES=0` to disable scheduled checks. Manual scans and the live subscription remain available.

| Optional setting in `.env` | Default | Effect |
| --- | --- | --- |
| `HISTORY_INTERVAL_MINUTES` | 30 | Cache lifetime on opening, from 5 to 1440 minutes. Leaving a tab open does not start repeated history imports. |
| `METADATA_INTERVAL_MINUTES` | 15 | Minutes between catalog and artwork batches, from 5 to 1440. Use 0 to pause these and disable genre, cover and tracklist scans while history continues. |
| `METADATA_BATCH_SIZE` | 4 | Maximum tracklist and catalog lookups per batch, from 1 to 8. A visible cover batch can fetch up to twice that many images. Recovery scans have separate pacing. |
| `NIGHTLY_START` | 03:00 | Local start in 24-hour HH:MM format. |
| `NIGHTLY_DURATION_MINUTES` | 60 | Maintenance window from 5 to 1440 minutes, or 0 to disable. |

After changing these settings, run `docker compose up -d --no-deps collector` and check the schedule with `docker compose logs --tail=20 collector`. To test the effect, compare the Roon Server process over several minutes with and without album lookups. Docker CPU usage on the dashboard host does not include work done inside Roon.

### Stop or change settings

```sh
docker compose stop
docker compose up -d
```

Use `docker compose up -d` again after editing `.env` so Compose applies the changes. Keep the same Compose project name. The named volumes `database` and `pairing` hold the dashboard data and extension credentials. **Avoid `docker compose down -v`** because it removes these volumes.

### Saved comparisons

**Listening Console → Chart lab → Behind the numbers → Snapshots** saves a comparison point only when you choose **Save snapshot**. The web service creates an empty `view_snapshots` table on startup. It requires no new Roon permissions, scheduled scans or environment settings.

Each snapshot includes play IDs, times, profiles, room and music credits from the whole history, so a comparison can follow a play that moved outside the filter. All dashboard users share 12 slots and can view or remove saved copies. The service rejects a snapshot larger than 64 MiB before compression or 16 MiB compressed. The maximum compressed payload across all slots is 192 MiB, plus database overhead and backups. Demo copies disappear on restart.

The full database backup below includes snapshots. Protect it like the rest of the listening history. Removing a snapshot leaves the original plays and Admin corrections in place. See [the comparison walkthrough](docs/ROUND-THREE.md#why-did-my-total-change).

### Back up before upgrading

With all services running, save the entire Wrapped database, pairing data and your settings outside the repository. The database dump includes archived plays, Admin corrections, household submissions and pending votes. These files contain private listening records and credentials. Store a protected copy off the host.

```sh
(
  set -eu
  umask 077
  backup="$HOME/roon-wrapped-backup-$(date +%Y%m%d-%H%M%S)"
  mkdir "$backup"
  cp .env "$backup/settings.env"
  git rev-parse HEAD > "$backup/revision"
  docker compose exec -T db pg_dump -U wrapped -d wrapped -Fc > "$backup/history.dump"
  docker compose exec -T collector tar -C /state -cf - . > "$backup/pairing.tar"
  docker compose exec -T db pg_restore --list < "$backup/history.dump" > /dev/null
  tar -tf "$backup/pairing.tar" > /dev/null
  printf 'Backup saved in %s\n' "$backup"
)
```

The last checks read the archive indexes. A test restore on a separate host gives stronger confirmation.

### Upgrade

Back up first. Use the existing project directory, `.env` and Docker volumes. Upgrade the collector and web services together. Startup adds the archive and corrections tables to the existing Wrapped database automatically. Avoid `docker compose down -v`, which removes the volumes.

```sh
git pull --ff-only
docker compose config --quiet
docker compose up -d --build
docker compose ps
sh scripts/check-install.sh
```

Check the Listening Console again. If an updated configuration template adds settings, copy only the relevant entries to your existing `.env`.

The archive protects plays still saved when you upgrade. Plays already missing from both Wrapped and Roon require an earlier backup to recover.

### Recover missing plays from an older Loom backup

For a working, upgraded installation, make a **new backup first**. Use only a trusted Wrapped dump from the same Roon Server and profiles. This process only reads the old `plays` table. It leaves current imports, household entries and corrections intact. A full restore is still necessary to transfer an old archive or saved corrections to a fresh host.

Run this in Bash from the project directory. Keep the output piped directly to the recovery tool because it contains private listening data.

```bash
set -o pipefail
earlier=/path/to/older/history.dump
recover_plays() {
  docker compose exec -T db pg_restore --data-only -t plays -f - < "$earlier" |
    docker compose run --rm --no-deps -T -v "$PWD/scripts:/tools:ro" web node /tools/export-history.mjs |
    docker compose exec -T web node server/recover.mjs "$@"
}
recover_plays
```

The preview shows the selected, missing and inserted counts. Inserted must be zero. Confirm the missing count is plausible, including any plays you intentionally deleted in Roon. To retain those plays in Wrapped, run `recover_plays --apply NUMBER` in the same shell, replacing `NUMBER` with that exact positive count. A different count cancels the transaction. Run `recover_plays` again and check for zero missing. The dashboard updates when the recovery transaction commits.

The tool matches saved IDs first. For changed track IDs it pairs plays one to one by profile scope, exact end time and recorded duration. Those fields cannot distinguish two different songs that finished simultaneously with the same duration. A different end time or missing duration can prevent a match. Unknown profile scopes stop recovery.

### Restore on a fresh host

Use a fresh installation with **empty volumes**. Keep the old collector stopped during the move. Clone the repository as in step 1 and copy the protected backup to the new host. Substitute its path below. The saved revision lets you restore with the same code and database version first.

```sh
backup=/path/to/your/backup
git checkout --detach "$(cat "$backup/revision")"
cp "$backup/settings.env" .env
chmod 600 .env
docker compose config --quiet
docker compose build
docker compose up -d db
docker compose ps
```

Wait until `db` is healthy. Run the following in the same terminal. Stop if either restore command fails.

```sh
docker compose exec -T db pg_restore -U wrapped -d wrapped --exit-on-error --single-transaction --no-owner < "$backup/history.dump"
docker compose run --rm --no-deps -T --entrypoint tar collector -C /state -xf - < "$backup/pairing.tar"
docker compose up -d
docker compose ps
```

Check the selected Roon Server address, extension authorization and listening history. When you are ready to upgrade, return to the repository’s default branch with `git switch -` before following the upgrade steps.

## Troubleshooting

Start with service status and recent logs. Redact personal data, server identifiers and credentials before sharing any output.

```sh
docker compose ps
docker compose logs --tail=80 web collector db
```

| Symptom | What to check |
| --- | --- |
| Build fails | Confirm the host architecture and outbound access to package, image and release downloads. If a reader checksum fails, stop and investigate the download. |
| Dashboard will not open | Check `WEB_BIND` and `WEB_PORT`. If the port is occupied, choose a free port, run `docker compose up -d` and use the new URL. |
| Extension missing | Check the selected Roon Server, its network address and extension port. Confirm the Docker host can reach that server. Reapply changed settings with `docker compose up -d`. |
| Extension authorized but Browse has no history list | Check the separate Loom status in Listening Console. An unavailable Browse history list can be normal when Loom supplies the plays. |
| Status overdue | The dashboard has stopped receiving collector updates. You can still browse saved plays. Check `docker compose ps` and the collector logs before restarting Roon. |
| Profile missing or count seems low | Select **All time**, choose **Clear extra filters** and open **Listening Console → Where did my plays go?**. Check for pending profiles and allow the next sync to finish. |
| Same plays, more Unknown genres | Compare the same dates and profile in Listening Console. Check the last scan in **Admin → Missing genres** and [review the possible causes](#where-genres-come-from). Use **Retry missing genres** if you want to check before the next nightly window. |
| Wrong day or hour | Check `LISTENING_TIMEZONE` and apply the configuration again. |
| Database password error after an edit | Recover the original `DB_PASSWORD` from your protected backup. Editing `.env` alone does not rotate a password in an existing database. |
| Tracklist unavailable | Open Album journeys during a quiet period to let the collector fill its cache. Some editions lack reliable track order. Listening history remains available. |
