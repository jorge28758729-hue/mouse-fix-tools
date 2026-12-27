param(
    [switch]$InvertScroll
)

$ErrorActionPreference = 'Stop'

$csharpSource = @'
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

public class NovaHandler
{
    private const int WH_KEYBOARD_LL = 13;
    private const int WH_MOUSE_LL = 14;

    private const int WM_MOUSEMOVE = 0x0200;
    private const int WM_MBUTTONDOWN = 0x0207;
    private const int WM_MBUTTONUP = 0x0208;
    private const int WM_MOUSEWHEEL = 0x020A;
    private const int WM_XBUTTONDOWN = 0x020B;
    private const int WM_XBUTTONUP = 0x020C;

    private const int WM_KEYDOWN = 0x0100;
    private const int WM_KEYUP = 0x0101;
    private const int WM_SYSKEYDOWN = 0x0104;
    private const int WM_SYSKEYUP = 0x0105;

    private const uint MOUSEEVENTF_WHEEL = 0x0800;
    private const uint INPUT_KEYBOARD = 1;
    private const uint KEYEVENTF_KEYUP = 0x0002;
    private const uint KEYEVENTF_EXTENDEDKEY = 0x0001;

    private static readonly IntPtr SYNTHETIC_TAG = new IntPtr(0x4E4F5641); // "NOVA"

    // Modifier bitmask matching main.js MODIFIERS
    private const int MOD_COMMAND = 1048576; // Win key
    private const int MOD_SHIFT = 131072;
    private const int MOD_ALT = 524288;
    private const int MOD_CONTROL = 262144;

    private static IntPtr _mouseHook = IntPtr.Zero;
    private static IntPtr _keyHook = IntPtr.Zero;
    private static LowLevelProc _mouseProc;
    private static LowLevelProc _keyProc;

    private static volatile bool _invertScroll = false;
    private static volatile bool _maskWinKey = true;
    private static bool _winHeld = false;
    private static bool _winComboUsed = false;
    private static DateTime _winDownTime = DateTime.MinValue;
    private static readonly HashSet<uint> _pressedKeys = new HashSet<uint>();
    private static int _activeButtons = 0;
    private static DateTime _lastRawMouseTime = DateTime.MinValue;
    private static readonly object _stdoutLock = new object();

    public delegate IntPtr LowLevelProc(int nCode, IntPtr wParam, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential)]
    public struct POINT { public int x; public int y; }

    [StructLayout(LayoutKind.Sequential)]
    public struct MSLLHOOKSTRUCT
    {
        public POINT pt;
        public uint mouseData;
        public uint flags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct KBDLLHOOKSTRUCT
    {
        public uint vkCode;
        public uint scanCode;
        public uint flags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct INPUT
    {
        public uint type;
        public INPUTUNION u;
    }

    [StructLayout(LayoutKind.Explicit)]
    public struct INPUTUNION
    {
        [FieldOffset(0)] public KEYBDINPUT ki;
        [FieldOffset(0)] public MOUSEINPUT mi;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct KEYBDINPUT
    {
        public ushort wVk;
        public ushort wScan;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct MOUSEINPUT
    {
        public int dx;
        public int dy;
        public uint mouseData;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct RAWINPUTDEVICE
    {
        public ushort usUsagePage;
        public ushort usUsage;
        public uint dwFlags;
        public IntPtr hwndTarget;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct RAWINPUTHEADER
    {
        public uint dwType;
        public uint dwSize;
        public IntPtr hDevice;
        public IntPtr wParam;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct RAWHID
    {
        public uint dwSizeHid;
        public uint dwCount;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct HIDP_CAPS
    {
        public ushort Usage;
        public ushort UsagePage;
        public ushort InputReportByteLength;
        public ushort OutputReportByteLength;
        public ushort FeatureReportByteLength;
        [MarshalAs(UnmanagedType.ByValArray, SizeConst = 17)]
        public ushort[] Reserved;
        public ushort NumberLinkCollectionNodes;
        public ushort NumberInputButtonCaps;
        public ushort NumberInputValueCaps;
        public ushort NumberInputDataIndices;
        public ushort NumberOutputButtonCaps;
        public ushort NumberOutputValueCaps;
        public ushort NumberOutputDataIndices;
        public ushort NumberFeatureButtonCaps;
        public ushort NumberFeatureValueCaps;
        public ushort NumberFeatureDataIndices;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct HIDP_VALUE_CAPS
    {
        public ushort UsagePage;
        public ushort ReportID;
        [MarshalAs(UnmanagedType.U1)] public bool IsAlias;
        public ushort BitField;
        public ushort LinkCollection;
        public ushort LinkUsage;
        public ushort LinkUsagePage;
        [MarshalAs(UnmanagedType.U1)] public bool IsRange;
        [MarshalAs(UnmanagedType.U1)] public bool IsStringRange;
        [MarshalAs(UnmanagedType.U1)] public bool IsDesignatorRange;
        [MarshalAs(UnmanagedType.U1)] public bool IsAbsolute;
        [MarshalAs(UnmanagedType.U1)] public bool HasNull;
        public byte Reserved;
        public ushort BitSize;
        public ushort ReportCount;
        public ushort Reserved2a;
        public ushort Reserved2b;
        public ushort Reserved2c;
        public ushort Reserved2d;
        public ushort Reserved2e;
        public uint UnitsExp;
        public uint Units;
        public int LogicalMin;
        public int LogicalMax;
        public int PhysicalMin;
        public int PhysicalMax;
        public ushort UsageMin;
        public ushort UsageMax;
        public ushort StringMin;
        public ushort StringMax;
        public ushort DesignatorMin;
        public ushort DesignatorMax;
        public ushort DataIndexMin;
        public ushort DataIndexMax;
    }

    [DllImport("user32.dll")]
    private static extern uint GetRawInputDeviceInfo(IntPtr hDevice, uint uiCommand, IntPtr pData, ref uint pcbSize);

    [DllImport("hid.dll")]
    private static extern int HidP_GetCaps(IntPtr PreparsedData, out HIDP_CAPS Capabilities);

    [DllImport("hid.dll")]
    private static extern int HidP_GetValueCaps(int ReportType, [Out] HIDP_VALUE_CAPS[] ValueCaps, ref ushort ValueCapsLength, IntPtr PreparsedData);

    [DllImport("hid.dll")]
    private static extern int HidP_GetUsageValue(int ReportType, ushort UsagePage, ushort LinkCollection, ushort Usage, out uint UsageValue, IntPtr PreparsedData, byte[] Report, uint ReportLength);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern IntPtr SetWindowsHookEx(int idHook, LowLevelProc lpfn, IntPtr hMod, uint dwThreadId);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool UnhookWindowsHookEx(IntPtr hhk);

    [DllImport("user32.dll")]
    private static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

    [DllImport("kernel32.dll", CharSet = CharSet.Auto)]
    private static extern IntPtr GetModuleHandle(string lpModuleName);

    [DllImport("user32.dll")]
    private static extern short GetAsyncKeyState(int vKey);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

    [DllImport("user32.dll")]
    private static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, IntPtr dwExtraInfo);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool RegisterRawInputDevices(RAWINPUTDEVICE[] pRawInputDevices, uint uiNumDevices, uint cbSize);

    [DllImport("user32.dll")]
    private static extern uint GetRawInputData(IntPtr hRawInput, uint uiCommand, IntPtr pData, ref uint pcbSize, uint cbSizeHeader);

    [DllImport("user32.dll", CharSet = CharSet.Auto)]
    private static extern IntPtr FindWindow(string lpClassName, string lpWindowName);

    [DllImport("user32.dll", CharSet = CharSet.Auto)]
    private static extern IntPtr FindWindowEx(IntPtr hwndParent, IntPtr hwndChildAfter, string lpszClass, string lpszWindow);

    [DllImport("user32.dll", CharSet = CharSet.Auto)]
    private static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam, uint fuFlags, uint uTimeout, out IntPtr lpdwResult);

    [DllImport("user32.dll")]
    private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    private static extern IntPtr SetParent(IntPtr hWndChild, IntPtr hWndNewParent);

    [DllImport("user32.dll")]
    private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll")]
    private static extern int GetWindowTextLength(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    private static extern bool IsIconic(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern bool IsZoomed(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll")]
    private static extern bool BringWindowToTop(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);

    [DllImport("kernel32.dll")]
    private static extern uint GetCurrentThreadId();

    [DllImport("psapi.dll", SetLastError = true)]
    private static extern bool EmptyWorkingSet(IntPtr hProcess);

    private class RawInputForm : Form
    {
        public RawInputForm()
        {
            this.ShowInTaskbar = false;
            this.WindowState = FormWindowState.Minimized;
            this.FormBorderStyle = FormBorderStyle.None;
            this.Opacity = 0;
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            var rid = new RAWINPUTDEVICE[2];
            rid[0].usUsagePage = 0x01; // Generic Desktop
            rid[0].usUsage = 0x02;     // Mouse
            rid[0].dwFlags = 0x00000100; // RIDEV_INPUTSINK
            rid[0].hwndTarget = this.Handle;

            rid[1].usUsagePage = 0x0D; // Digitizers
            rid[1].usUsage = 0x05;     // Precision Touchpad
            rid[1].dwFlags = 0x00000100; // RIDEV_INPUTSINK
            rid[1].hwndTarget = this.Handle;
            RegisterRawInputDevices(rid, 2, (uint)Marshal.SizeOf(typeof(RAWINPUTDEVICE)));
        }

        private static readonly ConcurrentDictionary<IntPtr, IntPtr> _preparsedCache = new ConcurrentDictionary<IntPtr, IntPtr>();
        private static readonly ConcurrentDictionary<IntPtr, int[]> _rangeCache = new ConcurrentDictionary<IntPtr, int[]>(); // [minX, maxX, minY, maxY]
        private static double _lastPtpY = -1;
        private static double _accumPtpY = 0;
        private static DateTime _lastPtpTime = DateTime.MinValue;

        private static void ProcessTouchpadReport(IntPtr hDevice, byte[] report, uint reportLen)
        {
            if (!_winHeld)
            {
                _lastPtpY = -1;
                _accumPtpY = 0;
                return;
            }

            IntPtr ppData;
            if (!_preparsedCache.TryGetValue(hDevice, out ppData))
            {
                uint ppSize = 0;
                GetRawInputDeviceInfo(hDevice, 0x20000005, IntPtr.Zero, ref ppSize); // RIDI_PREPARSEDDATA
                if (ppSize == 0) return;
                ppData = Marshal.AllocHGlobal((int)ppSize);
                if (GetRawInputDeviceInfo(hDevice, 0x20000005, ppData, ref ppSize) == uint.MaxValue)
                {
                    Marshal.FreeHGlobal(ppData);
                    return;
                }
                _preparsedCache[hDevice] = ppData;

                HIDP_CAPS caps;
                if (HidP_GetCaps(ppData, out caps) == 0x00110000 && caps.NumberInputValueCaps > 0)
                {
                    ushort len = caps.NumberInputValueCaps;
                    var vcaps = new HIDP_VALUE_CAPS[len];
                    if (HidP_GetValueCaps(0, vcaps, ref len, ppData) == 0x00110000)
                    {
                        int minX = 0, maxX = 1, linkX = 0, minY = 0, maxY = 1, linkY = 0;
                        bool foundX = false, foundY = false;
                        for (int i = 0; i < len; i++)
                        {
                            if (vcaps[i].UsagePage == 0x01 && !foundX && vcaps[i].UsageMin == 0x30)
                            {
                                minX = vcaps[i].LogicalMin; maxX = vcaps[i].LogicalMax; linkX = vcaps[i].LinkCollection; foundX = true;
                            }
                            if (vcaps[i].UsagePage == 0x01 && !foundY && vcaps[i].UsageMin == 0x31)
                            {
                                minY = vcaps[i].LogicalMin; maxY = vcaps[i].LogicalMax; linkY = vcaps[i].LinkCollection; foundY = true;
                            }
                        }
                        if (foundX && foundY)
                        {
                            _rangeCache[hDevice] = new int[] { minX, maxX, linkX, minY, maxY, linkY };
                        }
                    }
                }
            }

            int[] ranges;
            if (!_rangeCache.TryGetValue(hDevice, out ranges)) return;
            if (ranges[1] <= ranges[0] || ranges[4] <= ranges[3]) return;

            uint rawX, rawY;
            if (HidP_GetUsageValue(0, 0x01, (ushort)ranges[2], 0x30, out rawX, ppData, report, reportLen) != 0x00110000) return;
            if (HidP_GetUsageValue(0, 0x01, (ushort)ranges[5], 0x31, out rawY, ppData, report, reportLen) != 0x00110000) return;

            double normX = (double)((int)rawX - ranges[0]) / (ranges[1] - ranges[0]);
            double normY = (double)((int)rawY - ranges[3]) / (ranges[4] - ranges[3]);
            if (normX < 0 || normX > 1 || normY < 0 || normY > 1) return;

            string side = "";
            if (normX <= 0.18) side = "left";
            else if (normX >= 0.82) side = "right";
            else
            {
                _lastPtpY = -1;
                _accumPtpY = 0;
                return;
            }

            DateTime now = DateTime.UtcNow;
            if (_lastPtpY < 0 || (now - _lastPtpTime).TotalMilliseconds > 250)
            {
                _lastPtpY = normY;
                _accumPtpY = 0;
                _lastPtpTime = now;
                return;
            }

            double dy = normY - _lastPtpY;
            _lastPtpY = normY;
            _lastPtpTime = now;
            _accumPtpY += dy;

            double stepThreshold = 0.045;
            if (Math.Abs(_accumPtpY) >= stepThreshold)
            {
                string dir = _accumPtpY < 0 ? "up" : "down";
                _accumPtpY = 0;
                _winComboUsed = true;
                if (side == "right")
                {
                    SendShortcut(new ushort[] { (ushort)(dir == "up" ? 0xAF : 0xAE) });
                }
                else
                {
                    Emit("{\"type\":\"ptp-edge\",\"side\":\"left\",\"dir\":\"" + dir + "\"}");
                }
            }
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == 0x00FF) // WM_INPUT
            {
                uint dwSize = 0;
                uint hdrSize = (uint)Marshal.SizeOf(typeof(RAWINPUTHEADER));
                GetRawInputData(m.LParam, 0x10000003, IntPtr.Zero, ref dwSize, hdrSize);
                if (dwSize > 0)
                {
                    IntPtr buffer = Marshal.AllocHGlobal((int)dwSize);
                    try
                    {
                        if (GetRawInputData(m.LParam, 0x10000003, buffer, ref dwSize, hdrSize) == dwSize)
                        {
                            var header = (RAWINPUTHEADER)Marshal.PtrToStructure(buffer, typeof(RAWINPUTHEADER));
                            if (header.dwType == 0 && header.hDevice != IntPtr.Zero)
                            {
                                _lastRawMouseTime = DateTime.UtcNow;
                            }
                            else if (header.dwType == 2 && header.hDevice != IntPtr.Zero && dwSize > hdrSize + 8)
                            {
                                var rawHid = (RAWHID)Marshal.PtrToStructure(IntPtr.Add(buffer, (int)hdrSize), typeof(RAWHID));
                                if (rawHid.dwSizeHid > 0 && rawHid.dwCount > 0)
                                {
                                    byte[] report = new byte[rawHid.dwSizeHid];
                                    Marshal.Copy(IntPtr.Add(buffer, (int)hdrSize + Marshal.SizeOf(typeof(RAWHID))), report, 0, (int)rawHid.dwSizeHid);
                                    ProcessTouchpadReport(header.hDevice, report, rawHid.dwSizeHid);
                                }
                            }
                        }
                    }
                    finally
                    {
                        Marshal.FreeHGlobal(buffer);
                    }
                }
            }
            base.WndProc(ref m);
        }
    }

    private static void Emit(string json)
    {
        lock (_stdoutLock)
        {
            Console.WriteLine(json);
            Console.Out.Flush();
        }
    }

    private static int GetModifierFlags()
    {
        int flags = 0;
        if ((GetAsyncKeyState(0x5B) & 0x8000) != 0 || (GetAsyncKeyState(0x5C) & 0x8000) != 0) flags |= MOD_COMMAND;
        if ((GetAsyncKeyState(0x10) & 0x8000) != 0) flags |= MOD_SHIFT;
        if ((GetAsyncKeyState(0x12) & 0x8000) != 0) flags |= MOD_ALT;
        if ((GetAsyncKeyState(0x11) & 0x8000) != 0) flags |= MOD_CONTROL;
        return flags;
    }

    private static IntPtr MouseCallback(int nCode, IntPtr wParam, IntPtr lParam)
    {
        if (nCode >= 0)
        {
            var info = (MSLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(MSLLHOOKSTRUCT));
            if (info.dwExtraInfo == SYNTHETIC_TAG)
            {
                return CallNextHookEx(_mouseHook, nCode, wParam, lParam);
            }

            int msg = wParam.ToInt32();
            int flags = GetModifierFlags();

            if (msg == WM_MBUTTONDOWN)
            {
                _activeButtons++;
                Emit("{\"type\":\"button-down\",\"button\":2,\"x\":" + info.pt.x + ",\"y\":" + info.pt.y + ",\"flags\":" + flags + "}");
            }
            else if (msg == WM_MBUTTONUP)
            {
                if (_activeButtons > 0) _activeButtons--;
                Emit("{\"type\":\"button-up\",\"button\":2,\"x\":" + info.pt.x + ",\"y\":" + info.pt.y + ",\"flags\":" + flags + "}");
            }
            else if (msg == WM_XBUTTONDOWN || msg == WM_XBUTTONUP)
            {
                int xbtn = (int)((info.mouseData >> 16) & 0xFFFF);
                int btnId = xbtn == 1 ? 3 : 4;
                string evType = (msg == WM_XBUTTONDOWN) ? "button-down" : "button-up";
                if (msg == WM_XBUTTONDOWN) _activeButtons++; else if (_activeButtons > 0) _activeButtons--;
                Emit("{\"type\":\"" + evType + "\",\"button\":" + btnId + ",\"x\":" + info.pt.x + ",\"y\":" + info.pt.y + ",\"flags\":" + flags + "}");
            }
            else if (msg == WM_MOUSEMOVE)
            {
                if (_activeButtons > 0)
                {
                    Emit("{\"type\":\"mouse-move\",\"x\":" + info.pt.x + ",\"y\":" + info.pt.y + ",\"flags\":" + flags + "}");
                }
                CheckEdgeHover(info.pt.x, info.pt.y);
            }
            else if (msg == WM_MOUSEWHEEL && _invertScroll)
            {
                // Only invert if recent raw input came from a real hardware mouse device
                bool fromRealMouse = (DateTime.UtcNow - _lastRawMouseTime).TotalMilliseconds < 120;
                if (fromRealMouse)
                {
                    short delta = (short)((info.mouseData >> 16) & 0xFFFF);
                    mouse_event(MOUSEEVENTF_WHEEL, 0, 0, -delta, SYNTHETIC_TAG);
                    return new IntPtr(1);
                }
            }
        }
        return CallNextHookEx(_mouseHook, nCode, wParam, lParam);
    }

    private static IntPtr KeyCallback(int nCode, IntPtr wParam, IntPtr lParam)
    {
        if (nCode >= 0)
        {
            var info = (KBDLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(KBDLLHOOKSTRUCT));
            if (info.dwExtraInfo == SYNTHETIC_TAG)
            {
                return CallNextHookEx(_keyHook, nCode, wParam, lParam);
            }

            int msg = wParam.ToInt32();
            bool isDown = (msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN);
            bool isUp = (msg == WM_KEYUP || msg == WM_SYSKEYUP);
            if (isDown || isUp)
            {
                if (info.vkCode == 0x5B || info.vkCode == 0x5C)
                {
                    if (isDown)
                    {
                        if (!_winHeld)
                        {
                            _winComboUsed = false;
                            _winDownTime = DateTime.UtcNow;
                        }
                        _winHeld = true;
                    }
                    else if (isUp)
                    {
                        double heldMs = (DateTime.UtcNow - _winDownTime).TotalMilliseconds;
                        if (_maskWinKey && _winHeld && !_winComboUsed && heldMs >= 240)
                        {
                            // Held >= 240ms: mask Start Menu on release; short tap (< 240ms) opens Start Menu normally
                            INPUT[] mask = new INPUT[] { MakeKey(0xE8, false), MakeKey(0xE8, true) };
                            SendInput(2, mask, Marshal.SizeOf(typeof(INPUT)));
                        }
                        _winHeld = false;
                        _winComboUsed = false;
                    }
                }
                else if (_winHeld && isDown)
                {
                    _winComboUsed = true;
                }

                bool isRepeat = false;
                if (isDown)
                {
                    isRepeat = !_pressedKeys.Add(info.vkCode);
                }
                else
                {
                    _pressedKeys.Remove(info.vkCode);
                }

                int flags = GetModifierFlags();
                string evType = isDown ? "key-down" : "key-up";
                Emit("{\"type\":\"" + evType + "\",\"keyCode\":" + info.vkCode + ",\"flags\":" + flags + ",\"isRepeat\":" + (isRepeat ? "true" : "false") + "}");
            }
        }
        return CallNextHookEx(_keyHook, nCode, wParam, lParam);
    }

    private static INPUT MakeKey(ushort vk, bool up)
    {
        uint flags = up ? KEYEVENTF_KEYUP : 0;
        if (vk == 0x5B || vk == 0x5C || vk == 0x2D || vk == 0x2E || vk == 0x24 || vk == 0x23 ||
            vk == 0x21 || vk == 0x22 || (vk >= 0x25 && vk <= 0x28))
        {
            flags |= KEYEVENTF_EXTENDEDKEY;
        }
        return new INPUT
        {
            type = INPUT_KEYBOARD,
            u = new INPUTUNION
            {
                ki = new KEYBDINPUT { wVk = vk, wScan = 0, dwFlags = flags, time = 0, dwExtraInfo = SYNTHETIC_TAG }
            }
        };
    }

    public static void SendShortcut(ushort[] vks)
    {
        var list = new List<INPUT>();
        foreach (var vk in vks) list.Add(MakeKey(vk, false));
        for (int i = vks.Length - 1; i >= 0; i--) list.Add(MakeKey(vks[i], true));
        SendInput((uint)list.Count, list.ToArray(), Marshal.SizeOf(typeof(INPUT)));
    }

    private static string _lastEdge = "";

    private static void CheckEdgeHover(int x, int y)
    {
        var bounds = Screen.PrimaryScreen.Bounds;
        string edge = "";
        if (y <= bounds.Top) edge = "top";
        else if (y >= bounds.Bottom - 1) edge = "bottom";
        else if (x <= bounds.Left) edge = "left";
        else if (x >= bounds.Right - 1) edge = "right";

        if (edge != _lastEdge)
        {
            _lastEdge = edge;
            Emit("{\"type\":\"edge-hover\",\"edge\":\"" + edge + "\"}");
        }
    }

    private static string EscapeJson(string s)
    {
        if (string.IsNullOrEmpty(s)) return "";
        return s.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\r", "").Replace("\n", " ").Replace("\t", " ");
    }

    public static void ListOpenWindows()
    {
        IntPtr fg = GetForegroundWindow();
        var sbList = new StringBuilder();
        sbList.Append("{\"type\":\"open-windows\",\"windows\":[");
        bool first = true;

        EnumWindows((hWnd, lParam) =>
        {
            if (!IsWindowVisible(hWnd)) return true;
            int len = GetWindowTextLength(hWnd);
            if (len <= 0) return true;

            var sb = new StringBuilder(len + 1);
            GetWindowText(hWnd, sb, sb.Capacity);
            string title = sb.ToString().Trim();
            if (string.IsNullOrEmpty(title)) return true;
            if (title == "Program Manager" || title == "MOUSE FIX" || title == "Tendedero — MOUSE FIX") return true;

            uint pid = 0;
            GetWindowThreadProcessId(hWnd, out pid);
            string procName = "";
            string exePath = "";
            try {
                var p = Process.GetProcessById((int)pid);
                procName = p.ProcessName;
                exePath = p.MainModule.FileName;
            } catch { }
            if (procName == "ApplicationFrameHost")
            {
                IntPtr coreWin = FindWindowEx(hWnd, IntPtr.Zero, "Windows.UI.Core.CoreWindow", null);
                if (coreWin != IntPtr.Zero)
                {
                    uint childPid = 0;
                    GetWindowThreadProcessId(coreWin, out childPid);
                    if (childPid != 0)
                    {
                        try {
                            var cp = Process.GetProcessById((int)childPid);
                            procName = cp.ProcessName;
                            exePath = cp.MainModule.FileName;
                        } catch { }
                    }
                }
            }
            if (procName == "TextInputHost" || procName == "ShellExperienceHost" || procName == "ApplicationFrameHost") return true;
            if (procName == "msedgewebview2" && title == "WhatsApp") return true;

            if (!first) sbList.Append(",");
            first = false;
            sbList.Append("{\"hwnd\":" + hWnd.ToInt64() + ",\"pid\":" + pid + ",\"proc\":\"" + EscapeJson(procName) + "\",\"exe\":\"" + EscapeJson(exePath) + "\",\"title\":\"" + EscapeJson(title) + "\",\"active\":" + (hWnd == fg ? "true" : "false") + "}");
            return true;
        }, IntPtr.Zero);

        sbList.Append("]}");
        Emit(sbList.ToString());
    }

    public static void FocusWindow(long hwndLong)
    {
        IntPtr hWnd = new IntPtr(hwndLong);
        if (IsIconic(hWnd)) ShowWindow(hWnd, 9); // SW_RESTORE
        else ShowWindow(hWnd, 5); // SW_SHOW

        IntPtr fg = GetForegroundWindow();
        uint dummy;
        uint fgThread = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, out dummy) : 0;
        uint curThread = GetCurrentThreadId();

        if (fgThread != 0 && fgThread != curThread)
        {
            AttachThreadInput(curThread, fgThread, true);
        }

        // Toggle TOPMOST -> NOTOPMOST to reliably raise window past Windows foreground lock
        SetWindowPos(hWnd, new IntPtr(-1), 0, 0, 0, 0, 0x0043); // HWND_TOPMOST | SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW
        SetWindowPos(hWnd, new IntPtr(-2), 0, 0, 0, 0, 0x0043); // HWND_NOTOPMOST | SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW
        BringWindowToTop(hWnd);
        SetForegroundWindow(hWnd);

        if (fgThread != 0 && fgThread != curThread)
        {
            AttachThreadInput(curThread, fgThread, false);
        }
    }

    public static void WindowAction(long hwndLong, string action)
    {
        IntPtr hWnd = new IntPtr(hwndLong);
        if (hWnd == IntPtr.Zero) return;
        switch ((action ?? "").ToLowerInvariant())
        {
            case "minimize":
                ShowWindow(hWnd, 6); // SW_MINIMIZE
                break;
            case "maximize":
                ShowWindow(hWnd, 3); // SW_MAXIMIZE
                break;
            case "restore":
                ShowWindow(hWnd, 9); // SW_RESTORE
                break;
            case "toggle-maximize":
                ShowWindow(hWnd, IsZoomed(hWnd) ? 9 : 3);
                break;
            case "close":
                PostMessage(hWnd, 0x0010, IntPtr.Zero, IntPtr.Zero); // WM_CLOSE
                break;
        }
    }

    public static void AttachWallpaper(long hwndLong)
    {
        IntPtr child = new IntPtr(hwndLong);
        IntPtr progman = FindWindow("Progman", null);
        IntPtr result;
        SendMessageTimeout(progman, 0x052C, new IntPtr(0), IntPtr.Zero, 0, 1000, out result);

        IntPtr workerw = IntPtr.Zero;
        EnumWindows((tophandle, topparamhandle) =>
        {
            IntPtr shellView = FindWindowEx(tophandle, IntPtr.Zero, "SHELLDLL_DefView", null);
            if (shellView != IntPtr.Zero)
            {
                workerw = FindWindowEx(IntPtr.Zero, tophandle, "WorkerW", null);
            }
            return true;
        }, IntPtr.Zero);

        if (workerw != IntPtr.Zero)
        {
            SetParent(child, workerw);
            SetWindowPos(child, IntPtr.Zero, 0, 0, Screen.PrimaryScreen.Bounds.Width, Screen.PrimaryScreen.Bounds.Height, 0x0040);
        }
    }

    public static void DetachWallpaper(long hwndLong)
    {
        SetParent(new IntPtr(hwndLong), IntPtr.Zero);
    }

    public static void TrimChromeMemory()
    {
        TrimProcessMemory(0, "chrome");
    }

    public static void TrimProcessMemory(int pid, string name)
    {
        int trimmed = 0;
        if (pid > 4)
        {
            try
            {
                var proc = Process.GetProcessById(pid);
                if (proc != null && EmptyWorkingSet(proc.Handle)) trimmed++;
            }
            catch { }
        }
        else if (!string.IsNullOrWhiteSpace(name))
        {
            string cleanName = name.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)
                ? name.Substring(0, name.Length - 4)
                : name;
            foreach (var proc in Process.GetProcessesByName(cleanName))
            {
                try
                {
                    if (proc.Id > 4 && EmptyWorkingSet(proc.Handle)) trimmed++;
                }
                catch { }
            }
        }
        Emit("{\"type\":\"process-trimmed\",\"pid\":" + pid + ",\"count\":" + trimmed + "}");
    }

    public static void SetInvertScroll(bool enabled)
    {
        _invertScroll = enabled;
    }

    public static void SetMaskWinKey(bool enabled)
    {
        _maskWinKey = enabled;
    }

    public static void SetTaskbarVisible(bool visible)
    {
        int cmd = visible ? 5 : 0; // SW_SHOW : SW_HIDE
        IntPtr primary = FindWindow("Shell_TrayWnd", null);
        if (primary != IntPtr.Zero) ShowWindow(primary, cmd);

        IntPtr sec = IntPtr.Zero;
        while ((sec = FindWindowEx(IntPtr.Zero, sec, "Shell_SecondaryTrayWnd", null)) != IntPtr.Zero)
        {
            ShowWindow(sec, cmd);
        }
    }

    public static void Run(bool initialInvertScroll)
    {
        _invertScroll = initialInvertScroll;
        _mouseProc = MouseCallback;
        _keyProc = KeyCallback;

        IntPtr hMod = GetModuleHandle(null);
        _mouseHook = SetWindowsHookEx(WH_MOUSE_LL, _mouseProc, hMod, 0);
        _keyHook = SetWindowsHookEx(WH_KEYBOARD_LL, _keyProc, hMod, 0);

        Emit("{\"type\":\"ready\",\"mouseHook\":" + (_mouseHook != IntPtr.Zero ? "true" : "false") + ",\"keyHook\":" + (_keyHook != IntPtr.Zero ? "true" : "false") + "}");

        var form = new RawInputForm();
        Application.Run(form);

        if (_mouseHook != IntPtr.Zero) UnhookWindowsHookEx(_mouseHook);
        if (_keyHook != IntPtr.Zero) UnhookWindowsHookEx(_keyHook);
    }
}
'@

Add-Type -TypeDefinition $csharpSource -ReferencedAssemblies System.Windows.Forms, System.Drawing

# Background thread to read JSON commands from stdin
$stdinJob = [PowerShell]::Create()
$null = $stdinJob.AddScript({
    while ($true) {
        $line = [Console]::In.ReadLine()
        if ($null -eq $line) { break }
        $trimmed = $line.Trim()
        if (-not $trimmed) { continue }
        try {
            $msg = $trimmed | ConvertFrom-Json
            switch ($msg.cmd) {
                'ping' {
                    [Console]::WriteLine('{"type":"pong"}')
                    [Console]::Out.Flush()
                }
                'list-windows' {
                    [NovaHandler]::ListOpenWindows()
                }
                'focus-window' {
                    [NovaHandler]::FocusWindow([int64]$msg.hwnd)
                }
                'window-action' {
                    [NovaHandler]::WindowAction([int64]$msg.hwnd, [string]$msg.action)
                }
                'open-start-menu' {
                    [NovaHandler]::SendShortcut(@(0x5B))
                }
                'set-invert-scroll' {
                    [NovaHandler]::SetInvertScroll([bool]$msg.enabled)
                }
                'set-mask-win-key' {
                    [NovaHandler]::SetMaskWinKey([bool]$msg.enabled)
                }
                'set-taskbar-visible' {
                    [NovaHandler]::SetTaskbarVisible([bool]$msg.enabled)
                }
                'trim-chrome-ram' {
                    [NovaHandler]::TrimChromeMemory()
                }
                'trim-process-ram' {
                    $tPid = if ($null -ne $msg.pid) { [int]$msg.pid } else { 0 }
                    $tName = if ($null -ne $msg.name) { [string]$msg.name } else { '' }
                    [NovaHandler]::TrimProcessMemory($tPid, $tName)
                }
                'attach-wallpaper' {
                    [NovaHandler]::AttachWallpaper([int64]$msg.hwnd)
                }
                'detach-wallpaper' {
                    [NovaHandler]::DetachWallpaper([int64]$msg.hwnd)
                }
                'send-key' {
                    $vks = New-Object System.Collections.Generic.List[uint16]
                    foreach ($m in $msg.modifiers) {
                        switch ($m) {
                            'ctrl'  { $vks.Add(0x11) }
                            'shift' { $vks.Add(0x10) }
                            'alt'   { $vks.Add(0x12) }
                            'cmd'   { $vks.Add(0x5B) }
                            'win'   { $vks.Add(0x5B) }
                        }
                    }
                    $vks.Add([uint16]$msg.keyCode)
                    [NovaHandler]::SendShortcut($vks.ToArray())
                }
                'system-action' {
                    switch ($msg.action) {
                        'task-view'    { [NovaHandler]::SendShortcut(@(0x5B, 0x09)) }       # Win+Tab
                        'show-desktop' { [NovaHandler]::SendShortcut(@(0x5B, 0x44)) }       # Win+D
                        'search'       { [NovaHandler]::SendShortcut(@(0x5B, 0x53)) }       # Win+S
                        'screenshot'   { [NovaHandler]::SendShortcut(@(0x5B, 0x10, 0x53)) } # Win+Shift+S
                        'volume-up'    { [NovaHandler]::SendShortcut(@(0xAF)) }             # VK_VOLUME_UP
                        'volume-down'  { [NovaHandler]::SendShortcut(@(0xAE)) }             # VK_VOLUME_DOWN
                        'volume-mute'  { [NovaHandler]::SendShortcut(@(0xAD)) }             # VK_VOLUME_MUTE
                    }
                }
                'exit' {
                    [Environment]::Exit(0)
                }
            }
        } catch {
            # Ignore malformed stdin line
        }
    }
})
$null = $stdinJob.BeginInvoke()

[NovaHandler]::Run([bool]$InvertScroll)
