param(
    [Parameter(Mandatory = $true)]
    [long]$TargetHwnd
)

$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class KothaFlowPaste {
    [DllImport("user32.dll")]
    public static extern bool IsWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);

    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);

    [DllImport("user32.dll")]
    public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
}
"@

if ($TargetHwnd -eq 0) {
    [Console]::Out.WriteLine("NO_TARGET")
    exit 2
}

$target = [IntPtr]::new($TargetHwnd)
if (-not [KothaFlowPaste]::IsWindow($target)) {
    [Console]::Out.WriteLine("TARGET_GONE")
    exit 3
}

[void][KothaFlowPaste]::ShowWindow($target, 9)
$foreground = [KothaFlowPaste]::GetForegroundWindow()
$foregroundProcess = [uint32]0
$targetProcess = [uint32]0
$foregroundThread = [KothaFlowPaste]::GetWindowThreadProcessId($foreground, [ref]$foregroundProcess)
$targetThread = [KothaFlowPaste]::GetWindowThreadProcessId($target, [ref]$targetProcess)
$attached = $false

try {
    if ($foregroundThread -ne 0 -and $foregroundThread -ne $targetThread) {
        $attached = [KothaFlowPaste]::AttachThreadInput($foregroundThread, $targetThread, $true)
    }
    [void][KothaFlowPaste]::SetForegroundWindow($target)
    Start-Sleep -Milliseconds 180
}
finally {
    if ($attached) {
        [void][KothaFlowPaste]::AttachThreadInput($foregroundThread, $targetThread, $false)
    }
}

$KEYEVENTF_KEYUP = 0x0002
$VK_CONTROL = 0x11
$VK_V = 0x56

[KothaFlowPaste]::keybd_event($VK_CONTROL, 0, 0, [UIntPtr]::Zero)
Start-Sleep -Milliseconds 25
[KothaFlowPaste]::keybd_event($VK_V, 0, 0, [UIntPtr]::Zero)
Start-Sleep -Milliseconds 35
[KothaFlowPaste]::keybd_event($VK_V, 0, $KEYEVENTF_KEYUP, [UIntPtr]::Zero)
Start-Sleep -Milliseconds 20
[KothaFlowPaste]::keybd_event($VK_CONTROL, 0, $KEYEVENTF_KEYUP, [UIntPtr]::Zero)

[Console]::Out.WriteLine("PASTED")
