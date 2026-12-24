// The desktop version's update (docs/DESKTOP.md): asks GitHub for the newest desktop release when the player presses the
// button (or has turned on asking at start), downloads its zip, checks it against the checksum GitHub gives, and swaps
// the program's files once the window has closed. data\ (the player's maps) is never touched. This is the only thing in the
// program that connects to the internet.
//
// Compiled with the C# 5 compiler that comes with Windows. GPL-3.0-or-later, see LICENSE.txt.
using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Reflection;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Threading;

class Updater
{
    public const string Repo = "00xJS/sr1-map-studio-web";
    public const string DefaultFeed = "https://api.github.com/repos/" + Repo + "/releases?per_page=100";
    const string Top = "SR1 Map Studio/", Exe = "SR1 Map Studio.exe";
    const long Biggest = 400L * 1024 * 1024, BiggestUnzipped = 1200L * 1024 * 1024;

    readonly string root, feed;
    readonly object gate = new object();
    // idle, checking, current, available, none, downloading, ready, error
    string state = "idle", error = "", latest = "", notes = "", page = "", sum = "", zipUrl = "";
    long size, got;

    public Updater(string root, string feed) { this.root = root; this.feed = feed ?? DefaultFeed; }

    static Version Mine { get { Version v = Assembly.GetExecutingAssembly().GetName().Version; return new Version(v.Major, v.Minor, v.Build); } }
    string Staged { get { return Path.Combine(root, "update-new"); } }
    public bool Ready { get { lock (gate) return state == "ready"; } }

    public string Status()
    {
        lock (gate)
        {
            Dictionary<string, object> d = new Dictionary<string, object>();
            d["version"] = Mine.ToString();
            d["program"] = Path.Combine(root, Exe);
            d["state"] = state;
            if (error.Length > 0) d["error"] = error;
            if (latest.Length > 0) { d["latest"] = latest; d["notes"] = notes; d["page"] = page; d["size"] = size; d["got"] = got; }
            return Mcp.Json().Serialize(d);
        }
    }

    bool Begin(string next, params string[] from)
    {
        lock (gate)
        {
            if (Array.IndexOf(from, state) < 0) return false;
            state = next;
            error = "";
            return true;
        }
    }

    void Work(string failed, ThreadStart what)
    {
        Thread t = new Thread(delegate()
        {
            try { what(); }
            catch (Exception e) { lock (gate) { state = "error"; error = failed + " " + Plain(e); } }
        });
        t.IsBackground = true;
        t.Start();
    }

    static string Plain(Exception e)
    {
        WebException w = e as WebException;
        if (w == null) return e.Message;
        HttpWebResponse r = w.Response as HttpWebResponse;
        if (r == null) return "Is this PC online?";
        // GitHub answers 60 questions an hour from one address.
        return (int)r.StatusCode == 403 || (int)r.StatusCode == 429 ? "GitHub is busy. Try again in an hour." : "GitHub answered " + (int)r.StatusCode + ".";
    }

    /// The real feed is GitHub over https. Another one is only for the tests, and only on this PC.
    bool Allowed(string url)
    {
        if (feed == DefaultFeed) return url.StartsWith("https://github.com/" + Repo + "/releases/download/", StringComparison.Ordinal);
        Uri f = new Uri(feed), u = new Uri(url);
        return f.IsLoopback && u.IsLoopback && f.Port == u.Port;
    }

    HttpWebResponse Get(string url, int timeout)
    {
        ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072; // TLS 1.2, which C# 5's own list doesn't name
        HttpWebRequest q = (HttpWebRequest)WebRequest.Create(url);
        q.UserAgent = "SR1-Map-Studio";
        q.Timeout = q.ReadWriteTimeout = timeout;
        HttpWebResponse r = (HttpWebResponse)q.GetResponse();
        if (feed == DefaultFeed && r.ResponseUri.Scheme != "https") { r.Close(); throw new IOException("GitHub sent it to an address that isn't secure."); }
        return r;
    }

    public void Check()
    {
        if (!Begin("checking", "idle", "current", "available", "none", "error")) return;
        Work("Couldn't check for updates.", delegate()
        {
            string text;
            try { using (HttpWebResponse r = Get(feed, 20000)) using (StreamReader s = new StreamReader(r.GetResponseStream())) text = s.ReadToEnd(); }
            catch (WebException e)
            {
                HttpWebResponse r = e.Response as HttpWebResponse;
                // No release has been published.
                if (r != null && r.StatusCode == HttpStatusCode.NotFound) { lock (gate) state = "none"; return; }
                throw;
            }
            object[] all = Mcp.Json().DeserializeObject(text) as object[];
            if (all == null) throw new IOException("GitHub's answer wasn't a list of releases.");
            Dictionary<string, object> d = null, a = null;
            Version best = null;
            foreach (object o in all)
            {
                Dictionary<string, object> r = o as Dictionary<string, object>, z = null;
                Version v = r == null ? null : Desktop(r, out z);
                if (v == null || (best != null && v <= best)) continue;
                best = v;
                d = r;
                a = z;
            }
            // Releases of other things only, or none at all.
            if (best == null) { lock (gate) state = "none"; return; }
            object digest;
            string hash = a.TryGetValue("digest", out digest) && digest is string ? (string)digest : "";
            lock (gate)
            {
                latest = best.ToString();
                notes = d["body"] as string ?? "";
                page = d["html_url"] as string ?? "";
                size = Convert.ToInt64(a["size"]);
                sum = hash;
                zipUrl = (string)a["browser_download_url"];
                got = 0;
                state = best > Mine ? "available" : "current";
            }
        });
    }

    /// The version of a finished desktop release and its zip, or null for any other release: a draft, a test release, or
    /// one of something else. The zip has to carry the same version as the release (desktop.yml names both).
    static Version Desktop(Dictionary<string, object> r, out Dictionary<string, object> zip)
    {
        zip = null;
        object x;
        foreach (string not in new string[] { "draft", "prerelease" }) if (r.TryGetValue(not, out x) && x is bool && (bool)x) return null;
        Match v = Regex.Match(r.TryGetValue("tag_name", out x) ? x as string ?? "" : "", @"^v(\d{1,6}\.\d{1,6}\.\d{1,6})\z");
        object[] files = r.TryGetValue("assets", out x) ? x as object[] : null;
        if (!v.Success || files == null) return null;
        foreach (object o in files)
        {
            Dictionary<string, object> a = o as Dictionary<string, object>;
            if (a == null || !a.TryGetValue("name", out x) || x as string != "SR1-Map-Studio-desktop-" + v.Groups[1].Value + ".zip") continue;
            zip = a;
            return new Version(v.Groups[1].Value);
        }
        return null;
    }

    public void Download()
    {
        if (!Begin("downloading", "available")) return;
        Work("The update didn't download, so nothing has changed.", delegate()
        {
            if (!Allowed(zipUrl)) throw new IOException("It isn't on Map Studio's own GitHub page.");
            if (!sum.StartsWith("sha256:", StringComparison.Ordinal)) throw new IOException("GitHub gave no checksum for it.");
            if (size <= 0 || size > Biggest) throw new IOException("Its size isn't right.");
            Clear(Staged);
            Directory.CreateDirectory(Staged);
            string zip = Path.Combine(Staged, "update.zip");
            using (HttpWebResponse r = Get(zipUrl, 60000))
            using (Stream s = r.GetResponseStream())
            using (FileStream f = File.Create(zip))
            {
                byte[] b = new byte[81920];
                int n;
                while ((n = s.Read(b, 0, b.Length)) > 0)
                {
                    f.Write(b, 0, n);
                    lock (gate) got += n;
                    if (got > size) break;
                }
            }
            string hash;
            using (SHA256 h = SHA256.Create()) using (FileStream f = File.OpenRead(zip)) hash = BitConverter.ToString(h.ComputeHash(f)).Replace("-", "").ToLowerInvariant();
            if (got != size || "sha256:" + hash != sum.ToLowerInvariant()) { Clear(Staged); throw new IOException("It arrived damaged. Try again."); }
            Unzip(zip, Path.Combine(Staged, "files"));
            File.Delete(zip);
            lock (gate) state = "ready";
        });
    }

    /// Unpacks the download, refusing anything that would land outside `to` or on the player's maps.
    static void Unzip(string zip, string to)
    {
        long total = 0;
        string inside = Path.GetFullPath(to) + "\\";
        using (ZipArchive z = ZipFile.OpenRead(zip))
            foreach (ZipArchiveEntry e in z.Entries)
            {
                if (e.FullName.EndsWith("/")) continue;
                string rel = e.FullName.StartsWith(Top, StringComparison.Ordinal) ? e.FullName.Substring(Top.Length) : "";
                string full = Path.GetFullPath(Path.Combine(to, rel.Replace('/', '\\')));
                // Windows takes "data." and "data " for "data" too.
                string first = rel.Split('/')[0].TrimEnd('.', ' ').ToLowerInvariant();
                bool odd = rel.Length == 0 || rel.IndexOfAny(new char[] { ':', '\\' }) >= 0 || first == "" || first == "data" || first.StartsWith("update-");
                if (odd || !full.StartsWith(inside, StringComparison.OrdinalIgnoreCase)) throw new IOException("It holds a file that doesn't belong: " + e.FullName);
                total += e.Length;
                if (total > BiggestUnzipped) throw new IOException("It is far too big.");
                Directory.CreateDirectory(Path.GetDirectoryName(full));
                e.ExtractToFile(full);
            }
        foreach (string need in new string[] { Exe, @"app\index.html", @"app\mcp.json" })
            if (!File.Exists(Path.Combine(to, need))) throw new IOException("It isn't complete (no " + need + ").");
    }

    /// Puts the downloaded files in place, once nothing is reading the old ones. Either all of them change or none do.
    /// Returns what went wrong, or null.
    public string Apply()
    {
        string from = Path.Combine(Staged, "files"), old = Path.Combine(root, "update-old-" + DateTime.UtcNow.Ticks);
        List<string> moved = new List<string>(), placed = new List<string>();
        try
        {
            Directory.CreateDirectory(old);
            List<string> names = new List<string>();
            foreach (string p in Directory.GetFileSystemEntries(from)) names.Add(Path.GetFileName(p));
            // The program last: until then the old one can still put things right.
            names.Sort(delegate(string a, string b) { return (a == Exe ? 1 : 0) - (b == Exe ? 1 : 0); });
            foreach (string n in names)
            {
                string here = Path.Combine(root, n);
                // A running program can be renamed, just not deleted, so this works on this one too.
                if (n == Exe && File.Exists(here))
                {
                    // In one go, so there is never a moment with no program to start.
                    try { File.Replace(Path.Combine(from, n), here, Path.Combine(old, n)); continue; } catch (IOException) { } catch (UnauthorizedAccessException) { }
                }
                if (Directory.Exists(here) || File.Exists(here)) { Move(here, Path.Combine(old, n)); moved.Add(n); }
                Move(Path.Combine(from, n), here);
                placed.Add(n);
            }
        }
        catch (Exception e)
        {
            placed.Reverse();
            foreach (string n in placed) try { Move(Path.Combine(root, n), Path.Combine(from, n)); } catch (Exception) { }
            moved.Reverse();
            foreach (string n in moved) try { Move(Path.Combine(old, n), Path.Combine(root, n)); } catch (Exception) { }
            return e.Message;
        }
        Clear(Staged);
        return null;
    }

    static void Move(string a, string b)
    {
        for (int i = 0; ; i++)
        {
            try { if (Directory.Exists(a)) Directory.Move(a, b); else File.Move(a, b); return; }
            // A virus scanner or a closing browser can hold a file for a moment.
            catch (IOException) { if (i >= 20) throw; }
            catch (UnauthorizedAccessException) { if (i >= 20) throw; }
            Thread.Sleep(250);
        }
    }

    static void Clear(string folder) { try { if (Directory.Exists(folder)) Directory.Delete(folder, true); } catch (Exception) { } }

    /// At start: puts back an update that was cut off halfway (a power cut), and removes what the last one left.
    public static void Tidy(string root)
    {
        string[] olds;
        try { olds = Directory.GetDirectories(root, "update-old-*"); } catch (Exception) { return; }
        Array.Sort(olds);
        Array.Reverse(olds);
        foreach (string o in olds)
        {
            string app = Path.Combine(root, "app"), was = Path.Combine(o, "app");
            if (!Directory.Exists(app) && Directory.Exists(was)) try { Move(was, app); } catch (Exception) { continue; }
        }
        // Still no program files: what is left may be the only copy, so nothing is removed.
        if (olds.Length > 0 && !Directory.Exists(Path.Combine(root, "app"))) return;
        foreach (string o in olds) Clear(o);
        Clear(Path.Combine(root, "update-new"));
    }
}
