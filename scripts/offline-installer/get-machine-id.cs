// "Get Machine ID.exe" - shows this computer's Invoice Management Machine ID without installing the app.
// Built by build-release.mjs with the C# compiler that ships with Windows (.NET Framework 4).
// Must match machineId() in scripts/licence/licence-core.cjs and src/lib/licence/licence.ts.
using System;
using System.Drawing;
using System.Security.Cryptography;
using System.Text;
using System.Windows.Forms;
using Microsoft.Win32;

static class GetMachineId
{
    const string Salt = "invoice-management-offline|machine|v1";

    static string Compute()
    {
        string guid = null;
        using (var key = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64).OpenSubKey(@"SOFTWARE\Microsoft\Cryptography"))
        {
            if (key != null) guid = key.GetValue("MachineGuid") as string;
        }
        if (String.IsNullOrEmpty(guid)) throw new Exception("Windows Machine GUID was not found on this computer.");
        byte[] hash;
        using (var sha = SHA256.Create()) hash = sha.ComputeHash(Encoding.UTF8.GetBytes(Salt + "|" + guid.ToLowerInvariant()));
        var hex = BitConverter.ToString(hash).Replace("-", "").Substring(0, 16).ToUpperInvariant();
        return hex.Substring(0, 4) + "-" + hex.Substring(4, 4) + "-" + hex.Substring(8, 4) + "-" + hex.Substring(12, 4);
    }

    [STAThread]
    static void Main(string[] args)
    {
        Application.EnableVisualStyles();
        string id;
        try { id = Compute(); }
        catch (Exception e)
        {
            MessageBox.Show(e.Message, "Invoice Management", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return;
        }
        // "--print" writes the ID to standard output (used by the build to check it matches the app).
        if (args.Length > 0 && args[0] == "--print") { Console.Out.WriteLine(id); Console.Out.Flush(); return; }

        var form = new Form
        {
            Text = "Invoice Management - Machine ID",
            FormBorderStyle = FormBorderStyle.FixedDialog,
            MaximizeBox = false,
            MinimizeBox = false,
            StartPosition = FormStartPosition.CenterScreen,
            ClientSize = new Size(440, 210),
            Font = new Font("Segoe UI", 10f)
        };
        var intro = new Label
        {
            Text = "This computer's Machine ID:",
            Location = new Point(20, 18),
            AutoSize = true
        };
        var box = new TextBox
        {
            Text = id,
            ReadOnly = true,
            Font = new Font("Consolas", 20f, FontStyle.Bold),
            TextAlign = HorizontalAlignment.Center,
            Location = new Point(20, 45),
            Width = 400
        };
        var help = new Label
        {
            Text = "Send this ID with your company name and phone number\r\nto your supplier to get your licence key.",
            Location = new Point(20, 98),
            AutoSize = true
        };
        var copy = new Button { Text = "Copy ID", Location = new Point(220, 158), Size = new Size(100, 32) };
        var close = new Button { Text = "Close", Location = new Point(330, 158), Size = new Size(90, 32), DialogResult = DialogResult.Cancel };
        copy.Click += (s, e) =>
        {
            try { Clipboard.SetText(id); copy.Text = "Copied"; }
            catch { box.SelectAll(); box.Focus(); }
        };
        form.Controls.AddRange(new Control[] { intro, box, help, copy, close });
        form.AcceptButton = copy;
        form.CancelButton = close;
        form.Shown += (s, e) => { box.SelectAll(); copy.Focus(); };
        Application.Run(form);
    }
}
