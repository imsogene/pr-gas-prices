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

  // Map tiles (CARTO basemaps, built on OpenStreetMap data).
  TILES_LIGHT: "https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png",
  TILES_DARK: "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png",
  TILES_ATTRIBUTION: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>',

  // Default station margin added to DACO wholesale prices to estimate the pump price, in $ per liter.
  // DACO wholesale regular was about $0.86/L in Dec 2026 while pumps showed about $1.05-1.15/L.
  DEFAULT_MARGIN_PER_LITER: 0.22,

  // Data older than this many days shows a warning banner.
  STALE_DAYS: 4
};
