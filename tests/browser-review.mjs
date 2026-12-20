import { pushEvent, stubEvents } from "./browser-events.mjs";
import assert from "node:assert/strict";
import { createAdmin, readCorrections } from "../server/admin.mjs";
import { projectLibrary } from "../server/corrections.mjs";
import { prepare } from "../server/core.mjs";
import { submit } from "./admin-storage.mjs";

// The demo server runs in another process. Use this process's memory store
// to exercise real admin actions without editing the shared demo history.
function fixture(year) {
  const catalog = new Map([
    [
      "core/10",
      { album: "Early Takes", artist: "Moon Trio", inLibrary: false },
    ],
    [
      "core/30",
      {
        album: "Early Takes (2024 Remaster)",
        artist: "Moon Trio",
        inLibrary: true,
      },
    ],
    [
      "core/20",
      { album: "Late Sessions", artist: "Night Choir", inLibrary: true },
    ],
  ]);
  const tracklists = new Map([
    [
      "core/10",
      {
        source: "Loom",
        verified: year + "-01-01",
        expected: 2,
        tracks: [
          {
            disc: 1,
            number: 1,
            trackId: "core/101",
            title: "North Window",
            artist: "Moon Trio",
          },
          {
            disc: 1,
            number: 2,
            trackId: "core/102",
            title: "Undertow",
            artist: "Moon Trio",
          },
        ],
      },
    ],
    [
      "core/20",
      {
        source: "Loom",
        verified: year + "-01-01",
        expected: 4,
        tracks: [
          {
            disc: 1,
            number: 1,
            trackId: "core/201",
            title: "North Window [Edit]",
          },
          { disc: 1, number: 2, trackId: "core/202", title: "Slow Drift" },
          { disc: 2, number: 1, trackId: "core/203", title: "Under Tow" },
          {
            disc: 2,
            number: 2,
            trackId: "core/204",
            title: "Under Tow (Live)",
          },
        ],
      },
    ],
  ]);
  function play(
    day,
    albumId,
    trackId,
    track,
    profile = "Alex",
    genre = "Folk",
  ) {
    return {
      id: String(day),
      at: new Date(Date.UTC(Number(year), 4, day, 12)).toISOString(),
      albumId,
      trackId,
      track,
      artist: catalog.get(albumId)?.artist ?? "Unknown artist",
      album: catalog.get(albumId)?.album ?? "Unknown album",
      profile,
      profileId: "listener-" + profile,
      source: "Loom",
      seconds: 125,
      genre,
      archived: albumId === "core/10",
    };
  }
  const rows = [
    play(1, "core/10", "core/101", "North Window"),
    play(2, "core/10", "core/101", "North Window", "Sam"),
    play(3, "core/10", "core/102", "Undertow"),
    play(4, null, "core/301", "Distant Stars"),
    play(5, "core/20", "core/201", "North Window [Edit]"),
    play(6, "core/20", "core/202", "Slow Drift", "Sam", "Unknown"),
  ];
  const report = async () => {
    const state = await readCorrections(null);
    return prepare(
      projectLibrary(
        {
          catalog,
          tracklists,
          genreChecks: new Map([["core/20", 0]]),
          genreStatus: new Map([["core/20", "empty"]]),
          asOf: year + "-12-31",
          correctionVersion: state.version,
          rows,
        },
        state.changes,
      ),
    );
  };
  return {
    handle: createAdmin({ demo: true, report, invalidate() {} }),
    report,
  };
}

export async function testReview(browser, local, year) {
  assert.equal(new URL(local).hostname, "127.0.0.1");
  const demo = await fetch(local + "/api/report?tab=Wrapped&format=dashboard", {
    redirect: "error",
  });
  assert.equal((await demo.json()).mode, "demo");
  assert.equal((await readCorrections(null)).changes.length, 0);
  const { handle, report } = fixture(year);
  const original = (await report()).rows;
  const play = async (id) => (await report()).rows.find((r) => r.id === id);
  const page = await browser.newPage({
    viewport: { width: 375, height: 812 },
    hasTouch: true,
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/api/admin", async (route) => {
    const req = route.request();
    assert.equal(req.url(), local + "/api/admin");
    assert.equal(req.method(), "POST");
    assert.equal(req.headers()["x-wrapped-admin"], "1");
    const result = await submit(handle, req.postDataJSON());
    await route.fulfill({ json: result });
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog");
  const song = (hasText) =>
    page.locator(".wa-song-list button").filter({ hasText });
  const show = page.getByRole("combobox", { name: "Show songs" });
  const search = page.getByRole("searchbox", { name: "Song, artist or album" });
  const albumSearch = page.getByRole("searchbox", {
    name: "Find album, artist or song",
  });
  const albums = page.locator(".wa-destinations button");
  const artist = page.getByRole("textbox", { name: "Song artist" });
  const fits = async () => {
    assert.ok(
      await page.evaluate(() => {
        const dialog = document.querySelector("dialog[open]");
        return (
          document.documentElement.scrollWidth <= innerWidth &&
          (!dialog || dialog.scrollWidth <= dialog.clientWidth)
        );
      }),
      "Review controls overflow the phone viewport",
    );
  };
  const undo = async () => {
    await button("Change log").click();
    await button("Undo latest").click();
    await button("Confirm undo").click();
    await page.getByText("No active changes.", { exact: true }).waitFor();
    assert.deepEqual((await report()).rows, original);
  };
  const songs = local + "/?admin=1&panel=songs";
  try {
    await page.goto(songs);
    await song("Undertow").waitFor();
    assert.equal(
      await button("Review songs").locator(".wa-badge").innerText(),
      "3",
    );
    await song("North Window").tap();
    assert.equal(await albumSearch.inputValue(), "North Window");
    await albums.nth(1).waitFor();
    await albumSearch.fill("Late Sessions");
    await button("Search albums").tap();
    await page.getByText("1 album found", { exact: true }).waitFor();
    await albums.filter({ hasText: "Late Sessions" }).tap();
    await button("Change album").waitFor();

    await song("Undertow").tap();
    assert.equal(await albumSearch.inputValue(), "Undertow");
    await albums.getByText("Early Takes", { exact: true }).waitFor();
    assert.equal(await albums.count(), 2);
    assert.equal(await button("Preview correction").count(), 0);
    assert.deepEqual((await report()).rows, original);
    await albumSearch.fill("Late Sessions");
    await button("Search albums").tap();
    await albums.filter({ hasText: "Late Sessions" }).waitFor();
    await song("Undertow").tap();
    assert.equal(await albumSearch.inputValue(), "Undertow");
    await albums.getByText("Early Takes", { exact: true }).waitFor();

    await show.selectOption("archive");
    await search.fill("north");
    await button("Find songs").tap();
    await button("Clear search").waitFor();
    assert.equal(await page.locator(".wa-song-list button").count(), 1);
    await song("North Window").tap();
    await page.getByText("Why check this song?").waitFor();
    assert.equal(await albumSearch.inputValue(), "North Window");
    assert.match(
      await albums.first().innerText(),
      /Suggested album.*Same album and artist/,
    );
    await albums.first().tap();
    await page
      .getByText("No tracklist available yet.", { exact: false })
      .waitFor();
    await button("Change album").tap();
    await albums.filter({ hasText: "Late Sessions" }).tap();
    const track = page.getByRole("combobox", { name: "Match a track" });
    assert.equal(await track.inputValue(), "");
    await track.selectOption("core/201");
    assert.equal(await artist.inputValue(), "Night Choir");
    await artist.fill("Guest Soloist");
    await fits();
    await button("Preview correction").click();
    assert.match(await dialog.innerText(), /2 plays affected/);
    assert.match(
      await dialog.innerText(),
      /North Window \[Edit\] · Guest Soloist · Late Sessions/,
    );
    await fits();
    assert.deepEqual((await report()).rows, original);
    await button("Confirm correction").click();
    await page.getByText(/No songs match/).waitFor();
    assert.equal(await show.inputValue(), "archive");
    assert.equal(await search.inputValue(), "north");
    for (const id of ["1", "2"]) {
      const row = await play(id);
      assert.equal(row.track, "North Window [Edit]");
      assert.equal(row.trackId, "core/201");
      assert.equal(row.albumId, "core/20");
      assert.equal(row.artist, "Guest Soloist");
    }
    assert.equal((await play("5")).artist, "Night Choir");
    await show.selectOption("mapped");
    await song("Guest Soloist").waitFor();
    assert.match(
      await song("Guest Soloist").innerText(),
      /Originally · North Window · Moon Trio · Early Takes/,
    );
    await undo();

    await page.goto(songs);
    await show.selectOption("metadata");
    await song("Distant Stars").tap();
    await button("Enter details").tap();
    assert.ok(await button("Preview correction").isDisabled());
    await artist.fill("Day Choir");
    await page
      .getByRole("textbox", { name: "Album title" })
      .fill("First Light");
    await button("Preview correction").click();
    assert.match(
      await dialog.innerText(),
      /Distant Stars · Day Choir · First Light/,
    );
    await button("Confirm correction").click();
    await page.getByText(/No songs match/).waitFor();
    const manual = await play("4");
    assert.equal(manual.artist, "Day Choir");
    assert.equal(manual.album, "First Light");
    assert.equal(manual.track, "Distant Stars");
    await undo();

    await page.goto(songs);
    await song("Undertow").tap();
    await button("Keep as is").click();
    await button("Confirm as is").click();
    await button("View change log").waitFor();
    await song("North Window").waitFor();
    assert.equal(await song("Undertow").count(), 0);
    await show.selectOption("mapped");
    await song("Undertow").waitFor();
    const kept = await play("3");
    assert.equal(kept.reviewed, true);
    assert.equal(kept.artist, "Moon Trio");
    assert.equal(kept.album, "Early Takes");
    await undo();

    // A single album-only link must reach Match songs without an edition group.
    await page.goto(songs);
    await song("North Window").tap();
    await button("Search by album title · Early Takes").tap();
    assert.equal(await albumSearch.inputValue(), "Early Takes");
    await albums.filter({ hasText: "2024 Remaster" }).waitFor();
    await song("North Window").tap();
    await albums.filter({ hasText: "Late Sessions" }).tap();
    assert.equal(await track.inputValue(), "");
    await button("Preview correction").click();
    assert.match(await dialog.innerText(), /Match songs/);
    await button("Confirm correction").click();
    await button("Go to Match songs").click();
    assert.equal(
      await page
        .getByRole("combobox", { name: "Album", exact: true })
        .inputValue(),
      "core/20",
    );
    const cards = page.locator(".wa-suggestion");
    await cards.filter({ hasText: "North Window [Edit]" }).waitFor();
    assert.equal(await cards.count(), 1);
    assert.equal((await play("1")).trackId, "core/101");
    await fits();
    await undo();

    // A missing bonus song can be added without choosing an unrelated
    // recording from the destination album or changing the play count.
    await page.goto(songs);
    await song("Distant Stars").tap();
    await albumSearch.fill("Late Sessions");
    await button("Search albums").tap();
    await albums.filter({ hasText: "Late Sessions" }).tap();
    assert.equal(await track.inputValue(), "");
    await button("Preview correction").tap();
    await button("Confirm correction").tap();
    await button("Go to Match songs").tap();
    const bonus = cards.filter({ hasText: "Distant Stars" });
    await bonus.getByText("No suggested track").waitFor();
    await button("Choose track").tap();
    await bonus
      .getByRole("combobox", { name: "Album track" })
      .selectOption({ label: "Add to Album" });
    await button("Add to Album").tap();
    await fits();
    await button("Preview decisions").tap();
    assert.match(await dialog.innerText(), /Distant Stars/);
    await fits();
    await button("Save decisions").tap();
    await page.getByText("Song decisions saved.").waitFor();
    await page.reload();
    await page.getByRole("heading", { name: "Match songs" }).waitFor();
    assert.equal(await cards.count(), 0);
    const added = await play("4");
    assert.equal(added.albumId, "core/20");
    assert.equal(added.track, "Distant Stars");
    assert.equal((await report()).rows.length, original.length);
    await button("Change log").tap();
    await button("Undo latest").tap();
    await button("Confirm undo").tap();
    await button("Review songs").tap();
    await button("Match songs").tap();
    await bonus.getByText("No suggested track").waitFor();
    await undo();

    // A cached tracklist can verify the exact original recording even
    // when the album is no longer in the library.
    await page.goto(songs);
    await song("North Window").tap();
    await albums.getByText("Early Takes", { exact: true }).tap();
    await button("Preview correction").click();
    await button("Confirm correction").click();
    await button("Go to Match songs").click();
    await cards.getByText(/Already on this album/).waitFor();
    assert.match(await cards.innerText(), /Disc 1, track 1/);
    assert.equal(await button("Keep separate").count(), 0);
    await button("Confirm").tap();
    assert.equal(await button("Confirm").getAttribute("aria-pressed"), "true");
    await button("Clear decisions").tap();
    await button("Confirm remaining on page").tap();
    await fits();
    await button("Preview decisions").tap();
    assert.match(await dialog.innerText(), /Play counts stay the same/);
    await button("Save decisions").tap();
    await page.getByText("Song decisions saved.").waitFor();
    await page.reload();
    await page.getByText(/^No close matches to review/).waitFor();
    const reviewed = (await report()).rows;
    assert.equal(reviewed.length, original.length);
    for (const [i, row] of reviewed.entries()) {
      for (const field of [
        "albumId",
        "trackId",
        "track",
        "artist",
        "at",
        "seconds",
        "profile",
      ])
        assert.equal(row[field], original[i][field]);
    }
    await button("Change log").tap();
    await button("Undo latest").tap();
    await button("Confirm undo").tap();
    await button("Review songs").tap();
    await button("Match songs").tap();
    await cards.getByText(/Already on this album/).waitFor();
    await undo();

    // Override one proposed link, then bulk-select across a filtered view.
    // Neither picking an album nor previewing should touch the plays.
    await page.goto(songs);
    await button("Album finder").tap();
    const north = page.getByRole("group", {
      name: "North Window by Moon Trio",
    });
    const tow = page.getByRole("group", { name: "Undertow by Moon Trio" });
    const pageSize = page.getByRole("combobox", { name: "Rows per page" });
    assert.equal(await pageSize.inputValue(), "10");
    assert.deepEqual(await pageSize.locator("option").allTextContents(), [
      "10",
      "25",
      "50",
      "100",
    ]);
    await north.getByText(/Strong match/).waitFor();
    assert.match(await north.innerText(), /Disc 1, track 1/);
    assert.match(await tow.innerText(), /Strong match/);
    await page.getByText(/No close match\. Try searching/).waitFor();
    await north.getByRole("button", { name: "Search albums" }).tap();
    const override = north.getByRole("searchbox");
    assert.equal(await override.inputValue(), "Early Takes");
    await override.fill("Late Sessions");
    await north.getByRole("button", { name: "Search", exact: true }).tap();
    await albums.filter({ hasText: "Late Sessions" }).tap();
    await north.getByRole("button", { name: "Use album" }).tap();
    await page
      .getByRole("searchbox", { name: "Search flagged songs" })
      .fill("undertow");
    await button("Find songs").tap();
    await button("Clear search").waitFor();
    assert.equal(await cards.count(), 1);
    await button("Use strong matches on page").tap();
    await pageSize.selectOption("25");
    await tow.getByRole("button", { name: "Remove choice" }).waitFor();
    assert.equal(await cards.count(), 1);
    await button("Clear search").tap();
    await north.getByRole("button", { name: "Remove choice" }).waitFor();
    assert.match(await north.innerText(), /Late Sessions/);
    await page.getByText("2 songs selected · 3 plays").waitFor();
    assert.ok(await button("Use strong matches on page").isDisabled());
    await fits();
    await button("Preview links").tap();
    assert.match(await dialog.innerText(), /3 plays affected/);
    assert.match(await dialog.innerText(), /Link to Late Sessions/);
    assert.match(await dialog.innerText(), /Link to Early Takes/);
    await fits();
    assert.deepEqual((await report()).rows, original);
    await button("Confirm links").tap();
    await button("View change log").waitFor();
    for (const id of ["1", "2", "3"]) {
      const row = await play(id);
      assert.equal(row.albumId, id === "3" ? "core/10" : "core/20");
      assert.equal(row.trackId, id === "3" ? "core/102" : "core/101");
      assert.ok(!row.grouped);
    }
    assert.deepEqual(
      await play("4"),
      original.find((r) => r.id === "4"),
    );
    await button("Match songs").tap();
    await cards.filter({ hasText: "North Window [Edit]" }).waitFor();
    assert.equal(await pageSize.inputValue(), "25");
    await pageSize.selectOption("50");
    await fits();
    assert.equal(await cards.count(), 2);
    assert.match(
      await cards.filter({ hasText: "Undertow" }).innerText(),
      /Already on this album/,
    );
    await undo();

    // Match albums creates an editable group for the entire edition.
    await page.goto(songs);
    await button("Match albums").tap();
    const group = page.getByRole("group", { name: "Early Takes by Moon Trio" });
    await group.getByText("Same album and artist").waitFor();
    assert.match(await group.innerText(), /2024 Remaster/);
    await group.locator("summary").tap();
    assert.equal(await group.getByRole("checkbox").count(), 0);
    assert.equal(await pageSize.inputValue(), "50");
    await button("Group editions").tap();
    await pageSize.selectOption("100");
    await group.getByRole("button", { name: "Remove choice" }).waitFor();
    await fits();
    await button("Preview groups").tap();
    assert.match(await dialog.innerText(), /North Window/);
    assert.match(await dialog.innerText(), /Undertow/);
    await button("Cancel").tap();
    await button("Search albums").tap();
    const findAlbum = group.getByRole("searchbox", {
      name: "Album, artist or song",
    });
    assert.equal(await findAlbum.inputValue(), "Early Takes");
    await findAlbum.fill("Late Sessions");
    await button("Search").tap();
    await albums.filter({ hasText: "Late Sessions" }).tap();
    await button("Group editions").tap();
    await button("Preview groups").tap();
    assert.match(await dialog.innerText(), /3 plays affected/);
    await fits();
    assert.deepEqual((await report()).rows, original);
    await button("Confirm groups").tap();
    await page.getByText("No albums to group.").waitFor();
    await button("Manage groups").tap();
    await page.reload();
    await page.getByRole("heading", { name: "Manage groups" }).waitFor();
    assert.match(
      await page.locator(".wa-group-pick").innerText(),
      /Late Sessions.*2 editions/s,
    );
    assert.equal((await play("3")).grouped, true);
    await fits();
    await button("Review songs").tap();
    // Main has a second disc with a track nobody has played yet. The
    // two-track source edition must not replace the Main tracklist.
    await show.selectOption("all");
    await song("Undertow").tap();
    await albumSearch.fill("Late Sessions");
    await button("Search albums").tap();
    await albums.filter({ hasText: "Late Sessions" }).tap();
    const discTwo = track.locator(
      'optgroup[label="Disc 2"] option[value="core/203"]',
    );
    assert.match(await discTwo.textContent(), /Under Tow/);
    await track.selectOption("core/203");
    assert.equal(await track.inputValue(), "core/203");
    await fits();
    await button("Match songs").tap();
    await page.reload();
    await cards.filter({ hasText: "North Window [Edit]" }).waitFor();
    assert.equal(await cards.count(), 2);
    const skipped = cards.filter({ hasText: "Undertow" });
    assert.match(await skipped.innerText(), /Under Tow/);
    await skipped.getByRole("button", { name: "Keep separate" }).tap();
    await button("Match remaining on page").tap();
    await button("Preview decisions").tap();
    assert.match(await dialog.innerText(), /Keep separate/);
    await fits();
    await button("Save decisions").tap();
    await page.getByText("Song decisions saved.").waitFor();
    for (const id of ["1", "2"]) {
      assert.equal((await play(id)).trackId, "core/201");
      assert.equal((await play(id)).approvedMatch, true);
    }
    assert.equal((await play("3")).albumId, "core/20");
    assert.equal((await play("3")).trackId, "core/102");
    await button("View change log").click();
    await button("Undo latest").click();
    await button("Confirm undo").click();
    await button("Review songs").click();
    await button("Match songs").click();
    await cards.filter({ hasText: "Undertow" }).waitFor();
    assert.equal(await cards.count(), 2);

    // The source has no live marker. Even with a studio suggestion, selecting
    // the live take must require explicit approval outside the page action.
    assert.doesNotMatch(await skipped.innerText(), /Under Tow \(Live\)/);
    await skipped.getByRole("button", { name: "Choose track" }).tap();
    const picker = skipped.getByRole("combobox", { name: "Album track" });
    await picker.selectOption("core/204");
    await skipped.getByText(/Live and studio/).waitFor();
    const approve = skipped.getByRole("button", { name: "Override match" });
    await fits();
    await button("Match remaining on page").tap();
    assert.equal(await approve.getAttribute("aria-pressed"), "false");
    await button("Preview decisions").tap();
    assert.match(await dialog.innerText(), /2 plays affected/);
    assert.doesNotMatch(await dialog.innerText(), /Undertow/);
    await button("Cancel").tap();
    assert.equal(await picker.inputValue(), "core/204");
    await approve.tap();
    assert.equal(await approve.getAttribute("aria-pressed"), "true");
    assert.equal(await pageSize.inputValue(), "100");
    await pageSize.selectOption("10");
    assert.equal(await approve.getAttribute("aria-pressed"), "true");
    await button("Preview decisions").tap();
    assert.match(await dialog.innerText(), /3 plays affected/);
    assert.match(await dialog.innerText(), /Under Tow \(Live\)/);
    await fits();
    assert.equal((await play("3")).trackId, "core/102");
    await button("Save decisions").tap();
    await page.getByText("Song decisions saved.").waitFor();
    await page.reload();
    await page.getByRole("heading", { name: "Match songs" }).waitFor();
    assert.equal(await cards.count(), 0);
    const liveTake = await play("3");
    assert.equal(liveTake.trackId, "core/204");
    assert.equal(liveTake.approvedMatch, true);
    assert.equal((await play("1")).trackId, "core/201");
    await button("Change log").tap();
    await button("Undo latest").tap();
    await button("Confirm undo").tap();
    await button("Review songs").tap();
    await button("Match songs").tap();
    await skipped.waitFor();
    assert.equal(await cards.count(), 2);
    assert.equal((await play("3")).trackId, "core/102");
    await undo();

    await testTracklistRecovery(page, songs, button, fits);
    const genres = local + "/?admin=1&panel=genres";
    await testGenreRecovery(page, genres, button, fits);
    await page.goto(genres);
    await page.getByText(/This demo uses sample data/).waitFor();
    assert.equal(await button("Rescan all albums").count(), 0);
    await page
      .getByRole("combobox", { name: "Missing genre reason" })
      .selectOption("empty");
    await page
      .getByRole("searchbox", { name: "Album or artist" })
      .fill("night");
    await button("Find albums").tap();
    await page.getByRole("radio", { name: /Late Sessions/ }).check();
    const genre = page.getByLabel("Primary genre");
    await genre.fill("Unknown");
    assert.ok(await button("Preview genre").isDisabled());
    await genre.fill("Ambient");
    await fits();
    await button("Preview genre").click();
    assert.match(
      await dialog.innerText(),
      /Ambient for 1 play without a genre/,
    );
    await fits();
    await button("Confirm genre").click();
    await page.getByText(/No albums with missing genres/).waitFor();
    assert.equal((await play("6")).genre, "Ambient");
    assert.equal((await play("5")).genre, "Folk");
    await undo();
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function testTracklistRecovery(page, songs, button, fits) {
  const status = {
    enabled: true,
    nightlyStart: "03:00",
    timeZone: "Europe/Berlin",
    connected: true,
    playing: false,
    quietSeconds: 0,
    job: {
      source: "nightly",
      mode: "missing",
      state: "paused",
      done: 3,
      total: 5,
      verified: 1,
      incomplete: 1,
      failed: 1,
      finishedAt: null,
    },
  };
  const stream = await stubEvents(page, { tracklists: status });
  const scans = [];
  const recovery = async (route) => {
    const input = route.request().postDataJSON();
    if (input.action !== "trackScan") return route.fallback();
    scans.push(input);
    await route.fulfill({
      json: {
        ...status,
        job: {
          ...status.job,
          source: "manual",
          state: "queued",
          mode: input.mode,
        },
      },
    });
  };
  await page.route("**/api/admin", recovery);
  await page.goto(songs);
  await button("Tracklists").tap();
  await page.getByRole("heading", { name: "Tracklist recovery" }).waitFor();
  await page.getByText("03:00").waitFor();
  const progress = page.getByRole("progressbar", { name: "Tracklist scan" });
  assert.equal(await progress.getAttribute("value"), "3");
  await page.getByText(/1 verified · 1 incomplete · 1 failed/).waitFor();
  await fits();
  const rescan = button("Rescan all tracklists");
  await rescan.tap();
  const dialog = page.getByRole("dialog", { name: "Rescan all tracklists?" });
  await dialog.waitFor();
  await fits();
  await button("Cancel").tap();
  await dialog.waitFor({ state: "hidden" });
  assert.deepEqual(scans, []);
  await button("Retry missing tracklists").tap();
  await page.getByText(/Scan queued/).waitFor();
  assert.deepEqual(scans, [{ action: "trackScan", mode: "missing" }]);
  assert.ok(await rescan.isDisabled());
  await stream.dispose();
  await page.unroute("**/api/admin", recovery);
}

// Simulate collector progress independently of the in-memory genre editor.
async function testGenreRecovery(page, url, button, fits) {
  const status = {
    enabled: true,
    nightlyStart: "03:00",
    timeZone: "Europe/Berlin",
    connected: true,
    playing: false,
    job: {
      id: "night",
      source: "nightly",
      mode: "unknown",
      state: "paused",
      done: 3,
      total: 5,
      tagged: 1,
      empty: 1,
      failed: 1,
      finishedAt: null,
    },
  };
  const scans = [];
  let reads = 0;
  const recovery = async (route) => {
    const input = route.request().postDataJSON();
    if (input.action === "genreStatus") reads++;
    else if (input.action === "genreScan") {
      scans.push(input);
      status.job = {
        ...status.job,
        id: "manual",
        source: "manual",
        mode: input.mode,
        state: "queued",
        done: 0,
        tagged: 0,
        empty: 0,
        failed: 0,
        finishedAt: null,
      };
    } else return route.fallback();
    await route.fulfill({ json: status });
  };
  const stream = await stubEvents(page, { genres: status });
  await page.route("**/api/admin", recovery);
  await page.clock.install();
  await page.goto(url);
  await page.getByText("03:00").waitFor();
  const progress = page.getByRole("progressbar", { name: "Albums checked" });
  await progress.waitFor();
  assert.equal(await progress.getAttribute("value"), "3");
  await page.getByText(/2 remaining/).waitFor();
  await page.getByText(/1 with tags · 1 without tags · 1 failed/).waitFor();
  await page.getByRole("radio", { name: /Late Sessions/ }).check();
  const genre = page.getByLabel("Primary genre");
  await genre.fill("Pop");
  await fits();
  const retry = button("Retry missing genres"),
    rescan = button("Rescan all albums");
  await rescan.tap();
  await page
    .getByRole("dialog", { name: "Rescan all played albums?" })
    .waitFor();
  await fits();
  await button("Cancel").tap();
  assert.deepEqual(scans, []);
  await retry.tap();
  await page.getByText(/· Queued/).waitFor();
  assert.deepEqual(scans, [
    { action: "genreScan", mode: "unknown", visibleAlbums: ["core/20"] },
  ]);
  assert.ok(await retry.isDisabled());
  assert.ok(await rescan.isDisabled());

  const visible = (value) =>
    page.evaluate((value) => {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        value,
      });
      document.dispatchEvent(new Event("visibilitychange"));
    }, value);
  await visible("hidden");
  assert.equal(await page.evaluate(() => window.stream), null);
  const previous = reads;
  await page.clock.fastForward(65000);
  assert.equal(reads, previous);
  status.job.state = "paused";
  status.playing = true;
  await pushEvent(page, { genres: status });
  await visible("visible");
  await page.getByText(/Paused for playback/).waitFor();
  assert.ok(await retry.isDisabled());
  status.playing = false;
  status.quietSeconds = 95;
  await pushEvent(page, { genres: status });
  await page.getByText(/Playback stopped.*1m 35s/).waitFor();
  await page.clock.fastForward(2200);
  await page.getByText(/Playback stopped.*1m 33s/).waitFor();
  assert.equal(await page.getByText(/Paused for playback/).count(), 0);
  status.quietSeconds = 0;
  Object.assign(status.job, {
    state: "complete",
    done: 5,
    tagged: 5,
    finishedAt: Date.now(),
  });
  await pushEvent(page, { genres: status });
  await page.clock.fastForward(65000);
  assert.equal(reads, 0);
  await button("Reload album list").waitFor();
  assert.equal(await genre.inputValue(), "Pop");
  await rescan.tap();
  await button("Confirm rescan").tap();
  await page.getByText(/· Queued/).waitFor();
  assert.equal(scans.length, 2);
  assert.deepEqual(scans[1], {
    action: "genreScan",
    mode: "all",
    confirmAll: true,
    visibleAlbums: ["core/20"],
  });
  await stream.dispose();
  await page.unroute("**/api/admin", recovery);
}
