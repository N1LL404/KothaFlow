param(
    [string]$BuiltinLlmKey = $env:KOTHAFLOW_BUILTIN_LLM_KEY
)

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$backend = Join-Path $root 'backend'
$dist = Join-Path $backend 'dist'
$build = Join-Path $backend 'build'
$output = Join-Path $dist 'kothaflow-backend'
$secretFile = Join-Path $backend 'kothaflow_backend\_builtin_secret.py'

if ($BuiltinLlmKey) {
    $encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($BuiltinLlmKey.Trim()))
    $secretSource = "from __future__ import annotations`n`nAPI_KEY_B64 = `"$encoded`"`n"
    [System.IO.File]::WriteAllText($secretFile, $secretSource, [System.Text.UTF8Encoding]::new($false))
    Write-Host 'Embedding the built-in NVIDIA prototype credential into the backend bundle.'
}
else {
    Remove-Item -Force $secretFile -ErrorAction SilentlyContinue
    Write-Warning 'KOTHAFLOW_BUILTIN_LLM_KEY is not set. The installer will have no built-in LLM credential.'
}

Write-Host 'Syncing Python environment...'
Push-Location $backend
try {
    uv sync --project . --group dev
    if ($LASTEXITCODE -ne 0) { throw 'uv sync failed.' }

    Write-Host 'Building the local speech backend with PyInstaller...'
    uv run pyinstaller `
        --noconfirm `
        --clean `
        --onedir `
        --name kothaflow-backend `
        --paths . `
        --collect-all faster_whisper `
        --collect-all ctranslate2 `
        --collect-all av `
        --collect-all onnxruntime `
        --collect-all tokenizers `
        --collect-all huggingface_hub `
        --collect-all keyring `
        --collect-submodules uvicorn `
        --collect-submodules fastapi `
        --collect-submodules starlette `
        --collect-submodules anyio `
        --collect-submodules pydantic `
        --hidden-import keyring.backends.Windows `
        --hidden-import hf_xet `
        --hidden-import kothaflow_backend._builtin_secret `
        --hidden-import uvicorn.loops.auto `
        --hidden-import uvicorn.protocols.http.auto `
        --hidden-import uvicorn.protocols.websockets.auto `
        --hidden-import uvicorn.lifespan.on `
        --exclude-module pytest `
        --exclude-module edge_tts `
        run.py
    if ($LASTEXITCODE -ne 0) { throw 'PyInstaller build failed.' }

    $exe = Join-Path $output 'kothaflow-backend.exe'
    if (-not (Test-Path $exe)) { throw "Backend executable was not created at $exe" }
    $size = (Get-ChildItem $output -Recurse -File | Measure-Object -Property Length -Sum).Sum / 1MB
    Write-Host ("Backend built: {0} ({1:N1} MB)" -f $exe, $size)
}
finally {
    Pop-Location
    Remove-Item -Force $secretFile -ErrorAction SilentlyContinue
    Get-ChildItem (Join-Path $backend 'kothaflow_backend\__pycache__') `
        -Filter '_builtin_secret*.pyc' -ErrorAction SilentlyContinue |
        Remove-Item -Force -ErrorAction SilentlyContinue
}
