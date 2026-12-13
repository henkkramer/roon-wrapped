# Family night, Rediscover and Deep dives

For a first visit, choose **All time** and **All profiles**. Try the weekly wheel, pick a record for tonight, or put a quiz on the TV. The same controls work with an individual profile. Open a play count or an arrow to see the records behind a result. The annual vote and explicitly household-wide comparisons explain when they use other profiles.

[Install or update](../INSTALL.md) · [Return to the dashboard guide](../README.md)

## Wrapped → Family night

| Idea | How to play |
| --- | --- |
| 37 · Two truths and a lie | Find the invented statement, then check the counts behind all three. |
| 38 · Name that sleeve | Reveal one tile at a time. An early correct guess scores more. The game uses distinct covers already cached on the host. |
| 39 · Family Top 40 | Choose a calendar year, agree on who is voting and pass the screen around or use different devices. Refresh to see who is still to vote. |
| 40 · The mystery day | Guess the date from five songs, then open that day's soundtrack. |
| 46 · Higher or lower? | Compare two album play counts. As the game gets harder the gaps get smaller. |
| 47 · Record book | Find out who holds the record for the widest span of release years in an evening, most artists or genres in a day, or most active clock hours. Follow each handover to the moment the record fell. |
| 51 · Scrapbook | Pick a date and attach a memory to the day, a song or an album. Search old notes and revisit the surrounding plays. |

**Before the first vote** choose at least two people who can finish the ballot. The first submission locks the roster for that year. A profile that changes names later keeps its original seat for that ballot. Each participant ranks ten distinct songs from that year's whole household history, or every song if there are fewer than ten. The first choice earns ten points and each subsequent place earns one less. Submitted votes are final.

Everyone sees who has voted. Once the last vote is in, reveal the top 40 in reverse order. Ties use first-place votes, then the track identifier. The reveal names anyone who put the winner first. The web service stores cumulative scores and the first-choice information needed for the reveal. It never serves pending scores or a person's ordered ballot.

**Play with people you trust.** The app has no user authentication. Anyone with access can vote as a participant or edit shared notes. The ballot is a party game. A database administrator can see pending totals. A profile filter controls what is displayed and provides no privacy boundary.

## Record Room → Rediscover

![The demo household's record shop lucky dip with one sleeve revealed](rediscover-demo.png)

| Idea | How records get here |
| --- | --- |
| 52 · The one-song trap | At least 80% of your plays on the record went to one song. Flip a verified sleeve to find up to three overlooked tracks. |
| 53 · A second date | One measured, ordered run of a verified edition, at least six calendar months before the end of the selection. |
| 54 · Record shop lucky dip | Pick a decade and choose familiar records or rarities. Reveal the clues one sleeve at a time. |
| 55 · Unofficial double albums | An album immediately followed another in an estimated session. Each direction counts once per session. |
| 56 · Always there, never number one | Nine or more months with plays and no monthly top-five finish. A tie for fifth counts as a finish. |
| 57 · The missing middle | Compare releases between the earliest and latest you played by an artist. An indexed album can be a candidate even if you have never played it. |
| 58 · Time for a record | Enter how many minutes you have. Suggestions use known whole-edition runtimes and put neglected records first. |
| 59 · Seasonal regulars | Look for a record appearing in the same calendar month in at least two years. Try All time. |
| 60 · Follow the drummer | Follow a musician or producer to other indexed library albums sharing a contributor ID. Search by role or name. |
| 61 · Back to the original | Follow a song from a compilation to a likely earlier studio album and see its neighbours in the tracklist. |
| 62 · Family lending shelf | A listener has sampled one or two tracks while another has played the edition through in order at least twice. |
| 63 · Still in the shrink wrap | Draw a dated library album added at least a year ago, with no household plays recorded through the selected end date. |
| 64 · Then and now | Compare the first calendar month's favourite with the latest active month's favourite. Ties leave the result open. |
| 65 · The five-record challenge | Pick up to five records for the month. Record a standout track after a session and carry favourites into next month's selection. Each profile and the whole family have separate shelves. |
| 66 · Rebuild a lost evening | Choose an album's biggest measured evening and browse that listener's other records in order, from 6 pm to 3 am. |

**Metadata limits.** The managed Loom reader reads the album list in album views at most daily after a successful scan and fills in release dates, credits, durations, artwork and edition details over time. Earlier cached editions are revisited. A large collection can take many visits to fill with the [default schedule](../INSTALL.md#reduce-roon-server-load). A missing credit, album date or verified tracklist can leave a shelf empty. Partial or changed library scans keep the previous index. A history provider without comparable edition keys cannot support the unplayed shelf. A gap in recorded history can still hide a listen.

Compilation matches are suggestions. The reader lacks a shared recording identifier across releases. Wrapped requires matching title and artist, durations within two seconds, one earlier studio candidate, and verified editions from the same server. It excludes ambiguous matches and tracks marked live. Different recordings can still meet those conditions.

## Rhythm Atlas → Deep dives

![Weekly wheel with fictional listening hours](weekly-wheel-demo.png)

| Idea | What to look for |
| --- | --- |
| 67 · Weekly wheel | Each of the 168 spokes represents a weekday and hour. The bars measure time. The inner ring counts distinct weeks with a play at that hour. |
| 68 · First sessions | Follow the median local start of the first measured session each day. The ribbon contains the middle half of active days. Switch between weekdays and weekends. |
| 69 · Day boundary | Choose where the musical day ends and see which daily records change. This comparison alone can move early-morning starts into yesterday. |
| 70 · Genre paths | Follow adjacent songs through a ribbon chart. Compare raw transitions with how often each transition would occur given that destination's overall popularity. |
| 71 · Discovery clock | Find the hours when your plays introduce new artists. A debut is the earliest recorded play across the selected profiles' history. |
| 72 · Turning points | Compare a full week with the previous eight. Follow the artists that gained share and see how many weeks they retained at least half the gain. |
| 73 · First 90 days | Compare records on a common timeline beginning on their first recorded day. Switch between completed and pending windows. |
| 74 · Unusual days | Compare one date with the previous twelve matching weekdays by listening hour, genre and session length. |
| 75 · Time breakdown | Change active days, sessions per active day and duration per session in order. The three contributions add up to the change in measured session time. |
| 76 · Simultaneous plays | Compare the sum of profile listening times with time covered by at least one profile. Overlaps within a profile count once. |
| 77 · Session starters | Compare the share of sessions reaching 15, 30, 60, 90, 120 and 180 minutes by opening artist, album or genre. These are associations. |
| 78 · Repeat gaps | Compare the time between successive starts of the same song by the same listener. A previous play can precede the selected period. |
| 79 · Artist rotation | Move the share slider to see how many artists account for that much of a month's listening. Inspect the artists behind each month. |
| 80 · Session shape | Split longer sessions into five equal parts of measured time and compare genres, release decades and familiarity. A track can span several parts. |
| 81 · Release years | Cross listening years with release decades or individual release years. Open a cell to inspect the tracks and see how many releases lack usable dates. |

A session is an estimate based on recorded starts, durations, profile and room when known. A gap over 60 seconds or an unknown duration breaks continuity. Long sessions require three plays and 30 measured minutes. Overlaps count once within a session. Selecting an opener can include later tracks outside the filter. Simultaneous plays cannot establish who was in a room.

## Strategy for running and updating Wrapped

1. **Keep the data local.** Use the private reverse proxy described in the [installation guide](../INSTALL.md). Ballots, memories and challenges live in Wrapped's database. The demo discards them at restart. Neither installation sends them to Roon.
2. **Check the import before interpreting a gap.** Use Listening Console to compare household and profile totals. Check **Genre lookup** for albums still waiting for tags and the dated library count separately. Refresh after an import if a play list expires. Waiting for artwork or credits never removes a recorded play.
3. **Protect shared work.** Save a note before changing panels. Simultaneous edits use version checks. If another device saved first, keep a copy of your draft, reload and reconcile it. A scrapbook or monthly challenge can hold 256 KiB of JSON. Back up PostgreSQL, pairing state and settings before upgrading.
4. **Test updates away from the live collector.** Run `npm test`, `npm run build` and `npm run test:browser`. Browser tests start a disposable demo. Run `node tests/album-metadata-storage.mjs` for schema and concurrency checks in a disposable local PostgreSQL container. Rehearse restoring backups in an isolated environment.
5. **Verify after upgrade.** Run `sh scripts/check-install.sh`. With Node.js 24 available, run `node tests/round-two.mjs` for a read-only walkthrough of all three views, first for the household and then for an individual if available. Set `DASHBOARD_URL` to an HTTP or HTTPS origin to check another endpoint. If totals change, check the selected dates, profiles and import status before considering a rollback. Keep the last working images and private backup until those checks pass.
