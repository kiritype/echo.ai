using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Windows.Forms;

internal sealed class UpdatePanel : Panel
{
    private const string Releases = "https://github.com/kiritype/echo.ai/releases";
    private readonly Func<string, string> request;
    private readonly string directory;
    private readonly Label status;
    private readonly CheckBox automatic;
    private readonly Button action;
    private readonly LinkLabel refresh;
    private readonly NotifyIcon notice = new NotifyIcon();
    private bool polling, notify;
    private string state = "idle";
    private string savedFile;

    public UpdatePanel(string home, Func<string, string> send)
    {
        request = send;
        directory = Path.Combine(home, "updates");
        Location = new Point(24, 184);
        Size = new Size(380, 120);
        var accent = Color.FromArgb(175, 56, 32);
        Controls.Add(new Panel { Size = new Size(Width, 1), BackColor = Color.FromArgb(219, 212, 206) });
        Controls.Add(new Label {
            Text = "업데이트  ·  v" + Application.ProductVersion, AutoSize = true,
            Location = new Point(0, 12), Font = new Font("Malgun Gothic", 9.5f, FontStyle.Bold)
        });
        var releases = new LinkLabel {
            Text = "GitHub 릴리스", LinkColor = accent, TextAlign = ContentAlignment.MiddleRight,
            Location = new Point(260, 9), Size = new Size(120, 24)
        };
        releases.LinkClicked += delegate { Launcher.Open(Releases); };
        Controls.Add(releases);
        status = new Label {
            Location = new Point(0, 37), Size = new Size(264, 44), TextAlign = ContentAlignment.MiddleLeft,
            Text = "GitHub에서 새 버전을 확인할 수 있습니다."
        };
        Controls.Add(status);
        action = Launcher.ActionButton("업데이트 확인", 271, 109, delegate {
            if (state == "ready") OpenFolder();
            else if (state == "available") Run("update-download");
            else if (state == "downloading") Run("update-cancel");
            else Run("update-check");
        });
        action.Top = 40;
        Controls.Add(action);

        var disabled = Path.Combine(home, "disable-update-check");
        automatic = new CheckBox {
            Text = "시작할 때 자동 확인", AutoSize = true,
            Location = new Point(2, 89), Checked = !File.Exists(disabled)
        };
        automatic.Click += delegate {
            try {
                if (automatic.Checked) File.Delete(disabled);
                else File.Open(disabled, FileMode.CreateNew).Dispose();
            } catch (Exception error) {
                if (!(error is IOException || error is UnauthorizedAccessException)) throw;
                automatic.Checked = !File.Exists(disabled);
                MessageBox.Show(this, "자동 확인 설정을 저장하지 못했습니다. 폴더 권한을 확인해 주세요.", "Echo AI");
            }
        };
        Controls.Add(automatic);
        refresh = new LinkLabel {
            Text = "다시 확인", LinkColor = accent, TextAlign = ContentAlignment.MiddleRight,
            Location = new Point(271, 86), Size = new Size(109, 24), Visible = false
        };
        refresh.LinkClicked += delegate { Run("update-check"); };
        Controls.Add(refresh);
    }

    public void Start()
    {
        if (!automatic.Checked) return;
        notify = true;
        Run("update-check");
    }

    public void Poll()
    {
        if (polling) Run("update-status");
    }

    public bool ConfirmClose()
    {
        return state != "downloading" || MessageBox.Show(this,
            "업데이트를 받는 중입니다. 다운로드를 취소하고 종료할까요?", "Echo AI",
            MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2) == DialogResult.Yes;
    }

    private void Run(string command)
    {
        // Every command has one immediate reply. If the server is busy,
        // read its latest state at the next timer tick without repeating the action.
        var reply = request(command);
        if (reply == null) {
            polling = true;
            action.Enabled = refresh.Enabled = false;
            return;
        }
        var fields = reply.Split('\t');
        state = fields[0];
        polling = state == "checking" || state == "downloading" || state == "cancelling";
        action.Enabled = !polling || state == "downloading";
        refresh.Enabled = refresh.Visible = state == "available" || state == "ready";
        action.Text = "업데이트 확인";
        action.ForeColor = ForeColor;
        action.BackColor = Color.White;
        switch (state) {
            case "checking":
                status.Text = "GitHub에서 새 버전을 확인하고 있습니다.";
                action.Text = "확인 중…";
                break;
            case "available":
                status.Text = String.Format("새 버전  ·  {0}\nWindows x64  ·  {1:N1} MB",
                    fields[1], Int64.Parse(fields[2]) / 1000000.0);
                action.Text = "ZIP 받기";
                action.BackColor = Color.FromArgb(193, 65, 35);
                action.ForeColor = Color.White;
                if (notify) Announce(fields[1]);
                break;
            case "downloading":
                status.Text = "Windows ZIP 다운로드 중  ·  " + fields[1] + "%";
                action.Text = "취소";
                break;
            case "cancelling":
                status.Text = "다운로드를 취소하고 있습니다.";
                action.Text = "취소 중…";
                break;
            case "ready":
                savedFile = Path.Combine(directory, Path.GetFileName(fields[2]));
                status.Text = fields[1] + " ZIP 검증 완료\n종료 후 새 폴더에 압축을 풀어 주세요.";
                action.Text = "폴더 열기";
                break;
            case "none": status.Text = "아직 공개된 정식 릴리스가 없습니다."; break;
            case "current": status.Text = "새 업데이트가 없습니다."; break;
            case "error": status.Text = fields[1]; break;
            default: status.Text = "잠시 후 다시 확인해 주세요."; break;
        }
        if (!polling) notify = false;
        if (state != "available") notice.Visible = false;
    }

    private void Announce(string tag)
    {
        var form = FindForm();
        notice.Icon = form.Icon;
        notice.Text = "Echo AI 업데이트";
        notice.BalloonTipClicked += delegate {
            form.WindowState = FormWindowState.Normal;
            form.Activate();
        };
        notice.BalloonTipClosed += delegate { notice.Visible = false; };
        notice.Visible = true;
        notice.ShowBalloonTip(8000, "Echo AI " + tag, "실행 창에서 새 버전을 받을 수 있습니다.", ToolTipIcon.Info);
    }

    private void OpenFolder()
    {
        try {
            if (!File.Exists(savedFile)) {
                MessageBox.Show(this, "저장한 ZIP이 없습니다. 다시 확인을 눌러 새로 받아 주세요.", "Echo AI");
                return;
            }
            var explorer = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "explorer.exe");
            Process.Start(new ProcessStartInfo(explorer, "/select,\"" + savedFile + "\"") { UseShellExecute = false });
        } catch {
            MessageBox.Show(this, "다운로드 폴더를 열 수 없습니다.\n" + savedFile, "Echo AI");
        }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) notice.Dispose();
        base.Dispose(disposing);
    }
}
