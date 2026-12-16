"""
Clean the novel-view renders of a street scene with NVIDIA's reference-guided Difix (research/evaluation licence),
each against the real photo nearest its viewpoint. Resumable: views already cleaned are skipped.

  <difix venv>/bin/python scripts/rocklin/difix_clean.py <training set dir, e.g. …/pilot1/hd> [width height]

Reads <set>/novel/poses.json and <set>/novel/render/*.png; writes <set>/novel/clean/*.png (default 1024×768).
Difix itself lives in ~/RocklinData/tools/difix (model_ref = nvidia/difix_ref, code = nv-tlabs/Difix3D).

On Apple's GPU (measured 2026-11-29, 1024×768): ~5.3 s per image in half precision, memory flat at ~3.6 GB
(768×576: ~2.7 s). Two things matter:
- The pipeline leaves the VAE encoder's skip activations (both images, full resolution) attached to the model
  after every call (vae.encoder.current_down_blocks / vae.decoder.incoming_skip_acts). Left there, memory grew by
  GBs per image until the Mac swapped to a halt; clearing them after each image keeps it flat.
- Half precision halves memory and time and matches full precision to 59 dB (visually identical).
"""
import gc, json, os, sys, time
import torch
from PIL import Image

T = os.path.expanduser('~/RocklinData/tools/difix')
sys.path.insert(0, f'{T}/code/src')
from pipeline_difix import DifixPipeline  # noqa: E402

SET = sys.argv[1]
SIZE = (int(sys.argv[2]), int(sys.argv[3])) if len(sys.argv) > 3 else (1024, 768)
poses = json.load(open(f'{SET}/novel/poses.json'))
os.makedirs(f'{SET}/novel/clean', exist_ok=True)
todo = [p for p in poses if not os.path.exists(f'{SET}/novel/clean/{p["name"]}') and os.path.exists(f'{SET}/novel/render/{p["name"]}')]
print(f'{len(todo)} of {len(poses)} to clean at {SIZE[0]}×{SIZE[1]}', flush=True)
pipe = DifixPipeline.from_pretrained(f'{T}/model_ref', torch_dtype=torch.float16).to('mps')
pipe.set_progress_bar_config(disable=True)
t_all = time.time()
for n, p in enumerate(todo):
    t0 = time.time()
    img = Image.open(f'{SET}/novel/render/{p["name"]}').convert('RGB').resize(SIZE, Image.LANCZOS)
    ref = Image.open(f'{SET}/images/{p["ref"]}').convert('RGB').resize(SIZE, Image.LANCZOS)
    with torch.inference_mode():
        out = pipe('remove degradation', image=img, ref_image=ref, num_inference_steps=1, timesteps=[199], guidance_scale=0.0,
                   height=SIZE[1], width=SIZE[0]).images[0]
    pipe.vae.encoder.current_down_blocks = None; pipe.vae.decoder.incoming_skip_acts = None  # the leak (see above)
    out.save(f'{SET}/novel/clean/{p["name"]}.tmp.png'); os.replace(f'{SET}/novel/clean/{p["name"]}.tmp.png', f'{SET}/novel/clean/{p["name"]}')
    del out; gc.collect(); torch.mps.empty_cache()
    eta = (time.time() - t_all) / (n + 1) * (len(todo) - n - 1) / 60
    print(f'{n + 1}/{len(todo)} {p["name"]} {time.time() - t0:.1f}s, ~{eta:.0f} min left', flush=True)
print('DONE', flush=True)
