param(
  [ValidateSet('cu121', 'cpu')][string]$Acceleration = 'cu121'
)

$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$EngineRoot = Join-Path $ProjectRoot 'engines\TripoSR'
$RuntimeRoot = Join-Path $ProjectRoot 'runtime\triposr'
$VenvPython = Join-Path $RuntimeRoot 'Scripts\python.exe'
$BuilderRoot = Join-Path $ProjectRoot 'runtime\triposr-cpu-builder'
$BuilderPython = Join-Path $BuilderRoot 'Scripts\python.exe'

if (-not (Test-Path -LiteralPath (Join-Path $EngineRoot 'run.py'))) {
  throw "TripoSR source was not found at $EngineRoot."
}

$PythonLauncher = Get-Command py -ErrorAction SilentlyContinue
if ($PythonLauncher) {
  & py -3.10 --version 2>$null
  if ($LASTEXITCODE -eq 0) { $PythonExe = 'py'; $PythonArgs = @('-3.10') }
}
if (-not $PythonExe) {
  $DefaultPython310 = Join-Path $env:LOCALAPPDATA 'Programs\Python\Python310\python.exe'
  if (Test-Path -LiteralPath $DefaultPython310) { $PythonExe = $DefaultPython310; $PythonArgs = @() }
}
if (-not $PythonExe) {
  throw 'Python 3.10 is required. Install it first (for example: winget install Python.Python.3.10), then rerun this script.'
}

if (-not (Test-Path -LiteralPath $VenvPython)) {
  & $PythonExe @PythonArgs -m venv $RuntimeRoot
}
if (-not (Test-Path -LiteralPath $BuilderPython)) {
  & $PythonExe @PythonArgs -m venv $BuilderRoot
}
& $VenvPython -m pip install --upgrade pip setuptools wheel
if ($LASTEXITCODE -ne 0) { throw 'Python paket araçları güncellenemedi.' }
if ($Acceleration -eq 'cu121') {
  & $VenvPython -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cu121
} else {
  & $VenvPython -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu
}
if ($LASTEXITCODE -ne 0) { throw 'PyTorch kurulamadı.' }
$VcVars = 'C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat'
if (-not (Test-Path -LiteralPath $VcVars)) { throw 'Microsoft C++ Build Tools bulunamadı. TripoSR mesh çıkarımı için Visual Studio Build Tools C++ iş yükünü kurun.' }
$ClExe = Get-ChildItem 'C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC' -Recurse -Filter cl.exe |
  Where-Object { $_.FullName -match 'Hostx64\\x64\\cl\.exe$' } |
  Select-Object -First 1 -ExpandProperty FullName
if (-not $ClExe) { throw 'Microsoft x64 C++ derleyicisi (cl.exe) bulunamadı.' }
$Ninja = Join-Path $RuntimeRoot 'Scripts\ninja.exe'
& $VenvPython -m pip install 'cmake<4' ninja pybind11 scikit-build-core
if ($LASTEXITCODE -ne 0) { throw 'Ninja derleme aracı kurulamadı.' }
$BuilderSetup = @(
  '-m', 'pip', 'install', '--upgrade', 'pip', 'setuptools', 'wheel', 'cmake<4', 'ninja', 'pybind11', 'scikit-build-core'
)
& $BuilderPython @BuilderSetup
if ($LASTEXITCODE -ne 0) { throw 'CPU mesh derleme ortamı hazırlanamadı.' }
& $BuilderPython -m pip install torch==2.5.1 torchvision==0.20.1 --index-url https://download.pytorch.org/whl/cpu
if ($LASTEXITCODE -ne 0) { throw 'CPU mesh derleme ortamına PyTorch kurulamadı.' }
$Requirements = Join-Path $EngineRoot 'requirements-mesh-ai.txt'
$BuilderCommand = "call `"$VcVars`" >nul && set `"CUDACXX=`" && set `"CC=$ClExe`" && set `"CXX=$ClExe`" && set `"CMAKE_GENERATOR=Ninja`" && `"$BuilderPython`" -m pip install --no-build-isolation git+https://github.com/tatsy/torchmcubes.git"
& cmd.exe /d /s /c $BuilderCommand
if ($LASTEXITCODE -ne 0) { throw 'CPU torchmcubes modülü derlenemedi.' }
$BuilderSite = Join-Path $BuilderRoot 'Lib\site-packages'
$RuntimeSite = Join-Path $RuntimeRoot 'Lib\site-packages'
Copy-Item -LiteralPath (Join-Path $BuilderSite 'torchmcubes') -Destination (Join-Path $RuntimeSite 'torchmcubes') -Recurse -Force
Copy-Item -LiteralPath (Get-ChildItem -Path $BuilderSite -Filter 'torchmcubes_module*.pyd' | Select-Object -First 1).FullName -Destination $RuntimeSite -Force
$InstallCommand = "call `"$VcVars`" >nul && `"$VenvPython`" -m pip install -r `"$Requirements`""
& cmd.exe /d /s /c $InstallCommand
if ($LASTEXITCODE -ne 0) { throw 'TripoSR bağımlılıkları kurulamadı. Windows üzerinde torchmcubes için Microsoft C++ Build Tools gerekir.' }
& $VenvPython -m pip uninstall -y safetensors
$TransformerRoot = Join-Path $RuntimeRoot 'Lib\site-packages\transformers'
$TorchUtilsPath = Join-Path $TransformerRoot 'pytorch_utils.py'
$VersionCheckPath = Join-Path $TransformerRoot 'dependency_versions_check.py'
$TorchUtils = Get-Content -LiteralPath $TorchUtilsPath -Raw
$TorchUtils = $TorchUtils -replace 'from safetensors\.torch import storage_ptr, storage_size', "def storage_ptr(tensor):`r`n    return tensor.untyped_storage().data_ptr()`r`n`r`ndef storage_size(tensor):`r`n    return tensor.untyped_storage().nbytes()"
Set-Content -LiteralPath $TorchUtilsPath -Value $TorchUtils -NoNewline
$VersionCheck = Get-Content -LiteralPath $VersionCheckPath -Raw
$VersionCheck = $VersionCheck -replace '\s*"safetensors",\r?\n', "`r`n"
Set-Content -LiteralPath $VersionCheckPath -Value $VersionCheck -NoNewline
& $VenvPython -c "import torch; print('CUDA available:', torch.cuda.is_available())"
if ($LASTEXITCODE -ne 0) { throw 'CUDA doğrulaması başarısız oldu.' }
Write-Host "TripoSR hazır. İlk üretimde model ağırlıkları resmi Hugging Face deposundan indirilecektir."
