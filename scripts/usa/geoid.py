"""
How far Google's 3D tiles (heights above the WGS84 ellipsoid) sit from sea-level heights, over the whole US: a 0.5 degree
grid in centimetres, public/city/v1/us-geoid.bin (72N..16N, 180W..60W). NOAA GEOID18 in the lower 48, EGM96 elsewhere,
plus the NAD83 -> WGS84 shift.

  python3 scripts/usa/geoid.py <folder with us_noaa_g2018u0.tif and us_nga_egm96_15.tif from https://cdn.proj.org>
"""
import math, os, struct, sys, zlib
import numpy as np
def read(path):
    b = open(path, 'rb').read(); en = '<' if b[:2] == b'II' else '>'
    off = struct.unpack(en+'I', b[4:8])[0]; n = struct.unpack(en+'H', b[off:off+2])[0]; T = {}
    S = {1:1,2:1,3:2,4:4,5:8,12:8,16:8}; F = {1:'B',2:'s',3:'H',4:'I',12:'d',16:'Q'}
    for i in range(n):
        t, ty, c, v = struct.unpack(en+'HHI4s', b[off+2+i*12:off+14+i*12]); L = S.get(ty,1)*c
        raw = v[:L] if L <= 4 else b[struct.unpack(en+'I', v)[0]:][:L]
        T[t] = raw if ty in (2,5) else struct.unpack(en+str(c)+F[ty], raw)
    w, h, comp, pred = T[256][0], T[257][0], T[259][0], T.get(317,(1,))[0]
    spp = T.get(277,(1,))[0]; tw, th = T[322][0], T[323][0]
    print(path, w, h, 'comp', comp, 'pred', pred, 'tile', tw, th, 'spp', spp, 'scale', T[33550][:2], 'tie', T[33922][:6], 'planar', T.get(284), 'bits', T[258], 'fmt', T.get(339))
    A = np.zeros((h, w), np.float32); nx = (w+tw-1)//tw
    for k in range(nx*((h+th-1)//th)):
        d = b[T[324][k]:T[324][k]+T[325][k]]
        d = zlib.decompress(d) if comp in (8, 32946) else d
        a = np.frombuffer(d, np.uint8).reshape(th, -1)
        if pred == 3:
            a = np.cumsum(a, axis=1, dtype=np.uint8).reshape(th, 4, tw); a = a[:, ::-1, :].transpose(0, 2, 1).copy().view('<f4')[:, :, 0]
        else: a = a.copy().view(en+'f4')
        y, x = (k//nx)*th, (k%nx)*tw; hh, ww = min(th, h-y), min(tw, w-x); A[y:y+hh, x:x+ww] = a[:hh, :ww]
    return A, T[33922][3], T[33922][4], T[33550][0], T[33550][1]

G, gl, gt, gd, _ = read(sys.argv[1] + '/us_noaa_g2018u0.tif'); E, el, et, ed, _ = read(sys.argv[1] + '/us_nga_egm96_15.tif')
mas = math.pi/180/3600/1000
T = np.array([1.00530, -1.90921, -0.54157]); R = np.array([26.78138, -0.42027, 10.93206])*mas
def nad_shift(la, lo):  # ellipsoid height in NAD83 minus WGS84 (ITRF2014), metres
    f, l = math.radians(la), math.radians(lo); up = np.array([math.cos(f)*math.cos(l), math.cos(f)*math.sin(l), math.sin(f)]); X = up*6371000
    d = T + np.array([R[2]*X[1]-R[1]*X[2], -R[2]*X[0]+R[0]*X[2], R[1]*X[0]-R[0]*X[1]])
    return float(d @ up)
def bil(A, i, j):
    i0, j0 = int(i), int(j); tx, ty = i-i0, j-j0; i1, j1 = min(i0+1, A.shape[1]-1), min(j0+1, A.shape[0]-1)
    return (A[j0,i0]*(1-tx)+A[j0,i1]*tx)*(1-ty)+(A[j1,i0]*(1-tx)+A[j1,i1]*tx)*ty
def at(la, lo):
    e = bil(E, (lo-el)/ed, (et-la)/ed); i, j = (lo+360-gl)/gd, (gt-la)/gd
    if 0 <= i < G.shape[1]-1 and 0 <= j < G.shape[0]-1:
        g = bil(G, i, j) - nad_shift(la, lo)
        m = min(i, j, G.shape[1]-1-i, G.shape[0]-1-j)*gd; k = min(1, m/1.0)  # eased into EGM96 over the grid's last degree
        return g*k + e*(1-k)
    return e
for n, la, lo in [('rocklin',38.802,-121.2565),('nyc',40.75,-73.98),('denver',39.74,-104.99),('miami',25.77,-80.19),('seattle',47.6,-122.33),('honolulu',21.3,-157.86),('anchorage',61.2,-149.9)]: print(n, round(nad_shift(la, lo),2), round(at(la,lo),2))
LA1, LO0, NY, NX = 72.0, -180.0, 113, 241  # 72N..16N, 180W..60W
A = np.array([[round(at(LA1-j*.5, LO0+i*.5)*100) for i in range(NX)] for j in range(NY)], '<i2')
A.tofile(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'public', 'city', 'v1', 'us-geoid.bin')); print(A.shape, A.nbytes, A.min(), A.max())
