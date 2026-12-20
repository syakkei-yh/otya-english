const { app, BrowserWindow, session, shell, systemPreferences } = require("electron");
const path = require("node:path");
const net = require("node:net");
const { spawn } = require("node:child_process");

const LOCAL_HOST = "127.0.0.1";
const SERVER_STARTUP_TIMEOUT_MS = 25000;
const KEEP_ALIVE_TIMEOUT_MS = 65000;

let serverProc = null;
let serverPort = null;
let serverReadyPromise = null;
let mainWindow = null;

function findFreePort(startPort = 3210) {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", (err) => {
      if (err && (err.code === "EADDRINUSE" || err.code === "EACCES")) {
        resolve(findFreePort(startPort + 1));
      } else {
        reject(err);
      }
    });
    srv.listen(startPort, LOCAL_HOST, () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : startPort;
      srv.close(() => resolve(port));
    });
  });
}

function waitForServerReady(proc, port, timeoutMs = SERVER_STARTUP_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let pollTimer = null;
    let activeSocket = null;
    let delayMs = 15;

    const cleanup = () => {
      clearTimeout(timeoutTimer);
      if (pollTimer) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
      if (activeSocket) {
        activeSocket.destroy();
        activeSocket = null;
      }
      proc.stdout?.off("data", onStdout);
      proc.off("error", onError);
      proc.off("exit", onExit);
      // Keep stdout drained so the pipe buffer never stalls the child process
      proc.stdout?.resume();
    };

    const done = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(port);
    };

    const fail = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const timeoutTimer = setTimeout(() => {
      fail(new Error("Otya English ローカルサーバーの起動がタイムアウトしました"));
    }, timeoutMs);

    // Primary instant readiness signal: Next.js prints "✓ Ready in ..." once bound
    let stdoutBuf = "";
    const onStdout = (chunk) => {
      stdoutBuf = (stdoutBuf + chunk.toString("utf8")).slice(-256);
      if (stdoutBuf.includes("Ready")) {
        done();
      }
    };

    const onError = (err) => {
      fail(err instanceof Error ? err : new Error(String(err)));
    };

    const onExit = (code, signal) => {
      fail(
        new Error(
          `Otya English ローカルサーバーが起動中に終了しました (code=${code}, signal=${signal})`
        )
      );
    };

    // Fast TCP probe fallback with short exponential backoff (15 -> 25 -> 40 -> 60 -> 80ms)
    const scheduleProbe = () => {
      if (settled) return;
      pollTimer = setTimeout(() => {
        if (settled) return;
        const socket = net.createConnection({ host: LOCAL_HOST, port });
        activeSocket = socket;
        socket.setTimeout(500);
        socket.once("connect", () => {
          socket.end();
          activeSocket = null;
          done();
        });
        const retry = () => {
          socket.destroy();
          if (activeSocket === socket) activeSocket = null;
          delayMs = Math.min(Math.round(delayMs * 1.5), 80);
          scheduleProbe();
        };
        socket.once("error", retry);
        socket.once("timeout", retry);
      }, delayMs);
    };

    proc.stdout?.on("data", onStdout);
    proc.once("error", onError);
    proc.once("exit", onExit);
    scheduleProbe();
  });
}

function ensureServerStarted() {
  if (serverReadyPromise && (!serverProc || !serverProc.killed)) {
    return serverReadyPromise;
  }

  serverReadyPromise = (async () => {
    const port = await findFreePort(3210);
    const isPackaged = app.isPackaged;
    const standaloneDir = isPackaged
      ? path.join(process.resourcesPath, "standalone")
      : path.join(__dirname, "..", "standalone-bundle");
    const serverEntry = path.join(standaloneDir, "server.js");
    const userDataRoot = app.getPath("userData");
    const userDataDir = path.join(userDataRoot, "data");
    const compileCacheDir = path.join(userDataRoot, "v8-compile-cache");
    const hubDbPath = path.join(
      app.getPath("appData"),
      "OtyaEnglishHub",
      "english_hub.db"
    );

    const proc = spawn(process.execPath, [serverEntry], {
      cwd: standaloneDir,
      windowsHide: true,
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: "1",
        NODE_ENV: "production",
        HOSTNAME: LOCAL_HOST,
        PORT: String(port),
        OTYA_DATA_DIR: userDataDir,
        OTYA_HUB_DB_PATH: hubDbPath,
        KEEP_ALIVE_TIMEOUT: String(KEEP_ALIVE_TIMEOUT_MS),
        NEXT_TELEMETRY_DISABLED: "1",
        NODE_COMPILE_CACHE: compileCacheDir,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });

    serverProc = proc;
    serverPort = port;

    proc.stderr?.on("data", (chunk) => {
      console.error("[otya-server]", chunk.toString());
    });

    proc.once("exit", () => {
      if (serverProc === proc) {
        serverProc = null;
        serverPort = null;
        serverReadyPromise = null;
      }
    });

    await waitForServerReady(proc, port);
    return port;
  })().catch((err) => {
    serverReadyPromise = null;
    throw err;
  });

  return serverReadyPromise;
}

function loadAppIntoWindow(win, port) {
  if (!win || win.isDestroyed()) return;
  const targetUrl = `http://${LOCAL_HOST}:${port}`;
  let retries = 0;

  const onFailLoad = (_event, errorCode, _errorDesc, validatedURL, isMainFrame) => {
    if (!isMainFrame || win.isDestroyed()) return;
    // Retry transient local socket race (ERR_CONNECTION_REFUSED / ERR_EMPTY_RESPONSE)
    if (retries < 4 && (errorCode === -102 || errorCode === -324) && validatedURL.startsWith(targetUrl)) {
      retries += 1;
      setTimeout(() => {
        if (!win.isDestroyed()) {
          win.loadURL(targetUrl).catch(() => {});
        }
      }, 60 * retries);
    }
  };

  win.webContents.on("did-fail-load", onFailLoad);
  win.webContents.once("did-finish-load", () => {
    if (!win.isDestroyed()) {
      win.webContents.off("did-fail-load", onFailLoad);
    }
  });

  win.loadURL(targetUrl).catch(() => {});
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 1024,
    minHeight: 700,
    title: "Otya English",
    backgroundColor: "#f4f0e9",
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      backgroundThrottling: false,
      v8CacheOptions: "bypassHeatCheck",
    },
  });

  // Open external http(s) links in the user's default browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("http://127.0.0.1:") || url.startsWith("http://localhost:")) {
      return { action: "allow" };
    }
    shell.openExternal(url);
    return { action: "deny" };
  });

  win.on("closed", () => {
    if (mainWindow === win) {
      mainWindow = null;
    }
  });

  mainWindow = win;
  return win;
}

function stopServer() {
  if (serverProc && !serverProc.killed) {
    try {
      serverProc.kill();
    } catch {}
  }
  serverProc = null;
  serverPort = null;
  serverReadyPromise = null;
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();

if (!gotSingleInstanceLock) {
  app.quit();
} else {
  // Start booting the local Next.js server immediately in parallel with Electron initialization
  ensureServerStarted().catch(() => {});

  app.on("second-instance", async () => {
    if (!app.isReady()) return;
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
      return;
    }
    try {
      const win = createWindow();
      const port = await ensureServerStarted();
      loadAppIntoWindow(win, port);
    } catch (err) {
      console.error("Failed to reopen Otya English window:", err);
    }
  });

  app.whenReady().then(async () => {
    try {
      // Allow microphone permission requests from our local Next.js server
      session.defaultSession.setPermissionRequestHandler(
        async (webContents, permission, callback) => {
          const url = webContents.getURL();
          const isLocal =
            url.startsWith("http://127.0.0.1:") ||
            url.startsWith("http://localhost:");
          if (isLocal && (permission === "media" || permission === "microphone")) {
            if (process.platform === "darwin") {
              try {
                const granted = await systemPreferences.askForMediaAccess("microphone");
                callback(granted);
                return;
              } catch {
                // fallback to allowing Chromium to handle it
              }
            }
            callback(true);
            return;
          }
          callback(false);
        }
      );

      // Open the #f4f0e9 window immediately so renderer init overlaps with server startup
      const win = createWindow();
      const port = await ensureServerStarted();
      loadAppIntoWindow(win, port);

      app.on("activate", async () => {
        if (BrowserWindow.getAllWindows().length === 0) {
          try {
            const reopenedWin = createWindow();
            const activePort = serverPort && serverProc && !serverProc.killed
              ? serverPort
              : await ensureServerStarted();
            loadAppIntoWindow(reopenedWin, activePort);
          } catch (err) {
            console.error("Failed to reactivate Otya English:", err);
          }
        }
      });
    } catch (err) {
      console.error("Failed to start Otya English:", err);
      stopServer();
      app.quit();
    }
  });

  app.on("before-quit", stopServer);
  app.on("window-all-closed", () => {
    // On macOS keep the warm local server alive so Dock reactivation is instant
    if (process.platform !== "darwin") {
      stopServer();
      app.quit();
    }
  });
  process.on("exit", stopServer);
}
