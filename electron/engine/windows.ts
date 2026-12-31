/**
 * Which programs have a window the user can actually see. Get-Process also counts the 1x1 and hidden
 * helper windows many tray programs keep, which would make a program nobody opened look open.
 * $openWindows holds the process ids, or $null when Windows could not be asked.
 */
export const OPEN_WINDOWS_PROBE = String.raw`
$openWindows = $null
try {
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class IgWin {
  delegate bool Each(IntPtr h, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] struct Rect { public int L, T, R, B; }
  [DllImport("user32.dll")] static extern bool EnumWindows(Each cb, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out Rect r);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int v, int size);
  public static HashSet<int> Open() {
    var ids = new HashSet<int>();
    // A false return means the list is incomplete: throw so the caller falls back to MainWindowHandle
    // instead of treating every process as windowless and ending programs the user can see.
    if (!EnumWindows((h, l) => {
      if (!IsWindowVisible(h)) return true;
      // Tool windows (overlays, tray helpers) never show in the taskbar.
      if ((GetWindowLong(h, -20) & 0x80) != 0) return true;
      // Hidden by the program itself. A window on another virtual desktop carries a different mark and counts.
      int cloak = 0; DwmGetWindowAttribute(h, 14, out cloak, 4);
      if ((cloak & 1) != 0) return true;
      Rect r;
      if (!IsIconic(h) && (!GetWindowRect(h, out r) || r.R - r.L < 50 || r.B - r.T < 50)) return true;
      uint pid; GetWindowThreadProcessId(h, out pid); ids.Add((int)pid);
      return true;
    }, IntPtr.Zero))) throw new InvalidOperationException("EnumWindows failed");
    return ids;
  }
}
'@
$openWindows = [IgWin]::Open()
} catch {}
# Without the finer answer, fall back to what Get-Process says.
function Test-OpenWindow($p) { if ($null -ne $openWindows) { $openWindows.Contains([int]$p.Id) } else { $p.MainWindowHandle -ne 0 } }
`;
