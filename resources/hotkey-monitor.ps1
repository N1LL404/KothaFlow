param(
    [Parameter(Mandatory = $true)]
    [int]$ParentPid
)

$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class KothaFlowNative {
    [DllImport("user32.dll")]
    public static extern short GetAsyncKeyState(int vKey);

    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
}
"@

$VK_CONTROL = 0x11
$VK_SHIFT = 0x10
$VK_SPACE = 0x20
$VK_X = 0x58
$hotkeyWasDown = $false
$cancelWasDown = $false
$lastForeground = [Int64](-1)
$loopCount = 0

[Console]::Out.WriteLine("READY")
[Console]::Out.Flush()

try {
    while ($true) {
        $loopCount++
        if (($loopCount % 15) -eq 0) {
            $parent = Get-Process -Id $ParentPid -ErrorAction SilentlyContinue
            if ($null -eq $parent) { break }
        }

        $control = (([int][KothaFlowNative]::GetAsyncKeyState($VK_CONTROL)) -band 0x8000) -ne 0
        $shift = (([int][KothaFlowNative]::GetAsyncKeyState($VK_SHIFT)) -band 0x8000) -ne 0

        $hotkeyDown = $false
        $cancelDown = $false
        if ($control -and $shift) {
            $spaceState = ([int][KothaFlowNative]::GetAsyncKeyState($VK_SPACE)) -band 0x8000
            $xState = ([int][KothaFlowNative]::GetAsyncKeyState($VK_X)) -band 0x8000
            $hotkeyDown = $spaceState -ne 0
            $cancelDown = $xState -ne 0
        }

        if ($hotkeyDown -and -not $hotkeyWasDown) {
            [Console]::Out.WriteLine("HOTKEY_DOWN")
            [Console]::Out.Flush()
        }
        elseif (-not $hotkeyDown -and $hotkeyWasDown) {
            [Console]::Out.WriteLine("HOTKEY_UP")
            [Console]::Out.Flush()
        }
        $hotkeyWasDown = $hotkeyDown

        if ($cancelDown -and -not $cancelWasDown) {
            [Console]::Out.WriteLine("CANCEL")
            [Console]::Out.Flush()
        }
        $cancelWasDown = $cancelDown

        $foreground = [KothaFlowNative]::GetForegroundWindow()
        if ($foreground -ne [IntPtr]::Zero) {
            $handle = $foreground.ToInt64()
            if ($handle -ne $lastForeground) {
                $processId = [uint32]0
                [void][KothaFlowNative]::GetWindowThreadProcessId($foreground, [ref]$processId)
                [Console]::Out.WriteLine("FG $handle $processId")
                [Console]::Out.Flush()
                $lastForeground = $handle
            }
        }

        Start-Sleep -Milliseconds 35
    }
}
catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
}
