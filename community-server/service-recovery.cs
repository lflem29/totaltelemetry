using System;
using System.ComponentModel;
using System.Runtime.InteropServices;

public sealed class CommunityServiceRecovery : IDisposable
{
    private const uint FailureActions = 2;
    private const int InsufficientBuffer = 122;
    private IntPtr service;
    private IntPtr saved;
    private bool suspended;

    [StructLayout(LayoutKind.Sequential)]
    private struct Recovery
    {
        public uint ResetPeriod;
        public IntPtr RebootMessage;
        public IntPtr Command;
        public uint ActionCount;
        public IntPtr Actions;
    }

    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr OpenSCManager(string machine, string database, uint access);

    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr OpenService(IntPtr manager, string name, uint access);

    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool QueryServiceConfig2(IntPtr handle, uint level, IntPtr buffer, uint size, out uint needed);

    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool ChangeServiceConfig2(IntPtr handle, uint level, ref Recovery recovery);

    [DllImport("advapi32.dll")]
    private static extern bool CloseServiceHandle(IntPtr handle);

    public CommunityServiceRecovery(string name)
    {
        // SC_MANAGER_CONNECT, then SERVICE_QUERY_CONFIG | SERVICE_CHANGE_CONFIG | SERVICE_START.
        IntPtr manager = OpenSCManager(null, null, 1);
        if (manager == IntPtr.Zero) throw new Win32Exception();
        try
        {
            service = OpenService(manager, name, 0x13);
            if (service == IntPtr.Zero) throw new Win32Exception();
        }
        finally { CloseServiceHandle(manager); }

        try
        {
            uint needed;
            if (!QueryServiceConfig2(service, FailureActions, IntPtr.Zero, 0, out needed) &&
                Marshal.GetLastWin32Error() != InsufficientBuffer) throw new Win32Exception();
            saved = Marshal.AllocHGlobal(checked((int)needed));
            if (!QueryServiceConfig2(service, FailureActions, saved, needed, out needed)) throw new Win32Exception();

            // A single SC_ACTION_NONE prevents the test start from queuing a restart.
            IntPtr action = Marshal.AllocHGlobal(8);
            try
            {
                Marshal.WriteInt64(action, 0);
                var temporary = new Recovery { ActionCount = 1, Actions = action };
                if (!ChangeServiceConfig2(service, FailureActions, ref temporary)) throw new Win32Exception();
                suspended = true;
            }
            finally { Marshal.FreeHGlobal(action); }
        }
        catch
        {
            Dispose();
            throw;
        }
    }

    public void Dispose()
    {
        try
        {
            if (suspended)
            {
                var original = (Recovery)Marshal.PtrToStructure(saved, typeof(Recovery));
                // A non-null actions pointer with zero actions clears the temporary action.
                if (original.ActionCount == 0 && original.Actions == IntPtr.Zero) original.Actions = saved;
                if (!ChangeServiceConfig2(service, FailureActions, ref original)) throw new Win32Exception();
            }
        }
        finally
        {
            suspended = false;
            if (saved != IntPtr.Zero) Marshal.FreeHGlobal(saved);
            if (service != IntPtr.Zero) CloseServiceHandle(service);
            saved = service = IntPtr.Zero;
        }
    }
}
