param(
  [string]$ProjectRoot = (Split-Path -Parent $PSScriptRoot)
)

$ErrorActionPreference = 'Stop'
$uvRuntime = Join-Path $ProjectRoot 'runtime\uv'
$uvPython = Join-Path $uvRuntime 'Scripts\python.exe'
$shapeSitePackages = Join-Path $ProjectRoot 'runtime\hunyuan3d\Lib\site-packages'

if (-not (Test-Path $shapeSitePackages)) {
  throw "Önce CPython 3.10 x64 Hunyuan shape ortamını kurun: $shapeSitePackages"
}
if (-not (Test-Path $uvPython)) {
  py -3.10 -m venv $uvRuntime
  if ($LASTEXITCODE -ne 0) { throw 'UV worker için CPython 3.10 sanal ortamı oluşturulamadı.' }
}
$uvSitePackages = Join-Path $uvRuntime 'Lib\site-packages'
if (-not (Test-Path $uvSitePackages)) { throw "UV worker site-packages bulunamadı: $uvSitePackages" }
$sitePath = (Resolve-Path $shapeSitePackages).Path
Set-Content -LiteralPath (Join-Path $uvSitePackages 'mesh_ai_shape_runtime.pth') -Value $sitePath -Encoding ascii

& $uvPython -m pip install --disable-pip-version-check --require-hashes --no-deps -r (Join-Path $PSScriptRoot 'requirements-uv.txt')
if ($LASTEXITCODE -ne 0) { throw 'Pinli xatlas wheel kurulamadı.' }
& $uvPython -c "import sys, xatlas, trimesh, numpy, PIL, scipy; from importlib.metadata import version; assert sys.version_info[:2] == (3, 10); expected={'numpy':'2.2.6','Pillow':'12.3.0','scipy':'1.15.3','xatlas':'0.0.11'}; actual={name:version(name) for name in expected}; assert actual == expected, (actual,expected); print('Python:', sys.version.split()[0], 'versions:', actual, 'trimesh:', trimesh.__version__)"
if ($LASTEXITCODE -ne 0) { throw 'UV worker bağımlılık doğrulaması başarısız oldu.' }
