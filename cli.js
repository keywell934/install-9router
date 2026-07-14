     1|#!/usr/bin/env node
     2|
     3|const { spawn, exec, execSync } = require("child_process");
     4|const path = require("path");
     5|const fs = require("fs");
     6|const https = require("https");
     7|const net = require("net");
     8|const os = require("os");
     9|
    10|// Poll until the server accepts TCP connections on port, or timeout — avoids blind fixed waits.
    11|function waitServerReady(port, { timeoutMs = 15000, intervalMs = 150 } = {}) {
    12|  const deadline = Date.now() + timeoutMs;
    13|  return new Promise((resolve) => {
    14|    const tryConnect = () => {
    15|      const socket = net.connect({ host: "127.0.0.1", port }, () => {
    16|        socket.destroy();
    17|        resolve(true);
    18|      });
    19|      socket.on("error", () => {
    20|        socket.destroy();
    21|        if (Date.now() >= deadline) return resolve(false);
    22|        setTimeout(tryConnect, intervalMs);
    23|      });
    24|    };
    25|    tryConnect();
    26|  });
    27|}
    28|
    29|// Native spinner - no external dependency
    30|function createSpinner(text) {
    31|  const frames = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
    32|  let i = 0;
    33|  let interval = null;
    34|  let currentText = text;
    35|  return {
    36|    start() {
    37|      if (process.stdout.isTTY) {
    38|        process.stdout.write(`\r${frames[0]} ${currentText}`);
    39|        interval = setInterval(() => {
    40|          process.stdout.write(`\r${frames[i++ % frames.length]} ${currentText}`);
    41|        }, 80);
    42|      }
    43|      return this;
    44|    },
    45|    stop() {
    46|      if (interval) {
    47|        clearInterval(interval);
    48|        interval = null;
    49|      }
    50|      if (process.stdout.isTTY) {
    51|        process.stdout.write("\r\x1b[K");
    52|      }
    53|    },
    54|    succeed(msg) {
    55|      this.stop();
    56|      console.log(`✅ ${msg}`);
    57|    },
    58|    fail(msg) {
    59|      this.stop();
    60|      console.log(`❌ ${msg}`);
    61|    }
    62|  };
    63|}
    64|
    65|const pkg = require("./package.json");
    66|const { ensureSqliteRuntime, buildEnvWithRuntime } = require("./hooks/sqliteRuntime");
    67|const { ensureTrayRuntime } = require("./hooks/trayRuntime");
    68|const args = process.argv.slice(2);
    69|
    70|// Self-heal SQLite runtime deps (sql.js + better-sqlite3) into ~/.9router/runtime
    71|// so the server can resolve them via NODE_PATH. Best-effort — sql.js is required,
    72|// better-sqlite3 is optional. Logs to stderr only on failure.
    73|try { ensureSqliteRuntime({ silent: true }); } catch {}
    74|
    75|// Self-heal tray runtime (systray for macOS/Linux only). Windows skipped.
    76|try { ensureTrayRuntime({ silent: true }); } catch {}
    77|
    78|// Configuration constants
    79|const APP_NAME = pkg.name; // Use from package.json
    80|const INSTALL_CMD_LATEST = `npm i -g ${APP_NAME}@latest --prefer-online`;
    81|
    82|const DEFAULT_PORT = 20128;
    83|const DEFAULT_HOST = "0.0.0.0";
    84|
    85|// First non-internal IPv4 — the address remote peers actually reach when bound to 0.0.0.0.
    86|function getLanIp() {
    87|  for (const ifaces of Object.values(os.networkInterfaces())) {
    88|    for (const i of ifaces || []) {
    89|      if (i.family === "IPv4" && !i.internal) return i.address;
    90|    }
    91|  }
    92|  return null;
    93|}
    94|
    95|// Local URL stays "localhost"; warn separately when bound to all interfaces (network-exposed).
    96|function getDisplayHost() {
    97|  return host === DEFAULT_HOST ? "localhost" : host;
    98|}
    99|const MAX_PORT_ATTEMPTS = 10;
   100|// Identifiers for killAllAppProcesses - only kill 9router specifically
   101|const PROCESS_IDENTIFIERS = [
   102|  '9router'  // Only package name - avoid killing other apps
   103|];
   104|
   105|// Parse arguments
   106|let port = DEFAULT_PORT;
   107|let host = DEFAULT_HOST;
   108|let noBrowser = false;
   109|let skipUpdate = false;
   110|let showLog = false;
   111|let trayMode = false;
   112|
   113|for (let i = 0; i < args.length; i++) {
   114|  if (args[i] === "--port" || args[i] === "-p") {
   115|    port = parseInt(args[i + 1], 10) || DEFAULT_PORT;
   116|    i++;
   117|  } else if (args[i] === "--host" || args[i] === "-H") {
   118|    host = args[i + 1] || DEFAULT_HOST;
   119|    i++;
   120|  } else if (args[i] === "--no-browser" || args[i] === "-n") {
   121|    noBrowser = true;
   122|  } else if (args[i] === "--log" || args[i] === "-l") {
   123|    showLog = true;
   124|  } else if (args[i] === "--skip-update") {
   125|    skipUpdate = true;
   126|  } else if (args[i] === "--tray" || args[i] === "-t") {
   127|    trayMode = true;
   128|    process.env.TRAY_MODE = "1";
   129|  } else if (args[i] === "--help" || args[i] === "-h") {
   130|    console.log(`
   131|Usage: ${APP_NAME} [options]
   132|
   133|Options:
   134|  -p, --port <port>   Port to run the server (default: ${DEFAULT_PORT})
   135|  -H, --host <host>   Host to bind (default: ${DEFAULT_HOST})
   136|  -n, --no-browser    Don't open browser automatically
   137|  -l, --log           Show server logs (default: hidden)
   138|  -t, --tray          Run in system tray mode (background)
   139|  --skip-update       Skip auto-update check
   140|  -h, --help          Show this help message
   141|  -v, --version       Show version
   142|`);
   143|    process.exit(0);
   144|  } else if (args[i] === "--version" || args[i] === "-v") {
   145|    console.log(pkg.version);
   146|    process.exit(0);
   147|  }
   148|}
   149|
   150|// Auto-relaunch after update: detached process has no TTY → fallback to tray
   151|if (skipUpdate && !trayMode && !process.stdin.isTTY) {
   152|  trayMode = true;
   153|  process.env.TRAY_MODE = "1";
   154|}
   155|
   156|// Always use Node.js runtime with absolute path
   157|const RUNTIME = process.execPath;
   158|
   159|// Compare semver versions: returns 1 if a > b, -1 if a < b, 0 if equal
   160|function compareVersions(a, b) {
   161|  const partsA = a.split(".").map(Number);
   162|  const partsB = b.split(".").map(Number);
   163|  for (let i = 0; i < 3; i++) {
   164|    if (partsA[i] > partsB[i]) return 1;
   165|    if (partsA[i] < partsB[i]) return -1;
   166|  }
   167|  return 0;
   168|}
   169|
   170|// Get app data dir (matches app/src/lib/dataDir.js convention)
   171|function getAppDataDir() {
   172|  return process.platform === "win32"
   173|    ? path.join(process.env.APPDATA || "", "9router")
   174|    : path.join(os.homedir(), ".9router");
   175|}
   176|
   177|// Kill PID from file (best-effort, removes file after)
   178|function killByPidFile(pidFile) {
   179|  try {
   180|    if (!fs.existsSync(pidFile)) return;
   181|    const pid = parseInt(fs.readFileSync(pidFile, "utf8").trim(), 10);
   182|    if (!pid) return;
   183|    try {
   184|      if (process.platform === "win32") {
   185|        execSync(`taskkill /F /T /PID ${pid}`, { stdio: "ignore", windowsHide: true, timeout: 3000 });
   186|      } else {
   187|        process.kill(pid, "SIGKILL");
   188|      }
   189|    } catch { }
   190|    try { fs.unlinkSync(pidFile); } catch { }
   191|  } catch { }
   192|}
   193|
   194|// Kill tunnel processes (cloudflared/tailscale) by their PID files
   195|function killTunnelByPidFile() {
   196|  const tunnelDir = path.join(getAppDataDir(), "tunnel");
   197|  killByPidFile(path.join(tunnelDir, "cloudflared.pid"));
   198|  killByPidFile(path.join(tunnelDir, "tailscale.pid"));
   199|}
   200|
   201|// Kill cloudflared whose --url targets this app's port (covers stale PID file case)
   202|function killCloudflaredByAppPort(appPort) {
   203|  if (!appPort) return [];
   204|  const portMatchers = [`localhost:${appPort}`, `127.0.0.1:${appPort}`];
   205|  const pids = [];
   206|  try {
   207|    if (process.platform === "win32") {
   208|      const psCmd = `powershell -NonInteractive -WindowStyle Hidden -Command "Get-WmiObject Win32_Process -Filter 'Name=\\"cloudflared.exe\\"' | Select-Object ProcessId,CommandLine | ConvertTo-Csv -NoTypeInformation"`;
   209|      const output = execSync(psCmd, { encoding: "utf8", windowsHide: true, timeout: 5000 });
   210|      const lines = output.split("\n").slice(1).filter(l => l.trim());
   211|      lines.forEach(line => {
   212|        if (portMatchers.some(m => line.includes(m))) {
   213|          const match = line.match(/^"(\d+)"/);
   214|          if (match && match[1]) pids.push(match[1]);
   215|        }
   216|      });
   217|    } else {
   218|      const output = execSync("ps -eo pid,command 2>/dev/null", { encoding: "utf8", timeout: 5000 });
   219|      output.split("\n").forEach(line => {
   220|        if (line.includes("cloudflared") && portMatchers.some(m => line.includes(m))) {
   221|          const parts = line.trim().split(/\s+/);
   222|          const pid = parts[0];
   223|          if (pid && !isNaN(pid)) pids.push(pid);
   224|        }
   225|      });
   226|    }
   227|  } catch { }
   228|  return pids;
   229|}
   230|
   231|// Kill all 9router processes
   232|function killAllAppProcesses(appPort) {
   233|  return new Promise((resolve) => {
   234|    try {
   235|      // Background: MITM + tunnel/cloudflared run on separate ports/processes —
   236|      // killing them doesn't free the app port, so don't block the critical path.
   237|      // Server-side MITM manager has stale-lock recovery and starts deferred (~3s).
   238|      setImmediate(() => {
   239|        try { killProxyByPidFile(); } catch {}
   240|        try { killTunnelByPidFile(); } catch {}
   241|        try { killCloudflaredByAppPort(appPort); } catch {}
   242|      });
   243|
   244|      const platform = process.platform;
   245|      let pids = [];
   246|
   247|      if (platform === "win32") {
   248|        // Windows: use WMI to get full CommandLine (tasklist /V doesn't include it)
   249|        try {
   250|          const psCmd = `powershell -NonInteractive -WindowStyle Hidden -Command "Get-WmiObject Win32_Process -Filter 'Name=\\"node.exe\\"' | Select-Object ProcessId,CommandLine | ConvertTo-Csv -NoTypeInformation"`;
   251|          const output = execSync(psCmd, {
   252|            encoding: "utf8",
   253|            windowsHide: true,
   254|            timeout: 5000
   255|          });
   256|          const lines = output.split("\n").slice(1).filter(l => l.trim());
   257|          lines.forEach(line => {
   258|            // Whitelist: real node process running 9router/cli.js, or next-server.
   259|            // Avoids killing editors/grep/strace/cursor that just have "9router" in cmdline.
   260|            const cmd = line.toLowerCase();
   261|            const isAppProcess =
   262|              (cmd.includes("node") && cmd.includes("9router") && (cmd.includes("cli.js") || cmd.includes("\\9router") || cmd.includes("/9router")))
   263|              || cmd.includes("next-server");
   264|            if (isAppProcess) {
   265|              const match = line.match(/^"(\d+)"/);
   266|              if (match && match[1] && match[1] !== process.pid.toString()) {
   267|                pids.push(match[1]);
   268|              }
   269|            }
   270|          });
   271|        } catch (e) {
   272|          // No processes found or error - continue
   273|        }
   274|      } else {
   275|        // macOS/Linux: use ps to find all matching processes
   276|        try {
   277|          const output = execSync('ps aux 2>/dev/null', {
   278|            encoding: 'utf8',
   279|            timeout: 5000
   280|          });
   281|          const lines = output.split('\n');
   282|
   283|          lines.forEach(line => {
   284|            // Whitelist: real node process running 9router/cli.js, or next-server.
   285|            // Avoids killing grep/strace/editors/cursor that incidentally match "9router".
   286|            const cmd = line.toLowerCase();
   287|            const isAppProcess =
   288|              (cmd.includes("node") && cmd.includes("9router") && (cmd.includes("cli.js") || cmd.includes("/9router")))
   289|              || cmd.includes("next-server");
   290|            if (isAppProcess) {
   291|              const parts = line.trim().split(/\s+/);
   292|              const pid = parts[1];
   293|              if (pid && !isNaN(pid) && pid !== process.pid.toString()) {
   294|                pids.push(pid);
   295|              }
   296|            }
   297|          });
   298|        } catch (e) {
   299|          // No processes found or error - continue
   300|        }
   301|      }
   302|
   303|      // Kill all found processes
   304|      if (pids.length > 0) {
   305|        pids.forEach(pid => {
   306|          try {
   307|            if (platform === "win32") {
   308|              execSync(`taskkill /F /PID ${pid} 2>nul`, { stdio: 'ignore', shell: true, windowsHide: true, timeout: 3000 });
   309|            } else {
   310|              execSync(`kill -9 ${pid} 2>/dev/null`, { stdio: 'ignore', timeout: 3000 });
   311|            }
   312|          } catch (err) {
   313|            // Process already dead or can't kill - continue
   314|          }
   315|        });
   316|
   317|        // Wait for processes to fully terminate
   318|        setTimeout(() => resolve(), 1000);
   319|      } else {
   320|        resolve();
   321|      }
   322|    } catch (err) {
   323|      // Silent fail - continue anyway
   324|      resolve();
   325|    }
   326|  });
   327|}
   328|
   329|// Sleep helper using SharedArrayBuffer wait (sync, no busy-loop)
   330|function sleepSync(ms) {
   331|  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { /* ignore */ }
   332|}
   333|
   334|// Wait until process dies or timeout reached
   335|function waitForExit(pid, timeoutMs) {
   336|  const deadline = Date.now() + timeoutMs;
   337|  while (Date.now() < deadline) {
   338|    try { process.kill(pid, 0); } catch { return true; }
   339|    sleepSync(100);
   340|  }
   341|  return false;
   342|}
   343|
   344|// Kill MIT server by PID file (runs privileged, needs special handling)
   345|// Sends SIGTERM first so MIT can clean up host entries before dying.
   346|function killProxyByPidFile() {
   347|  try {
   348|    const pidFile = path.join(getAppDataDir(), "mitm", ".mitm.pid");
   349|    if (!fs.existsSync(pidFile)) return;
   350|    const pid = parseInt(fs.readFileSync(pidFile, "utf8").trim(), 10);
   351|    if (!pid) return;
   352|
   353|    if (process.platform === "win32") {
   354|      // Graceful first (lets server cleanup hosts), then force
   355|      try { execSync(`taskkill /T /PID ${pid}`, { stdio: "ignore", windowsHide: true, timeout: 2000 }); } catch { }
   356|      if (!waitForExit(pid, 1500)) {
   357|        try { execSync(`taskkill /F /T /PID ${pid}`, { stdio: "ignore", windowsHide: true, timeout: 3000 }); } catch { }
   358|      }
   359|      // Last-resort: PowerShell Stop-Process (sometimes succeeds where taskkill fails on admin processes)
   360|      if (!waitForExit(pid, 500)) {
   361|        try { execSync(`powershell -NonInteractive -WindowStyle Hidden -Command "Stop-Process -Id ${pid} -Force"`, { stdio: "ignore", windowsHide: true, timeout: 3000 }); } catch { }
   362|      }
   363|    } else {
   364|      // SIGTERM via cached sudo token first
   365|      try { execSync(`sudo -n kill -TERM ${pid} 2>/dev/null`, { stdio: "ignore", timeout: 2000 }); }
   366|      catch { try { process.kill(pid, "SIGTERM"); } catch { } }
   367|      if (!waitForExit(pid, 1500)) {
   368|        try { execSync(`sudo -n kill -9 ${pid} 2>/dev/null`, { stdio: "ignore", timeout: 2000 }); }
   369|        catch { try { process.kill(pid, "SIGKILL"); } catch { } }
   370|      }
   371|    }
   372|    try { fs.unlinkSync(pidFile); } catch { }
   373|  } catch { }
   374|}
   375|
   376|// Kill any process on specific port
   377|function killProcessOnPort(port) {
   378|  return new Promise((resolve) => {
   379|    try {
   380|      const platform = process.platform;
   381|      let pid;
   382|
   383|      if (platform === "win32") {
   384|        try {
   385|          const output = execSync(`netstat -ano | findstr :${port}`, {
   386|            encoding: 'utf8',
   387|            shell: true,
   388|            windowsHide: true,
   389|            timeout: 5000
   390|          }).trim();
   391|          const lines = output.split('\n').filter(l => l.includes('LISTENING'));
   392|          if (lines.length > 0) {
   393|            pid = lines[0].trim().split(/\s+/).pop();
   394|            execSync(`taskkill /F /PID ${pid} 2>nul`, { stdio: 'ignore', shell: true, windowsHide: true, timeout: 3000 });
   395|          }
   396|        } catch (e) {
   397|          // Port is free or error
   398|        }
   399|      } else {
   400|        // macOS/Linux
   401|        try {
   402|          const pidOutput = execSync(`lsof -ti:${port}`, {
   403|            encoding: 'utf8',
   404|            stdio: ['pipe', 'pipe', 'ignore']
   405|          }).trim();
   406|          if (pidOutput) {
   407|            pid = pidOutput.split('\n')[0];
   408|            execSync(`kill -9 ${pid} 2>/dev/null`, { stdio: 'ignore', timeout: 3000 });
   409|          }
   410|        } catch (e) {
   411|          // Port is free or error
   412|        }
   413|      }
   414|
   415|      // Wait for port to be released
   416|      setTimeout(() => resolve(), 500);
   417|    } catch (err) {
   418|      // Silent fail - continue anyway
   419|      resolve();
   420|    }
   421|  });
   422|}
   423|
   424|
   425|// Detect if running in restricted environment (Codespaces, Docker)
   426|function isRestrictedEnvironment() {
   427|  // Check for Codespaces
   428|  if (process.env.CODESPACES === "true" || process.env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN) {
   429|    return "GitHub Codespaces";
   430|  }
   431|
   432|  // Check for Docker
   433|  if (fs.existsSync("/.dockerenv") || (fs.existsSync("/proc/1/cgroup") && fs.readFileSync("/proc/1/cgroup", "utf8").includes("docker"))) {
   434|    return "Docker";
   435|  }
   436|
   437|  return null;
   438|}
   439|
   440|// Check if new version available, return latest version or null
   441|function checkForUpdate() {
   442|  return new Promise((resolve) => {
   443|    if (skipUpdate) {
   444|      resolve(null);
   445|      return;
   446|    }
   447|
   448|    const spinner = createSpinner("Checking for updates...").start();
   449|    let resolved = false;
   450|
   451|    const safetyTimeout = setTimeout(() => {
   452|      if (!resolved) {
   453|        resolved = true;
   454|        spinner.stop();
   455|        resolve(null);
   456|      }
   457|    }, 8000);
   458|
   459|    const done = (version) => {
   460|      if (resolved) return;
   461|      resolved = true;
   462|      clearTimeout(safetyTimeout);
   463|      spinner.stop();
   464|      resolve(version);
   465|    };
   466|
   467|    const req = https.get(`https://registry.npmjs.org/${pkg.name}/latest`, { timeout: 3000 }, (res) => {
   468|      let data = "";
   469|      res.on("data", chunk => data += chunk);
   470|      res.on("end", () => {
   471|        try {
   472|          const latest = JSON.parse(data);
   473|          if (latest.version && compareVersions(latest.version, pkg.version) > 0) {
   474|            done(latest.version);
   475|          } else {
   476|            done(null);
   477|          }
   478|        } catch (e) {
   479|          done(null);
   480|        }
   481|      });
   482|    });
   483|
   484|    req.on("error", () => done(null));
   485|    req.on("timeout", () => { req.destroy(); done(null); });
   486|  });
   487|}
   488|
   489|// Open browser
   490|function openBrowser(url) {
   491|  const platform = process.platform;
   492|  let cmd;
   493|
   494|  if (platform === "darwin") {
   495|    cmd = `open "${url}"`;
   496|  } else if (platform === "win32") {
   497|    cmd = `start "" "${url}"`;
   498|  } else {
   499|    cmd = `xdg-open "${url}"`;
   500|  }
   501|