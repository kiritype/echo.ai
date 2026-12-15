using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("Echo AI")]
[assembly: AssemblyProduct("Echo AI")]

internal static class Launcher
{
    private static readonly string Root = AppDomain.CurrentDomain.BaseDirectory;
    private static readonly string Runtime = Path.Combine(Root, "runtime");

    private static void Open(string address)
    {
        try { Process.Start(new ProcessStartInfo(address) { UseShellExecute = true }); }
        catch { MessageBox.Show("기본 브라우저에서 다음 주소를 열어 주세요.\n" + address, "Echo AI"); }
    }

    private static Button ActionButton(string label, int x, int width, EventHandler handler)
    {
        var button = new Button {
            Text = label, Location = new Point(x, 126), Size = new Size(width, 38),
            FlatStyle = FlatStyle.Flat, BackColor = Color.White, Cursor = Cursors.Hand
        };
        button.FlatAppearance.BorderColor = Color.FromArgb(219, 212, 206);
        button.Click += handler;
        return button;
    }

    private static System.Threading.Tasks.Task<string> pendingStatus;

    private static bool RequestStop(Process child)
    {
        if (child.HasExited) return true;
        try {
            // A late reply must not stop the server after the user cancels.
            if (pendingStatus == null || pendingStatus.IsCompleted) {
                child.StandardInput.WriteLine("status");
                pendingStatus = child.StandardOutput.ReadLineAsync();
            }
            if (pendingStatus.Wait(3000) && pendingStatus.Result == "idle") return true;
        } catch (IOException) { if (child.HasExited) return true; }
          catch (AggregateException) { if (child.HasExited) return true; }
        return MessageBox.Show(
            "작업이 진행 중이거나 서버의 응답이 늦습니다.\n지금 종료하면 작성 중인 답변이나 기억 갱신이 중단될 수 있습니다. 종료할까요?",
            "Echo AI", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2
        ) == DialogResult.Yes;
    }

    private static void Show(Process child, EventWaitHandle again, string address)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        var form = new Form {
            Text = "Echo AI  ·  " + Application.ProductVersion,
            ClientSize = new Size(428, 187), MaximizeBox = false,
            StartPosition = FormStartPosition.CenterScreen, FormBorderStyle = FormBorderStyle.FixedSingle,
            BackColor = Color.FromArgb(251, 249, 247), ForeColor = Color.FromArgb(49, 45, 44),
            Font = new Font("Malgun Gothic", 9.5f), Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath)
        };
        form.Controls.Add(new Label {
            AutoSize = true, Location = new Point(21, 14), Font = new Font("Segoe UI", 18, FontStyle.Bold),
            Text = "echo.ai", ForeColor = Color.FromArgb(190, 61, 34)
        });
        form.Controls.Add(new Label { AutoSize = true, Location = new Point(23, 57), Text = address + "   ·   로컬 실행 중" });
        form.Controls.Add(new Label { AutoSize = true, Location = new Point(23, 84), Text = "이 창을 닫으면 서버가 종료되고 임시 키가 사라집니다." });
        var browser = ActionButton("브라우저 열기", 24, 134, delegate { Open(address); });
        browser.BackColor = Color.FromArgb(193, 65, 35);
        browser.ForeColor = Color.White;
        browser.FlatAppearance.BorderSize = 0;
        form.Controls.Add(browser);
        form.Controls.Add(ActionButton("사용 설명서", 167, 119, delegate { Open(address + "manual/"); }));
        form.Controls.Add(ActionButton("종료", 295, 109, delegate { form.Close(); }));
        using (var timer = new System.Windows.Forms.Timer { Interval = 500 }) {
            timer.Tick += delegate {
                if (child.HasExited) {
                    timer.Stop();
                    MessageBox.Show("로컬 서버가 중단되었습니다. Echo를 다시 실행해 주세요.", "Echo AI");
                    form.Close();
                } else if (again.WaitOne(0)) {
                    form.WindowState = FormWindowState.Normal;
                    form.Activate();
                    Open(address);
                }
            };
            form.Shown += delegate { timer.Start(); Open(address); };
            form.FormClosing += delegate(object sender, FormClosingEventArgs e) {
                timer.Stop();
                if (e.CloseReason == CloseReason.UserClosing && !RequestStop(child)) {
                    e.Cancel = true;
                    timer.Start();
                }
            };
            Application.Run(form);
        }
    }

    private static int Run(string data, EventWaitHandle again, bool probe)
    {
        var info = new ProcessStartInfo {
            FileName = Path.Combine(Runtime, "node.exe"), WorkingDirectory = Runtime,
            Arguments = "--no-global-search-paths server.cjs", CreateNoWindow = true,
            UseShellExecute = false, RedirectStandardInput = true, RedirectStandardOutput = true,
            RedirectStandardError = true
        };
        info.EnvironmentVariables.Remove("NODE_OPTIONS");
        info.EnvironmentVariables.Remove("NODE_PATH");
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
                    Console.WriteLine(address);
                    Console.Out.Flush();
                    string command;
                    while ((command = Console.ReadLine()) == "stop" || command == "status") {
                        child.StandardInput.WriteLine(command);
                        string reply = child.StandardOutput.ReadLine();
                        Console.WriteLine(reply);
                        Console.Out.Flush();
                        if (reply == "stopping") break;
                    }
                } else Show(child, again, address);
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
