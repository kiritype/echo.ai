using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("Echo AI")]
[assembly: AssemblyProduct("Echo AI")]

internal static class Launcher
{
    private static readonly string Root = AppDomain.CurrentDomain.BaseDirectory;
    private static readonly string Runtime = Path.Combine(Root, "runtime");

    private static void Open(string address)
    {
        try { Process.Start(new ProcessStartInfo(address) { UseShellExecute = true }); }
        catch { MessageBox.Show("기본 브라우저 설정을 확인한 뒤 다시 열어 주세요.", "Echo AI"); }
    }

    // Serialize the session-lock notification with commands from the UI thread.
    private static readonly object WriteGate = new object();
    private static void Send(Process child, string command)
    {
        lock (WriteGate) child.StandardInput.WriteLine(command);
    }

    private static System.Threading.Tasks.Task<string> pendingReply;

    private static string Request(Process child, string command, int timeout = 3000)
    {
        // Do not consume a delayed ticket as a status reply, or vice versa.
        if (pendingReply != null && !pendingReply.IsCompleted) return null;
        try {
            Send(child, command);
            pendingReply = child.StandardOutput.ReadLineAsync();
            if (pendingReply.Wait(timeout)) return pendingReply.Result;
        } catch (IOException) {}
          catch (InvalidOperationException) {}
          catch (AggregateException) {}
        return null;
    }

    private static void OpenApp(Process child, string address)
    {
        string ticket = Request(child, "ticket");
        if (ticket == null || !System.Text.RegularExpressions.Regex.IsMatch(ticket, @"^[A-Za-z0-9_-]{22,128}$")) {
            MessageBox.Show("앱을 여는 중입니다. 잠시 후 브라우저 열기를 다시 눌러 주세요.", "Echo AI");
            return;
        }
        Open(address + "#echo=" + ticket);
    }

    private static bool RequestStop(Process child)
    {
        if (child.HasExited) return true;
        string state = Request(child, "status");
        if (state == "idle" || child.HasExited) return true;
        string warning;
        if (state == "downloading")
            warning = "업데이트를 받는 중입니다. 다운로드를 취소하고 종료할까요?";
        else if (state == "busy")
            warning = "진행 중인 작업이 있습니다. 지금 종료하면 답변 작성이나 기억 갱신이 중단될 수 있습니다. 종료할까요?";
        else
            warning = "지금 종료하면 진행 중인 작업이나 업데이트 다운로드가 중단될 수 있습니다. 종료할까요?";
        return MessageBox.Show(warning, "Echo AI", MessageBoxButtons.YesNo,
            MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) == DialogResult.Yes;
    }

    private static void RunTray(Process child, EventWaitHandle again, string address, bool firstSetup)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        using (var icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath))
        using (var context = new TrayContext(icon ?? SystemIcons.Application,
            () => OpenApp(child, address), () => RequestStop(child)))
        using (var timer = new System.Windows.Forms.Timer { Interval = 500 }) {
            var tray = context.Tray;
            tray.Visible = true;
            if (firstSetup)
                tray.ShowBalloonTip(6000, "Echo AI를 시작했습니다",
                    "알림 영역의 Echo AI 아이콘을 오른쪽 클릭하고 ‘브라우저 열기’를 선택하세요.", ToolTipIcon.Info);

            // The browser handles manual checks and downloads. Only watch the startup check.
            string initial = Request(child, "update-start", 100);
            bool watching = initial == null || initial == "checking";
            timer.Tick += delegate {
                if (context.Handling) return;
                if (child.HasExited) {
                    timer.Stop();
                    tray.Visible = false;
                    MessageBox.Show("로컬 서버가 중단되었습니다. Echo를 다시 실행해 주세요.", "Echo AI");
                    context.ExitThread();
                } else if (again.WaitOne(0)) {
                    context.OpenBrowser();
                } else if (watching) {
                    string reply = Request(child, "update-status", 100);
                    if (reply == null || reply == "checking") return;
                    watching = false;
                    var fields = reply.Split('\t');
                    if (fields.Length >= 2 && fields[0] == "available")
                        tray.ShowBalloonTip(8000, "Echo AI " + fields[1],
                            "브라우저의 ⋯ 앱 메뉴에서 새 버전을 받을 수 있습니다.", ToolTipIcon.Info);
                }
            };
            SessionSwitchEventHandler onSwitch = delegate(object sender, SessionSwitchEventArgs e) {
                if (e.Reason != SessionSwitchReason.SessionLock) return;
                try { Send(child, "lock"); }
                catch (IOException) {}
                catch (InvalidOperationException) {}
            };
            SystemEvents.SessionSwitch += onSwitch;
            try {
                timer.Start();
                Application.Run(context);
            } finally {
                timer.Stop();
                SystemEvents.SessionSwitch -= onSwitch;
            }
        }
    }

    private static int Run(string data, EventWaitHandle again, bool probe)
    {
        var info = new ProcessStartInfo {
            FileName = Path.Combine(Runtime, "node.exe"), WorkingDirectory = Runtime,
            Arguments = "--no-global-search-paths server.cjs", CreateNoWindow = true,
            UseShellExecute = false, RedirectStandardInput = true, RedirectStandardOutput = true,
            RedirectStandardError = true, StandardOutputEncoding = Encoding.UTF8
        };
        info.EnvironmentVariables.Remove("NODE_OPTIONS");
        info.EnvironmentVariables.Remove("NODE_PATH");
        info.EnvironmentVariables["SystemRoot"] = Environment.GetFolderPath(Environment.SpecialFolder.Windows);
        info.EnvironmentVariables["NODE_ENV"] = "production";
        info.EnvironmentVariables["ECHO_DATA_DIR"] = data;
        using (var child = new Process { StartInfo = info }) {
            child.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e) {
                if (probe && e.Data != null) Console.Error.WriteLine(e.Data);
            };
            child.Start();
            try {
                child.BeginErrorReadLine();
                var result = child.StandardOutput.ReadLineAsync();
                int port;
                if (!result.Wait(60000) || !Int32.TryParse(result.Result, out port) ||
                    port < 1 || port > 65535 || child.HasExited)
                    throw new Exception("로컬 서버를 시작할 수 없습니다. 압축 해제와 데이터 폴더의 권한을 확인해 주세요.");
                string address = "http://127.0.0.1:" + port + "/";
                if (probe) {
                    // Preserve localized update errors when the probe is run under another code page.
                    Console.SetOut(new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) {
                        AutoFlush = true
                    });
                    Console.WriteLine(address);
                    string command;
                    while ((command = Console.ReadLine()) != null) {
                        if (command == "lock") {
                            Send(child, command);
                            continue;
                        }
                        if (command != "stop" && command != "status" && command != "ticket" &&
                            !command.StartsWith("update-", StringComparison.Ordinal)) break;
                        Send(child, command);
                        string reply = child.StandardOutput.ReadLine();
                        Console.WriteLine(reply);
                        if (reply == "stopping") break;
                    }
                } else RunTray(child, again, address, !File.Exists(Path.Combine(data, "security.json")));
            } finally {
                child.StandardInput.Close();
                if (!child.WaitForExit(10000)) {
                    child.Kill();
                    child.WaitForExit();
                }
            }
            return child.ExitCode;
        }
    }

    [STAThread]
    private static int Main(string[] args)
    {
        bool probe = args.Length == 1 && args[0] == "--probe";
        try {
            // A release update in a different folder must use the same records and lock.
            string data = probe ? Path.Combine(Root, "smoke-data") :
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "EchoAI", "data");
            if (!Path.IsPathRooted(data)) throw new IOException("사용자 데이터 경로를 찾을 수 없습니다.");
            string key;
            using (var sha = SHA256.Create())
                key = BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(data.ToUpperInvariant()))).Replace("-", "");
            bool first;
            using (var again = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\EchoAI-" + key, out first)) {
                if (!first) {
                    if (!probe) again.Set();
                    return 2;
                }
                Directory.CreateDirectory(data);
                // The file lock also excludes a second desktop session for the same account.
                using (var held = File.Open(Path.Combine(data, ".running"), FileMode.OpenOrCreate,
                                            FileAccess.ReadWrite, FileShare.None))
                    return Run(data, again, probe);
            }
        } catch (Exception e) {
            if (probe) Console.Error.WriteLine(e.Message);
            else MessageBox.Show(e.Message, "Echo AI · 실행 오류", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}
