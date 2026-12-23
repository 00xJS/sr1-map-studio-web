// SR1 Map Studio, desktop version: the small Windows program that opens it.
//
// It hands the files in app\ (the site's own build) to this PC only, on 127.0.0.1, and opens them in a window of
// their own in Microsoft Edge (or Google Chrome), with that window's storage in data\ next to the program. Maps stay
// in the folder, and nothing is installed. When the window closes, so does this. Besides app\ it only reads the
// player's game and writes maps into it (Game.cs). Mcp.cs lets an AI app work on the open map; Updater.cs is the only
// part that connects to the internet, and only when the player asks for updates.
//
// Compiled by scripts/build-portable.mjs with the C# 5 compiler that comes with Windows, so nothing newer than C# 5.
// Copyright (C) the SR1 Map Studio authors. GPL-3.0-or-later, see LICENSE.txt.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Management;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("SR1 Map Studio (desktop)")]
[assembly: AssemblyProduct("SR1 Map Studio")]
[assembly: AssemblyCopyright("GPL-3.0-or-later")]

static class Launcher
{
    const string Name = "SR1 Map Studio";
    // The browser files maps under this address, port included: another port would show none of them.
    public const int DefaultPort = 41873;

    static bool quiet;
    /// Set when the player asks to restart into a downloaded update.
    static readonly ManualResetEvent restart = new ManualResetEvent(false);

    [STAThread]
    static int Main(string[] args)
    {
        int port = DefaultPort;
        bool window = true;
        string extra = "", feed = null;
        bool mcp = false, look = true;
        // --mcp: started by an AI app, to talk over standard input and output (Mcp.cs).
        // For the tests: --port N, --no-window (serve until stopped, say problems on stderr), --browser-args "...",
        // --no-game (don't look for the player's game), --update-feed http://127.0.0.1:N/... (somewhere on this PC to look for updates instead of GitHub).
        for (int i = 0; i < args.Length; i++)
        {
            if (args[i] == "--no-window") { window = false; quiet = true; }
            else if (args[i] == "--mcp") mcp = quiet = true;
            else if (args[i] == "--no-game") look = false;
            else if (args[i] == "--update-feed" && i + 1 < args.Length) feed = args[++i];
            else if (args[i] == "--port" && i + 1 < args.Length) int.TryParse(args[++i], out port);
            else if (args[i] == "--browser-args" && i + 1 < args.Length) extra = " " + args[++i];
        }

        string root = AppDomain.CurrentDomain.BaseDirectory;
        string app = Path.Combine(root, "app"), data = Path.Combine(root, "data");
        string id = FolderId(root);
        if (mcp) return File.Exists(Path.Combine(app, "mcp.json")) ? Mcp.Stdio(app, port, id) : Fail("The \"app\" folder is missing: unzip the whole download.");
        // Held while an update is put in place, so a copy opened meanwhile waits for the new files.
        swap = new Mutex(false, "Local\\SR1MapStudio-" + id);
        Hold();
        if (AskWhoIsThere(port) != id) Updater.Tidy(root);
        swap.ReleaseMutex();
        if (!File.Exists(Path.Combine(app, "index.html")))
            return Fail("The \"app\" folder is missing.\n\nUnzip the whole download first (right-click it, Extract All), then open " + Name + " from the unzipped folder.");
        try
        {
            Directory.CreateDirectory(data);
            string probe = Path.Combine(data, "write-test.tmp");
            File.WriteAllText(probe, "");
            File.Delete(probe);
        }
        catch (Exception)
        {
            return Fail("Map Studio can't save maps in this folder:\n" + root + "\n\nMove the whole folder somewhere you can save files, like Documents, and open it again.");
        }

        Updater updater = new Updater(root, feed);
        FileServer server = new FileServer(app, port, id, updater, restart, new Game(root, data, look));
        if (!server.Start())
        {
            string other = AskWhoIsThere(port);
            if (other == null)
                return Fail("Another program is using the address Map Studio needs (port " + port + ").\n\nClose that program, or restart your PC, then open Map Studio again. Your maps are safe.");
            if (other != id)
                return Fail("Another copy of Map Studio is already open, from a different folder. Close it first: each copy keeps its own maps.");
            // This copy is already open: just show another window on it.
            if (window) OpenWindow(data, port, extra);
            return 0;
        }

        if (!window) restart.WaitOne();
        else
        {
            Process browser = OpenWindow(data, port, extra);
            if (browser == null) { int failed = RunInTray(port); if (failed != 0) return failed; }
            else
            {
                // Open for as long as the browser holds the storage folder, not for as long as the process started here
                // runs: Edge can start itself again in another one right away, and can linger for minutes once its
                // windows are closed. So it has closed when the folder was held and no longer is; if it never was, the
                // browser is given a while to get there.
                bool opened = false;
                DateTime since = DateTime.UtcNow;
                for (int free = 0; ; )
                {
                    Thread.Sleep(700);
                    bool ended = browser.HasExited, held = InUse(data);
                    // Restarting: every window it has open is asked to close, one after another.
                    if (restart.WaitOne(0)) CloseWindow(data);
                    opened |= held;
                    free = held ? 0 : free + 1;
                    if (opened ? free >= (ended ? 1 : 4) : ended && (DateTime.UtcNow - since).TotalSeconds > 30) break;
                }
            }
        }
        if (!updater.Ready) { server.Stop(); return 0; }
        Hold();
        server.Stop();
        {
            string wrong = updater.Apply();
            swap.ReleaseMutex();
            if (wrong != null) Fail("The update couldn't be put in place, so nothing has changed.\n\n" + wrong);
        }
        if (restart.WaitOne(0)) Again(args);
        return 0;
    }

    /// Starts the program again as it was started: the updated one, when an update was put in place.
    static void Again(string[] args)
    {
        StringBuilder b = new StringBuilder();
        foreach (string a in args) b.Append('"').Append(a.Replace("\"", "\\\"")).Append("\" ");
        try { Open(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, Name + ".exe"), b.ToString().Trim()); } catch (Exception) { Fail("Open Map Studio again to finish."); }
    }

    /// Starts a program by way of Windows' shell. Started directly, it would share this one's open handles: a browser that
    /// outlived this program would keep its port, and an AI app would wait on a window that holds its pipes.
    public static Process Open(string exe, string arguments)
    {
        return Process.Start(new ProcessStartInfo(exe, arguments) { UseShellExecute = true, WorkingDirectory = Path.GetDirectoryName(exe) });
    }

    /// Asks a window on this storage folder to close, whichever process it ended up in; never one of the player's own.
    static void CloseWindow(string data)
    {
        try
        {
            using (ManagementObjectSearcher all = new ManagementObjectSearcher("SELECT ProcessId, CommandLine FROM Win32_Process WHERE Name = 'msedge.exe' OR Name = 'chrome.exe'"))
                foreach (ManagementBaseObject o in all.Get())
                {
                    string line = o["CommandLine"] as string ?? "";
                    if (line.IndexOf("--user-data-dir=\"" + Path.Combine(data, "browser") + "\"", StringComparison.OrdinalIgnoreCase) < 0 || line.Contains("--type=")) continue;
                    try { using (Process p = Process.GetProcessById(Convert.ToInt32(o["ProcessId"]))) p.CloseMainWindow(); } catch (Exception) { }
                }
        }
        catch (Exception) { /* it asks again in a moment */ }
    }

    static Mutex swap;
    static void Hold() { try { swap.WaitOne(120000); } catch (AbandonedMutexException) { /* the one before was cut off: it's ours now */ } }

    static int Fail(string text)
    {
        if (quiet) Console.Error.WriteLine(text);
        else MessageBox.Show(text, Name, MessageBoxButtons.OK, MessageBoxIcon.Warning);
        return 1;
    }

    static string FolderId(string folder)
    {
        using (SHA256 h = SHA256.Create())
            return BitConverter.ToString(h.ComputeHash(Encoding.UTF8.GetBytes(folder.TrimEnd('\\').ToLowerInvariant()))).Replace("-", "").Substring(0, 16);
    }

    /// The id of the Map Studio answering on the port, or null when it is something else.
    public static string AskWhoIsThere(int port)
    {
        try
        {
            HttpWebRequest q = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + FileServer.IdPath);
            q.Timeout = 3000;
            q.Proxy = null;
            using (WebResponse r = q.GetResponse())
            using (StreamReader s = new StreamReader(r.GetResponseStream()))
            {
                string text = s.ReadToEnd();
                return text.StartsWith(FileServer.IdPrefix) ? text.Substring(FileServer.IdPrefix.Length).Trim() : null;
            }
        }
        catch (Exception) { return null; }
    }

    // ---------------- the window ----------------

    static string FindBrowser()
    {
        foreach (string exe in new string[] { "msedge.exe", "chrome.exe" })
        {
            foreach (RegistryKey hive in new RegistryKey[] { Registry.CurrentUser, Registry.LocalMachine })
                using (RegistryKey k = hive.OpenSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\" + exe))
                {
                    string path = k == null ? null : k.GetValue("") as string;
                    if (path != null && File.Exists(path.Trim('"'))) return path.Trim('"');
                }
            string tail = exe == "msedge.exe" ? @"Microsoft\Edge\Application\msedge.exe" : @"Google\Chrome\Application\chrome.exe";
            foreach (string env in new string[] { "ProgramFiles(x86)", "ProgramFiles", "LocalAppData" })
            {
                string dir = Environment.GetEnvironmentVariable(env);
                if (dir != null && File.Exists(Path.Combine(dir, tail))) return Path.Combine(dir, tail);
            }
        }
        return null;
    }

    static Process OpenWindow(string data, int port, string extra)
    {
        string exe = FindBrowser();
        if (exe == null) return null;
        string profile = Path.Combine(data, "browser");
        // Later windows open at the size the last one was left at.
        string size = Directory.Exists(profile) ? "" : " --window-size=1440,900";
        string a = "--app=http://127.0.0.1:" + port + "/ --user-data-dir=\"" + profile + "\"" + size
            + " --no-first-run --no-default-browser-check --disable-background-mode --disable-sync --disable-extensions"
            + " --disk-cache-size=8000000 --disable-background-networking --disable-component-update --disable-features=msImplicitSignin,Translate,CalculateNativeWinOcclusion --hide-crash-restore-bubble"
            // An AI app works on the map while its own window covers this one: it mustn't be slowed down for being behind.
            + " --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-background-timer-throttling" + extra;
        try { return Open(exe, a); } catch (Exception) { return null; }
    }

    /// Whether a browser has the storage folder open (it holds "lockfile" for as long as it runs).
    static bool InUse(string data)
    {
        string f = Path.Combine(data, @"browser\lockfile");
        if (!File.Exists(f)) return false;
        try { using (new FileStream(f, FileMode.Open, FileAccess.Read, FileShare.None)) return false; }
        catch (FileNotFoundException) { return false; }
        catch (Exception) { return true; }
    }

    /// No Edge or Chrome: the default browser opens it, and an icon by the clock closes it.
    static int RunInTray(int port)
    {
        string url = "http://127.0.0.1:" + port + "/";
        try { Process.Start(url); }
        catch (Exception) { return Fail("No web browser was found. Install Microsoft Edge or Google Chrome, then open Map Studio again."); }
        using (NotifyIcon icon = new NotifyIcon())
        {
            icon.Icon = System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            icon.Text = Name;
            icon.ContextMenu = new ContextMenu(new MenuItem[] {
                new MenuItem("Open", delegate { Process.Start(url); }),
                new MenuItem("Quit", delegate { Application.Exit(); }),
            });
            icon.Visible = true;
            System.Windows.Forms.Timer look = new System.Windows.Forms.Timer();
            look.Interval = 300;
            look.Tick += delegate { if (restart.WaitOne(0)) Application.Exit(); };
            look.Start();
            icon.ShowBalloonTip(8000, Name, "Map Studio is open in your browser. To close it, right-click this icon and choose Quit. Edge or Chrome can also put maps straight into your game.", ToolTipIcon.Info);
            Application.Run();
        }
        return 0;
    }
}

/// Reads files out of one folder for this PC (GET and HEAD), and answers the window and AI apps on this PC (Mcp.cs, Updater.cs, Game.cs).
class FileServer
{
    public const string IdPath = "/__portable/id", IdPrefix = "SR1 Map Studio portable ";
    // The page can only talk to this program and to itself: nothing on it can reach the internet.
    const string Policy = "default-src 'self' blob: data:; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self' blob: data:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";

    static readonly Dictionary<string, string> Types = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase) {
        { ".html", "text/html; charset=utf-8" }, { ".js", "text/javascript; charset=utf-8" }, { ".mjs", "text/javascript; charset=utf-8" },
        { ".css", "text/css; charset=utf-8" }, { ".json", "application/json; charset=utf-8" }, { ".svg", "image/svg+xml" },
        { ".wasm", "application/wasm" }, { ".jpg", "image/jpeg" }, { ".png", "image/png" }, { ".webp", "image/webp" },
        { ".zip", "application/zip" }, { ".txt", "text/plain; charset=utf-8" }, { ".woff2", "font/woff2" },
    };

    const int BiggestBody = 48 * 1024 * 1024, BiggestMapFile = 512 * 1024 * 1024;
    const string GamePath = "/__portable/game", WritePath = GamePath + "/write/", RemovePath = GamePath + "/remove/";

    readonly string root, id;
    readonly int port;
    readonly Updater updater;
    readonly Game game;
    readonly ManualResetEvent restart;
    readonly Relay relay = new Relay();
    TcpListener listener;

    public FileServer(string folder, int port, string id, Updater updater, ManualResetEvent restart, Game game)
    {
        this.game = game;
        this.updater = updater;
        this.restart = restart;
        root = Path.GetFullPath(folder).TrimEnd('\\') + "\\";
        this.port = port;
        this.id = id;
    }

    public bool Start()
    {
        listener = new TcpListener(IPAddress.Loopback, port);
        listener.ExclusiveAddressUse = true;
        try { listener.Start(64); } catch (SocketException) { return false; }
        ThreadPool.SetMinThreads(32, 32);
        Thread t = new Thread(delegate()
        {
            for (;;)
            {
                TcpClient c;
                try { c = listener.AcceptTcpClient(); } catch (Exception) { return; }
                ThreadPool.QueueUserWorkItem(delegate { Serve(c); });
            }
        });
        t.IsBackground = true;
        t.Start();
        return true;
    }

    volatile bool stopped;
    /// Answers nothing more, on connections already open too: the files are about to change.
    public void Stop() { stopped = true; try { listener.Stop(); } catch (Exception) { } }

    void Serve(TcpClient client)
    {
        using (client)
        {
            try
            {
                client.NoDelay = true;
                client.ReceiveTimeout = 60000;
                client.SendTimeout = 60000;
                BufferedStream s = new BufferedStream(client.GetStream(), 65536);
                while (!stopped && Answer(s, delegate { return client.Client.Poll(0, SelectMode.SelectRead) && client.Client.Available == 0; })) { }
            }
            catch (Exception) { /* the browser hung up */ }
        }
    }

    static string ReadLine(Stream s)
    {
        StringBuilder b = new StringBuilder();
        for (;;)
        {
            int c = s.ReadByte();
            if (c < 0) return null;
            if (c == '\n') return b.ToString().TrimEnd('\r');
            if (b.Length > 8192) throw new IOException("line too long");
            b.Append((char)c);
        }
    }

    /// One request and its answer; whether the connection stays open for another.
    bool Answer(Stream s, Func<bool> gone)
    {
        string first = ReadLine(s);
        if (string.IsNullOrEmpty(first) || stopped) return false;
        string host = null, match = null, range = null, origin = null, ours = null, window = null, kind = "";
        long length = 0;
        bool body = false, chunked = false, close = false;
        for (int n = 0; ; n++)
        {
            string line = ReadLine(s);
            if (line == null || n > 100) return false;
            if (line.Length == 0) break;
            int colon = line.IndexOf(':');
            if (colon < 1) continue;
            string k = line.Substring(0, colon).Trim().ToLowerInvariant(), v = line.Substring(colon + 1).Trim();
            if (k == "host") host = v;
            else if (k == "if-none-match") match = v;
            else if (k == "connection") close = v.ToLowerInvariant() == "close";
            else if (k == "range") range = v;
            else if (k == "origin") origin = v;
            else if (k == "x-map-studio") ours = v;
            else if (k == "x-window") window = v;
            else if (k == "content-type") kind = v.ToLowerInvariant();
            else if (k == "transfer-encoding") body = chunked = true;
            else if (k == "content-length" && v != "0") { body = true; if (!long.TryParse(v, out length) || length < 0) return false; }
        }
        string[] p = first.Split(' ');
        bool head = p[0] == "HEAD";
        // A request with a body isn't read, so the connection can't be used again.
        bool keep = !close && !body;
        // Another site can point its own name at this PC, but not make the browser say it asked for 127.0.0.1.
        if (host != "127.0.0.1:" + port && host != "localhost:" + port) return Say(s, "403 Forbidden", "Not for this address.", head, false);
        string at = p.Length < 2 ? "" : p[1].Split('?', '#')[0];
        if (p.Length > 1 && p[0] == "POST" && (at == "/mcp" || at.StartsWith("/__portable/")))
        {
            // Another site open in a browser on this PC must not reach these. A browser always names the site a POST comes
            // from, and only sends the window's own header, or JSON, to another address after asking it first (an OPTIONS
            // request, refused below).
            string no = null;
            if (origin != null && origin != "http://127.0.0.1:" + port && origin != "http://localhost:" + port) no = "403 Forbidden";
            else if (at == "/mcp" ? !kind.StartsWith("application/json") : ours == null) no = "403 Forbidden";
            else if (chunked) no = "411 Length Required";
            else if (length > (at.StartsWith(WritePath) ? BiggestMapFile : BiggestBody)) no = "413 Payload Too Large";
            if (no != null)
            {
                // What it sent is read and dropped (a little of it): closing on unread bytes would lose this answer too.
                byte[] drop = new byte[8192];
                for (long left = Math.Min(length, 65536); left > 0; ) { int r = s.Read(drop, 0, (int)Math.Min(left, drop.Length)); if (r <= 0) break; left -= r; }
                return Say(s, no, "Not allowed.", false, false);
            }
            byte[] b = new byte[length];
            for (int n = 0; n < b.Length; ) { int r = s.Read(b, n, b.Length - n); if (r <= 0) return false; n += r; }
            if (at.StartsWith(WritePath) || at.StartsWith(RemovePath)) return Maps(s, at, b, !close);
            return Command(s, at, Encoding.UTF8.GetString(b), window, !close, gone);
        }
        if (p.Length < 2 || (p[0] != "GET" && !head)) return Say(s, "405 Method Not Allowed", "This only reads files.", head, false);

        string path = at;
        // Map Studio sends an AI app nothing on its own, so there is no stream to listen to.
        if (path == "/mcp") return Say(s, "405 Method Not Allowed", "Send MCP messages here with POST.", head, keep);
        if (path == GamePath || path.StartsWith(GamePath + "/"))
        {
            // The header keeps other sites out (see above): the player's game is only for this page.
            if (ours == null) return Say(s, "403 Forbidden", "Not allowed.", head, false);
            string rest = path.Length > GamePath.Length ? Uri.UnescapeDataString(path.Substring(GamePath.Length + 1)) : "";
            if (game.Off) return Say(s, "200 OK", "null", head, keep, "application/json; charset=utf-8");
            if (rest == "") return Say(s, "200 OK", game.Status(), head, keep, "application/json; charset=utf-8");
            if (rest == "list" || rest.StartsWith("list/"))
            {
                string list = game.List(rest == "list" ? "" : rest.Substring(5));
                return list == null ? Say(s, "404 Not Found", "Not found.", head, keep) : Say(s, "200 OK", list, head, keep, "application/json; charset=utf-8");
            }
            string mine = game.Readable(rest);
            return mine == null ? Say(s, "404 Not Found", "Not found.", head, keep) : Part(s, mine, range, head, keep);
        }
        if (path == IdPath) return Say(s, "200 OK", IdPrefix + id, head, keep);
        string file = Find(path);
        if (file == null) return Say(s, "404 Not Found", "Not found.", head, keep);

        FileInfo info = new FileInfo(file);
        string tag = "\"" + info.Length.ToString("x") + "-" + info.LastWriteTimeUtc.Ticks.ToString("x") + "\"";
        string type;
        if (!Types.TryGetValue(info.Extension, out type)) type = "application/octet-stream";
        string headers = "Content-Type: " + type + "\r\nETag: " + tag
            // Built files carry their contents' hash in their name; everything else is asked about again after an update.
            + "\r\nCache-Control: " + (path.StartsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache");
        if (match == tag) { Head(s, "304 Not Modified", headers, 0, keep); s.Flush(); return keep; }
        using (FileStream f = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.Read, 65536, FileOptions.SequentialScan))
        {
            Head(s, "200 OK", headers, f.Length, keep);
            if (!head) f.CopyTo(s, 65536);
        }
        s.Flush();
        return keep;
    }

    /// A file, or the bytes of it asked for ("bytes=100-199").
    bool Part(Stream s, string file, string range, bool head, bool keep)
    {
        // Shared for writing too: the game may have it open.
        using (FileStream f = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite, 65536))
        {
            long from = 0, to = f.Length - 1;
            string headers = "Content-Type: application/octet-stream\r\nCache-Control: no-store\r\nAccept-Ranges: bytes";
            if (range != null)
            {
                string[] ends = range.StartsWith("bytes=") ? range.Substring(6).Split('-') : new string[0];
                long last;
                if (ends.Length != 2 || !long.TryParse(ends[0], out from) || from < 0 || from >= f.Length) { Head(s, "416 Range Not Satisfiable", headers + "\r\nContent-Range: bytes */" + f.Length, 0, keep); s.Flush(); return keep; }
                if (long.TryParse(ends[1], out last)) to = Math.Min(to, last);
                headers += "\r\nContent-Range: bytes " + from + "-" + to + "/" + f.Length;
            }
            long left = Math.Max(0, to - from + 1);
            Head(s, range == null ? "200 OK" : "206 Partial Content", headers, left, keep);
            if (!head)
            {
                f.Position = from;
                byte[] b = new byte[65536];
                while (left > 0)
                {
                    int n = f.Read(b, 0, (int)Math.Min(left, b.Length));
                    if (n <= 0) return false;
                    s.Write(b, 0, n);
                    left -= n;
                }
            }
        }
        s.Flush();
        return keep;
    }

    /// Writes a map's file into the game, or removes one an earlier export left.
    bool Maps(Stream s, string at, byte[] body, bool keep)
    {
        try
        {
            bool ok = at.StartsWith(WritePath) ? game.Write(Uri.UnescapeDataString(at.Substring(WritePath.Length)), body) : game.Remove(Uri.UnescapeDataString(at.Substring(RemovePath.Length)));
            return ok ? Say(s, "200 OK", "", false, keep) : Say(s, "403 Forbidden", "That isn't a map's file.", false, keep);
        }
        catch (UnauthorizedAccessException) { return Say(s, "500 Internal Server Error", "Windows doesn't let Map Studio write in the game's maps folder.", false, keep); }
        catch (IOException e) { return Say(s, "500 Internal Server Error", e.Message, false, keep); }
    }

    /// What the window (__portable) and AI apps (/mcp, or --mcp through CallPath) ask for.
    bool Command(Stream s, string at, string text, string window, bool keep, Func<bool> gone)
    {
        const string Json = "application/json; charset=utf-8";
        switch (at)
        {
            case "/mcp":
            {
                string a = Mcp.Handle(text, root, relay.Run);
                return a == null ? Say(s, "202 Accepted", "", false, keep) : Say(s, "200 OK", a, false, keep, Json);
            }
            case Relay.CallPath:
                try { return Say(s, "200 OK", relay.Run(text), false, keep, Json); }
                catch (McpError e) { return Say(s, "503 Service Unavailable", e.Message, false, keep); }
            case Relay.NextPath:
            {
                if (string.IsNullOrEmpty(window) || window.Length > 64) return Say(s, "400 Bad Request", "Which window?", false, keep);
                string next = relay.Next(window, gone);
                return next == null ? Say(s, "204 No Content", "", false, keep) : Say(s, "200 OK", next, false, keep);
            }
            case Relay.ReplyPath:
            {
                int space = text.IndexOf(' '), id;
                if (space < 1 || !int.TryParse(text.Substring(0, space), out id) || text.Length < space + 2 || text[space + 1] != '{') return Say(s, "400 Bad Request", "Not an answer.", false, keep);
                return Say(s, relay.Reply(id, text.Substring(space + 1)) ? "200 OK" : "410 Gone", "", false, keep);
            }
            case GamePath + "/choose":
            {
                string wrong = game.Choose();
                if (wrong == "") return Say(s, "204 No Content", "", false, keep);
                return wrong == null ? Say(s, "200 OK", game.Status(), false, keep, Json) : Say(s, "409 Conflict", wrong, false, keep);
            }
            case "/__portable/update/check": updater.Check(); return Say(s, "200 OK", updater.Status(), false, keep, Json);
            case "/__portable/update/download": updater.Download(); return Say(s, "200 OK", updater.Status(), false, keep, Json);
            case "/__portable/update/status": return Say(s, "200 OK", updater.Status(), false, keep, Json);
            case "/__portable/update/restart":
                if (!updater.Ready) return Say(s, "409 Conflict", "No update is ready.", false, keep);
                Say(s, "202 Accepted", "", false, false);
                restart.Set();
                return false;
            default: return Say(s, "404 Not Found", "Not found.", false, keep);
        }
    }

    /// The file for an address: one inside app\, or index.html for the site's own pages (/editor/..., /about).
    string Find(string url)
    {
        string rel;
        try { rel = Uri.UnescapeDataString(url).TrimStart('/'); } catch (Exception) { return null; }
        if (rel.IndexOfAny(new char[] { '\\', ':', '\0', '*', '?', '"', '<', '>', '|' }) >= 0) return null;
        foreach (string part in rel.Split('/')) if (part == ".." || part == "." || (part.Length > 0 && part.TrimEnd('.', ' ') != part)) return null;
        string index = root + "index.html";
        if (rel.Length == 0) return index;
        string full;
        try { full = Path.GetFullPath(root + rel.Replace('/', '\\')); } catch (Exception) { return null; }
        if (!full.StartsWith(root, StringComparison.OrdinalIgnoreCase)) return null;
        if (File.Exists(full)) return full;
        bool page = rel.IndexOf('.') < 0 && !rel.StartsWith("api/") && !rel.StartsWith("assets/");
        return page ? index : null;
    }

    bool Say(Stream s, string status, string text, bool head, bool keep, string type = "text/plain; charset=utf-8")
    {
        byte[] b = Encoding.UTF8.GetBytes(text);
        Head(s, status, "Content-Type: " + type + "\r\nCache-Control: no-store", b.Length, keep);
        if (!head) s.Write(b, 0, b.Length);
        s.Flush();
        return keep;
    }

    static void Head(Stream s, string status, string headers, long length, bool keep)
    {
        byte[] b = Encoding.ASCII.GetBytes("HTTP/1.1 " + status + "\r\n" + headers + "\r\nContent-Length: " + length
            + "\r\nContent-Security-Policy: " + Policy + "\r\nX-Content-Type-Options: nosniff\r\nCross-Origin-Resource-Policy: same-origin\r\nReferrer-Policy: no-referrer"
            + "\r\nConnection: " + (keep ? "keep-alive" : "close") + "\r\n\r\n");
        s.Write(b, 0, b.Length);
    }
}
