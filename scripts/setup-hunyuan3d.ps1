param(
  [string]$ProjectRoot = (Split-Path -Parent $PSScriptRoot)
)

$ErrorActionPreference = 'Stop'
$runtime = Join-Path $ProjectRoot 'runtime\hunyuan3d'
$python = Join-Path $runtime 'Scripts\python.exe'
if (-not (Test-Path $python)) {
  py -3.10 -m venv $runtime
}
& $python -m pip install --upgrade pip setuptools wheel
& $python -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cu121
& $python -m pip install diffusers einops opencv-python numpy transformers omegaconf tqdm trimesh pygltflib accelerate huggingface_hub
& $python -m pip install -e (Join-Path $ProjectRoot 'engines\Hunyuan3D-2') --no-deps
& $python -c "import torch; from hy3dgen.shapegen import Hunyuan3DDiTFlowMatchingPipeline; print('Hunyuan3D shape runtime ready:', torch.cuda.is_available())"
