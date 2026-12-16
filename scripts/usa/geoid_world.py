"""
Sea level against the WGS84 ellipsoid (what Google's 3D tiles are measured from) all over the world: EGM96 (NGA, public
domain), a 0.5 degree grid in centimetres → public/city/v1/world-geoid.bin, 361 rows from 90N, 721 columns from 180W.
(The US has its own finer one: geoid.py.) macOS carries EGM96 at 0.25 degrees, packed as running differences.

  python3 scripts/usa/geoid_world.py   (with numpy)
"""
import lzma, pathlib, struct
import numpy as np
b = open('/System/Library/PrivateFrameworks/GeoServices.framework/Versions/A/Resources/egm96.bin', 'rb').read()
assert b[:4] == b'HGRD'
low, step = struct.unpack('<ff', b[32:40])
g = low + step * np.cumsum(np.frombuffer(lzma.decompress(b[48:]), '<i2').astype(np.int64)).reshape(721, 1441)  # from 90N, 0E
w = np.roll(g[:, :1440], 720, axis=1)[::2, ::2]
w = np.hstack([w, w[:, :1]])
out = pathlib.Path(__file__).resolve().parents[2] / 'public/city/v1/world-geoid.bin'
out.write_bytes(np.round(w * 100).astype('<i2').tobytes())
us = np.frombuffer((out.parent / 'us-geoid.bin').read_bytes(), '<i2').reshape(113, 241) / 100
d = w[36:149, :241] - us
print(w.shape, out.stat().st_size, 'bytes; against the US grid: median', np.median(d).round(2), 'worst', np.abs(d).max().round(2))
for n, la, lo, true in [('London', 51.5, 0, 45.5), ('Tokyo', 35.5, 139.5, 38), ('Sydney', -34, 151, 22), ('Sri Lanka low', 5, 79, -100), ('Nairobi', -1.5, 37, -16)]:
    print(n, w[int((90 - la) * 2), int((lo + 180) * 2)].round(1), 'expected about', true)
