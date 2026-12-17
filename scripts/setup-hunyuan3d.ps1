param(
  [string]$ProjectRoot = (Split-Path -Parent $PSScriptRoot)
)

$ErrorActionPreference = 'Stop'
$runtime = Join-Path $ProjectRoot 'runtime\hunyuan3d'
$python = Join-Path $runtime 'Scripts\python.exe'
$source = Join-Path $runtime 'source'
if (-not (Test-Path $python)) {
  py -3.10 -m venv $runtime
  if ($LASTEXITCODE -ne 0) { throw 'Python 3.10 x64 venv oluşturulamadı.' }
}
if (-not (Test-Path (Join-Path $source 'setup.py'))) { throw "Resmî Hunyuan3D kaynağı bulunamadı: $source" }
& $python -m pip install --upgrade pip setuptools wheel
if ($LASTEXITCODE -ne 0) { throw 'Python paket araçları güncellenemedi.' }
& $python -m pip install torch==2.7.1 torchvision==0.22.1 --index-url https://download.pytorch.org/whl/cu128
if ($LASTEXITCODE -ne 0) { throw 'PyTorch CUDA 12.8 kurulamadı.' }
& $python -m pip install ninja pybind11 diffusers==0.32.2 einops opencv-python transformers==4.49.0 omegaconf tqdm trimesh pymeshlab pygltflib accelerate scikit-image PyYAML
if ($LASTEXITCODE -ne 0) { throw 'Hunyuan3D shape bağımlılıkları kurulamadı.' }
& $python -m pip install --no-deps -e $source
if ($LASTEXITCODE -ne 0) { throw 'Hunyuan3D kaynak paketi editable olarak bağlanamadı.' }
& $python -c "import torch; from hy3dgen.shapegen import Hunyuan3DDiTFlowMatchingPipeline; assert torch.cuda.is_available(), 'CUDA GPU unavailable'; x=torch.ones((2,2),device='cuda'); torch.cuda.synchronize(); print('PyTorch:', torch.__version__, 'CUDA:', torch.version.cuda, 'GPU:', torch.cuda.get_device_name(0), 'shape import: OK', 'GPU tensor:', x.sum().item())"
if ($LASTEXITCODE -ne 0) { throw 'PyTorch GPU veya Hunyuan3D shape doğrulaması başarısız oldu.' }
