"""
Atlas mandible (approach B, Binya 10/12/2026): turns the left posterior region of a scanned
dry mandible into a signed-distance grid for the procedural case.

Source: Kizilay, Kopuz, Corumlu, Akcer, Eldiven (2026). 3D Mandible Model Generated from Real
Bone Scanning Data for Anatomy Education. Zenodo, doi:10.5281/zenodo.21361756, CC BY 4.0
(file mab1.stl, not stored in the repository: download it from the record).

Steps, in the case frame (+x distal, +y up, +z buccal; mm):
1. rigid transform: the socket of the 37 goes to the 37 of the case, the alveolar crest at the
   37 to the crest of the case, the tooth row to +x, the specimen's vertical to +y;
2. parity voxelisation (the mesh is watertight);
3. the empty sockets of the dry specimen are filled up to the surrounding crest (closing of the
   crest height map) and the digitally reconstructed canal (a tunnel) is filled (holes of each
   section across the tooth row); the case has its own teeth and canal;
4. signed distance (EDT), lightly smoothed, sampled on a 0.5 mm grid, stored as int8.

Usage: python build_mandible_sdf.py mab1.stl params.json out.json   (numpy, scipy)
"""
import sys, json, base64
import numpy as np
from scipy import ndimage as ndi

stl, params_path, out_path = sys.argv[1:4]
P = json.load(open(params_path))
raw = open(stl, 'rb').read()
n = int.from_bytes(raw[80:84], 'little')
assert 84 + 50 * n == len(raw), 'binary STL expected'
tri = np.frombuffer(raw, dtype=np.dtype([('n', '<f4', 3), ('v', '<f4', (3, 3)), ('a', '<u2')]),
                    count=n, offset=84)['v'].astype(np.float64)

# Keep the mandible (largest connected component; drops the printing support).
q = np.round(tri.reshape(-1, 3) * 1000).astype(np.int64)
_, inv = np.unique(q, axis=0, return_inverse=True)
inv = inv.reshape(-1, 3)
lab = np.arange(inv.max() + 1)
e = np.concatenate([inv[:, [0, 1]], inv[:, [1, 2]], inv[:, [2, 0]]])
while True:
    m = np.minimum(lab[e[:, 0]], lab[e[:, 1]])
    new = lab.copy()
    np.minimum.at(new, e[:, 0], m)
    np.minimum.at(new, e[:, 1], m)
    new = new[new]
    if (new == lab).all():
        break
    lab = new
tl = lab[inv[:, 0]]
ids, cnt = np.unique(tl, return_counts=True)
tri = tri[tl == ids[np.argmax(cnt)]]

# 1. Frame.
d = np.array(P['rowDirection'], float); d /= np.linalg.norm(d)
up = np.array([0, 0, 1.0]); d -= up * (d @ up); d /= np.linalg.norm(d)
bu = np.cross(d, up)
anchor_s = np.array(P['specimenAnchor'], float)   # 37 socket centre (x, y) and crest height (z)
anchor_c = np.array(P['caseAnchor'], float)       # (x of the 37, crest y, centre z)
R = np.stack([d, up, bu])                         # rows: case axes in specimen coordinates
tri_c = (tri - anchor_s) @ R.T + anchor_c

# 2. Voxelisation on the case grid (voxel centres at origin + i*h), rays along +z.
h = P['voxelMm']
org = np.array(P['originMm'], float); size = np.array(P['sizeMm'], float)
pad = P['padMm']
o = org - pad
dims = np.round((size + 2 * pad) / h).astype(int) + 1
nx, ny, nz = dims
lo = tri_c.min(1); hi = tri_c.max(1)
keep = (hi[:, 0] >= o[0] - h) & (lo[:, 0] <= o[0] + nx * h) & (hi[:, 1] >= o[1] - h) & (lo[:, 1] <= o[1] + ny * h)
T = tri_c[keep]; lo = lo[keep]; hi = hi[keep]
i0 = np.ceil((lo[:, 0] - o[0]) / h).astype(int); i1 = np.floor((hi[:, 0] - o[0]) / h).astype(int)
j0 = np.ceil((lo[:, 1] - o[1]) / h).astype(int); j1 = np.floor((hi[:, 1] - o[1]) / h).astype(int)
ni = np.maximum(i1 - i0 + 1, 0); nj = np.maximum(j1 - j0 + 1, 0)
A, B, C = T[:, 0], T[:, 1], T[:, 2]
cols, zs = [], []
for di in range(int(ni.max())):
    for dj in range(int(nj.max())):
        s = (ni > di) & (nj > dj)
        if not s.any():
            continue
        ii = i0[s] + di; jj = j0[s] + dj
        px = o[0] + ii * h; py = o[1] + jj * h
        a, b, c = A[s], B[s], C[s]
        v0 = b[:, :2] - a[:, :2]; v1 = c[:, :2] - a[:, :2]
        v2 = np.stack([px, py], 1) - a[:, :2]
        den = v0[:, 0] * v1[:, 1] - v1[:, 0] * v0[:, 1]
        ok = np.abs(den) > 1e-15
        sd = np.where(ok, den, 1)
        u = np.where(ok, (v2[:, 0] * v1[:, 1] - v1[:, 0] * v2[:, 1]) / sd, -1)
        v = np.where(ok, (v0[:, 0] * v2[:, 1] - v2[:, 0] * v0[:, 1]) / sd, -1)
        hit = ok & (u >= 0) & (v >= 0) & (u + v <= 1) & (ii >= 0) & (ii < nx) & (jj >= 0) & (jj < ny)
        z = a[:, 2] + u * (b[:, 2] - a[:, 2]) + v * (c[:, 2] - a[:, 2])
        cols.append((ii * ny + jj)[hit]); zs.append(z[hit])
cols = np.concatenate(cols); zs = np.concatenate(zs)
srt = np.lexsort((zs, cols)); cols = cols[srt]; zs = zs[srt]
occ = np.zeros((nx, ny, nz), bool)
zc = o[2] + np.arange(nz) * h
starts = np.r_[0, np.flatnonzero(np.diff(cols)) + 1]; ends = np.r_[starts[1:], len(cols)]
odd = 0
for s0, e0 in zip(starts, ends):
    zz = zs[s0:e0]
    if len(zz) % 2:
        odd += 1; zz = zz[:-1]
    i, j = divmod(int(cols[s0]), ny)
    for k in range(0, len(zz), 2):
        occ[i, j, (zc >= zz[k]) & (zc < zz[k + 1])] = True

# 3a. Canal tunnel and other enclosed cavities: holes of each section across the tooth row.
for i in range(nx):
    occ[i] = ndi.binary_fill_holes(occ[i])
# 3b. Sockets: closing of the top height map over the alveolar region, filled from the socket
# floor up to the closed crest.
yy = o[1] + np.arange(ny) * h
top = np.where(occ.any(1), ny - 1 - np.argmax(occ[:, ::-1, :], axis=1), -1).astype(float)  # (nx, nz)
r = int(round(P['socketClosingMm'] / h))
disk = (np.add.outer(np.arange(-r, r + 1) ** 2, np.arange(-r, r + 1) ** 2) <= r * r)
closed = ndi.grey_closing(top, footprint=disk)
xs = o[0] + np.arange(nx) * h
region = (xs[:, None] <= P['socketFillMaxXMm']) & (top >= 0)
fill_to = np.where(region, np.minimum(closed, top + P['socketFillMaxDepthMm'] / h), top)
for i in range(nx):
    for k in range(nz):
        t, f = int(top[i, k]), int(fill_to[i, k])
        if t >= 0 and f > t:
            occ[i, t + 1:f + 1, k] = True

# 4. Signed distance (mm), smoothed, on the 0.5 mm grid over the case volume.
din = ndi.distance_transform_edt(occ) * h
dout = ndi.distance_transform_edt(~occ) * h
sdf = np.where(occ, -(din - h / 2), dout - h / 2)
sdf = ndi.gaussian_filter(sdf, P['smoothMm'] / h)
step = int(round(P['gridMm'] / h))
p0 = int(round(pad / h))
g = sdf[p0::step, p0::step, p0::step]
gdims = (np.floor(size / P['gridMm']).astype(int) + 1)
g = g[:gdims[0], :gdims[1], :gdims[2]]
unit = P['unitMm']
q8 = np.clip(np.round(g / unit), -127, 127).astype(np.int8)
data = np.ascontiguousarray(q8.transpose(2, 1, 0)).tobytes()  # x fastest, then y, then z
out = {
    'source': P['source'],
    'specimenAnchor': P['specimenAnchor'], 'caseAnchor': P['caseAnchor'], 'rowDirection': P['rowDirection'],
    'originMm': org.tolist(), 'spacingMm': P['gridMm'], 'dims': [int(x) for x in g.shape],
    'unitMm': unit, 'clampMm': 127 * unit,
    'oddColumns': odd,
    'sdf': base64.b64encode(data).decode(),
}
json.dump(out, open(out_path, 'w'))
print('dims', g.shape, 'odd columns', odd, 'bone fraction', float(occ.mean()))
