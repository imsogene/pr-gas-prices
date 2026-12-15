// Where the app gets its data. Edit these after the site is hosted.
window.GASPR_CONFIG = {
  // DACO wholesale price data built by pipeline/gas_pr.py. The app tries each URL in order
  // and uses the first that answers. The last one is the copy bundled with the app.
  // When the GitHub Pages site is live, put its gas_data.json URL first, e.g.
  // "https://<your-github-name>.github.io/gas-prices-pr/gas_data.json"
  DATA_URLS: [
    "gas_data.json",          // same folder (when this app is hosted next to the data)
    "https://imsogene.github.io/pr-gas-prices/gas_data.json",  // live site (for the desktop/iPhone builds)
    "data/gas_data.json"      // copy bundled with the app (snapshot)
  ],

  // Gas stations come from OpenStreetMap through the Overpass API (fetched on the user's device).
  OVERPASS_URLS: [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter"
  ],
  STATIONS_FALLBACK: "data/stations.json",

  // Driving route preview drawn on the map (OSRM demo server). Turn-by-turn GPS opens in
  // Apple Maps, Google Maps or Waze.
  ROUTE_URL: "https://router.project-osrm.org/route/v1/driving/",

  // Map tiles: OpenStreetMap's standard tiles (no API key). Dark mode uses the same tiles with
  // a color filter. For heavy traffic, switch to a keyed provider (MapTiler, Stadia, Mapbox).
  TILES_LIGHT: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
  TILES_DARK: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
  TILES_DARK_FILTER: true,
  TILES_ATTRIBUTION: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',

  // Default station margin added to DACO wholesale prices to estimate the pump price, in $ per liter.
  // On Dec 9 2026 DACO's pump range for regular was 90.7-96.7 cents/L while the cheapest wholesale
  // price was 87.68 cents/L (metro.pr), so stations add roughly 3-8 cents per liter.
  DEFAULT_MARGIN_PER_LITER: 0.04,

  // Data older than this many days shows a warning banner.
  STALE_DAYS: 4
};
