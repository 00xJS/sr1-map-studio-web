// The desktop version's connection for AI apps (docs/DESKTOP.md): the Model Context Protocol, so a player can build
// a map by talking to Claude, LM Studio or any other app that speaks it.
//
//   AI app  --stdio-->  "SR1 Map Studio.exe" --mcp  --HTTP-->  the open Map Studio's /mcp  -->  its window
//   AI app  --------------------------------------- HTTP ---->  the open Map Studio's /mcp  -->  its window
//
// The program answers what a server is and which tools it has (app\mcp.json, written by the build from
// src/mcp/tools.ts). The tools themselves run in the window, on the map that is open there: the window asks for the
// next call and hands back its answer (src/mcp/bridge.ts). Nothing here reads or writes a map, or reaches the internet.
//
// Compiled with the C# 5 compiler that comes with Windows. GPL-3.0-or-later, see LICENSE.txt.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

/// The protocol: one JSON-RPC message in, its answer out (null for a notification).
static class Mcp
{
    /// Protocol versions this speaks, newest first. All it uses (tools, text and pictures) is the same in each.
    static readonly string[] Versions = { "2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05" };

    public static JavaScriptSerializer Json()
    {
        JavaScriptSerializer j = new JavaScriptSerializer();
        j.MaxJsonLength = 64 * 1024 * 1024;
        j.RecursionLimit = 100;
        return j;
    }

    /// `call` runs a tool: its name and arguments as JSON in, the MCP result as JSON out. It throws McpError when it can't.
    public static string Handle(string text, string app, Func<string, string> call)
    {
        JavaScriptSerializer json = Json();
        Dictionary<string, object> m;
        try { m = json.DeserializeObject(text) as Dictionary<string, object>; }
        catch (Exception) { return Error("null", -32700, "That isn't JSON."); }
        if (m == null) return Error("null", -32600, "Send one JSON-RPC message at a time.");
        object id, method;
        bool asks = m.TryGetValue("id", out id) && id != null;
        if (!m.TryGetValue("method", out method) || !(method is string)) return asks && !m.ContainsKey("result") && !m.ContainsKey("error") ? Error(json.Serialize(id), -32600, "No method.") : null;
        if (!asks) return null;
        string tag = json.Serialize(id);
        Dictionary<string, object> p = Get(m, "params") as Dictionary<string, object> ?? new Dictionary<string, object>();
        try
        {
            switch ((string)method)
            {
                case "initialize":
                {
                    string want = Get(p, "protocolVersion") as string;
                    Dictionary<string, object> about = About(app), r = new Dictionary<string, object>();
                    r["protocolVersion"] = Array.IndexOf(Versions, want) >= 0 ? want : Versions[0];
                    r["capabilities"] = new Dictionary<string, object> { { "tools", new Dictionary<string, object>() } };
                    r["serverInfo"] = about["serverInfo"];
                    r["instructions"] = about["instructions"];
                    return Result(tag, json.Serialize(r));
                }
                case "ping": return Result(tag, "{}");
                case "tools/list": return Result(tag, json.Serialize(new Dictionary<string, object> { { "tools", About(app)["tools"] } }));
                case "tools/call":
                {
                    string name = Get(p, "name") as string;
                    bool known = false;
                    foreach (object t in (object[])About(app)["tools"]) if ((string)((Dictionary<string, object>)t)["name"] == name) known = true;
                    if (!known) return Error(tag, -32602, "There is no tool called \"" + name + "\".");
                    Dictionary<string, object> c = new Dictionary<string, object>();
                    c["name"] = name;
                    c["arguments"] = Get(p, "arguments") ?? new Dictionary<string, object>();
                    try { return Result(tag, call(json.Serialize(c))); }
                    // Told to the model as the tool's own answer, so it can say it to the player.
                    catch (McpError e) { return Result(tag, Failed(e.Message)); }
                }
                default: return Error(tag, -32601, "Map Studio doesn't answer \"" + method + "\".");
            }
        }
        catch (Exception e) { return Error(tag, -32603, e.Message); }
    }

    static object Get(Dictionary<string, object> d, string k) { object v; return d.TryGetValue(k, out v) ? v : null; }
    static string Result(string id, string result) { return "{\"jsonrpc\":\"2.0\",\"id\":" + id + ",\"result\":" + result + "}"; }
    static string Error(string id, int code, string text) { return "{\"jsonrpc\":\"2.0\",\"id\":" + id + ",\"error\":{\"code\":" + code + ",\"message\":" + Json().Serialize(text) + "}}"; }
    static string Failed(string text) { return "{\"isError\":true,\"content\":[{\"type\":\"text\",\"text\":" + Json().Serialize(text) + "}]}"; }

    /// app\mcp.json: serverInfo, instructions and tools.
    static Dictionary<string, object> About(string app)
    {
        return (Dictionary<string, object>)Json().DeserializeObject(File.ReadAllText(Path.Combine(app, "mcp.json"), Encoding.UTF8));
    }

    // ---------------- --mcp: started by the AI app, talking over its standard input and output ----------------

    /// One message a line until the AI app closes the pipe. The window is only opened when a tool is first used, so an
    /// AI app that starts its servers with itself doesn't open Map Studio every time.
    public static int Stdio(string app, int port, string id)
    {
        UTF8Encoding utf8 = new UTF8Encoding(false);
        StreamReader input = new StreamReader(Console.OpenStandardInput(), utf8);
        Stream output = Console.OpenStandardOutput();
        object writing = new object();
        int busy = 0;
        string line;
        while ((line = input.ReadLine()) != null)
        {
            string text = line.Trim('\uFEFF', ' ', '\r');
            if (text.Length == 0) continue;
            Interlocked.Increment(ref busy);
            // Each on its own thread: a ping is answered while a map is being built.
            ThreadPool.QueueUserWorkItem(delegate
            {
                try
                {
                    string a = Handle(text, app, delegate(string call) { return Ask(call, port, id); });
                    if (a == null) return;
                    byte[] b = utf8.GetBytes(a.Replace("\r", "").Replace("\n", " ") + "\n");
                    lock (writing) { output.Write(b, 0, b.Length); output.Flush(); }
                }
                catch (Exception) { /* the AI app is gone */ }
                finally { Interlocked.Decrement(ref busy); }
            });
        }
        // Answers still being worked out when the input ended are finished first.
        for (int i = 0; i < 3000 && Thread.VolatileRead(ref busy) > 0; i++) Thread.Sleep(100);
        return 0;
    }

    static readonly object opening = new object();

    /// Hands a call to the running Map Studio, opening it first when it isn't.
    static string Ask(string call, int port, string id)
    {
        lock (opening)
        {
            string there = Launcher.AskWhoIsThere(port);
            if (there == null)
            {
                try { Launcher.Open(Application.ExecutablePath, port == Launcher.DefaultPort ? "" : "--port " + port); }
                catch (Exception) { throw new McpError("Map Studio couldn't be opened. It may be updating: try again in a moment."); }
                for (int i = 0; there == null; i++)
                {
                    if (i > 60) throw new McpError("Map Studio didn't open. Open it yourself, then try again.");
                    Thread.Sleep(500);
                    there = Launcher.AskWhoIsThere(port);
                }
            }
            if (there != id) throw new McpError("Another copy of Map Studio is open, from a different folder. Close it, then try again.");
        }
        HttpWebRequest q = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + Relay.CallPath);
        q.Method = "POST";
        q.Proxy = null;
        q.ContentType = "application/json";
        q.Headers["X-Map-Studio"] = "1";
        q.ServicePoint.Expect100Continue = false;
        q.ServicePoint.ConnectionLimit = 16;
        q.Timeout = q.ReadWriteTimeout = (Relay.LongestCall + 60) * 1000;
        byte[] b = Encoding.UTF8.GetBytes(call);
        try
        {
            using (Stream s = q.GetRequestStream()) s.Write(b, 0, b.Length);
            using (WebResponse r = q.GetResponse())
            using (StreamReader s = new StreamReader(r.GetResponseStream(), Encoding.UTF8)) return s.ReadToEnd();
        }
        catch (WebException e)
        {
            if (e.Response != null) using (StreamReader s = new StreamReader(e.Response.GetResponseStream(), Encoding.UTF8)) throw new McpError(s.ReadToEnd());
            throw new McpError("Map Studio was closed before it answered.");
        }
    }
}

class McpError : Exception { public McpError(string text) : base(text) { } }

/// Calls waiting for the window, and their answers. The window asks for the next one and is held until there is one.
class Relay
{
    public const string CallPath = "/__portable/call", NextPath = "/__portable/next", ReplyPath = "/__portable/reply";
    /// Seconds: the longest a tool may take (a big map with game pieces), how long the window's question is held, how
    /// long a window may be silent before it counts as gone, and how long a call waits for a window to open.
    public const int LongestCall = 300, Hold = 20, Silent = 45, Opening = 60;

    class Call { public int Id; public string Text, Window, Answer; public DateTime Taken; }

    readonly object gate = new object();
    readonly List<Call> calls = new List<Call>();
    readonly Dictionary<string, DateTime> seen = new Dictionary<string, DateTime>();
    int last;
    /// The window that asked last: after a reload, the one before it is gone, whatever it still has waiting here.
    string current;

    /// Runs a call in the window; throws McpError when no window takes it or it closes meanwhile.
    public string Run(string text)
    {
        Call c = new Call { Text = text };
        DateTime start = DateTime.UtcNow;
        lock (gate)
        {
            c.Id = ++last;
            calls.Add(c);
            Monitor.PulseAll(gate);
            try
            {
                for (;;)
                {
                    if (c.Answer != null) return c.Answer;
                    DateTime now = DateTime.UtcNow, heard;
                    if (c.Window == null && (now - start).TotalSeconds > Opening) throw new McpError("Map Studio's window isn't answering. Open its window (or reload it), then try again.");
                    if (c.Window != null && (!seen.TryGetValue(c.Window, out heard) || (now - heard).TotalSeconds > Silent)) throw new McpError("Map Studio's window was closed or reloaded before it finished. Look at the map before trying again: some of it may be done.");
                    if (c.Window != null && (now - c.Taken).TotalSeconds > LongestCall) throw new McpError("That took too long. It may still be finishing in the window: look at the map before trying again.");
                    Monitor.Wait(gate, 1000);
                }
            }
            finally { calls.Remove(c); }
        }
    }

    /// The next call for a window ("7 {...}"), or null when none came while it was held. `gone`: whether it hung up.
    public string Next(string window, Func<bool> gone)
    {
        DateTime end = DateTime.UtcNow.AddSeconds(Hold);
        lock (gate)
        {
            if (current != window) { current = window; Monitor.PulseAll(gate); }
            for (;;)
            {
                if (current != window || gone()) return null;
                seen[window] = DateTime.UtcNow;
                foreach (Call c in calls)
                    if (c.Window == null) { c.Window = window; c.Taken = DateTime.UtcNow; return c.Id + " " + c.Text; }
                int left = (int)(end - DateTime.UtcNow).TotalMilliseconds;
                if (left <= 0) return null;
                Monitor.Wait(gate, Math.Min(left, 1000));
            }
        }
    }

    public bool Reply(int id, string answer)
    {
        lock (gate)
        {
            foreach (Call c in calls) if (c.Id == id && c.Window != null) { c.Answer = answer; Monitor.PulseAll(gate); return true; }
            return false;
        }
    }
}
