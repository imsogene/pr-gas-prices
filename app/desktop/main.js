// Desktop shell for Windows and macOS: shows the web app in its own window.
const { app, BrowserWindow, shell, session } = require("electron");
const path = require("path");

function createWindow() {
  const win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 380, minHeight: 600,
    title: "Gasolina PR",
    backgroundColor: "#f2f2f7",
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
    icon: path.join(__dirname, "app/icons/icon-512.png"),
    webPreferences: { contextIsolation: true, sandbox: true }
  });
  win.setMenuBarVisibility(false);
  // Map and route links (Apple Maps, Google Maps, Waze) open in the user's browser or maps app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.loadFile(path.join(__dirname, "app/index.html"));
}

app.whenReady().then(() => {
  // Allow the "my location" button. If the OS can't provide a location, the app lets the
  // user right-click the map to set it.
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(perm === "geolocation"));
  createWindow();
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
