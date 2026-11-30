# Personal Heatmap for onX and Gaia GPS

See every place you have ever ridden, run, or hiked, drawn on top of the onX or Gaia GPS web map while you plan routes, without giving your activity history to either of them.

Strava has a personal heatmap, but it lives inside Strava. Route planning often happens somewhere else, on a map with land ownership, trail systems, and offline layers. This project puts your own Strava history onto that map as an overlay. Your data is read from a file on your computer and drawn in your browser. It is never uploaded to the mapping site.

It has three parts:

- **A converter** that turns your Strava data export into one compact heatmap file.
- **A small Chrome extension** that draws that file on the onX web map (Backcountry, and other onX web maps on the same site) and on the Gaia GPS web map. It has a control to toggle the heatmap, change opacity, width and colour, and filter by activity type. Option-click a track to list the activities that pass through that spot and open one in Strava.

- **A tile renderer for your phone** that turns the same file into an offline overlay for the OsmAnd app, coloured by how often you have used each trail.

There is also an optional weekly sync that adds new activities using Claude and its Strava connector.

This is an unofficial personal tool. It is not affiliated with, endorsed by, or supported by onX, Gaia GPS or Strava.

## What you need

- Google Chrome (or another Chromium browser that can load unpacked extensions)
- Python 3.9 or newer
- An onX or Gaia GPS account you can sign in to on the web map
- A Strava account

## Set up

### 1. Get your Strava export

1. On strava.com, open **Settings → My Account → Download or Delete Your Account → Get Started**.
2. Under "Download Request", choose **Request Your Archive**.
3. Strava emails you a link to a zip file (it can take a few hours). Download it. You do not need to unzip it.

### 2. Get this project

```bash
git clone https://github.com/sovnode/PersonalHeatmap.git
```

```bash
cd PersonalHeatmap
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

Open the onX web map (`backcountry.onxmaps.com`) or the Gaia GPS web map (`www.gaiagps.com/map`) and sign in as usual. A **Heatmap** button appears at the bottom left of the map. Click it for the controls:

- Show or hide the heatmap
- Opacity and line width
- Colour
- A checkbox for each activity type, with counts

Your settings are remembered. Trails you have used more often look brighter and more solid, because the lines are semi-transparent and stack up. If heavily used routes all look the same, lower the opacity.

### Find a ride

Hold **Option** (Alt on Windows and Linux) and click a track. A list opens next to the click with every activity that passes through that spot, newest first. Each row shows the activity name, date and type, and a small outline of the whole route with a dot where you clicked.

- Hover over a row to highlight that activity on the map.
- Click a row to open the activity on strava.com in a new tab.
- Press Esc, click elsewhere, or move the map to close the list.

The list only includes activity types that are ticked in the control. The thumbnails are drawn from your data file in the browser; nothing is fetched to make them. If the extension was reloaded while a map tab was open, reload that tab before trying this.

## On your phone with OsmAnd

The browser extension only works on a desktop. For the phone, the same heatmap can be rendered as transparent map tiles and loaded into [OsmAnd](https://osmand.net) as an overlay. It works offline and needs no account, and the file goes straight from your computer to your phone.

This version is a true density map: a trail used once is red-orange, and trails you have used many times shade through yellow to near white.

1. Build the tile file (after step 3 above):

   ```bash
   tools/.venv/bin/python tools/build_tiles.py
   ```

   It writes `mobile/personal-heatmap.sqlitedb`. As a guide, about 1,200 activities took three minutes and produced a 70 MB file covering zoom 5 to 16.

2. In OsmAnd, open **Plugins** and turn on **Online maps**. This is what enables overlay layers; the file itself works offline.
3. Send the file to your phone and open it with OsmAnd. On an iPhone, AirDrop it from a Mac and choose OsmAnd, or save it to Files and share it to OsmAnd from there.
4. In OsmAnd, open **Configure map → Overlay / Underlay → Overlay map** and choose **personal-heatmap**. Adjust the transparency there.

Menu names can differ a little between OsmAnd versions. This was tested on OsmAnd for iPhone. OsmAnd for Android reads the same file format, but that has not been tried.

Options: `--max-zoom` (default 16; one level more is sharper and roughly doubles the file size), `--width`, `--alpha`, and `--cap` (how many activities through one spot count as the hottest colour). Run the script with `--help` for the full list.

The colours and line width are fixed when the file is built, and there is no filter by activity type or list of activities on the phone.

## Keeping it up to date

**Simple way:** request a new Strava export now and then and run step 3 again. Then reload the map page.

**Weekly sync with Claude (optional):** if you use the Claude desktop app with the Strava connector, a scheduled task can fetch your newest activities each week and add them to the heatmap file. See [docs/weekly-sync.md](docs/weekly-sync.md). Activities added this way are kept in a local `strava-sync/` folder and survive a later rebuild from a fresh export.

The phone overlay is a separate file: run `tools/build_tiles.py` again and send the new file to your phone.

Changing the data file only needs a reload of the map page. Changing the extension's own code needs a click on the reload arrow on its card at `chrome://extensions`, and then a reload of any map tab that was already open.

## Privacy

- Your heatmap file stays in the `heatmap-extension/data` folder on your computer. The extension makes no network requests of its own.
- The overlay is drawn inside the map page in your browser. Because of how browser extensions expose files to a page, the onX or Gaia GPS page could technically read the data file if it went looking for it. Nothing in normal use sends it anywhere.
- Clicking a row in the activity list opens that activity's page on strava.com, as any link would. Nothing about it is sent to the map site.
- The phone overlay file is copied from your computer to your phone by you. It is not uploaded anywhere.
- `.gitignore` excludes the data file, the phone overlay file, the `strava-sync/` folder, and common activity file types, so a fork cannot commit them by accident. Check before you push anyway.
- The heatmap shows where you start and end activities, which is usually your home. Think before sharing screenshots.

## Limits

- **The extension is desktop web only.** It does not appear in the onX or Gaia GPS phone apps or in their offline maps. On a phone, use the OsmAnd overlay described above.
- **It can break.** Neither site offers a way to add your own layers like this, so the extension finds the map object inside the page and adds its own line layers to it. A site update can stop that from working until the extension is fixed.
- **The browser overlay is not a true density map.** Overlap makes lines brighter, but there is no colour ramp by visit count as on Strava's heatmap. The OsmAnd overlay does have one.
- **Tested lightly.** It was built and tested on the 2D map. The 3D view and switching basemaps have not been tested.
- **Terms of service.** You are responsible for how you use it with your own accounts. Read the terms of the services you use it with.

## How it works

- `tools/build_heatmap.py` reads `activities.csv` and the activity files straight from the export zip and writes a GeoJSON file with one line per activity (name, type, date).
- `heatmap-extension/loader.js` reads that file and passes it to `hook.js`.
- `heatmap-extension/hook.js` runs in the page. Both maps are built with Mapbox GL, bundled inside the site's code. Once the map is on the page, the script briefly watches for the map object, then removes its watcher and adds a GeoJSON source with a wide, blurred "glow" line layer and a narrow "core" line layer on top, plus a highlight layer used by the activity list. It re-adds them if the map style is replaced. For an Option-click it asks the map which heatmap lines are within a few pixels of the pointer, and only takes over the click if it finds one.
- `tools/build_tiles.py` draws each activity into 256-pixel map tiles at every zoom level, counts how many activities cross each pixel, colours the pixel by that count, and stores the tiles as PNG images in one SQLite file in the layout OsmAnd reads.
- `tools/sync_recent.py` merges a saved response from the Strava connector into the same file, checking every track before accepting it.

## Using it with another map

The converter's output is plain GeoJSON, so it can be loaded into anything that reads GeoJSON (QGIS, geojson.io, and many planners). The extension itself is written for the onX and Gaia GPS web maps. Other sites built on Mapbox GL could be supported by adding their address to `manifest.json`, but none have been tried.

## Licence

MIT. See [LICENSE](LICENSE).
