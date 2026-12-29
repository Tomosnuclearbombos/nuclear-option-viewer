# Nuclear Option Viewer — project notes

A browser viewer for Nuclear Option replays (Tacview `.acmi` / `.zip.acmi` files recorded on Part-Time Airforce (PTA, was Tomo's Nukes) servers by
our NOBlackBox fork). The point is **clarity**: the ACMI viewer and Tacview aren't made for Nuclear Option. This viewer
shows the real map with terrain, Tomo's own 3D models, and labels and icons that stay readable. It should be better
optimised than Tacview.

Owner: Tomo (GitHub `Tomosnuclearbombos`). Started 2026-10-14 from a plan he approved.

## Owner decisions (2026-10-14)

- **Name:** Nuclear Option Viewer.
- **Hosting:** a static site on GitHub Pages. No server and no replay hosting: people download the `.zip.acmi` from the
  GitHub release (repo `Tomosnuclearbombos/pta-replays`, renamed from tomosnukes-replays 10-30, one release per mission) and drag it into the viewer,
  or watch it in Tacview. "Let's not overcook it." No pack/convert step: the viewer reads the raw file.
  Live mode (below) is the one thing served from elsewhere.
- **Models:** Tomo's model kit on the gaming PC, `~/.local/share/tacview-no-models` (built 10-04/05 for Tacview).
  It holds 108 .obj meshes, heightmaps, map textures at 5 m/px, cities, the Ignus towns and the bridges. The `NOX_`
  models and the map data were extracted from the game files. The other 54 entries came from the community NOBlackBox
  Tacview pack: someone else's work, licence unknown. Prefer models rebuilt from the game files (the kit's
  `scripts/no_tacview_mesh.py`) over that pack.
- **Models, updated 2026-10-14:** use the Tacview models first. Tomo: "the ones we made and the community made for
  tacview work well! we may as well use those or something similar". The sources:
  - the community pack github.com/KopterBuzz/NOBlackBoxTacviewAssets (157 meshes plus a Tacview database). Its repo
    has no licence file, but Tomo has KopterBuzz's permission to use it in the viewer (through the NOBlackBox fork).
    Credit him in the viewer.
  - the kit's own NOX_ models.
  - for any unit neither covers, models built from the game files the same way (tools/build_models.py).
- **Permission (2026-10-14):** the game's developers told Tomo on Discord that using the game's models and maps is
  fine, as long as they aren't used for a similar purpose (in another game). They had recently given the same OK for
  3D and art competitions. A replay viewer qualifies, so game-derived models and map data may ship with the viewer.
- **Start page credit, Tomo's exact words (2026-10-15):** "Inspired by ACMI Viewer by Aleksi Lassila. Unit models from
  the NOBlackBox Tacview assets by KopterBuzz, forked by Tomo." Not "Tomo's own models". The changelog and the
  #how-to-replay post use the same words.
  **Removed from the start page 18 Dec 2026** (Tomo: "Maybe let's just remove that para now"); do not put it back without
  Tomo's words. The Shockfront notice and watermark stay.
- **0.35 models and the Inverno picture (Tomo, 2026-12-17/18):** from the developers' own Tacview pack
  (github.com/Shockfront-Studios/Nuclear-Option-Tacview-Assets, all rights reserved, under the game's EULA), on Tomo's
  OK; only for names the older packs lack (tools/build_dev_pack_models.py, assets/models-game). Their notice (EULA 5.2,
  word for word) is on the start page and a short form is the watermark bottom right of the viewer (Tomo: "Add the
  notice to the start page yes and a watermark bottom right of the viewer too").
- **Credit:** acmi-viewer.github.io (author Aleksi Lassila) for the inspiration and idea. Tomo will contact him. That
  repo has **no licence**, so learn from its design but never copy its code. three.js and fflate are MIT and fine to
  use.
- **Performance target:** Tomo will test on the server PC, a mini PC with Intel Iris Xe graphics. If it's smooth there,
  it's smooth anywhere.
- **Repo:** public, with GitHub Pages on (Tomo's OK, 2026-10-15). Live site:
  https://tomosnuclearbombos.github.io/nuclear-option-viewer/

## Replay converter (Tomo, 2026-12-29: "yeah put it up thanks")

- `converter/` turns a recording into a `.replay` for Kelly's Replay Mod, in the browser. Linked from the start page.
  Owner: the Public builds and releases chat. `convert.js`, `units.js`, `gamedata.js` and `ground-*.js` are copies of its
  own private converter folder: change them there first, then copy.
- The orange note says the mod doesn't work on 0.35 yet. Take it off once a 0.35 version of the mod is public.

## Live mode (Tomo, 2026-10-15)

- **What:** people watch the match being played, from a link in each server's new mission Discord alert ("Watch it
  live, running with a minute delay: <link>") or the start page's keys under "Part-Time Airforce Live Servers:": PVE 1
  (S2), PVE 2 (S1, the game's own Tacview through the converter), PVP (S3), DOGFIGHT ARENA (S4) (Tomo, 12-17: "pve 1 and 2 no more"; "vanilla should be pve 2"); short links ?live=pve, pve2, pvp, arena; old ?live=pve1 and vanilla open PvE 2.
- **Servers (as of 11-02):** all four about a minute behind (--delay 45) with PvP missions shown (--no-pvp-check): Tomo
  10-31 "if it is only a minute I think it's fine", 11-02 "Remove the block" (S2's old --pvp-list block). Units, all on
  the pinned runner ~/nov-live/pin-69ee594: nov-live-s1 and nov-live-s4 on the PvP PC (/home/container/tacview,
  /home/arena/tacview), nov-live-s2 and nov-live-s3 on the PvE box (box changes go through Server Ops).
- **ATIS (Tomo 11-08, from 2.4.0 on 09 Nov, PvE+ and PvP+):** the plugin writes <tacview>/weather.json every 10 s;
  tools/live_weather.py (user units nov-weather-s1 on the PvP PC, nov-weather-s2 on the box) publishes the last 5
  minutes of it as /srv/nov-live/sN/weather.json {"v":1,"samples":[...]}; src/ui/atis.js shows the sample for the
  playback time under the mission name (on phones a plate under the keys): letter, wind with an arrow turned to the
  camera (windToDeg, 0 = +V), turbulence, sky, outlook. Hidden with no file or running false.
- **Delay:** about a minute. The publisher holds every piece until it is 45 s old (enforced on the publishing side);
  the viewer plays 15 s behind the newest piece. In the player it just says LIVE, no delay wording (Tomo).
- **Hosting:** his OVH VPS (Caddy) serves the pieces. Pieces are deleted about 10 minutes after the match ends; replays
  still go out as the GitHub release.
- **Where it runs:** this repo has the publisher (tools/live_publish.py), its runner (tools/live_runner.py) and the
  viewer side (src/live.js). The units run a copy pinned to a commit; a code change reaches them only when re-pinned.
  The pieces are served from the VPS folders /srv/nov-live/s1..s4 (ours). Design and format: docs/live-viewer.md; the shared
  drive page how-it-works/viewer-and-live-feed.md.

## Plan (approved)

**Phase 1, core viewer**
- Drag and drop a replay; parse it in a worker.
- Real terrain with Tomo's map images draped over it; water and sky. Lighting follows the mission's time of day and
  weather (Dawn / Dusk / Night / Thunderstorm in the mission name, time of day from ReferenceTime).
- 3D models in side colours; far units become icons that keep a minimum size.
- Cameras: free orbit, follow, cockpit, and a top-down map view.
- Labels with pilot names, trails, altitude curtains.
- Timeline with an activity graph, speeds from 0.1x to 128x, and a URL hash for time and selection.
- Settings (Tomo 2026-10-15), saved in the browser (localStorage `nov.settings.v1`, src/ui/settings.js):
  - map: Terrain / Tactical (the game's green map screen with its grid) / Empty (a sea level grid, like ACMI Viewer)
  - units: Focus (minimum size on screen) / Real Size
  - graphics: resolution, frame rate cap, smooth edges (on reload), detailed or simple models, scenery, effects
  - labels, trails and curtains are remembered too
  - lines (Tomo, 10-26): one LINES row (SELECTED / ALL / OFF, off in a new browser), each kind in the colour key a
    toggle, and LINE WIDTH (thin / medium / thick); the lines are quads (src/scene/fatlines.js), as WebGL lines are 1 px
- FEED (Tomo 11-04): a top bar key opening ACTIVITY and CHAT tabs (src/ui/feed.js, data from src/feed.js); filters
  SHOW (kills, crashes, ejects, captures, launches, takeoffs, landings), UNITS (WEAPONS off to start: missiles shot down
  swamp it), WHO (BDF, PALA, players only); CHAT, RANKS and SWEAR FILTER rows in Settings; a fading chat overlay bottom
  left on desktop; kill marks on the timeline; a click seeks 3 s before and picks the unit. Takeoffs and landings come
  from AGL and TAS walked together (the recorder stops AGL at 0 on the runway).
- A skippable tour (src/ui/tour.js, Tomo 10-26) runs the first time a replay opens in a browser (localStorage
  `nov.tour.v1`), and again from KEYS > TAKE THE TOUR. Keep its steps in step with the settings panel.

**Phase 2, Tacview analysis tools**
- Telemetry panel: altitude, AGL, TAS, Mach, AoA, G (computed), throttle, gear, stick inputs, radar mode, locks.
- Telemetry charts over time.
- Radar lock lines and missile-to-target lines.
- SAM and ship threat rings/domes from `EngagementRange`.
- A ruler: range, bearing, height difference, closure.
- Events log (launches, kills, deaths, takeoffs and landings; click to jump).
- Per-pilot debrief.

**Phase 3, Nuclear Option extras**
- Nuke blasts with real ring sizes. Ring 13 x cbrt(kg) only above 200 kg, else stock ~58 m. Warhead kg from
  nuclearoption.wiki.gg/wiki/Munitions — look it up, never guess.
- Gun rounds as tracers.
- Explosions, flares, destroyed markers.
- Player ranks.
- "Watch in Nuclear Option Viewer" in the Discord #replays posts. The poster runs on the server PC and is a small
  change there later.

## Recording format (NOBlackBox, Nuclear Option 0.34.x)

- **Header:**
  - `FileVersion=2.2`.
  - `ReferenceTime` = mission time of day (fictional date).
  - `RecordingTime` = real UTC start.
  - `MapId=NuclearOption.Terrain1` (Heartland) or `NuclearOption.Terrain_naval` (Ignus).
  - `Title` = mission name.
- **`T=` has 9 fields:** `lon|lat|alt|roll|pitch|yaw|U|V|heading`.
  - Gun rounds, explosions and some other objects have 5 fields: `lon|lat|alt|U|V`.
  - **Use U/V, not lat/lon.** U/V are exact game-world metres (proven: 92.5% of 1.6 M moving-vehicle samples sit on
    the game's road meshes with zero offset). Lat/lon are tiny fake values near 0,0.
  - `alt` is metres MSL.
- **Properties:** Name, CallSign, Pilot (player name, only when known), Coalition (Boscali / Primeva), Color, Type,
  TAS, Mach, AOA, AGL, Pitch/Roll/YawControlInput, Throttle, LandingGear, RadarMode, LockedTarget and
  LockedTarget1..9, Visible, Radius, EngagementRange, Debug. EngineRPM may appear in older files.
- **Detection properties** (agreed with the recorder chat 2026-10-25, NOBlackBox from c37808c666f1; ids are hex
  object ids as in LockedTarget, `;` separated, written only on change, an empty value clears):
  - `RadarDetects=<id>;<id>` on units with a radar: the aircraft and missiles its own radar detects (last full scan).
  - `PassiveTracks=<id>;<id>` on aircraft with a passive receiver: the emitters that pinged it in the last 4 s.
  - `SightDetects=<id>;<id>` on every unit with eyes (10-26, recorder c37808c666f1): what it sees by eye, minus what
    its radar found (an id is never in both).
  - `RadarLockedBy=<id>;<id>` on every aircraft (10-27, recorder 26a867efbafa, on the servers from 10-27): the radars whose
    latest warning to it in the last 4 s was red, the game's lock warning (a jet counts when a weapon of it is aimed).
  - `TrackedBy=<Coalition>;<Coalition>` on aircraft, ships and ground vehicles: the sides whose data link has it now.
  The viewer draws lock lines (Tomo 10-28: the selected unit's own locks solid white, or solid red for a radar lock,
  and what it has locked drawn white; locks on it green dashes, or red dashes for a radar lock; other units' locks dashed): green for what a unit has locked, red for a radar lock (Tomo 10-27: "the green
  line changes to a red line"): from RadarLockedBy where the file has it (held 4 s against blinking), else a lock
  whose unit's radar list has the target too; in green's gaps, over the radar line's dashes. Radar lines lemon yellow, sight lines light blue (the game's visual range cyan)
  and passive lines mid grey (#8a9096, darker 10-28 to keep apart from the white), with the same dash, also in green's gaps (Tomo, 10-26 and 10-27); no grey back along a
  yellow line, as in the game's warning lines; with a colour key in Settings in two groups (Tomo 10-29: OWN SENSORS, ENEMY SENSORS); SELECTED follows the key (Tomo 11-07): radar and
  optical lines are the enemies that can see the selected unit, passive the radars it hears; every detection line joins a
  BDF and a PALA unit (the recorder's lists also hold neutral scenery and teammates, which inform no data link); the unit panel shows DATA LINK with a RADAR
  row and a SIGHT row under it naming what sees the unit.
- **Chat and activity lines** (Tomo 11-04; recorder fd67c2b8c8aa, names trimmed in f7664f8777ea, not on the servers
  yet; "from now onward", old replays list victims only). Every machine field sits in a `[kind key=value ...]` header, values percent-encoded (`%`, space, `]`, `=`,
  `|`, `,`, `\`, control characters); the readable tail after `] ` is for Tacview only (commas escaped `\,`, no `|`, no
  newlines). The last field of an event is always its text.
  - Chat (public chat only; `!` commands and bare number votes dropped; no team chat, no server lines):
    `0,Event=Message|<sender aircraft id, if flying>|[chat side=Boscali rank=<worn tag> name=<pilot name> text=<msg>] ...`
  - Kill (one per kill the game reports, NukeStats' rule so it names who players saw; crashes too):
    `0,Event=Destroyed|<victim id>|[kill how=shotdown kind=Aircraft vname=.. vside=.. vplayer=1 killer=.. kside=..
    kid=<hex, if still recorded> kplayer=0 ff=0 weapon=..] ...`; `how` from the game's KillType (shotdown, destroyed,
    demolished, intercepted, sank, crashed, collapsed), `kind` its kill feed category (Aircraft, Vehicle, Building, Ship,
    Munition). The old `Has been destroyed.` line stays (the panel map reads it); the viewer merges the two.
  - Eject: `0,Event=Message|<aircraft id>|[eject name=.. side=.. player=1] ...`; base capture:
    `0,Event=Message|[capture base=.. side=<new> from=<old>] ...`; launches: `Parent=<launcher id>` on every missile, bomb
    and shell (Tacview's own property). Takeoffs and landings: worked out by the viewer from AGL and TAS.
- **Types seen:**
  - Air+FixedWing / Air+Rotorcraft.
  - Ground+... (Vehicle, Tank, AntiAircraft, Sensor, Static+Building).
  - Sea+Watercraft (+Warship, +AircraftCarrier).
  - Weapon+Missile / Weapon+Bomb, Projectile+Shell.
  - Misc+Projectile+Shell (gun rounds), Misc+Decoy+Flare, Misc+Explosion.
- **Gun rounds:** exactly 2 positions each (muzzle, then end point), then removal. Interpolate between them.
- **Events:** only `0,Event=Message|<id>|Has been destroyed.`
  - No launch or kill attribution in the file.
  - The server PC's bot keeps a kill ledger (killer, weapon, time, x/z). It could be exported per mission later; it is
    not public.
- **Ids:** hex. Recycled after a `-id` removal line.
- **Sizes:** a busy 2 h S2 mission is ~400 MB of text, 140-190 MB zipped. Tomo says that's fine. Still parse
  streaming in a worker and store as typed arrays, never one big string.

## Maps and terrain (game-world metres)

- **Heartland (Terrain1):**
  - 16x16 terrain tiles of 5120 m, so x and z span +-40960.
  - Heights 0..1307 m.
- **Ignus (Terrain_naval):**
  - x +-81920, z +-40960.
  - Islands `terrain_naval_island1..15`.
- **Terrain meshes:** these survive in the dedicated server build (`NuclearOptionServer_Data/sharedassets1.assets` +
  `.resS`; Heartland tiles `terrain2_tile*` x256, yaw 180, y -200). The game client install also has the full map
  textures.
- **Tomo's hi-res map images:** Heartland 8192², Ignus 8192x4096 and 16384x8192 colour. They cover the full terrain
  bounds above.
- **Side colours:** BDF / Boscali `#A76BFF` (lavender), PALA / Primeva `#FFB800` (yellow). These match the server
  panel and the 2D replay videos.

## House rules

- **Commits:** `TomosBombos <323103104+Tomosnuclearbombos@users.noreply.github.com>`, never his Gmail. End messages
  with the Co-Authored-By line.
- **Never commit:**
  - server IPs or hostnames. One exception (Tomo, 2026-10-15): the live feed's VPS address in `src/live.js`
    (`LIVE_PVE`), for the start page's live match button. It's public in the Discord alert anyway.
  - Steam IDs (except Tomo's own)
  - tokens, keys or passwords
  - the Discord webhook
- **Player-facing text:** no dashes (hyphens or em dashes as punctuation). Plain words, in Tomo's voice.
- **Version numbers are Tomo's call.** Ask before anything goes public: making the repo public, turning on Pages, or
  posting anywhere.
- **Answer his actual question first, in plain English.** Do only what he asks; no unasked extras.
