# Personal Heatmap for onX

See every place you have ever ridden, run, or hiked, drawn on top of the onX web map while you plan routes, without giving your activity history to onX.

Strava has a personal heatmap, but it lives inside Strava. Route planning often happens somewhere else, on a map with land ownership, trail systems, and offline layers. This project puts your own Strava history onto that map as an overlay. Your data is read from a file on your computer and drawn in your browser. It is never uploaded to the mapping site.

It has two parts:

- **A converter** that turns your Strava data export into one compact heatmap file.
- **A small Chrome extension** that draws that file on the onX web map (Backcountry, and other onX web maps on the same site), with a control to toggle it, change opacity, width and colour, and filter by activity type.

There is also an optional weekly sync that adds new activities using Claude and its Strava connector.

This is an unofficial personal tool. It is not affiliated with, endorsed by, or supported by onX or Strava.

## What you need

- Google Chrome (or another Chromium browser that can load unpacked extensions)
- Python 3.9 or newer
- An onX account you can sign in to on the web map
- A Strava account

## Set up

### 1. Get your Strava export

1. On strava.com, open **Settings → My Account → Download or Delete Your Account → Get Started**.
2. Under "Download Request", choose **Request Your Archive**.
3. Strava emails you a link to a zip file (it can take a few hours). Download it. You do not need to unzip it.

### 2. Get this project

```bash
git clone https://github.com/sovnode/onx-personal-heatmap.git
```

```bash
cd onx-personal-heatmap
```

### 3. Build your heatmap file

```bash
python3 -m venv tools/.venv
```

```bash
tools/.venv/bin/pip install -r tools/requirements.txt
```

```bash
tools/.venv/bin/python tools/build_heatmap.py ~/Downloads/export_XXXXXXX.zip
```

Replace the last path with your own export zip (or the unzipped folder). On Windows, use `tools\.venv\Scripts\python` instead of `tools/.venv/bin/python`.

The converter reads every GPX, FIT and TCX activity in the export, drops bad GPS points, splits tracks where the GPS jumps, simplifies them, and writes `heatmap-extension/data/heatmap.geojson`. It prints a summary, including any files it could not read. As a guide, about 1,200 activities took around a minute and produced a 12 MB file.

### 4. Install the extension

1. Open `chrome://extensions` in Chrome.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the `heatmap-extension` folder inside this project.

### 5. Use it

Open the onX web map and sign in as usual. A **Heatmap** button appears at the bottom left of the map. Click it for the controls:

- Show or hide the heatmap
- Opacity and line width
- Colour
- A checkbox for each activity type, with counts

Your settings are remembered. Trails you have used more often look brighter and more solid, because the lines are semi-transparent and stack up. If heavily used routes all look the same, lower the opacity.

## Keeping it up to date

**Simple way:** request a new Strava export now and then and run step 3 again. Then reload the onX page.

**Weekly sync with Claude (optional):** if you use the Claude desktop app with the Strava connector, a scheduled task can fetch your newest activities each week and add them to the heatmap file. See [docs/weekly-sync.md](docs/weekly-sync.md). Activities added this way are kept in a local `strava-sync/` folder and survive a later rebuild from a fresh export.

Changing the data file only needs a reload of the onX page. Changing the extension's own code needs a click on the reload arrow on its card at `chrome://extensions`.

## Privacy

- Your heatmap file stays in the `heatmap-extension/data` folder on your computer. The extension makes no network requests of its own.
- The overlay is drawn inside the onX page in your browser. Because of how browser extensions expose files to a page, the onX page could technically read the data file if it went looking for it. Nothing in normal use sends it anywhere.
- `.gitignore` excludes the data file, the `strava-sync/` folder, and common activity file types, so a fork cannot commit them by accident. Check before you push anyway.
- The heatmap shows where you start and end activities, which is usually your home. Think before sharing screenshots.

## Limits

- **Desktop web only.** It does not appear in the onX phone app or in offline maps.
- **It can break.** onX does not offer a way to add your own layers, so the extension finds the map object inside the page and adds two line layers to it. An onX site update can stop that from working until the extension is fixed.
- **Not a true density map.** Overlap makes lines brighter, but there is no colour ramp by visit count as on Strava's heatmap.
- **Tested lightly.** It was built and tested on the 2D map. The 3D view and switching basemaps have not been tested.
- **Terms of service.** You are responsible for how you use it with your own accounts. Read the terms of the services you use it with.

## How it works

- `tools/build_heatmap.py` reads `activities.csv` and the activity files straight from the export zip and writes a GeoJSON file with one line per activity (name, type, date).
- `heatmap-extension/loader.js` reads that file and passes it to `hook.js`.
- `heatmap-extension/hook.js` runs in the page. The onX map is built with Mapbox GL, bundled inside the site's code. Once the map is on the page, the script briefly watches for the map object, then removes its watcher and adds a GeoJSON source with a wide, blurred "glow" line layer and a narrow "core" line layer on top. It re-adds them if the map style is replaced.
- `tools/sync_recent.py` merges a saved response from the Strava connector into the same file, checking every track before accepting it.

## Using it with another map

The converter's output is plain GeoJSON, so it can be loaded into anything that reads GeoJSON (QGIS, geojson.io, and many planners). The extension itself is written for the onX web map. Other sites built on Mapbox GL could be supported by adding their address to `manifest.json`, but none have been tried.

## Licence

MIT. See [LICENSE](LICENSE).
