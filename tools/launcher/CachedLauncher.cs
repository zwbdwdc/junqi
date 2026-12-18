using System;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Collections.Generic;
using System.Diagnostics;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

public sealed class PayloadFile { public string name; public long size; public string sha256; }
public sealed class Payload { public string version; public string executable; public string sha256; public List<PayloadFile> files; public PayloadFile legacyLoader; }
internal sealed class PreparationNotice : IDisposable {
  readonly ManualResetEvent ready = new ManualResetEvent(false), finished = new ManualResetEvent(false);
  readonly Thread thread;
  public static PreparationNotice ShowIfInteractive() { return Environment.GetEnvironmentVariable("ELECTRON_RUN_AS_NODE") == "1" ? null : new PreparationNotice(); }
  PreparationNotice() {
    thread = new Thread(() => {
      try {
        using (var window = new Form()) using (var timer = new System.Windows.Forms.Timer()) {
          window.Text = "军棋 · 正在准备"; window.Width = 430; window.Height = 125;
          window.FormBorderStyle = FormBorderStyle.FixedDialog; window.ControlBox = false;
          window.ShowInTaskbar = false; window.ShowIcon = false; window.StartPosition = FormStartPosition.CenterScreen;
          window.Controls.Add(new Label { Text = "正在准备军棋，首次打开请稍候…", Dock = DockStyle.Fill, TextAlign = System.Drawing.ContentAlignment.MiddleCenter });
          window.Shown += (sender, args) => ready.Set();
          window.FormClosing += (sender, args) => { if (!finished.WaitOne(0)) args.Cancel = true; };
          timer.Interval = 100; timer.Tick += (sender, args) => { if (finished.WaitOne(0)) window.Close(); };
          timer.Start(); Application.Run(window);
        }
      } finally { ready.Set(); }
    });
    thread.IsBackground = true; thread.SetApartmentState(ApartmentState.STA); thread.Start(); ready.WaitOne(2000);
  }
  public void Dispose() { finished.Set(); if (thread.Join(3000)) { ready.Dispose(); finished.Dispose(); } }
}
internal static class CachedLauncher {
  static readonly Assembly Assembly = Assembly.GetExecutingAssembly();
  sealed class PayloadMissingException : Exception { }
  static string cacheRoot, key, payloadFile, originalLauncher, needsFile;
  static Payload payload;
  static string Hash(Stream stream) { using (var hash = SHA256.Create()) return BitConverter.ToString(hash.ComputeHash(stream)).Replace("-", "").ToLowerInvariant(); }
  static string HashFile(string file) { using (var stream = File.OpenRead(file)) return Hash(stream); }
  static Stream OpenPayload() { if (!File.Exists(payloadFile)) throw new PayloadMissingException(); return File.OpenRead(payloadFile); }
  static string Inside(string root, string relative) {
    if (Path.IsPathRooted(relative) || relative.Contains(":")) throw new IOException("运行文件路径无效。");
    string full = Path.GetFullPath(Path.Combine(root, relative.Replace('/', Path.DirectorySeparatorChar)));
    if (!full.StartsWith(Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) throw new IOException("运行文件路径越界。");
    return full;
  }
  static void NoLinks(string location) {
    var current = new DirectoryInfo(Path.GetFullPath(location));
    while (current != null) {
      if (current.Exists && (current.Attributes & FileAttributes.ReparsePoint) != 0) throw new IOException("运行目录不能是目录链接：" + current.FullName);
      current = current.Parent;
    }
  }
  static void CheckTree(string directory) {
    NoLinks(directory);
    foreach (string item in Directory.EnumerateFileSystemEntries(directory)) {
      var attr = File.GetAttributes(item);
      if ((attr & FileAttributes.ReparsePoint) != 0) throw new IOException("运行目录包含链接，已停止读取。");
      if ((attr & FileAttributes.Directory) != 0) CheckTree(item);
    }
  }
  static bool Matches(string directory, PayloadFile file) {
    string name = Inside(directory, file.name);
    return File.Exists(name) && new FileInfo(name).Length == file.size && HashFile(name) == file.sha256;
  }
  static bool KnownTree(string directory, string marker) {
    if (!Directory.Exists(directory)) return false;
    CheckTree(directory);
    var expected = new HashSet<string>(payload.files.Select(file => Inside(directory, file.name)), StringComparer.OrdinalIgnoreCase);
    string stamp = Path.Combine(directory, ".junqi-runtime");
    if (!File.Exists(stamp) || File.ReadAllText(stamp) != marker) return false;
    expected.Add(stamp);
    // Some existing installations contain Electron's original optional loader.
    // Leave it untouched. An unknown extra DLL must still fail verification.
    if (payload.legacyLoader != null && Matches(directory, payload.legacyLoader)) {
      expected.Add(Inside(directory, payload.legacyLoader.name));
    }
    return !Directory.EnumerateFiles(directory, "*", SearchOption.AllDirectories).Any(file => !expected.Contains(file));
  }
  static bool Valid(string directory) {
    return KnownTree(directory, key) && payload.files.All(file => Matches(directory, file));
  }
  static void RemoveOwned(string directory) {
    string full = Path.GetFullPath(directory);
    if (!full.StartsWith(cacheRoot.TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) throw new IOException("拒绝清理运行目录以外的路径。");
    if (Directory.Exists(full)) { CheckTree(full); Directory.Delete(full, true); }
  }
  static void RequireIdle(string directory) {
    if (!Directory.Exists(directory)) return;
    CheckTree(directory);
    // The launcher lock may be gone after a crash while Electron survives.
    // Loaded executable images cannot be opened exclusively for writing.
    foreach (string executable in Directory.GetFiles(directory, "*.exe")) {
      try { using (var idle = new FileStream(executable, FileMode.Open, FileAccess.ReadWrite, FileShare.None)) { } }
      catch (IOException) { throw new IOException("军棋仍在运行，暂不能替换运行文件。请关闭军棋后重试。"); }
    }
  }
  static string Quote(string value) {
    if (value.Length > 0 && !value.Any(c => char.IsWhiteSpace(c) || c == '"')) return value;
    var result = new StringBuilder("\""); int slashes = 0;
    foreach (char c in value) {
      if (c == '\\') { slashes++; continue; }
      result.Append('\\', c == '"' ? slashes * 2 + 1 : slashes); result.Append(c); slashes = 0;
    }
    return result.Append('\\', slashes * 2).Append('"').ToString();
  }
  static void Extract(ZipArchiveEntry entry, string stage) {
    string destination = Inside(stage, entry.FullName);
    Directory.CreateDirectory(Path.GetDirectoryName(destination));
    using (var source = entry.Open())
    using (var target = new FileStream(destination, FileMode.CreateNew, FileAccess.Write, FileShare.None))
      source.CopyTo(target);
  }
  // Upgrade an idle installation with matching libraries. Stage and verify
  // changed application files first. Never rewrite a DLL during this update.
  static bool UpdateFiles(string source, string directory, string stage, ZipArchive zip) {
    string name = Path.GetFileName(source);
    if (!KnownTree(source, name) && (source == directory || !KnownTree(source, key))) return false;
    var changed = payload.files.Where(file => !Matches(source, file)).ToList();
    if (changed.Any(file => file.name.EndsWith(".dll", StringComparison.OrdinalIgnoreCase))) return false;
    RequireIdle(source);
    foreach (var file in changed) {
      var entry = zip.GetEntry(file.name);
      if (entry == null) throw new IOException("程序安装包缺少运行文件。");
      Extract(entry, stage);
      if (!Matches(stage, file)) throw new IOException("更新文件未通过校验。");
    }
    var updates = changed.Select(file => file.name).ToList();
    if (source != directory) {
      File.WriteAllText(Inside(stage, ".junqi-runtime"), key);
      updates.Add(".junqi-runtime");
    }
    var undo = new Stack<Action>();
    try {
      foreach (string relative in updates) {
        string target = Inside(source, relative), fresh = Inside(stage, relative);
        Directory.CreateDirectory(Path.GetDirectoryName(target));
        if (File.Exists(target)) {
          string backup = Inside(stage, "rollback-" + Guid.NewGuid().ToString("N"));
          File.Replace(fresh, target, backup);
          undo.Push(() => File.Replace(backup, target, null));
        } else {
          File.Move(fresh, target);
          undo.Push(() => File.Move(target, fresh));
        }
      }
      if (!Valid(source)) throw new IOException("更新后的运行文件未通过校验。");
      if (source != directory) Directory.Move(source, directory);
      return true;
    } catch {
      while (undo.Count != 0) undo.Pop()();
      throw;
    }
  }
  static bool TryReuse(string directory, string stage, ZipArchive zip) {
    if (Directory.Exists(directory)) return UpdateFiles(directory, directory, stage, zip);
    var candidates = Directory.GetDirectories(cacheRoot)
      .Where(path => Regex.IsMatch(Path.GetFileName(path), @"^\d+\.\d+\.\d+-[a-f0-9]{16}$"))
      .OrderByDescending(path => Directory.GetLastWriteTimeUtc(path));
    foreach (string source in candidates) {
      string lockPath = Inside(cacheRoot, Path.GetFileName(source) + ".lock");
      if (!File.Exists(lockPath) || (File.GetAttributes(lockPath) & FileAttributes.ReparsePoint) != 0) continue;
      FileStream exclusive;
      try { exclusive = new FileStream(lockPath, FileMode.Open, FileAccess.ReadWrite, FileShare.None); }
      catch (IOException) { continue; }
      using (exclusive) {
        if (UpdateFiles(source, directory, stage, zip)) return true;
      }
    }
    return false;
  }
  static FileStream Prepare(string directory) {
    string lockPath = Inside(cacheRoot, key + ".lock");
    foreach (string abandoned in Directory.GetDirectories(cacheRoot, key + ".staging-*"))
      if (Regex.IsMatch(Path.GetFileName(abandoned), "^" + Regex.Escape(key) + @"\.staging-[a-f0-9]{32}$")) RemoveOwned(abandoned);
    if (File.Exists(lockPath) && (File.GetAttributes(lockPath) & FileAttributes.ReparsePoint) != 0) throw new IOException("运行锁文件无效。");
    if (!Valid(directory)) {
      // Exclusive access fails while any launcher still owns the old runtime.
      FileStream repair;
      try { repair = new FileStream(lockPath, FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None); }
      catch (IOException) { throw new IOException("军棋运行文件需要修复。请先关闭正在运行的军棋，再重新打开。"); }
      using (repair) {
        RequireIdle(directory);
        string stage = Inside(cacheRoot, key + ".staging-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(stage);
        try {
          using (var stream = OpenPayload()) using (var notice = PreparationNotice.ShowIfInteractive()) {
            if (Hash(stream) != payload.sha256) throw new IOException("程序安装包校验失败，请重新下载军棋。");
            stream.Position = 0;
            using (var zip = new ZipArchive(stream, ZipArchiveMode.Read)) {
              if (!TryReuse(directory, stage, zip)) {
                var files = payload.files.ToDictionary(file => file.name, StringComparer.Ordinal);
                foreach (var entry in zip.Entries) {
                  if (entry.FullName.EndsWith("/")) continue;
                  if (!files.ContainsKey(entry.FullName)) throw new IOException("程序安装包包含未知文件。");
                  Extract(entry, stage);
                }
                File.WriteAllText(Path.Combine(stage, ".junqi-runtime"), key);
                if (!Valid(stage)) throw new IOException("运行文件校验失败，请重新下载军棋。");
                RemoveOwned(directory);
                Directory.Move(stage, directory);
              }
            }
          }
        } finally { if (Directory.Exists(stage)) RemoveOwned(stage); }
      }
    }
    if (!File.Exists(lockPath)) using (File.Create(lockPath)) { }
    return new FileStream(lockPath, FileMode.Open, FileAccess.Read, FileShare.Read);
  }
  static void CleanOld() {
    // Retain current plus one prior runtime. In-use runtimes are always kept.
    var old = Directory.GetDirectories(cacheRoot).Where(directory => Regex.IsMatch(Path.GetFileName(directory), @"^\d+\.\d+\.\d+-[a-f0-9]{16}$") && Path.GetFileName(directory) != key)
      .OrderByDescending(directory => Directory.GetLastWriteTimeUtc(directory)).Skip(1);
    foreach (string directory in old) {
      try {
        string name = Path.GetFileName(directory), marker = Path.Combine(directory, ".junqi-runtime");
        NoLinks(directory);
        if (!File.Exists(marker) || File.ReadAllText(marker) != name) continue;
        using (var exclusive = new FileStream(Inside(cacheRoot, name + ".lock"), FileMode.Open, FileAccess.ReadWrite, FileShare.None)) { RequireIdle(directory); RemoveOwned(directory); }
      } catch (IOException) { } catch (UnauthorizedAccessException) { }
    }
  }
  static int Failure(Exception error) {
    if (Environment.GetEnvironmentVariable("ELECTRON_RUN_AS_NODE") == "1") {
      // An NSIS GUI parent may not provide console handles. Reporting must
      // never replace the actual startup failure with an unhandled exception.
      try { Console.Error.WriteLine(error.Message); } catch (IOException) { }
    } else MessageBox.Show(error.Message, "军棋无法启动", MessageBoxButtons.OK, MessageBoxIcon.Error);
    return 1;
  }
  [STAThread]
  static int Main(string[] args) {
    try {
      if (args.Length < 4 || args[0] != "--junqi-launcher-bootstrap") throw new IOException("请从军棋主程序启动。");
      originalLauncher = Path.GetFullPath(args[1]); needsFile = Path.GetFullPath(args[2]); payloadFile = Path.GetFullPath(args[3]); args = args.Skip(4).ToArray();
      using (var reader = new StreamReader(Assembly.GetManifestResourceStream("payload.json"), Encoding.UTF8)) payload = new JavaScriptSerializer().Deserialize<Payload>(reader.ReadToEnd());
      if (!Regex.IsMatch(payload.version, @"^\d+\.\d+\.\d+$") || !Regex.IsMatch(payload.sha256, "^[a-f0-9]{64}$")) throw new IOException("程序版本信息无效。");
      key = payload.version + "-" + payload.sha256.Substring(0, 16);
      cacheRoot = Path.GetFullPath(Environment.GetEnvironmentVariable("JUNQI_RUNTIME_CACHE_ROOT") ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "JunqiRuntime"));
      if (cacheRoot.Length > Path.GetPathRoot(cacheRoot).Length) cacheRoot = cacheRoot.TrimEnd(Path.DirectorySeparatorChar);
      NoLinks(cacheRoot); Directory.CreateDirectory(cacheRoot);
      string directory = Inside(cacheRoot, key), identity;
      using (var memory = new MemoryStream(Encoding.UTF8.GetBytes(cacheRoot.ToLowerInvariant()))) identity = Hash(memory);
      using (var mutex = new Mutex(false, "Local\\JunqiRuntime-" + identity)) {
        bool held = false; FileStream use = null;
        try {
          try { held = mutex.WaitOne(60000); } catch (AbandonedMutexException) { held = true; }
          if (!held) throw new IOException("另一份军棋正在准备运行文件，请稍后重试。");
          use = Prepare(directory);
        } finally { if (held) mutex.ReleaseMutex(); }
        using (use) {
          var start = new ProcessStartInfo(Inside(directory, payload.executable), string.Join(" ", args.Select(Quote).ToArray()));
          string launcher = originalLauncher;
          start.UseShellExecute = false; start.WorkingDirectory = directory;
          start.EnvironmentVariables["PORTABLE_EXECUTABLE_FILE"] = launcher;
          start.EnvironmentVariables["PORTABLE_EXECUTABLE_DIR"] = Path.GetDirectoryName(launcher);
          start.EnvironmentVariables["PORTABLE_EXECUTABLE_APP_FILENAME"] = Path.GetFileNameWithoutExtension(payload.executable);
          using (var child = Process.Start(start)) {
            child.WaitForExit(); int code = child.ExitCode; bool cleaning = false;
            try { try { cleaning = mutex.WaitOne(0); } catch (AbandonedMutexException) { cleaning = true; } if (cleaning) CleanOld(); }
            finally { if (cleaning) mutex.ReleaseMutex(); }
            return code;
          }
        }
      }
    } catch (PayloadMissingException) { try { File.WriteAllText(needsFile, payload.sha256); return 0; } catch (Exception error) { return Failure(error); }
    } catch (Exception error) { return Failure(error); }
  }
}
