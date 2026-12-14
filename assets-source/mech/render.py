"""Render either the untouched source or rigged scene in the same studio."""
import sys
from pathlib import Path
from math import atan2
import bpy
from mathutils import Vector, Matrix

HERE = Path(__file__).resolve().parent
OUT = HERE.parents[1] / "docs" / "mech"
OUT.mkdir(exist_ok=True)
source = "--source" in sys.argv
if source:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(HERE.parents[1] / "m1a4_juggernaut.glb"))
    root = next(o for o in bpy.context.scene.objects if not o.parent)
    root.matrix_world = (Matrix.Scale(.47,4) @ Matrix.Rotation(atan2(-.271626,-.962403),4,'Z')
                         @ Matrix.Translation((-.361893,-1.682452,1.51)) @ root.matrix_world)
else:
    bpy.ops.wm.open_mainfile(filepath=str(HERE/"player-mech.blend"),load_ui=False)

scene=bpy.context.scene
scene.render.engine='CYCLES'
scene.cycles.samples=12
scene.cycles.max_bounces=4
scene.cycles.use_denoising=True
prefs = bpy.context.preferences.addons["cycles"].preferences
if any(device.type=='OPTIX' for device in prefs.get_devices_for_type('OPTIX')):
    prefs.compute_device_type='OPTIX'
    for device in prefs.devices:
        device.use=device.type=='OPTIX'
    scene.cycles.device='GPU'
scene.render.resolution_x=1440
scene.render.resolution_y=940
scene.render.resolution_percentage=100
scene.render.image_settings.file_format='JPEG'
scene.render.image_settings.quality=95
scene.view_settings.view_transform='AgX'
scene.view_settings.look='AgX - Medium High Contrast'
scene.world=bpy.data.worlds.new('Cloud cover')
scene.world.color=(.38,.42,.5)
bpy.ops.mesh.primitive_plane_add(size=300)
mat=bpy.data.materials.new('Studio')
mat.diffuse_color=(.15,.175,.19,1)
bpy.context.object.data.materials.append(mat)

def point(obj, target):
    obj.rotation_euler=(Vector(target)-obj.location).to_track_quat('-Z','Y').to_euler()
for pos,energy,width,color in [
        ((4,5,8),1600,5,(1,.93,.82)),((-5,1,4),720,4,(.8,.9,1)),((1,-4,6),2000,3,(.93,.96,1))]:
    bpy.ops.object.light_add(type='AREA',location=pos)
    light=bpy.context.object
    light.data.shape='DISK'
    light.data.energy=energy
    light.data.color=color
    light.data.size=width
    point(light,(0,0,1))
bpy.ops.object.camera_add()
cam=scene.camera=bpy.context.object
for name, loc, center, span in [
        ('quarter',(-6.2,13.6,6.4),(0,.52,1.45),8.45),
        ('front',(0,14,1.9),(0,0,1.58),7.6),
        ('side',(-14,.8,1.7),(0,1.11,1.56),7.7),
        ('rear',(0,-14,2.5),(0,0,1.58),7.7),
        ('top',(0,1.01,15),(0,1,0),10.65)]:
    cam.location=loc
    point(cam,center)
    cam.data.type='ORTHO'
    cam.data.ortho_scale=span
    if name=='quarter':
        cam.data.type='PERSP'
        cam.data.lens=56
    if name=='top':
        scene.render.resolution_y=1440
        cam.data.ortho_scale=7.8
    scene.render.filepath=str(OUT/('source.jpg' if source else 'blender-'+name+'.jpg'))
    bpy.ops.render.render(write_still=True)
    if source or '--quick' in sys.argv:
        break
