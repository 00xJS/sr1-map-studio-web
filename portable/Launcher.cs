// SR1 Map Studio, portable version: the small Windows program that opens it.
//
// It hands the files in app\ (the site's own build) to this PC only, on 127.0.0.1, and opens them in a window of
// their own in Microsoft Edge (or Google Chrome), with that window's storage in data\ next to the program. Maps stay
// in the folder, and nothing is installed. When the window closes, so does this. It only ever reads app\: no request
// can write a file or read one anywhere else, and it makes no connection to the internet.
//
// Compiled by scripts/build-portable.mjs with the C# 5 compiler that comes with Windows, so nothing newer than C# 5.
// Copyright (C) the SR1 Map Studio authors. GPL-3.0-or-later, see LICENSE.txt.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("SR1 Map Studio (portable)")]
[assembly: AssemblyProduct("SR1 Map Studio")]
[assembly: AssemblyCopyright("GPL-3.0-or-later")]

static class Launcher
{
    const string Name = "SR1 Map Studio";
    // The browser files maps under this address, port included: another port would show none of them.
    const int DefaultPort = 41873;

    static bool quiet;

    [STAThread]
    static int Main(string[] args)
    {
        int port = DefaultPort;
        bool window = true;
        string extra = "";
        // For the tests: --port N, --no-window (serve until stopped, say problems on stderr), --browser-args "...".
        for (int i = 0; i < args.Length; i++)
        {
            if (args[i] == "--no-window") { window = false; quiet = true; }
            else if (args[i] == "--port" && i + 1 < args.Length) int.TryParse(args[++i], out port);
            else if (args[i] == "--browser-args" && i + 1 < args.Length) extra = " " + args[++i];
        }

        string root = AppDomain.CurrentDomain.BaseDirectory;
        string app = Path.Combine(root, "app"), data = Path.Combine(root, "data");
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

        string id = FolderId(root);
        FileServer server = new FileServer(app, port, id);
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

        if (!window) { Thread.Sleep(Timeout.Infinite); return 0; }

        Process browser = OpenWindow(data, port, extra);
        if (browser == null) return RunInTray(port);
        browser.WaitForExit();
        // The browser may have handed the window to a copy of itself: stay until nothing holds the storage folder.
        while (InUse(data)) Thread.Sleep(500);
        return 0;
    }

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
    static string AskWhoIsThere(int port)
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
            + " --disk-cache-size=8000000 --disable-background-networking --disable-component-update --disable-features=msImplicitSignin,Translate --hide-crash-restore-bubble" + extra;
        ProcessStartInfo s = new ProcessStartInfo(exe, a);
        s.UseShellExecute = false;
        try { return Process.Start(s); } catch (Exception) { return null; }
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
            icon.ShowBalloonTip(8000, Name, "Map Studio is open in your browser. To close it, right-click this icon and choose Quit. Edge or Chrome can also put maps straight into your game.", ToolTipIcon.Info);
            Application.Run();
        }
        return 0;
    }
}

/// Reads files out of one folder for this PC. GET and HEAD only.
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

    readonly string root, id;
    readonly int port;
    TcpListener listener;

    public FileServer(string folder, int port, string id)
    {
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
                while (Answer(s)) { }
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
    bool Answer(Stream s)
    {
        string first = ReadLine(s);
        if (string.IsNullOrEmpty(first)) return false;
        string host = null, match = null;
        bool body = false, close = false;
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
            else if (k == "transfer-encoding" || (k == "content-length" && v != "0")) body = true;
        }
        string[] p = first.Split(' ');
        bool head = p[0] == "HEAD";
        // A request with a body isn't read, so the connection can't be used again.
        bool keep = !close && !body;
        // Another site can point its own name at this PC, but not make the browser say it asked for 127.0.0.1.
        if (host != "127.0.0.1:" + port && host != "localhost:" + port) return Say(s, "403 Forbidden", "Not for this address.", head, false);
        if (p.Length < 2 || (p[0] != "GET" && !head)) return Say(s, "405 Method Not Allowed", "This only reads files.", head, false);

        string path = p[1].Split('?', '#')[0];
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

    bool Say(Stream s, string status, string text, bool head, bool keep)
    {
        byte[] b = Encoding.UTF8.GetBytes(text);
        Head(s, status, "Content-Type: text/plain; charset=utf-8\r\nCache-Control: no-store", b.Length, keep);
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
