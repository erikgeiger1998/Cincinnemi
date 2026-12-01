// Cincinnemi for Windows: a small tray program that keeps the server running.
//
// It starts the bundled Node.js with the server, restarts it if it stops, shows its address
// for the apps, and quits it when you quit. It uses only what Windows itself provides, and is
// written for the C# compiler that comes with every Windows (C# 5), so there are no newer
// language features in it.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace Cincinnemi
{
    static class Program
    {
        [STAThread]
        static void Main(string[] args)
        {
            bool createdNew;
            using (Mutex single = new Mutex(true, "Local\\Cincinnemi.Tray", out createdNew))
            {
                if (!createdNew)
                {
                    // Already running: just show it, unless this start was in the background.
                    if (Array.IndexOf(args, "--background") < 0) Tray.OpenInBrowser(Tray.SavedPort());
                    return;
                }
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Application.Run(new Tray(args));
            }
        }
    }

    /// <summary>Keeps every process of the server inside one job, so that none outlives this program.</summary>
    static class Job
    {
        [StructLayout(LayoutKind.Sequential)]
        struct IO_COUNTERS
        {
            public ulong ReadOperationCount, WriteOperationCount, OtherOperationCount;
            public ulong ReadTransferCount, WriteTransferCount, OtherTransferCount;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct JOBOBJECT_BASIC_LIMIT_INFORMATION
        {
            public long PerProcessUserTimeLimit;
            public long PerJobUserTimeLimit;
            public uint LimitFlags;
            public UIntPtr MinimumWorkingSetSize;
            public UIntPtr MaximumWorkingSetSize;
            public uint ActiveProcessLimit;
            public UIntPtr Affinity;
            public uint PriorityClass;
            public uint SchedulingClass;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
        {
            public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
            public IO_COUNTERS IoInfo;
            public UIntPtr ProcessMemoryLimit;
            public UIntPtr JobMemoryLimit;
            public UIntPtr PeakProcessMemoryUsed;
            public UIntPtr PeakJobMemoryUsed;
        }

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
        static extern IntPtr CreateJobObject(IntPtr attributes, string name);

        [DllImport("kernel32.dll")]
        static extern bool SetInformationJobObject(IntPtr job, int infoType, IntPtr info, uint size);

        [DllImport("kernel32.dll")]
        static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

        const int JobObjectExtendedLimitInformation = 9;
        const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000;
        static IntPtr handle = IntPtr.Zero;

        public static void Add(Process process)
        {
            try
            {
                if (handle == IntPtr.Zero)
                {
                    handle = CreateJobObject(IntPtr.Zero, null);
                    JOBOBJECT_EXTENDED_LIMIT_INFORMATION info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
                    info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                    int size = Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
                    IntPtr pointer = Marshal.AllocHGlobal(size);
                    try
                    {
                        Marshal.StructureToPtr(info, pointer, false);
                        SetInformationJobObject(handle, JobObjectExtendedLimitInformation, pointer, (uint)size);
                    }
                    finally
                    {
                        Marshal.FreeHGlobal(pointer);
                    }
                }
                AssignProcessToJobObject(handle, process.Handle);
            }
            catch (Exception)
            {
                // Without the job, quitting still ends the server itself.
            }
        }
    }

    class Tray : ApplicationContext
    {
        const string Releases = "https://github.com/erikgeiger1998/Cincinnemi/releases/latest";
        const string RunKey = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
        const string RunName = "Cincinnemi";
        const uint ES_CONTINUOUS = 0x80000000;
        const uint ES_SYSTEM_REQUIRED = 0x00000001;

        [DllImport("kernel32.dll")]
        static extern uint SetThreadExecutionState(uint flags);

        static readonly string AppDir = AppDomain.CurrentDomain.BaseDirectory;
        static readonly string DataRoot = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Cincinnemi");
        static readonly string LogDir = Path.Combine(DataRoot, "logs");
        static readonly string LogFile = Path.Combine(LogDir, "server.log");
        static readonly string PortFile = Path.Combine(DataRoot, "port.txt");
        static readonly string AwakeFile = Path.Combine(DataRoot, "keep-awake.txt");

        readonly NotifyIcon icon = new NotifyIcon();
        readonly ToolStripMenuItem addressItem = new ToolStripMenuItem();
        readonly ToolStripMenuItem startupItem = new ToolStripMenuItem("Start with Windows");
        readonly ToolStripMenuItem awakeItem = new ToolStripMenuItem("Keep this computer awake");
        readonly System.Windows.Forms.Timer watchdog = new System.Windows.Forms.Timer();
        readonly object logLock = new object();
        Process server;
        int port;
        bool quitting;
        bool restarting;
        int failures;
        DateTime failureWindow = DateTime.Now;

        public Tray(string[] args)
        {
            Directory.CreateDirectory(LogDir);
            bool background = Array.IndexOf(args, "--background") >= 0;
            bool firstRun = Array.IndexOf(args, "--first-run") >= 0;

            icon.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            icon.Text = "Cincinnemi";
            icon.ContextMenuStrip = BuildMenu();
            icon.DoubleClick += delegate { OpenInBrowser(port); };
            icon.BalloonTipClicked += delegate { OpenInBrowser(port); };
            icon.Visible = true;

            startupItem.Checked = Registry.CurrentUser.OpenSubKey(RunKey, false) != null &&
                Registry.CurrentUser.OpenSubKey(RunKey, false).GetValue(RunName) != null;
            awakeItem.Checked = File.Exists(AwakeFile);
            ApplyAwake();

            StartServer();
            watchdog.Interval = 4000;
            watchdog.Tick += delegate { Watch(); };
            watchdog.Start();

            // After installing, open the web page, where the first account is made.
            if (firstRun) WaitThenOpen(true);
            else if (!background) WaitThenOpen(false);
        }

        ContextMenuStrip BuildMenu()
        {
            ContextMenuStrip menu = new ContextMenuStrip();
            ToolStripMenuItem open = new ToolStripMenuItem("Open Cincinnemi");
            open.Font = new Font(open.Font, FontStyle.Bold);
            open.Click += delegate { OpenInBrowser(port); };
            menu.Items.Add(open);

            addressItem.Text = "Starting…";
            addressItem.ToolTipText = "Type this address into the apps. Click to copy it.";
            addressItem.Click += delegate
            {
                try { Clipboard.SetText(AppAddress()); ShowBalloon("Copied", AppAddress()); }
                catch (Exception) { }
            };
            menu.Items.Add(addressItem);
            menu.Items.Add(new ToolStripSeparator());

            startupItem.Click += delegate { ToggleStartup(); };
            menu.Items.Add(startupItem);
            awakeItem.ToolTipText = "Stops Windows from sleeping while Cincinnemi runs, so that it can be reached at any time.";
            awakeItem.Click += delegate { ToggleAwake(); };
            menu.Items.Add(awakeItem);
            menu.Items.Add(new ToolStripSeparator());

            ToolStripMenuItem logs = new ToolStripMenuItem("Open the log folder");
            logs.Click += delegate { Process.Start(new ProcessStartInfo(LogDir) { UseShellExecute = true }); };
            menu.Items.Add(logs);
            ToolStripMenuItem update = new ToolStripMenuItem("Check for updates…");
            update.Click += delegate { Process.Start(new ProcessStartInfo(Releases) { UseShellExecute = true }); };
            menu.Items.Add(update);
            ToolStripMenuItem restart = new ToolStripMenuItem("Restart the server");
            restart.Click += delegate { Restart(); };
            menu.Items.Add(restart);
            menu.Items.Add(new ToolStripSeparator());

            ToolStripMenuItem quit = new ToolStripMenuItem("Quit Cincinnemi");
            quit.Click += delegate { Quit(); };
            menu.Items.Add(quit);
            return menu;
        }

        // ---- The server ----

        static bool PortFree(int candidate)
        {
            try
            {
                TcpListener test = new TcpListener(IPAddress.Any, candidate);
                test.Start();
                test.Stop();
                return true;
            }
            catch (SocketException)
            {
                return false;
            }
        }

        /// <summary>The port saved last time if it is free, else the usual one, else the next free one.</summary>
        int ChoosePort()
        {
            int saved = SavedPort();
            if (PortFree(saved)) return saved;
            for (int candidate = 8484; candidate < 8500; candidate++)
            {
                if (PortFree(candidate)) return candidate;
            }
            return saved;
        }

        public static int SavedPort()
        {
            try
            {
                int value;
                if (File.Exists(PortFile) && int.TryParse(File.ReadAllText(PortFile).Trim(), out value) && value > 0 && value < 65536)
                    return value;
            }
            catch (Exception) { }
            return 8484;
        }

        void StartServer()
        {
            string node = Path.Combine(AppDir, "runtime", "node.exe");
            string main = Path.Combine(AppDir, "app", "server", "main.ts");
            if (!File.Exists(node) || !File.Exists(main))
            {
                Log("The server files are missing from " + AppDir);
                MessageBox.Show("Cincinnemi's server files are missing. Please install it again.", "Cincinnemi",
                    MessageBoxButtons.OK, MessageBoxIcon.Error);
                Quit();
                return;
            }

            port = ChoosePort();
            try { File.WriteAllText(PortFile, port.ToString()); } catch (Exception) { }
            string data = Path.Combine(DataRoot, "data");
            Directory.CreateDirectory(data);

            ProcessStartInfo info = new ProcessStartInfo(node, "--disable-warning=ExperimentalWarning \"" + main + "\"");
            info.WorkingDirectory = Path.Combine(AppDir, "app");
            info.UseShellExecute = false;
            info.CreateNoWindow = true;
            info.RedirectStandardOutput = true;
            info.RedirectStandardError = true;
            info.StandardOutputEncoding = Encoding.UTF8;
            info.StandardErrorEncoding = Encoding.UTF8;
            info.EnvironmentVariables["CINCINNEMI_DATA_DIR"] = data;
            info.EnvironmentVariables["CINCINNEMI_PORT"] = port.ToString();
            info.EnvironmentVariables["CINCINNEMI_HOST"] = "0.0.0.0";
            info.EnvironmentVariables["CINCINNEMI_LOCAL_SETUP"] = "1";
            info.EnvironmentVariables["CINCINNEMI_FFMPEG"] = Path.Combine(AppDir, "ffmpeg", "ffmpeg.exe");
            info.EnvironmentVariables["CINCINNEMI_FFPROBE"] = Path.Combine(AppDir, "ffmpeg", "ffprobe.exe");

            Process process = new Process();
            process.StartInfo = info;
            process.EnableRaisingEvents = true;
            process.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e) { if (e.Data != null) Log(e.Data); };
            process.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e) { if (e.Data != null) Log(e.Data); };
            process.Exited += delegate { OnExited(process); };
            try
            {
                process.Start();
            }
            catch (Exception error)
            {
                Log("The server could not start: " + error.Message);
                ShowBalloon("Cincinnemi could not start", error.Message);
                return;
            }
            Job.Add(process);
            process.BeginOutputReadLine();
            process.BeginErrorReadLine();
            server = process;
            Log("Started the server on port " + port + " (process " + process.Id + ")");
        }

        void OnExited(Process process)
        {
            // The server stopped by itself: start it again, unless it keeps failing.
            if (quitting || restarting || process != server) return;
            Log("The server stopped with code " + SafeExitCode(process));
            if ((DateTime.Now - failureWindow).TotalMinutes > 2) { failureWindow = DateTime.Now; failures = 0; }
            failures++;
            if (failures > 5)
            {
                ShowBalloon("Cincinnemi stopped", "It stopped several times in a row. The log folder in the menu has the details.");
                return;
            }
            Thread.Sleep(1500);
            if (!quitting) StartServer();
        }

        static int SafeExitCode(Process process)
        {
            try { return process.ExitCode; } catch (Exception) { return -1; }
        }

        void Watch()
        {
            UpdateAddress();
        }

        void Restart()
        {
            restarting = true;
            StopServer();
            restarting = false;
            failures = 0;
            StartServer();
            ShowBalloon("Cincinnemi", "The server was restarted.");
        }

        void StopServer()
        {
            Process process = server;
            server = null;
            if (process == null) return;
            try
            {
                if (!process.HasExited)
                {
                    process.Kill();
                    process.WaitForExit(5000);
                }
            }
            catch (Exception) { }
        }

        // ---- Addresses ----

        static string LanAddress()
        {
            foreach (NetworkInterface net in NetworkInterface.GetAllNetworkInterfaces())
            {
                if (net.OperationalStatus != OperationalStatus.Up) continue;
                if (net.NetworkInterfaceType == NetworkInterfaceType.Loopback || net.NetworkInterfaceType == NetworkInterfaceType.Tunnel) continue;
                bool hasGateway = false;
                foreach (GatewayIPAddressInformation gateway in net.GetIPProperties().GatewayAddresses)
                {
                    if (gateway.Address.AddressFamily == AddressFamily.InterNetwork && !gateway.Address.Equals(IPAddress.Any)) hasGateway = true;
                }
                if (!hasGateway) continue;
                foreach (UnicastIPAddressInformation address in net.GetIPProperties().UnicastAddresses)
                {
                    if (address.Address.AddressFamily == AddressFamily.InterNetwork) return address.Address.ToString();
                }
            }
            return null;
        }

        string AppAddress()
        {
            string lan = LanAddress();
            return (lan ?? "localhost") + ":" + port;
        }

        void UpdateAddress()
        {
            string text = "Apps: " + AppAddress();
            if (addressItem.Text != text)
            {
                addressItem.Text = text;
                icon.Text = "Cincinnemi – " + AppAddress();
            }
        }

        public static void OpenInBrowser(int port)
        {
            try
            {
                Process.Start(new ProcessStartInfo("http://localhost:" + port + "/") { UseShellExecute = true });
            }
            catch (Exception) { }
        }

        void WaitThenOpen(bool welcome)
        {
            Thread waiter = new Thread(delegate()
            {
                // The server needs a moment before it answers.
                for (int attempt = 0; attempt < 60 && !quitting; attempt++)
                {
                    try
                    {
                        HttpWebRequest request = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/api/health");
                        request.Timeout = 1500;
                        using (request.GetResponse()) { }
                        OpenInBrowser(port);
                        if (welcome) ShowBalloon("Cincinnemi is running", "It stays in the notification area. Type " + AppAddress() + " into the apps.");
                        return;
                    }
                    catch (Exception)
                    {
                        Thread.Sleep(1000);
                    }
                }
            });
            waiter.IsBackground = true;
            waiter.Start();
        }

        // ---- Settings ----

        void ToggleStartup()
        {
            try
            {
                using (RegistryKey key = Registry.CurrentUser.OpenSubKey(RunKey, true))
                {
                    if (startupItem.Checked) key.DeleteValue(RunName, false);
                    else key.SetValue(RunName, "\"" + Application.ExecutablePath + "\" --background");
                }
                startupItem.Checked = !startupItem.Checked;
            }
            catch (Exception error)
            {
                MessageBox.Show(error.Message, "Cincinnemi", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
        }

        void ToggleAwake()
        {
            awakeItem.Checked = !awakeItem.Checked;
            try
            {
                if (awakeItem.Checked) File.WriteAllText(AwakeFile, "on");
                else File.Delete(AwakeFile);
            }
            catch (Exception) { }
            ApplyAwake();
        }

        void ApplyAwake()
        {
            SetThreadExecutionState(awakeItem.Checked ? (ES_CONTINUOUS | ES_SYSTEM_REQUIRED) : ES_CONTINUOUS);
        }

        // ---- Log and messages ----

        void Log(string line)
        {
            lock (logLock)
            {
                try
                {
                    FileInfo file = new FileInfo(LogFile);
                    // Keep one older log, so that the folder never grows without end.
                    if (file.Exists && file.Length > 5 * 1024 * 1024)
                    {
                        string old = LogFile + ".1";
                        if (File.Exists(old)) File.Delete(old);
                        File.Move(LogFile, old);
                    }
                    File.AppendAllText(LogFile, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "  " + line + Environment.NewLine, Encoding.UTF8);
                }
                catch (Exception) { }
            }
        }

        void ShowBalloon(string title, string text)
        {
            try { icon.ShowBalloonTip(5000, title, text, ToolTipIcon.Info); } catch (Exception) { }
        }

        void Quit()
        {
            quitting = true;
            watchdog.Stop();
            SetThreadExecutionState(ES_CONTINUOUS);
            StopServer();
            icon.Visible = false;
            icon.Dispose();
            ExitThread();
        }
    }
}
