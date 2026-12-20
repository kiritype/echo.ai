using System;
using System.Drawing;
using System.Windows.Forms;

// A message loop with no main form. Closing a browser tab leaves the local server running.
internal sealed class TrayContext : ApplicationContext
{
    internal readonly NotifyIcon Tray;
    private readonly ContextMenuStrip menu = new ContextMenuStrip();
    private readonly Action open;
    private readonly Func<bool> confirmExit;
    internal bool Handling { get; private set; }

    internal TrayContext(Icon icon, Action open, Func<bool> confirmExit)
    {
        this.open = open;
        this.confirmExit = confirmExit;
        menu.Items.Add("브라우저 열기", null, delegate { OpenBrowser(); });
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("종료", null, delegate { Quit(); });
        Tray = new NotifyIcon {
            Icon = icon, ContextMenuStrip = menu,
            Text = "Echo AI " + Application.ProductVersion + " · 더블클릭해서 열기"
        };
        Tray.MouseDoubleClick += delegate(object sender, MouseEventArgs e) {
            if (e.Button == MouseButtons.Left) OpenBrowser();
        };
        Tray.BalloonTipClicked += delegate { OpenBrowser(); };
    }

    // A message box pumps messages too. Ignore repeated clicks while it is open.
    internal void OpenBrowser()
    {
        if (Handling) return;
        Handling = true;
        try { open(); }
        finally { Handling = false; }
    }

    private void Quit()
    {
        if (Handling) return;
        Handling = true;
        try {
            if (!confirmExit()) return;
            Tray.Visible = false;
            ExitThread();
        } finally { Handling = false; }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing) {
            Tray.Dispose();
            menu.Dispose();
        }
        base.Dispose(disposing);
    }
}
