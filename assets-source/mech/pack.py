"""Discard PNG fallback payload left by Blender 5.3 when KTX2 and Meshopt are combined."""
import json
import struct
from pathlib import Path


def cached_maps(path):
    raw = path.read_bytes()
    size = struct.unpack_from('<I',raw,12)[0]
    doc = json.loads(raw[20:20+size])
    maps = {}
    for mat in doc['materials']:
        for key,index in slots(mat):
            tex = doc['textures'][index]
            src = tex['extensions']['KHR_texture_basisu']['source']
            v = doc['bufferViews'][doc['images'][src]['bufferView']]
            start = 28+size+v['byteOffset']
            maps[(mat['name'],key)] = raw[start:start+v['byteLength']]
    return maps


def slots(material):
    for fields in (material, material['pbrMetallicRoughness']):
        for key, value in fields.items():
            if key.endswith('Texture'):
                yield key, value['index']


def pack(path, cache=None):
    raw = path.read_bytes()
    size = struct.unpack_from('<I', raw, 12)[0]
    doc = json.loads(raw[20:20+size])
    body = memoryview(raw)[28+size:]
    if 'KHR_texture_basisu' in doc['extensionsRequired']:
        return
    views, images, binary = [], [], bytearray()
    remap = {}
    # Geometry and image views can be interleaved in the compressed buffer.
    for i, v in enumerate(doc['bufferViews']):
        if v['buffer'] == 0:
            continue
        encoded = v['extensions']['EXT_meshopt_compression']
        offset = encoded.get('byteOffset',0)
        binary.extend(bytes(-len(binary)%4))
        encoded['byteOffset'] = len(binary)
        binary.extend(body[offset:offset+encoded['byteLength']])
        remap[i] = len(views)
        views.append(v)
    for a in doc['accessors']:
        a['bufferView'] = remap[a['bufferView']]
    if cache:
        by_texture = {}
        for mat in doc['materials']:
            for key,index in slots(mat):
                name = 'MAT_Frame' if mat['name']=='MAT_Fairing' else mat['name']
                by_texture[index] = cache[(name,key)]
        doc['extensionsUsed'].append('KHR_texture_basisu')
    duplicates={}
    for index,texture in enumerate(doc['textures']):
        if cache:
            pixels = by_texture[index]
            texture.pop('source')
            texture['extensions'] = {'KHR_texture_basisu':{'source':duplicates.setdefault(pixels,len(images))}}
            if duplicates[pixels] < len(images):
                continue
            binary.extend(bytes(-len(binary)%4))
            images.append({'mimeType':'image/ktx2','bufferView':len(views)})
            views.append({'buffer':0,'byteOffset':len(binary),'byteLength':len(pixels)})
            binary.extend(pixels)
            continue
        ext = texture['extensions']['KHR_texture_basisu']
        texture.pop('source',None)
        if ext['source'] in duplicates:
            ext['source']=duplicates[ext['source']]
            continue
        duplicates[ext['source']]=len(images)
        image = doc['images'][ext['source']].copy()
        assert image['mimeType']=='image/ktx2'
        v = doc['bufferViews'][image['bufferView']].copy()
        off = v['byteOffset']
        binary.extend(bytes(-len(binary)%4))
        v['byteOffset'] = len(binary)
        binary.extend(body[off:off+v['byteLength']])
        image['bufferView'] = len(views)
        views.append(v)
        ext['source'] = len(images)
        images.append(image)
    doc['bufferViews'] = views
    doc['images'] = images
    doc['buffers'][0]['byteLength'] = len(binary)
    doc['extensionsRequired'].append('KHR_texture_basisu')
    binary.extend(bytes(-len(binary)%4))
    text = json.dumps(doc,separators=(',',':')).encode()
    text += b' '*(-len(text)%4)
    header = struct.pack('<4sIII4s',b'glTF',2,28+len(text)+len(binary),len(text),b'JSON')
    path.write_bytes(header+text+struct.pack('<I4s',len(binary),b'BIN\0')+binary)


if __name__ == '__main__':
    for file in (Path(__file__).resolve().parents[2]/'public/assets/models/mech').glob('player-mech*.glb'):
        pack(file)
