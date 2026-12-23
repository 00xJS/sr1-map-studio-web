// The desktop version finds the player's game by itself (docs/DESKTOP.md): the Saints Reborn folder, whose packfiles
// the page reads by byte range and whose dist\maps it installs maps into, and the SR1 Map Studio package its data pack
// comes from. The page can only read the packfiles, the maps and that package, and only write map files inside
// dist\maps: this never touches the rest of the game.
//
// Compiled with the C# 5 compiler that comes with Windows. GPL-3.0-or-later, see LICENSE.txt.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

class Game
{
    const string Packs = @"dist\game\packfiles", Needed = "misc2.vpp_xbox2";
    /// What a map is made of. Nothing Windows would run.
    static readonly Regex MapFile = new Regex(@"(_xbox2|\.(cts|xtbl|txt|tga|png|json))$", RegexOptions.IgnoreCase);
    /// Files each export names from their contents, so the last one's are left over (src/lib/install.ts SURFACE_PAIR).
    static readonly Regex Leftover = new Regex(@"^sf_[0-9a-f]{12}\.(bbchunk|peg)_xbox2$", RegexOptions.IgnoreCase);
    static readonly Regex Package = new Regex(@"^SR1_(Map_)?Studio_v1\.1[35].*$", RegexOptions.IgnoreCase);

    readonly string home, remembered;
    readonly bool look;
    readonly ManualResetEvent done = new ManualResetEvent(false);
    string root;
    string[] package = new string[0];
    string packageName;

    /// `look` off (the tests): only a folder already remembered.
    public Game(string home, string data, bool look)
    {
        this.home = home;
        this.look = look;
        remembered = Path.Combine(data, "game-folder.txt");
        Thread t = new Thread(delegate() { try { Find(); } catch (Exception) { } finally { done.Set(); } });
        t.IsBackground = true;
        t.Start();
    }

    // ---------------- finding it ----------------

    void Find()
    {
        string was = null;
        try { if (File.Exists(remembered)) was = File.ReadAllText(remembered, Encoding.UTF8).Trim(); } catch (Exception) { }
        root = Install(was);
        if (look)
            foreach (string f in Places())
            {
                if (root != null) break;
                root = Install(f);
                // Kept, so a second copy put on the PC later doesn't take its place. (A folder remembered before stays
                // remembered: its drive may only be unplugged.)
                if (root != null && string.IsNullOrEmpty(was)) Remember();
            }
        FindPackage();
    }

    /// The Saints Reborn folder at (or just inside, or just above) a folder, or null.
    static string Install(string f)
    {
        if (string.IsNullOrEmpty(f)) return null;
        try
        {
            f = Path.GetFullPath(f);
            for (string up = f; up != null; up = Path.GetDirectoryName(up))
            {
                if (File.Exists(Path.Combine(up, Packs, Needed))) return up;
                // Only the folders that are the game's own are climbed out of.
                string n = Path.GetFileName(up).ToLowerInvariant();
                if (n != "dist" && n != "game" && n != "packfiles" && n != "maps") break;
            }
            // Unzipped into a folder of its own name.
            foreach (string d in Folders(f, "*saints*")) if (File.Exists(Path.Combine(d, Packs, Needed))) return d;
        }
        catch (Exception) { }
        return null;
    }

    void Remember() { try { File.WriteAllText(remembered, root, Encoding.UTF8); } catch (Exception) { } }

    static string[] Folders(string f, string like) { try { return Directory.GetDirectories(f, like); } catch (Exception) { return new string[0]; } }

    static IEnumerable<string> Personal()
    {
        string me = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        yield return Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
        yield return Path.Combine(me, "Downloads");
        yield return Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
        yield return Path.Combine(me, "Games");
        yield return me;
    }

    IEnumerable<string> Above() { for (string up = home.TrimEnd('\\'); up != null; up = Path.GetDirectoryName(up)) yield return up; }

    /// Where to look, likeliest first. Only folders whose name says so are opened, one level down: no search of the disk.
    IEnumerable<string> Places()
    {
        // Map Studio unzipped inside the game's folder.
        foreach (string up in Above()) yield return up;
        List<string> shelves = new List<string>();
        foreach (DriveInfo d in DriveInfo.GetDrives())
        {
            bool ok = false;
            try { ok = d.DriveType == DriveType.Fixed && d.IsReady; } catch (Exception) { }
            if (!ok) continue;
            foreach (string s in new string[] { "Games", "", "Program Files", "Program Files (x86)" }) shelves.Add(Path.Combine(d.Name, s));
        }
        shelves.AddRange(Personal());
        shelves.Add(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData));
        shelves.Add(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs"));
        foreach (string s in shelves)
        {
            // "SaintsReborn" before "SaintsReborn-test" or "SaintsReborn old": copies have more in their names.
            string[] all = Folders(s, "*saints*");
            Array.Sort(all, delegate(string a, string b) { return a.Length != b.Length ? a.Length - b.Length : string.CompareOrdinal(a, b); });
            foreach (string f in all) yield return f;
        }
        // Somewhere else, but running now.
        foreach (Process p in Process.GetProcessesByName("saintsrow"))
        {
            string exe = null;
            try { exe = p.MainModule.FileName; } catch (Exception) { }
            if (exe != null) yield return Path.GetDirectoryName(exe);
        }
    }

    /// The SR1 Map Studio package (v1.13 or v1.15), zipped or not, beside Map Studio or where downloads go.
    void FindPackage()
    {
        List<string> shelves = new List<string>(Above());
        if (look) { shelves.AddRange(Personal()); if (root != null) shelves.Add(root); }
        string folder = null, zip = null;
        foreach (string s in shelves)
        {
            string[] all;
            try { all = Directory.GetFileSystemEntries(s, "SR1_*"); } catch (Exception) { continue; }
            // v1.15 before v1.13: it has more in it.
            Array.Sort(all, StringComparer.OrdinalIgnoreCase);
            Array.Reverse(all);
            foreach (string f in all)
            {
                if (!Package.IsMatch(Path.GetFileName(f))) continue;
                if (Directory.Exists(f)) { if (folder == null) folder = f; }
                else if (zip == null && f.EndsWith(".zip", StringComparison.OrdinalIgnoreCase)) zip = f;
            }
            if (folder != null || zip != null) break;
        }
        try
        {
            if (folder != null)
            {
                string[] files = Directory.GetFiles(folder, "*", SearchOption.AllDirectories);
                if (files.Length > 0 && files.Length < 20000) { package = files; packageName = folder; return; }
            }
        }
        catch (Exception) { }
        if (zip != null) { package = new string[] { zip }; packageName = zip; }
    }

    /// Lets the player show where the game is, in a window of this program's own: null when they did, "" when they
    /// cancelled, else what is wrong with the folder.
    public string Choose()
    {
        done.WaitOne();
        string picked = null;
        Thread t = new Thread(delegate()
        {
            using (Form front = new Form { TopMost = true, ShowInTaskbar = false, Opacity = 0 })
            using (FolderBrowserDialog d = new FolderBrowserDialog { Description = "Choose your Saints Reborn folder.", ShowNewFolderButton = false })
            {
                front.Show();
                if (root != null) d.SelectedPath = root;
                if (d.ShowDialog(front) == DialogResult.OK) picked = d.SelectedPath;
            }
        });
        t.SetApartmentState(ApartmentState.STA);
        t.Start();
        t.Join();
        if (picked == null) return "";
        string found = Install(picked);
        if (found == null) return "Saints Reborn isn't in \"" + Path.GetFileName(picked) + "\". Choose the folder that has \"dist\" in it.";
        root = found;
        Remember();
        if (package.Length == 0) FindPackage();
        return null;
    }

    // ---------------- what the page may see ----------------

    /// Not looked for and not known (--no-game): the page then has folders picked in the browser, as the site does.
    public bool Off { get { done.WaitOne(); return !look && root == null; } }

    public string Status()
    {
        done.WaitOne();
        Dictionary<string, object> d = new Dictionary<string, object>();
        if (root != null)
        {
            Dictionary<string, object> packs = new Dictionary<string, object>();
            foreach (FileInfo f in new DirectoryInfo(Path.Combine(root, Packs)).GetFiles("*.vpp_xbox2"))
                packs[f.Name.ToLowerInvariant()] = new Dictionary<string, object> { { "size", f.Length }, { "modified", Ms(f) } };
            d["folder"] = root;
            d["packs"] = packs;
            d["maps"] = Path.Combine(root, @"dist\maps");
        }
        if (packageName != null)
        {
            string top = Directory.Exists(packageName) ? Path.GetDirectoryName(packageName) : Path.GetDirectoryName(package[0]);
            List<object> files = new List<object>();
            foreach (string f in package) files.Add(new Dictionary<string, object> { { "path", f.Substring(top.TrimEnd('\\').Length + 1).Replace('\\', '/') }, { "size", new FileInfo(f).Length } });
            d["package"] = new Dictionary<string, object> { { "name", Path.GetFileName(packageName) }, { "files", files } };
        }
        return Mcp.Json().Serialize(d);
    }

    static long Ms(FileInfo f) { return (long)(f.LastWriteTimeUtc - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds; }

    /// The file behind an address the page may read, or null: "pack/<name>", "package/<number>" or "map/<path>".
    public string Readable(string what)
    {
        done.WaitOne();
        int slash = what.IndexOf('/');
        if (slash < 1) return null;
        string kind = what.Substring(0, slash), rest = what.Substring(slash + 1);
        string file = null;
        int n;
        if (kind == "pack" && root != null && Regex.IsMatch(rest, @"^[\w.-]+\.vpp_xbox2$", RegexOptions.IgnoreCase)) file = Path.Combine(root, Packs, rest);
        else if (kind == "package" && int.TryParse(rest, out n) && n >= 0 && n < package.Length) file = package[n];
        else if (kind == "map") file = InMaps(rest, 2);
        return file != null && File.Exists(file) ? file : null;
    }

    static readonly Regex Plain = new Regex(@"^[^\\/:*?""<>|\x00-\x1f]{1,120}$"), Device = new Regex(@"^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$", RegexOptions.IgnoreCase);

    /// A path under dist\maps, or null when it isn't a plain one with at least `least` parts.
    string InMaps(string rel, int least)
    {
        if (root == null) return null;
        string[] parts = rel.Length == 0 ? new string[0] : rel.Split('/');
        if (parts.Length < least || parts.Length > 6) return null;
        foreach (string p in parts) if (!Plain.IsMatch(p) || p.TrimEnd('.', ' ') != p || Device.IsMatch(p)) return null;
        string maps = Path.GetFullPath(Path.Combine(root, @"dist\maps")), full = Path.GetFullPath(Path.Combine(maps, string.Join("\\", parts)));
        return full == maps || full.StartsWith(maps + "\\", StringComparison.OrdinalIgnoreCase) ? full : null;
    }

    /// What is in a folder under dist\maps, as JSON; null when there is no such folder.
    public string List(string rel)
    {
        done.WaitOne();
        string dir = InMaps(rel, 0);
        if (dir == null || !Directory.Exists(dir)) return null;
        List<object> all = new List<object>();
        foreach (FileSystemInfo f in new DirectoryInfo(dir).GetFileSystemInfos())
        {
            FileInfo file = f as FileInfo;
            Dictionary<string, object> e = new Dictionary<string, object> { { "name", f.Name }, { "kind", file == null ? "directory" : "file" } };
            if (file != null) { e["size"] = file.Length; e["modified"] = Ms(file); }
            all.Add(e);
        }
        return Mcp.Json().Serialize(all);
    }

    /// Writes a map's file, whole or not at all. False when it isn't one that may be written.
    public bool Write(string rel, byte[] bytes)
    {
        done.WaitOne();
        string file = InMaps(rel, 2);
        if (file == null) return false;
        // Something else a map's folder holds (a picture, notes), given back as it is with the rest: already done.
        if (!MapFile.IsMatch(file)) return File.Exists(file) && new FileInfo(file).Length == bytes.Length && Same(File.ReadAllBytes(file), bytes);
        Directory.CreateDirectory(Path.GetDirectoryName(file));
        string temp = file + ".new";
        File.WriteAllBytes(temp, bytes);
        // In one step, so there is always a whole file there: the old one or the new one.
        for (int i = 0; ; i++)
        {
            try { if (File.Exists(file)) File.Replace(temp, file, null); else File.Move(temp, file); return true; }
            catch (Exception e)
            {
                // A virus scanner can hold a file for a moment.
                if (i < 8 && (e is IOException || e is UnauthorizedAccessException)) { System.Threading.Thread.Sleep(250); continue; }
                if (File.Exists(file)) try { File.Delete(temp); } catch (Exception) { }
                throw;
            }
        }
    }

    static bool Same(byte[] a, byte[] b) { for (int i = 0; i < a.Length; i++) if (a[i] != b[i]) return false; return true; }

    public bool Remove(string rel)
    {
        done.WaitOne();
        string file = InMaps(rel, 3);
        if (file == null || !Leftover.IsMatch(Path.GetFileName(file)) || !File.Exists(file)) return false;
        File.Delete(file);
        return true;
    }
}
