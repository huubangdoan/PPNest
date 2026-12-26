# Build both programs next to the scripts on Windows: bin1 (Sparrow start), bin6 (cluster search). Needs Rust and AVX2.
# powershell -ExecutionPolicy Bypass -File build.ps1 [-From FOLDER] [-Test]
# -From builds another checkout of cc90, one from before this script too. -Test runs the tests of bin6 as well.
param([string]$From = $PSScriptRoot, [switch]$Test)
$From = (Resolve-Path $From).Path
# The build folder is a short path: the linker does not take more than 260 characters.
$hash = [BitConverter]::ToString([Security.Cryptography.MD5]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($From.ToLower()))).Replace('-', '').Substring(0, 8)
$to = Join-Path $env:TEMP "giac90-$hash"
New-Item -ItemType Directory -Force $to, "$From\nfp", "$From\race" | Out-Null
$old = $env:RUSTFLAGS, $env:LLD_LINK, $env:CARGO_TARGET_DIR
$env:RUSTFLAGS = '-C target-cpu=x86-64-v3'
$root = rustc --print sysroot; $lld = "$root\lib\rustlib\x86_64-pc-windows-gnu\bin\gcc-ld\lld-link.exe"
if ((rustc -vV) -match 'host: .*windows-gnu$' -and -not (Get-Command as.exe -ErrorAction SilentlyContinue) -and (Test-Path $lld)) {
    rustc --edition 2024 -O -o "$to\dlltool.exe" "$PSScriptRoot\windows\dlltool.rs"
    if ($LASTEXITCODE) { exit 1 }
    $env:LLD_LINK = $lld; $env:RUSTFLAGS += " -C dlltool=$($to.Replace('\', '/'))/dlltool.exe"
}
$bad = 0
foreach ($x in @(('cutplan', 'cutplan', 'bin1'), ('travel', 'travel', 'bin6'))) {
    Push-Location "$From\$($x[0])"; $env:CARGO_TARGET_DIR = "$to\$($x[0])"
    cargo build --release --locked --quiet; $bad += $LASTEXITCODE
    if ($Test -and $x[0] -eq 'travel') { cargo test --release --locked --quiet; $bad += $LASTEXITCODE }
    Pop-Location
    # Without the extension, as the Python scripts call them. PowerShell itself would open such a file, not run it.
    if (-not $bad) { Copy-Item "$to\$($x[0])\release\$($x[1]).exe" "$From\$($x[2])" -Force }
}
$env:RUSTFLAGS, $env:LLD_LINK, $env:CARGO_TARGET_DIR = $old
if ($bad) { Write-Host 'build failed'; exit 1 }
foreach ($f in Get-ChildItem "$From\..\data\*.json") { & "$to\travel\release\travel.exe" $f.FullName prepare "$From\nfp\$($f.BaseName)"; if ($LASTEXITCODE) { exit 1 } }
Write-Host "built bin1 and bin6 in $From"
