# Gasolina PR

A map of gas prices across Puerto Rico for iPhone, Windows and Mac. One app (in `web/`) runs
everywhere: in any browser, installed to the iPhone home screen, as a desktop app
(`desktop/`, Electron), and as a native iPhone app (`ios/`, Capacitor).

## What it does
- **Map** of every gas station in Puerto Rico (OpenStreetMap) with a price tag on each one,
  colored green (cheaper) to orange (dearer). Switch Regular / Premium / Diesel at the top.
- **Station card**: estimated pump price for all three fuels, hours, phone, and how the price was worked out.
- **Save (pin)** stations you like; they show with a gold ring on the map and in the **Saved** tab.
- **Directions**: draws the driving route and time on the map, then opens turn-by-turn GPS in
  **Apple Maps, Google Maps or Waze** (pick a default in Settings).
- **Cheapest nearby** button: the lowest prices within a few km of you.
- **"Saw a different price?"**: type the price on the sign; it replaces the estimate on your device for 7 days.
- **Prices** tab: estimated pump price per brand and every DACO wholesaler's price.
- **Trends** tab: island averages, change since the last price move, price history chart,
  wholesaler comparison chart and spread. Every chart has a "Show as table" view.
- Light and dark mode, $/liter or $/gallon, km or miles. Prices refresh every 30 minutes while open.

## Where the prices come from (read this)
Puerto Rico has no public feed of each station's pump price. The app uses DACO's daily
**wholesale** prices (the same reports the original dashboard reads) and matches each station's
brand to its wholesaler (Puma, Shell, Texaco, Mobil, Total, Gulf, Sunoco, Phillips 66 …).
**Estimated pump price = wholesale price + station margin.** The margin is a setting, default
$0.04 per liter, based on DACO's Dec 2026 pump ranges (pumps sold regular 3-8 cents above wholesale). Stations whose brand DACO doesn't list show the island
average with a "~" in front. Prices users type in override the estimate on their own device.

## Run / install

### Try it in a browser
Serve the `web` folder (for example `python -m http.server` inside `web/`) and open
http://localhost:8000. Location needs `https://` or `localhost`.

### iPhone, quickest: home-screen app (no App Store)
Once the site is on GitHub Pages (see below), open it in Safari → Share → **Add to Home Screen**.
It opens full screen like a normal app.

### Windows
`Gasolina-PR-win.zip`: unzip anywhere and run **Gasolina PR.exe**. Windows may warn that the
app is from an unknown publisher (it isn't code-signed): click *More info → Run anyway*.
To build it yourself: `cd desktop && npm install && npm run dist:win`.

### Mac
On a Mac: `cd desktop && npm install && npm run dist:mac` makes a .dmg. Or use the
"Build desktop apps" GitHub workflow (`github-pages/desktop.yml`) to build Windows and Mac
versions on GitHub's machines. Without an Apple Developer ID the Mac app isn't signed:
right-click → Open the first time.

### iPhone, App Store / TestFlight (needs a Mac with Xcode and a $99/yr Apple Developer account)
    cd ios
    npm install
    npx cap add ios
    npm run sync
    npm run open        # opens Xcode
In Xcode add to Info.plist: `NSLocationWhenInUseUsageDescription` = "Shows gas stations near you."
Then pick your team, and Product → Archive to send it to TestFlight / the App Store.

## Keeping prices live (GitHub Pages)
The hosted pipeline already downloads DACO reports twice a day with GitHub Actions. Put this
folder in that repo as `app/` and replace `.github/workflows/update.yml` with
`github-pages/update.yml`. The site then serves the app at its root, `gas_data.json` next to
it, and the old dashboard at `/dashboard/`.

For the Windows, Mac and iPhone builds, add the site's data URL at the top of `DATA_URLS` in
`web/config.js` (for example `https://<name>.github.io/<repo>/gas_data.json`) so installed
apps pick up new prices without an update. Until then they use the copy bundled in
`web/data/gas_data.json` (DACO report of Dec 12, 2026).

## Services the app calls from the user's device
- OpenStreetMap Overpass API: gas station list (cached on the device for 7 days)
- CARTO basemaps: map tiles
- OSRM demo server: route line and drive time on the map (turn-by-turn opens in a maps app)
These are free public services with fair-use limits. For a large audience, switch to paid
equivalents (e.g. MapTiler / Mapbox / Apple MapKit JS) in `web/config.js`.

## Not done yet
- Shared, crowd-sourced prices (users' reports are only on their own device; sharing needs a small backend).
- Spanish translation.
- App Store submission (needs your Apple account).
