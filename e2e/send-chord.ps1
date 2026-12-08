param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('record', 'cancel')]
    [string]$Chord
)

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class KothaFlowE2EKeys {
    [DllImport("user32.dll")]
    public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
}
"@

$KEYUP = 0x0002
$VK_CONTROL = 0x11
$VK_SHIFT = 0x10
$VK_SPACE = 0x20
$VK_X = 0x58

[KothaFlowE2EKeys]::keybd_event($VK_CONTROL, 0, 0, [UIntPtr]::Zero)
[KothaFlowE2EKeys]::keybd_event($VK_SHIFT, 0, 0, [UIntPtr]::Zero)

if ($Chord -eq 'record') {
    [KothaFlowE2EKeys]::keybd_event($VK_SPACE, 0, 0, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 900
    [KothaFlowE2EKeys]::keybd_event($VK_SPACE, 0, $KEYUP, [UIntPtr]::Zero)
}
else {
    [KothaFlowE2EKeys]::keybd_event($VK_X, 0, 0, [UIntPtr]::Zero)
    Start-Sleep -Milliseconds 45
    [KothaFlowE2EKeys]::keybd_event($VK_X, 0, $KEYUP, [UIntPtr]::Zero)
}

[KothaFlowE2EKeys]::keybd_event($VK_SHIFT, 0, $KEYUP, [UIntPtr]::Zero)
[KothaFlowE2EKeys]::keybd_event($VK_CONTROL, 0, $KEYUP, [UIntPtr]::Zero)
