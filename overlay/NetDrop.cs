using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;

namespace TavernOdds.Overlay;

/// <summary>
/// F9 skips the rest of a fight by closing Hearthstone's connection to the game server, so the game
/// reconnects straight into the shop. Closing another program's connection needs administrator rights,
/// so start.cmd asks once for an elevated copy of this exe running <see cref="RunHelper"/>. The overlay
/// itself stays unelevated and asks the helper over a pipe. The helper does one thing: close the
/// connections Hearthstone.exe has to the one address it is given.
/// </summary>
internal static class NetDrop
{
    private static readonly TimeSpan ServerGoneAfter = TimeSpan.FromSeconds(20);
    private static readonly TimeSpan ServerNeverCameAfter = TimeSpan.FromMinutes(2);
    private static readonly TimeSpan RequestTimeout = TimeSpan.FromSeconds(2);

    public static string PipeName(int port) => $"TavernOddsNet-{port}";

    // ---- The overlay's side ----

    /// <summary>Whether the helper is running, without taking its only pipe instance the way opening it would.</summary>
    public static bool HelperRunning(int port) =>
        WaitNamedPipe($@"\\.\pipe\{PipeName(port)}", 1) || Marshal.GetLastWin32Error() == ErrorSemTimeout;

    /// <summary>"dropped N", "none", "no-helper" or "error ...".</summary>
    public static async Task<string> RequestAsync(int port, string address)
    {
        try
        {
            using var pipe = new NamedPipeClientStream(".", PipeName(port), PipeDirection.InOut, PipeOptions.Asynchronous);
            await pipe.ConnectAsync(500);
            using var writer = new StreamWriter(pipe, leaveOpen: true) { AutoFlush = true };
            using var reader = new StreamReader(pipe, leaveOpen: true);
            await writer.WriteLineAsync($"drop {address}");
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(3));
            return await reader.ReadLineAsync(timeout.Token) ?? "error no-reply";
        }
        catch (Exception e) when (e is TimeoutException or IOException or UnauthorizedAccessException)
        {
            return "no-helper";
        }
        catch (OperationCanceledException)
        {
            return "error no-reply";
        }
    }

    // ---- The elevated helper ----

    public static int RunHelper(int port, string? clientSid)
    {
        using var single = new Mutex(true, $"TavernOddsNet-{port}", out var isFirst);
        if (!isFirst) return 0;

        using var stop = new CancellationTokenSource();
        _ = StopWhenAppCloses(port, stop);

        // Elevated objects belong to Administrators by default, which would lock out the unelevated overlay.
        var self = WindowsIdentity.GetCurrent().User!;
        var client = clientSid != null ? new SecurityIdentifier(clientSid) : self;
        var security = new PipeSecurity();
        security.AddAccessRule(new PipeAccessRule(client, PipeAccessRights.ReadWrite, AccessControlType.Allow));
        security.AddAccessRule(new PipeAccessRule(self, PipeAccessRights.FullControl, AccessControlType.Allow));

        while (!stop.IsCancellationRequested)
        {
            using var pipe = NamedPipeServerStreamAcl.Create(PipeName(port), PipeDirection.InOut, 1, PipeTransmissionMode.Byte, PipeOptions.Asynchronous, 0, 0, security);
            try
            {
                pipe.WaitForConnectionAsync(stop.Token).GetAwaiter().GetResult();
            }
            catch (OperationCanceledException)
            {
                break;
            }
            try
            {
                using var reader = new StreamReader(pipe, leaveOpen: true);
                using var writer = new StreamWriter(pipe, leaveOpen: true) { AutoFlush = true };
                using var timeout = new CancellationTokenSource(RequestTimeout);
                var request = reader.ReadLineAsync(timeout.Token).AsTask().GetAwaiter().GetResult();
                writer.WriteLine(Handle(request));
            }
            catch (Exception e) when (e is IOException or OperationCanceledException)
            {
                // A client that hung up or never asked; wait for the next one.
            }
        }
        return 0;
    }

    /// <summary>The helper must not outlive the app: it would keep running elevated, and keep overlay\dist locked.</summary>
    private static async Task StopWhenAppCloses(int port, CancellationTokenSource stop)
    {
        var started = DateTime.UtcNow;
        DateTime? lastSeen = null;
        while (true)
        {
            try
            {
                using var probe = new TcpClient();
                using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(2));
                await probe.ConnectAsync(IPAddress.Loopback, port, timeout.Token);
                lastSeen = DateTime.UtcNow;
            }
            catch (Exception e) when (e is SocketException or OperationCanceledException) { }

            var now = DateTime.UtcNow;
            if (lastSeen is { } seen ? now - seen > ServerGoneAfter : now - started > ServerNeverCameAfter)
            {
                stop.Cancel();
                return;
            }
            await Task.Delay(TimeSpan.FromSeconds(5));
        }
    }

    internal static string Handle(string? request)
    {
        if (request is null || !request.StartsWith("drop ")) return "error bad-request";
        if (!IPEndPoint.TryParse(request[5..].Trim(), out var remote) || remote.AddressFamily != AddressFamily.InterNetwork || remote.Port == 0) return "error bad-address";
        return Drop(remote, IsHearthstone);
    }

    private static bool IsHearthstone(int pid)
    {
        try
        {
            using var process = Process.GetProcessById(pid);
            return process.ProcessName.Equals("Hearthstone", StringComparison.OrdinalIgnoreCase);
        }
        catch (Exception e) when (e is ArgumentException or InvalidOperationException)
        {
            return false; // gone already
        }
    }

    /// <summary>Closes the established IPv4 connections to <paramref name="remote"/> owned by a matching process.</summary>
    internal static string Drop(IPEndPoint remote, Func<int, bool> ownedBy)
    {
        var rows = Connections().Where(r => r.State == TcpStateEstablished && Port(r.RemotePort) == remote.Port && new IPAddress(r.RemoteAddr).Equals(remote.Address) && ownedBy((int)r.OwningPid)).ToList();
        if (rows.Count == 0) return "none";
        foreach (var row in rows)
        {
            var entry = new TcpRow { State = TcpStateDeleteTcb, LocalAddr = row.LocalAddr, LocalPort = row.LocalPort, RemoteAddr = row.RemoteAddr, RemotePort = row.RemotePort };
            var result = SetTcpEntry(ref entry);
            if (result != 0) return $"error {result}";
        }
        return $"dropped {rows.Count}";
    }

    private static int Port(uint networkOrder) => (int)(((networkOrder & 0xFF) << 8) | ((networkOrder >> 8) & 0xFF));

    private static List<TcpRowOwnerPid> Connections()
    {
        var size = 0;
        GetExtendedTcpTable(IntPtr.Zero, ref size, false, AfInet, TcpTableOwnerPidConnections, 0);
        for (var attempt = 0; attempt < 3; attempt++)
        {
            size += 16 * Marshal.SizeOf<TcpRowOwnerPid>(); // room for connections opened in between
            var buffer = Marshal.AllocHGlobal(size);
            try
            {
                if (GetExtendedTcpTable(buffer, ref size, false, AfInet, TcpTableOwnerPidConnections, 0) != 0) continue;
                var count = Marshal.ReadInt32(buffer);
                var rows = new List<TcpRowOwnerPid>(count);
                var rowSize = Marshal.SizeOf<TcpRowOwnerPid>();
                for (var i = 0; i < count; i++) rows.Add(Marshal.PtrToStructure<TcpRowOwnerPid>(buffer + 4 + i * rowSize));
                return rows;
            }
            finally
            {
                Marshal.FreeHGlobal(buffer);
            }
        }
        return [];
    }

    /// <summary>Test aid: opens a loopback connection of its own and closes it the same way F9 would. Touches nothing else.</summary>
    public static int SelfTest(TextWriter output)
    {
        var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        try
        {
            var target = (IPEndPoint)listener.LocalEndpoint;
            using var client = new TcpClient();
            client.Connect(target);
            using var accepted = listener.AcceptTcpClient();
            var me = Environment.ProcessId;

            output.WriteLine($"elevated: {new WindowsPrincipal(WindowsIdentity.GetCurrent()).IsInRole(WindowsBuiltInRole.Administrator)}");
            output.WriteLine($"someone else's port: {Drop(new IPEndPoint(IPAddress.Loopback, target.Port), _ => false)}");
            var result = Drop(target, pid => pid == me);
            output.WriteLine($"own connection: {result}");
            if (result.StartsWith("dropped"))
            {
                // A closed connection fails the next read instead of waiting for data.
                client.Client.ReceiveTimeout = 2000;
                try
                {
                    var read = client.GetStream().Read(new byte[1]);
                    output.WriteLine(read == 0 ? "after: closed" : "after: still open");
                }
                catch (IOException e)
                {
                    output.WriteLine($"after: closed ({(e.InnerException as SocketException)?.SocketErrorCode})");
                }
            }
            return result.StartsWith("dropped") || NeedsElevation(result) ? 0 : 1;
        }
        finally
        {
            listener.Stop();
        }
    }

    /// <summary>Without administrator rights SetTcpEntry answers 317 (ERROR_MR_MID_NOT_FOUND) rather than the documented 5.</summary>
    public static bool NeedsElevation(string reply) => reply is "error 5" or "error 317";

    private const int AfInet = 2;
    private const int TcpTableOwnerPidConnections = 4;
    private const uint TcpStateEstablished = 5;
    private const uint TcpStateDeleteTcb = 12;
    private const int ErrorSemTimeout = 121;

    [StructLayout(LayoutKind.Sequential)]
    private struct TcpRowOwnerPid
    {
        public uint State, LocalAddr, LocalPort, RemoteAddr, RemotePort, OwningPid;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct TcpRow
    {
        public uint State, LocalAddr, LocalPort, RemoteAddr, RemotePort;
    }

    [DllImport("iphlpapi.dll")]
    private static extern uint GetExtendedTcpTable(IntPtr table, ref int size, bool sorted, int addressFamily, int tableClass, uint reserved);

    [DllImport("iphlpapi.dll")]
    private static extern uint SetTcpEntry(ref TcpRow row);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool WaitNamedPipe(string name, uint timeoutMs);
}
