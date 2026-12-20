using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Windows.Forms;

// Load the tray from the shipped EXE without invoking its entry point or showing an icon.
internal static class TraySmoke
{
    private const BindingFlags Members = BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic;

    private static void Check(bool ok, string message)
    {
        if (!ok) throw new InvalidOperationException(message);
    }

    [STAThread]
    private static int Main(string[] args)
    {
        try {
            // LoadFrom treats '#' in a Windows temp path as a URI fragment.
            var assembly = Assembly.Load(File.ReadAllBytes(args[0]));
            var version = FileVersionInfo.GetVersionInfo(args[0]);
            var numeric = args[1].Split('-')[0] + ".0";
            Check(version.ProductVersion == args[1], "Unexpected Echo.exe product version");
            Check(version.FileVersion == numeric && assembly.GetName().Version.ToString() == numeric,
                "Unexpected Echo.exe file or assembly version");
            var type = assembly.GetType("TrayContext", true);
            int opens = 0, prompts = 0, exits = 0;
            Action open = delegate { ++opens; };
            Func<bool> confirm = delegate { return ++prompts == 2; };
            using (var icon = Icon.ExtractAssociatedIcon(args[0]))
            using (var context = (ApplicationContext)Activator.CreateInstance(
                type, Members, null, new object[] { icon, open, confirm }, null)) {
                context.ThreadExit += delegate { ++exits; };
                var tray = (NotifyIcon)type.GetField("Tray", Members).GetValue(context);
                Check(!tray.Visible && tray.Icon != null, "Expected a hidden, initialized tray icon");
                Check(context.MainForm == null && Application.OpenForms.Count == 0 && opens == 0,
                    "Starting the tray must not open a window or browser");
                var items = tray.ContextMenuStrip.Items;
                Check(items.Count == 3 && items[0].Text == "브라우저 열기" &&
                    items[1] is ToolStripSeparator && items[2].Text == "종료", "Unexpected tray menu");

                items[0].PerformClick();
                Check(opens == 1, "Open must request a new browser session");
                var doubleClick = typeof(NotifyIcon).GetMethod("OnMouseDoubleClick", Members);
                doubleClick.Invoke(tray, new object[] { new MouseEventArgs(MouseButtons.Right, 2, 0, 0, 0) });
                Check(opens == 1, "Right double-click must not open the browser");
                doubleClick.Invoke(tray, new object[] { new MouseEventArgs(MouseButtons.Left, 2, 0, 0, 0) });
                Check(opens == 2, "Left double-click must open the browser");
                typeof(NotifyIcon).GetMethod("OnBalloonTipClicked", Members).Invoke(tray, null);
                Check(opens == 3, "Notification click must open the browser");

                items[2].PerformClick();
                Check(prompts == 1 && exits == 0, "Cancelling exit must keep the tray running");
                items[0].PerformClick();
                Check(opens == 4, "The tray must still work after cancelling exit");
                items[2].PerformClick();
                Check(prompts == 2 && exits == 1, "Confirmed exit must stop the tray exactly once");
            }
            return 0;
        } catch (Exception error) {
            Console.Error.WriteLine(error);
            return 1;
        }
    }
}
