"""Build the M1A4 rig and game LODs with Blender 5.3. See docs/ASSET_PIPELINE.md."""
from pathlib import Path
from math import asin, atan2, cos, sin, radians, pi
import hashlib
import sys

import bpy
import bmesh
from mathutils import Matrix, Vector

HERE = Path(__file__).resolve().parent
OUT = HERE.parents[1] / "public/assets/models/mech"
OUT.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(HERE))
from pack import pack,cached_maps
from source_parts import SOURCE, raw, data, doc, parts, np

if hashlib.sha256(raw).hexdigest() != "fe5fd8be7cf2d6e81f086f23601c0dc58103e670321861b431a2eddecf4544c5":
    raise ValueError("Part assignments require the original m1a4_juggernaut.glb (see source_parts.py)")

# The source was posed diagonally in Z-up space. Use the chassis cross shaft as +X.
def center(index):
    material, faces = parts[index]
    p = data(material*7)[faces.flatten()]
    return Vector(((p.max(0)+p.min(0))*.5).tolist())

right = (center(17)-center(16)).normalized()
basis = Matrix((right, (-right.y, right.x, 0), (0,0,1)))
origin = sum((center(i) for i in [5,8,11,14]), Vector()) / 4
origin.z = -1.51
scale = .47
def point(i):
    return basis @ (center(i)-origin) * scale

def rot(axis, angle):
    return Matrix.Rotation(angle,3,axis)

def vec(x,y,z):
    return Vector((x,y,z))

def empty(name, parent, pos=(0,0,0)):
    obj=bpy.data.objects.new(name,None)
    bpy.context.collection.objects.link(obj)
    obj.empty_display_type='ARROWS'
    obj.empty_display_size=.075
    obj.parent=parent
    obj.location=pos
    return obj

def limit(obj, axis, low, high):
    c=obj.constraints.new('LIMIT_ROTATION')
    c.owner_space='LOCAL'
    c.use_limit_x=c.use_limit_y=c.use_limit_z=True
    setattr(c,'min_'+axis,radians(low))
    setattr(c,'max_'+axis,radians(high))
    c.use_transform_limit=True

def finish(name, mesh, parent, mat):
    obj=bpy.data.objects.new(name,mesh)
    bpy.context.collection.objects.link(obj)
    obj.parent=parent
    mesh.materials.append(mat)
    mesh.update()
    return obj

def solid(name, color, metal, rough):
    mat=bpy.data.materials.new(name)
    mat.use_nodes=True
    shader=mat.node_tree.nodes.get('Principled BSDF')
    shader.inputs['Base Color'].default_value=(*color,1)
    shader.inputs['Metallic'].default_value=metal
    shader.inputs['Roughness'].default_value=rough
    mat.diffuse_color=(*color,1)
    return mat

# Build groups from connected source parts. This preserves seam normals and the original
# atlas coordinates, with one draw per rigid group and finish instead of per loose part.
def group(name, parent, ids, pivot, transform=Matrix.Identity(3), override=None, offset=Vector()):
    for mat in (0,1):
        chosen=[i for i in ids if parts[i][0]==mat and i not in omit]
        if not chosen:
            continue
        assert not used.intersection(chosen), chosen
        used.update(chosen)
        ix,faces=np.unique(np.vstack([parts[i][1] for i in chosen]),return_inverse=True)
        p=(data(mat*7)[ix]-np.array(origin)) @ np.array(basis).T * scale
        local=(p-np.array(pivot)) @ np.array(transform).T + np.array(offset)
        normals=data(mat*7+1)[ix] @ np.array(transform @ basis).T
        uv=data(mat*7+3)[ix].copy()
        uv[:,1]=1-uv[:,1]
        mesh=bpy.data.meshes.new(name)
        mesh.from_pydata(local.tolist(),[],faces.reshape(-1,3).tolist())
        layer=mesh.uv_layers.new(name="UVMap")
        layer.data.foreach_set('uv',uv[faces.flatten()].astype('f').ravel())
        mesh.polygons.foreach_set('use_smooth', np.ones(len(mesh.polygons),dtype=bool))
        mesh.normals_split_custom_set_from_vertices(normals.tolist())
        obj=finish(name+('_Armor' if mat else ''),mesh,parent,override or mats[mat])
        if lod==2 and len(mesh.polygons)>85 and 'Shoe' not in name:
            mod=obj.modifiers.new('Distance reduction','DECIMATE')
            mod.ratio=.74
            mod.use_collapse_triangulate=True

def trim(name,parent,profile,mat):
    # Lathed actuator in local +Y. Profile is (distance, radius) including seal lands.
    seg=[20,10,6][lod]
    verts=[(r*cos(2*pi*i/seg), y, r*sin(2*pi*i/seg)) for y,r in profile for i in range(seg)]
    faces=[]
    for row in range(len(profile)-1):
        for i in range(seg):
            a=row*seg+i
            b=row*seg+(i+1)%seg
            faces.append([a,a+seg,b+seg,b])
    faces+=[list(range(seg)),list(reversed(range(len(verts)-seg,len(verts))))]
    me=bpy.data.meshes.new(name)
    me.from_pydata(verts,[],faces)
    for f in list(me.polygons)[:-2]:
        f.use_smooth=abs(f.normal.y)<.5
    return finish(name,me,parent,mat)

def hose(name,parent,points,radius,mat):
    # Fixed conduit runs terminate on their own link, never across a rotating hinge.
    bm=bmesh.new()
    prev=None
    for i,p in enumerate(points):
        tangent=(points[min(i+1,len(points)-1)]-points[max(i-1,0)]).normalized()
        axes=tangent.to_track_quat('Z','Y')
        row=[bm.verts.new(p+axes @ vec(radius*cos(j*pi/4),radius*sin(j*pi/4),0)) for j in range(8)]
        if prev:
            for j in range(8):
                f=bm.faces.new((prev[j-1],prev[j],row[j],row[j-1]))
                f.smooth=True
        prev=row
    me=bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    finish(name,me,parent,mat)

def linkage(code,hip,knee,upper,lower):
    # Same signed axis at both ends. The two barrels overlap over the allowed travel.
    start=-upper.normalized()*.52+vec(0,0,-.125)
    end=lower.normalized()*.54+vec(0,-.108,-.046)
    base=empty(code+'Sleeve',hip,upper+start)
    tip=empty(code+'Rod',knee,end)
    # Separate fixed pin targets avoid constraint dependency cycles in Blender.
    upper_pin=empty(code+'UpperPin',hip,base.location)
    lower_pin=empty(code+'LowerPin',knee,tip.location)
    for node,target in ((base,lower_pin),(tip,upper_pin)):
        track=node.constraints.new('DAMPED_TRACK')
        track.target=target
        track.track_axis='TRACK_Y'
    trim('Damper',base,[(0,.05),(.02,.06),(.085,.06),(.09,.048),(.36,.048),(.365,.056),
                        (.42,.056),(.428,.048),(.428,.032)],gunmetal)
    trim('Plunger',tip,[(0,.046),(.04,.046),(.062,.031),(.55,.031)],steel)
    for obj,anchor in ((hip,upper+start),(knee,end)):
        pin=trim('Bearing',obj,[(-.082,.044),(-.074,.064),(.074,.064),(.082,.044)],gunmetal)
        pin.location=anchor
        pin.rotation_euler.z=pi/2
    if lod==0:
        for side in (-1,1):
            line=[upper*t+vec(side*x,0,z) for t,x,z in [
                (.12,.083,0),(.16,.119,-.07),(.22,.136,-.124),(.32,.139,-.16),
                (.57,.13,-.17),(.7,.119,-.14),(.78,.096,-.10),(.83,.068,-.015)]]
            hose('Return_line',hip,line,.016,rubber)

def leg(index, label, yaw):
    code='Leg_'+label+'_'
    j=4+3*index
    h,k,a=point(j+1),point(j),point(j+2)
    u,l=k-h,a-k
    mount=empty(code+'Root',chassis,h-body)
    mount.rotation_euler.z=radians(yaw)
    hip=empty(code+'Hip',mount)
    # Align each rigid limb to its sagittal plane. Preserve the original link lengths.
    elevation=radians(23 if label[0]=='F' else 12)
    ankle_height=.334
    def align(v,angle):
        return rot('X',angle-asin(v.z/v.length)) @ rot('Z',atan2(v.x,v.y))
    ru=align(u,elevation)
    upper=ru @ u
    rl=align(l,asin((ankle_height-h.z-upper.z)/l.length))
    lower=rl @ l
    knee=empty(code+'Knee',hip,upper)
    foot=empty(code+'Foot',knee,lower)
    limit(hip,'x',-18,18)
    limit(knee,'x',-25,23)
    detail=208+8*index
    beam=[182,189,195,201][index]
    group(code+'Upper',hip,[j+1,beam+(2 if index==0 else 1),[243,245,247,249][index],*range(detail+4,detail+8)],h,ru)
    group(code+'Lower',knee,[j,beam,[241,244,246,248][index],*range(detail,detail+4)],k,rl)
    sole=beam+(4 if index==0 else 3)
    # Strip the source pose from the oriented rectangular ankle block. The long
    # tread axis runs across the leg, with the curved sole tangent to the deck.
    block=data(0)[np.unique(parts[sole-1][1])] @ np.array(basis).T
    axes=np.linalg.eigh(np.cov(block.T))[1]
    z=Vector(axes[:,0].tolist())
    x=Vector(axes[:,2].tolist())
    if z.z<0: z=-z
    if x.dot(rot('Z',radians(yaw)) @ vec(1,0,0))<0: x=-x
    footRot=Matrix([x,z.cross(x),z])
    sole_points=data(0)[parts[sole][1].flatten()]
    sole_z=scale*((sole_points-np.array(center(j+2))) @ np.array(footRot @ basis).T)[:,2].min()
    group(code+'Shoe',foot,[sole-1,sole,sole+1,sole+2],a,footRot,offset=vec(0,0,-ankle_height-sole_z))
    group(code+'Ankle',foot,[j+2],a,footRot)
    empty(code+'Contact',foot,(0,0,-ankle_height))
    linkage(code,hip,knee,upper,lower)

def build():
    global mats,gunmetal,steel,rubber,chassis,body,omit,used
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(SOURCE))
    mats=[bpy.data.materials[m['name']] for m in doc['materials']]
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete()
    for m in list(bpy.data.meshes):
        if not m.users:
            bpy.data.meshes.remove(m)
    for mat,name in zip(mats,('MAT_Frame','MAT_Armor')):
        mat.name=name
        for node in mat.node_tree.nodes:
            if node.type in ('NORMAL_MAP','UVMAP'):
                node.uv_map='UVMap'
    for image in bpy.data.images:
        if lod and image.size[0]>1024:
            image.scale(1024 if lod==1 else 512,1024 if lod==1 else 512)
            image.pack()
    steel=solid("MAT_Hydraulic",(.55,.58,.62),.88,.24)
    gunmetal=solid("MAT_Bearing",(.082,.093,.098),.71,.38)
    rubber=solid("MAT_Hose",(.018,.021,.022),.04,.67)
    olive=solid("MAT_Fairing",(.067,.083,.038),.51,.51)
    # Preserve the original housing's surface relief under the new paint.
    normal=next(n for n in mats[0].node_tree.nodes if n.type=='NORMAL_MAP')
    paint=olive.node_tree
    tex=paint.nodes.new('ShaderNodeTexImage')
    tex.image=normal.inputs['Color'].links[0].from_node.image
    tex.location=(-650,-380)
    bump=paint.nodes.new('ShaderNodeNormalMap')
    bump.location=(-320,-380)
    paint.links.new(tex.outputs[0],bump.inputs['Color'])
    paint.links.new(bump.outputs[0],paint.nodes.get('Principled BSDF').inputs['Normal'])
    lens=solid("MAT_Sensor",(.37,.018,.008),.32,.17)
    shader=lens.node_tree.nodes.get('Principled BSDF')
    shader.inputs['Emission Color'].default_value=(1,.026,.005,1)
    shader.inputs['Emission Strength'].default_value=.42
    omit=set()
    if lod>=1:
        omit.update([*range(162,182),*range(103,109),*range(63,69),*range(39,45),54])
    if lod==2:
        omit.update([*range(18,30),*range(32,36),*range(93,99),*range(138,143),*range(146,149),
                     151,152,153,154,156,157,114,117,45,76,77,87,88,111,112])
    used=set()
    scene=bpy.context.scene
    scene.unit_settings.system='METRIC'
    root=empty('Mech_Root',None)
    for key,value in doc['asset']['extras'].items():
        root[key]=value
    root['adaptation']='Project 86 / rigid pivots, stance, linkage, optics, materials and LODs'
    body=vec(0,0,1.25)
    chassis=empty('Chassis',root,body)
    empty('CameraAnchor',chassis,(0,.49,.51))
    group('Front_Optical_Sensor',chassis,[0],body,override=lens)
    group('Cockpit',chassis,[51,52,207],body)
    hinge=vec(.005,.79,4.22)*scale
    cover=empty('Cockpit_Armor',chassis,hinge-body)
    group('Hatch',cover,[242],hinge)
    cover.rotation_euler.x=radians(-66)
    # The original fixed carrier runs down behind the chassis. Keep it fixed
    # and seat a compact bearing above it to clear the rear legs on traverse.
    support=vec(.008,-.57,3.88)*scale
    pedestal=empty('Dorsal_Support',chassis,support-body)
    group('Brackets',pedestal,[113,114,115,116,117,118,119,69,82,85],support)
    pedestal.scale.z=.53
    spine=empty('Rear_Spine',chassis,support-body)
    group('Spine',spine,[121],support)
    spine.scale.z=.49
    ring=vec(.008,-.57,4.69)*scale
    trunnion=vec(.008,-.89,5.34)*scale
    turret=empty('TurretPivot',chassis,ring-body)
    race=trim('Yaw_Bearing',turret,[(-.09,.29),(-.075,.33),(-.025,.33),(-.02,.28),(.025,.28),(.032,.31),(.08,.31),(.095,.29)],gunmetal)
    race.rotation_euler.x=pi/2
    pivot=trim('Yaw_Hub',turret,[(.088,.22),(.155,.21),(.19,.16)],steel)
    pivot.rotation_euler.x=pi/2
    pitch=empty('BarrelElevationPivot',turret,trunnion-ring)
    limit(pitch,'x',-5,13)
    recoil=empty('Weapon_Recoil',pitch)
    empty('MuzzleAnchor',recoil,vec(.01,9.73,6.2)*scale-trunnion)
    group('Weapon_Assembly',pitch,[3,123,124,125,127,128,130,155],trunnion,override=olive)
    group('Cradle',turret,[158,160],ring)
    group('Slide',recoil,[120,144,145,146,147,148,240],trunnion)
    group('Carrier',pitch,[i for i in range(122,182) if i not in used],trunnion)
    for index,(code,angle) in enumerate([('FL',52),('RL',133),('FR',-52),('RR',-133)]):
        leg(index,code,angle)
    group('Rear_Mechanical_Assembly',chassis,[50,56,57,58,59,60,61,62],body)
    group('Engine_Assembly',chassis,[1,2,*range(16,36),78,79,80,81],body)
    group('Main_Frame',chassis,[i for i in range(183) if i not in used]+[183],body)
    assert used | omit == set(range(250)),set(range(250))-used-omit
    # Reuse identical machined items across the four limbs.
    shared={}
    for obj in scene.objects:
        if obj.name.split('.')[0] in ('Damper','Plunger','Bearing'):
            obj.data=shared.setdefault(obj.name.split('.')[0],obj.data)
    bpy.context.view_layer.update()
    scene['Source']=doc['asset']['extras']['source']
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active=chassis
    chassis.select_set(True)
    for area in bpy.context.screen.areas:
        if area.type=='VIEW_3D':
            area.spaces.active.region_3d.view_distance=10
            area.spaces.active.region_3d.view_location=(0,.4,1.4)
            area.spaces.active.overlay.show_extras=False
            area.spaces.active.shading.color_type='TEXTURE'
    if lod==0:
        bpy.context.preferences.filepaths.save_version=0
        bpy.ops.wm.save_as_mainfile(filepath=str(HERE/"player-mech.blend"),compress=True)
    if "--preview" not in sys.argv:
        target=OUT/('player-mech'+(f'-lod{lod}' if lod else '')+'.glb')
        cache=cached_maps(target) if '--reuse-textures' in sys.argv else None
        output=target.with_suffix('.tmp.glb')
        bpy.ops.export_scene.gltf(filepath=str(output),
            export_format='GLB',export_yup=True,export_apply=True,export_extras=True,
            export_animations=False,export_meshopt_compression_enable=True,
            export_image_add_compressed_images=cache is None,export_compressed_images_type='KTX2',
            export_use_ktx_compression=True,export_ktx_zstd_level=9,export_image_quality=93,
            export_copyright='M1A4 Juggernaut by leoxx300, CC BY 4.0. Project 86 rig and material adaptation.')

        pack(output,cache)
        output.replace(target)

for lod in ([0] if '--preview' in sys.argv or '--high' in sys.argv else [2,1] if '--low' in sys.argv else [2,1,0]):
    build()
