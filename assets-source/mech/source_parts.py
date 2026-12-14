"""Connected part inventory for the supplied Sketchfab GLB. Coordinates are Z-up."""
from pathlib import Path
import json
import struct
import numpy as np

SOURCE = Path(__file__).resolve().parents[2] / "m1a4_juggernaut.glb"
raw = SOURCE.read_bytes()
length = struct.unpack_from("<I", raw, 12)[0]
doc = json.loads(raw[20:20+length])
def data(index):
    a = doc["accessors"][index]
    v = doc["bufferViews"][a["bufferView"]]
    offset = 28 + length + v.get("byteOffset", 0) + a.get("byteOffset", 0)
    size = {"VEC2":2, "VEC3":3, "SCALAR":1}[a["type"]]
    return np.frombuffer(raw, "<f4" if a["componentType"] == 5126 else "<u4", size*a["count"], offset).reshape(-1, size)

parts = []
for material, start in enumerate((0,7)):
    positions = data(start)
    triangles = data(start + 6).reshape(-1,3)
    # Join UV seam duplicates for classification only. Keep original split normals.
    keys = [tuple(v) for v in np.round(positions,4)]
    parent = {k:k for k in keys}
    def find(k):
        while k != parent[k]:
            parent[k] = parent[parent[k]]
            k = parent[k]
        return k
    for i,j,k in triangles:
        parent[find(keys[j])] = find(keys[i])
        parent[find(keys[k])] = find(keys[i])
    groups = {}
    for face in triangles:
        groups.setdefault(find(keys[face[0]]), []).append(face)
    for faces in groups.values():
        parts.append((material, np.array(faces)))
if __name__ == "__main__":
    for i,(mat,faces) in enumerate(parts):
        p = data(7*mat)[faces.flatten()]
        lo,hi = p.min(0),p.max(0)
        print(f"{i:3d} {mat} {len(faces):4d}",*["%5.2f"%a for a in [*(.5*(lo+hi)),*(hi-lo)]])
