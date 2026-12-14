"""Project 86 | Q-07 Kestrel. Run with Blender 5.3 in background, see docs/ASSET_PIPELINE.md."""
import json
from math import atan2, cos, sin, pi, radians
from pathlib import Path
import struct
import sys

import bpy
import bmesh
import numpy as np
from mathutils import Vector, Matrix

SRC = Path(__file__).resolve().parent
ROOT = SRC.parents[2]
EXPORT = ROOT / 'public/assets/models/mech/q07'
PLATES = ROOT / 'docs/mech/q07'
EXPORT.mkdir(exist_ok=True, parents=True)
PLATES.mkdir(exist_ok=True, parents=True)
ARGS = sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else []
X, Y, Z = (Vector(axis) for axis in ((1,0,0), (0,1,0), (0,0,1)))
V = Vector
# Tiles run left to right, bottom to top. Values are display RGB, roughness and metalness.
IV, ASH, GUN, STEEL, OIL, OLIVE, GOLD, BLACK, CHROME, BONE, PAINT, RUBBER, DARK, BRASS, EDGE, INK = range(16)
TILES = [
    ('d9d8cb', .59, .16), ('969995', .63, .29), ('3b4248', .48, .74), ('838b92', .41, .84),
    ('282d31', .55, .56), ('626a45', .62, .27), ('e1a443', .51, .20), ('14191c', .69, .15),
    ('c2cbcf', .24, .93), ('eceadf', .50, .21), ('8d432a', .57, .24), ('222429', .81, .03),
    ('4b5239', .64, .28), ('ac8050', .38, .76), ('59616a', .46, .65), ('21272b', .67, .25)
]


def coating():
    """Packed, padded finish swatches with speckle, marginal grime and fine scuffs."""
    size = (1024, 512, 256)[lod]
    n = size // 4
    color, orm = (np.ones((size, size, 4), dtype=np.float32) for _ in range(2))
    rng = np.random.default_rng(86)
    y, x = np.mgrid[0:n, 0:n] / n
    edges = np.minimum.reduce([x,y,1-x,1-y])
    for i,(hexcode, rough, metal) in enumerate(TILES):
        c = np.array(list(bytes.fromhex(hexcode))) / 255
        noise = rng.normal(0, .019, x.shape)
        grain = np.zeros_like(x)
        for freq in (3, 9, 25, 73):
            grain += np.sin((x*freq+y*freq*.17)*pi+rng.random()*6)*np.cos(y*freq*pi)*.012
        grime = np.clip(.145-edges+grain,0,.10) * (1.65 if i in (GUN,STEEL,OIL) else .85)
        cuts = np.zeros_like(x)
        for _ in range(48):
            u,v = rng.uniform(.06,.94,2)
            slope = rng.uniform(-1,1)
            cuts[(abs(y-v-(x-u)*slope)<.0017)&(abs(x-u)<rng.uniform(.005,.065))] = rng.uniform(-.12,.17)
        wear = np.where((edges < .073) & (grain + noise > .018),.13,0)
        sub = np.s_[i//4*n:(i//4+1)*n, i%4*n:(i%4+1)*n]
        color[sub][:,:,:3] = np.clip(c*(1-grime+grain+noise+cuts+wear)[:,:,None],0,1)
        orm[sub][:,:,0] = 1-grime
        orm[sub][:,:,1] = np.clip(rough+grain*1.9+noise+grime-wear,.12,1)
        orm[sub][:,:,2] = np.minimum(metal+wear,1)
    mat = bpy.data.materials.new("MAT_Q07_FieldFinishes")
    mat.use_backface_culling = True
    tree = mat.node_tree
    shader = tree.nodes.get("Principled BSDF")
    for data, name, srgb, ypos in ((color,'Coatings',True,300),(orm,'ORM',False,-60)):
        img = bpy.data.images.new('Q07_'+name,width=size,height=size,alpha=False)
        if not srgb:
            img.colorspace_settings.name = "Non-Color"
        img.pixels.foreach_set(data.ravel())
        img.update()
        img.pack()
        tex = tree.nodes.new('ShaderNodeTexImage')
        tex.location = (-780,ypos)
        tex.image = img
        if srgb:
            tree.links.new(tex.outputs[0],shader.inputs['Base Color'])
        else:
            sep = tree.nodes.new('ShaderNodeSeparateColor')
            sep.location = (-420,ypos)
            tree.links.new(tex.outputs[0],sep.inputs[0])
            tree.links.new(sep.outputs[1],shader.inputs['Roughness'])
            tree.links.new(sep.outputs[2],shader.inputs['Metallic'])
            group = bpy.data.node_groups.new("glTF Material Output",'ShaderNodeTree')
            group.interface.new_socket(name="Occlusion", in_out='INPUT', socket_type='NodeSocketFloat')
            output = tree.nodes.new('ShaderNodeGroup')
            output.node_tree = group
            output.location = (-190,-520)
            tree.links.new(sep.outputs[0],output.inputs[0])
    glass = bpy.data.materials.new("MAT_Q07_RubyOptic")
    bsdf = glass.node_tree.nodes.get('Principled BSDF')
    for k,v in [('Base Color',(.33,.006,.002,1)),('Metallic',.38),('Roughness',.17),
                ('Emission Color',(1,.014,.004,1)),('Emission Strength',1.65)]:
        bsdf.inputs[k].default_value = v
    return mat, glass


def node(name, parent=None, pos=(0,0,0), data=None):
    obj = bpy.data.objects.new(name,data)
    bpy.context.collection.objects.link(obj)
    obj.parent = parent
    obj.location = pos
    if not data:
        obj.empty_display_type = 'ARROWS'
        obj.empty_display_size = .11
    return obj


class Part:
    """Batch static subparts in pivot space. Keep rigid groups separate and link repeated meshes."""
    def __init__(self, name, parent, pos=(0,0,0), lens=False):
        self.mesh = bpy.data.meshes.new(name)
        self.obj = node(name,parent,pos,self.mesh)
        self.mesh.materials.append(glass if lens else mat)
        self.bm = bmesh.new()
        self.uv = self.bm.loops.layers.uv.new()
        self.count = 0
        parts.append(self)

    def shell(self, rings, tile, bevel=0, smooth=False, closed=False):
        bm = self.bm
        n = len(rings[0])
        rows = [[bm.verts.new(v) for v in row] for row in rings]
        faces = []
        if not closed:
            for row in (rows[0], rows[-1]):
                faces.append(bm.faces.new(row))
        for a,b in zip(rows, rows[1:]+([rows[0]] if closed else [])):
            for j in range(n):
                f = bm.faces.new((a[j-1],a[j],b[j],b[j-1]))
                f.smooth = smooth
                faces.append(f)
        for f in faces:
            f.material_index = tile
        bmesh.ops.recalc_face_normals(bm,faces=faces)
        if bevel and lod<2 and (lod==0 or bevel>=.024):
            edges = set(e for f in faces for e in f.edges if e.calc_face_angle(0)>.26)
            if edges:
                bmesh.ops.bevel(bm, geom=list(edges),offset=bevel,segments=2 if lod==0 and bevel>=.019 else 1,
                                affect='EDGES', material=tile, clamp_overlap=True,profile=.55)
    def unwrap(self):
        # Bevel can reorder BMesh elements. Preserve finish IDs until topology is final.
        for f in self.bm.faces:
            tile = f.material_index
            f.material_index = 0
            f.normal_update()
            axes = sorted(range(3),key=lambda j: abs(f.normal[j]))[:2]
            a,b = axes
            uv = [(l.vert.co[a],l.vert.co[b]) for l in f.loops]
            x0,y0 = map(min,zip(*uv))
            x1,y1 = map(max,zip(*uv))
            for l,(u,v) in zip(f.loops,uv):
                l[self.uv].uv = ((tile%4+.065+.87*(u-x0)/max(.12,x1-x0))/4,
                                 (tile//4+.065+.87*(v-y0)/max(.12,y1-y0))/4)


    def loft(self, stations, tile=IV, bevel=.016, cut=.26):
        # transverse polygon sections (longitudinal Y, centre X,Z, full width & height)
        rings = []
        for y,x,z,w,h in stations:
            a,b = w/2,h/2
            d = min(a,b)*cut
            path = [(-a+d,-b),(a-d,-b),(a,-b+d),(a,b-d),(a-d,b),(-a+d,b),(-a,b-d),(-a,-b+d)]
            if cut==0:
                path=[(-a,-b),(a,-b),(a,b),(-a,b)]
            rings.append([(x+u,y,z+v) for u,v in path])
        self.shell(rings,tile,bevel)

    def box(self,p,size,tile=GUN,bevel=.008, rot=None):
        center = V(p)
        a,b,c = [s*.5 for s in size]
        r = rot if rot is not None else Matrix.Identity(3)
        self.shell([[center+r@V((x,y,z)) for x,z in [(-a,-c),(a,-c),(a,c),(-a,c)]] for y in (-b,b)],tile,bevel)

    def plate(self,x,width,profile,tile=IV,bevel=.012):
        self.shell([[(x+side,y,z) for y,z in profile] for side in (-width/2,width/2)],tile,bevel)

    def pin(self,a,b,r,tile=GUN,n=16,r2=None, bevel=0):
        a,b = V(a),V(b)
        d = (b-a).normalized()
        i = d.orthogonal().normalized()
        j = d.cross(i)
        m = max(5,round(n*(1,.64,.36)[lod]))
        angles = [cos(t*2*pi/m)*i+sin(t*2*pi/m)*j for t in range(m)]
        self.shell([[p+v*rad for v in angles] for p,rad in ((a,r),(b,r if r2 is None else r2))],tile,bevel,n>9)

    def disc(self,p,axis,r,length,tile=GUN,n=20,bevel=0):
        self.pin(V(p)-axis*length*.5,V(p)+axis*length*.5,r,tile,n,bevel=bevel)

    def hose(self,points,r,tile=RUBBER):
        if lod==2:
            return
        # Catmull-Rom sweep with parallel transported cross sections
        points = [V(p) for p in points]
        path = []
        steps = 4 if lod==0 else 2
        for k in range(len(points)-1):
            a,b,c,d = points[max(0,k-1)],points[k],points[k+1],points[min(k+2,len(points)-1)]
            for t in (q/steps for q in range(steps)):
                path.append(.5*(2*b+(-a+c)*t+(2*a-5*b+4*c-d)*t*t+(-a+3*b-3*c+d)*t**3))
        path.append(points[-1])
        rings = []
        u = (path[1]-path[0]).orthogonal().normalized()
        count = 8 if lod==0 else 5
        for k,p in enumerate(path):
            d = (path[min(len(path)-1,k+1)]-path[max(0,k-1)]).normalized()
            v = d.cross(u).normalized()
            u = v.cross(d)
            rings.append([p+r*(u*cos(t*2*pi/count)+v*sin(t*2*pi/count)) for t in range(count)])
        self.shell(rings,tile,smooth=True)

    def bolt(self,p,d,r=.022):
        if lod:
            return
        p = V(p)
        self.pin(p-d*.003,p+d*.006,r*1.43,OIL,10)
        self.pin(p+d*.005,p+d*.015,r,STEEL,6)

    def finish(self):
        self.unwrap()
        self.bm.to_mesh(self.mesh)
        self.bm.free()
        self.mesh.update()


def hinge(part,p,r,width,tint=IV):
    p = V(p)
    part.disc(p,X,r,width,GUN,32)
    for s in (-1,1):
        face = p+X*s*width/2
        for i,(off,radius,t,kind) in enumerate([(0,1,.04,OIL),(.027,.92,.05,tint),(.055,.72,.017,BLACK),
                (.067,.62,.025,STEEL),(.082,.5,.018,GUN),(.092,.28,.017,EDGE),(.104,.16,.018,BLACK)]):
            if lod==2 and i in (0,2,4,6):
                continue
            part.disc(face+X*(s*off),X,r*radius,t,kind,24 if i!=5 else 8, .004 if i==1 else 0)
        if lod==0:
            for i in range(6):
                theta = pi*i/3
                part.bolt(face+X*s*.053+(Y*cos(theta)+Z*sin(theta))*r*.817,X*s,r*.056)


def leg(chassis,code,s,f,template):
    base = 'Leg_'+code+'_'
    mount = node(base+'Root',chassis,(s*.935,f*.855,-.025))
    mount.rotation_euler.z = -atan2(s*(.846 if f>0 else .67),f*(.532 if f>0 else .742))
    hip = node(base+'Hip',mount)
    knee = node(base+'Knee',hip,(0,1.34,.48))
    foot = node(base+'Foot',knee,(0,.985,-1.62))
    # Two rigid hydraulic halves. Never stretch the head rings or deform the stroke.
    socket = node(base+'Sleeve',hip,(0,.57,.002))
    rod = node(base+'Rod',knee,(0,.27208,-.773))
    upper_pin = node(base+'UpperPin',hip,socket.location)
    lower_pin = node(base+'LowerPin',knee,rod.location)
    for a,b in ((socket,lower_pin),(rod,upper_pin)):
        con = a.constraints.new('DAMPED_TRACK')
        con.track_axis = 'TRACK_Y'
        con.target = b
    mount["yaw_range_deg"] = [-16,16]
    for o,axis,lo,hi in ((hip,'x',-18,17),(knee,'x',-25,23),(foot,'x',-55,55)):
        limit = o.constraints.new('LIMIT_ROTATION')
        limit.owner_space = 'LOCAL'
        setattr(limit,'use_limit_'+axis,True)
        setattr(limit,'min_'+axis,radians(lo))
        setattr(limit,'max_'+axis,radians(hi))
    if template:
        for name,p in zip(['Yoke','Upper','Lower','Shoe','Cylinder','Piston'],[mount,hip,knee,foot,socket,rod]):
            node(base+name,p,data=template[name].mesh)
        return template
    geo = {name:Part(base+name,p) for name,p in zip(['Yoke','Upper','Lower','Shoe','Cylinder','Piston'],[mount,hip,knee,foot,socket,rod])}
    yoke,u,l,shoe,case,chrome = geo.values()
    yoke.disc((0,0,0),Z,.3,.51,GUN,28)
    yoke.disc((0,0,.26),Z,.312,.09,ASH,28)
    yoke.disc((0,0,.313),Z,.269,.06,IV,28)
    yoke.disc((0,0,.346),Z,.185,.025,EDGE,14)
    yoke.disc((0,0,-.26),Z,.24,.08,STEEL)
    for k in range(8):
        yoke.bolt((.225*sin(k*pi/4),.225*cos(k*pi/4),.342),Z,.017)
    hinge(u,(0,0,0),.248,.55)
    u.loft([(.12,0,.026,.38,.29),(.48,0,.166,.385,.31),(1.02,0,.365,.29,.195),(1.35,0,.48,.35,.19)],GUN,.02)
    u.loft([(.18,0,.205,.44,.17),(.37,0,.303,.56,.24),(.72,0,.443,.458,.188),(.88,0,.477,.378,.122)],IV,.019,.55)
    u.loft([(.905,0,.482,.366,.125),(1.15,0,.57,.365,.15),(1.29,0,.581,.314,.108)],ASH,.012)
    u.disc((0,.57,.002),X,.092,.35,STEEL)
    for s in (-1,1):
        u.plate(.211*s,.09,[(.195,-.04),(.61,.074),(.94,.262),(.9,.381),(.39,.213),(.17,.10)],ASH,.014)
        u.plate(.244*s,.06,[(.235,.041),(.585,.13),(.814,.263),(.65,.33),(.255,.178)],IV)
        u.pin((.174*s,.61,.112),(.17*s,1.31,.373),.041,CHROME)
        u.pin((.174*s,.53,.085),(.174*s,.88,.215),.061,OIL)
        u.hose([(.159*s,.1,-.118),(.267*s,.325,-.152),(.249*s,.568,-.076),(.21*s,.98,.181),(.18*s,1.26,.3)],.023)
        if lod==0:
            u.hose([(.194*s,.13,-.09),(.305*s,.301,-.097),(.281*s,.568,-.03),(.245*s,.92,.18),(.2*s,1.26,.33)],.014,BRASS)
            for k in range(3):
                u.box((s*.25,.419+k*.061,.31+k*.024),(.038,.023,.116),GUN,.003,Matrix.Rotation(.36,3,'X'))
        u.bolt((s*.275,.359,.136),s*X)
        u.bolt((s*.275,.664,.24),s*X)
    # High knee with separate pin, floating kneecap and split descending greaves.
    hinge(l,(0,0,0),.242,.46,ASH)
    l.loft([(.04,0,.014,.39,.25),(.18,0,-.085,.51,.48),(.32,0,-.306,.438,.49),(.415,0,-.543,.354,.272)],IV,.021,.48)
    l.plate(0,.293,[(-.146,-.069),(.158,-.046),(.696,-1.459),(.685,-1.655),(.526,-1.56),(.128,-.784)],GUN,.016)
    l.disc((0,.117,-.773),X,.097,.34,STEEL)
    l.plate(0,.305,[(.124,-.678),(.28,-.547),(.247,-.856),(.133,-.853),(.039,-.779)],EDGE)
    l.plate(0,.32,[(.197,-.483),(.341,-.381),(.46,-.552),(.63,-1.142),(.529,-1.265),(.324,-.902)],OIL,.021)
    l.plate(0,.34,[(.286,-.536),(.443,-.492),(.619,-.963),(.723,-1.401),(.567,-1.275),(.431,-1.025)],IV,.022)
    l.plate(0,.257,[(.59,-1.29),(.718,-1.395),(.778,-1.623),(.59,-1.585)],ASH)
    for s in (-1,1):
        l.plate(.188*s,.06,[(.012,-.153),(.192,-.093),(.381,-.344),(.486,-.722),(.302,-.575),(.119,-.398)],IV,.012)
        l.plate(.174*s,.046,[(.403,-.708),(.521,-.753),(.681,-1.244),(.573,-1.171),(.418,-.967)],BONE,.011)
        l.plate(.202*s,.008,[(.437,-.821),(.56,-.854),(.588,-.939),(.452,-.901)],GOLD,.002)
        l.pin((s*.106,.158,-.721),(s*.106,.536,-1.563),.037,CHROME)
        l.pin((s*.106,.12,-.692),(s*.106,.321,-1.084),.056,STEEL)
        l.hose([(s*.168,-.037,-.1),(s*.203,-.039,-.271),(s*.217,.016,-.524),(s*.201,.145,-.746)],.022)
        l.hose([(s*.149,.173,-.824),(s*.175,.254,-1.18),(s*.171,.45,-1.479),(s*.126,.633,-1.598)],.018)
        if lod<2:
            for k in range(4):
                l.plate(.222*s,.013,[(.119+k*.045,-.238),(.145+k*.045,-.238),(.207+k*.045,-.371),(.181+k*.045,-.371)],INK,.001)
        for y,z in ((.334,-.46),(.514,-.971),(.609,-1.14)):
            l.bolt((.206*s,y,z),s*X,.014)
    # Recessed seam and twin stand-off latches on the front face of the floating shin.
    if lod<2:
        for s in (-1,1):
            l.plate(.129*s,.041,[(.507,-.647),(.535,-.678),(.57,-.816),(.547,-.816)],ASH,.003)
            l.bolt((s*.126,.536,-.705),Y,.014)
            l.bolt((s*.111,.672,-1.197),Y,.012)
        l.plate(0,.257,[(.566,-.832),(.584,-.832),(.624,-.936),(.61,-.936)],ASH,.002)
        l.plate(0,.254,[(.576,-.853),(.592,-.853),(.61,-.899),(.593,-.899)],GOLD,.001)
    # Discrete armored toes, heel, rubber contact blocks and ankle bearing.
    hinge(shoe,(0,0,0),.129,.31,GUN)
    shoe.loft([(-.325,0,-.105,.297,.093),(-.138,0,-.067,.422,.168),(.18,0,-.084,.457,.127),(.33,0,-.126,.417,.084)],OIL,.014)
    shoe.box((0,-.166,-.184),(.34,.346,.072),RUBBER,.014)
    for s in (-1,1):
        shoe.box((s*.129,.276,-.183),(.205,.518,.074),RUBBER,.011)
        shoe.loft([(.027,s*.109,-.049,.182,.161),(.207,s*.124,-.048,.221,.193),
                   (.51,s*.142,-.121,.193,.107),(.57,s*.142,-.145,.144,.068)],ASH,.013)
        shoe.loft([(.105,s*.124,.017,.21,.111),(.224,s*.124,.021,.214,.089),(.439,s*.14,-.058,.193,.036)],IV,.009)
        if lod<2:
            for k in range(4):
                shoe.box((s*.222,.12+.093*k,-.176),(.04,.042,.074),BLACK,.005)
        shoe.bolt((s*.15,.192,.071),Z)
    # Sleeve and plunger use the same local +Y axis. The chrome slides inside the sleeve.
    case.disc((0,0,0),X,.071,.224,GUN)
    for start,end,r,tile in [(.035,.515,.072,GUN),(.083,.131,.087,STEEL),(.147,.375,.076,ASH),
                             (.389,.428,.079,GOLD),(.456,.529,.085,STEEL),(.533,.658,.071,BLACK),(.641,.672,.08,STEEL)]:
        case.pin((0,start,0),(0,end,0),r,tile,20)
    chrome.pin((0,.014,0),(0,.726,0),.047,CHROME,20)
    chrome.pin((0,0,0),(0,.09,0),.066,GUN)
    for v in l.bm.verts:
        v.co.y -= v.co.z * .325/1.62
    for v in shoe.bm.verts:
        v.co.y *= .86
    return geo


def hull(chassis):
    frame = Part('Main_Frame',chassis)
    frame.loft([(-1.525,0,.018,1.29,.45),(-1.14,0,-.065,1.748,.736),(.494,0,-.073,1.745,.804),
                (1.16,0,-.098,1.394,.637),(1.48,0,-.142,.818,.317)],GUN,.028,.61)
    frame.loft([(-1.27,0,-.291,1.348,.298),(.91,0,-.329,1.233,.349),(1.381,0,-.184,.78,.167)],OIL,.022,.52)
    armor = Part('Cockpit_Armor',chassis)
    armor.loft([(-.722,0,.244,1.61,.268),(.64,0,.307,1.625,.475),(1.157,0,.236,1.33,.401),
                (1.525,0,.113,.813,.121)],IV,.024,.68)
    armor.loft([(.518,0,.503,.764,.126),(.896,0,.462,.584,.151),(1.352,0,.253,.44,.106)],BONE,.015,.74)
    armor.loft([(.953,0,-.311,1.131,.117),(1.365,0,-.266,1.044,.219),(1.586,0,-.166,.761,.12)],ASH,.014)
    armor.loft([(1.16,0,-.341,.893,.073),(1.487,0,-.246,.849,.135),(1.618,0,-.166,.771,.071)],IV,.012)
    for s in (-1,1):
        # Clavicle beams continue under the raised cheek plates.
        for f in (-1,1):
            frame.pin((.61*s,.69*f,-.012),(1.122*s,.881*f,-.033),.212,STEEL,16)
            frame.box((.856*s,.871*f,-.033),(.397,.459,.374),GUN,.03)
            frame.disc((s*1.049,.856*f,-.32),Z,.213,.098,BLACK)
        armor.loft([(.332,s*.671,.112,.357,.601),(.776,s*.68,.119,.419,.63),
                    (1.192,s*.624,.041,.342,.499),(1.552,s*.423,-.03,.192,.22)],IV,.025,.59)
        armor.loft([(.296,s*.789,.036,.206,.487),(.044,s*.84,.039,.261,.421),
                    (-.515,s*.836,.114,.239,.352)],ASH,.022,.55)
        armor.plate(.963*s,.064,[(-.533,-.053),(.22,-.196),(.253,.18),(.04,.261),(-.417,.314)],IV,.015)
        armor.plate(.999*s,.012,[(-.42,.017),(-.254,-.016),(-.127,.24),(-.297,.253)],GOLD,.002)
        frame.box((.879*s,-.055,-.242),(.14,.811,.162),BLACK,.01)
        if lod<2:
            for i in range(9):
                frame.box((s*.956,-.366+.079*i,-.249),(.035,.033,.122),EDGE,.005,Matrix.Rotation(-.23,3,'X'))
        armor.loft([(.73,s*.518,.391,.215,.122),(.98,s*.515,.343,.197,.142),(1.363,s*.375,.198,.142,.079)],BONE,.009)
        for i in range(3):
            armor.box((s*.523,.811+i*.067,.442-i*.012),(.162,.034,.011),INK,.002,Matrix.Rotation(-.19,3,'X'))
        frame.hose([(.734*s,.668,-.122),(.921*s,.502,-.231),(1.006*s,.218,-.391),
                    (.978*s,-.243,-.371),(.839*s,-.653,-.201)],.042)
        frame.hose([(.746*s,.702,-.157),(.938*s,.492,-.313),(.973*s,.216,-.457),
                    (.925*s,-.258,-.429),(.795*s,-.655,-.21)],.022,STEEL)
        for y,z in ((.162,-.094),(.171,.101),(-.404,.192)):
            armor.bolt((s*.997,y,z),s*X,.019)
        for z in (-.156,.079):
            armor.bolt((s*.361,1.527,z),Y,.018)
    # Dark canopy set between twin sloped armor rails.
    armor.loft([(.4,0,.559,.733,.127),(.701,0,.553,.706,.173),(1.129,0,.424,.562,.123),
                (1.489,0,.223,.328,.089)],GUN,.016,.67)
    armor.loft([(.517,0,.63,.543,.064),(.753,0,.613,.538,.086),(1.184,0,.432,.421,.081),
                (1.412,0,.296,.276,.047)],BLACK,.009,.51)
    for s in (-1,1):
        armor.loft([(.441,s*.381,.583,.145,.196),(.821,s*.354,.516,.119,.207),
                    (1.229,s*.284,.357,.11,.176),(1.507,s*.194,.195,.083,.119)],BONE,.013)
        armor.plate(s*.716,.062,[(.951,.066),(1.146,.05),(1.356,-.054),(1.288,.128),(1.003,.286)],ASH,.008)
        armor.hose([(s*.399,1.394,-.125),(s*.412,1.594,-.268),(s*.309,1.711,-.286),(0,1.711,-.286)],.034,GUN)
    optics = Part('Front_Optical_Sensor',chassis)
    optics.loft([(1.249,0,-.021,1.014,.316),(1.526,0,-.026,.871,.267),(1.548,0,-.025,.776,.224)],BLACK,.008,.54)
    lens = Part('Sensor_Glass',chassis,lens=True)
    for x,z,r in ((.035,-.014,.147),(-.231,-.018,.061),(.267,-.005,.043)):
        for i,(off,rad,kind) in enumerate([(0,1.17,GUN),(.035,1.0,STEEL),(.052,.927,OIL),(.071,.789,BLACK)]):
            optics.disc((x,1.537+off,z),Y,r*rad,.05 if i==0 else .023,kind,24)
        lens.disc((x,1.623,z),Y,r*.657,.017,GOLD,32)
        optics.disc((x,1.633,z),Y,r*.325,.01,PAINT,20)
        lens.disc((x,1.642,z),Y,r*.225,.01,GOLD,20)
    optics.loft([(1.353,0,.182,.814,.14),(1.637,0,.139,.623,.054)],IV,.008)
    engine = Part('Engine_Assembly',chassis)
    rear = Part('Rear_Mechanical_Assembly',chassis)
    engine.loft([(-1.74,0,.079,1.21,.448),(-1.51,0,.084,1.48,.648),(-.702,0,.171,1.573,.511)],OIL,.023)
    for s in (-1,1):
        x = s*.612
        engine.loft([(-1.78,x,.113,.48,.453),(-1.532,x,.13,.574,.689),(-.542,x,.181,.512,.562)],IV,.024,.52)
        engine.box((x,-1.154,.471),(.339,.657,.03),INK)
        if s>0:
            rear.box((0,-1.745,.05),(.637,.067,.318),BLACK)
        rear.disc((x,-1.814,.11),Y,.177,.161,GUN,24)
        rear.disc((x,-1.909,.11),Y,.148,.047,STEEL,24)
        rear.disc((x,-1.936,.11),Y,.126,.012,BLACK,24)
        rear.box((x,-1.727,-.201),(.427,.198,.124),EDGE,.022)
        rear.box((x,-1.831,-.181),(.265,.021,.032),PAINT)
        rear.hose([(s*.349,-1.612,-.094),(.371*s,-1.8,-.314),(.552*s,-1.773,-.441),
                   (.862*s,-1.521,-.281),(.852*s,-1.112,-.083)],.041)
        for k in range(8 if lod<2 else 3):
            engine.box((x,-1.414+k*(.075 if lod<2 else .254),.497),(.313,.041,.035),EDGE,.003,Matrix.Rotation(.31,3,'X'))
        for k in range(4):
            rear.box((x,-1.947,.031+k*.053),(.18,.016,.019),GUN,.002)
    if lod<2:
        for j in range(7):
            rear.box((0,-1.792,-.073+j*.041),(.591,.043,.019),EDGE,.003)
        for x in (-.217,.217):
            rear.bolt((x,-1.795,-.18),-Y)
        # Offset comms box, guard and folded whip
        engine.box((.773,-1.426,.491),(.319,.375,.224),DARK,.018)
        engine.disc((.783,-1.453,.641),Z,.071,.112,EDGE)
        engine.pin((.783,-1.453,.681),(.926,-1.798,.703),.015,BLACK,8,.008)
        for k in range(3):
            engine.box((.778,-1.617,.441+.039*k),(.241,.024,.019),BLACK,.002)

    for part in (armor,frame,engine,rear,optics,lens):
        for v in part.bm.verts:
            v.co.x *= .88
            v.co.z -= max(0,v.co.y-.53)*.238
            v.co.y += max(0,v.co.y-.6)*.25


def stencil(panel,x,y,z,scale):
    # Cut-stencil numerals on both flanks. Fits a planar sidewall.
    bars = [(0,1,.68,.16),(0,-1,.68,.16),(-.38,.5,.17,.79),(.38,.5,.17,.79),
            (-.38,-.5,.17,.79),(.38,-.5,.17,.79)]
    for u,v,w,h in bars:
        u *= 1 if x>0 else -1
        panel.box((x,y+(u-(.53 if x>0 else -.53))*scale,z+v*scale),(.006,w*scale,h*scale),BONE,0)
    panel.box((x,y+(.58 if x>0 else -.58)*scale,z+scale),(.006,.898*scale,.17*scale),BONE,0)
    panel.box((x,y+(.646 if x>0 else -.646)*scale,z-.078*scale),(.006,.204*scale,2.035*scale),BONE,0,Matrix.Rotation(-.283 if x>0 else .283,3,'X'))


def turret(chassis):
    yaw = node('TurretPivot',chassis,(0,-.492,.522))
    cradle = Part('Turret_Yaw',yaw)
    for z,r,h,t in ((-.021,.649,.119,BLACK),(.043,.605,.075,STEEL),(.117,.573,.12,GUN),(.182,.532,.066,OLIVE)):
        cradle.disc((0,0,z),Z,r,h,t,40)
    for s in (-1,1):
        cradle.plate(s*.394,.163,[(-.509,.115),(-.407,.388),(-.184,.788),(.244,.752),(.464,.19),(.303,.119)],DARK,.022)
        cradle.plate(s*.481,.052,[(-.42,.147),(-.321,.324),(.095,.339),(.31,.144)],OLIVE,.012)
        for k in range(5):
            angle = .62*k
            cradle.bolt((s*.602*sin(angle),.602*cos(angle),.048),Z)
    pitch = node('BarrelElevationPivot',yaw,(0,0,.732))
    body = Part('Weapon_Assembly',pitch)
    body.loft([(-1.285,0,.063,.481,.382),(-1.054,0,.049,.587,.525),(-.542,0,.02,.608,.547),
               (.625,0,.021,.601,.464),(.934,0,.039,.478,.37)],OLIVE,.022,.58)
    hinge(body,(0,0,0),.224,.939,OLIVE)
    body.loft([(-1.274,0,.236,.445,.153),(-1.068,0,.314,.467,.116),(.319,0,.311,.412,.129),(.614,0,.264,.351,.081)],DARK,.014)
    body.box((0,-1.302,.072),(.362,.067,.253),OIL,.012)
    body.box((0,-.769,.386),(.318,.343,.054),OLIVE,.017)
    for s in (-1,1):
        body.plate(.326*s,.077,[(-1.226,-.107),(-.998,-.174),(-.44,-.169),(-.38,.155),(-.619,.269),(-1.106,.262)],OLIVE,.016)
        body.plate(.314*s,.041,[(.271,-.102),(.801,-.102),(.884,.114),(.521,.219),(.287,.218)],DARK,.012)
        if lod<2:
            stencil(body,s*.367,-.716,.041,.113)
            for j in range(4):
                body.box((s*.369,-1.109+j*.054,.035),(.019,.024,.192),OIL,.002,Matrix.Rotation(-.22,3,'X'))
                body.box((s*.339,.433+j*.08,.043),(.017,.038,.15),BLACK,.003,Matrix.Rotation(.294,3,'X'))
        body.hose([(s*.269,-.992,-.017),(s*.429,-.953,-.121),(s*.457,-.612,-.133),(s*.421,-.157,0)],.028)
        body.bolt((s*.369,-.523,-.113),s*X)
        body.bolt((s*.368,-.534,.168),s*X)
    for k in range(5):
        body.box((0,-1.34,-.024+k*.048),(.316,.019,.019),EDGE,.002)
    body.box((-.341,-.443,.328),(.242,.467,.232),GUN,.027)
    body.box((-.341,-.193,.322),(.189,.056,.153),OLIVE,.013)
    body.disc((-.341,-.145,.331),Y,.063,.055,BLACK)
    body.disc((-.341,-.112,.331),Y,.041,.017,BRASS)
    body.pin((0,.767,0),(0,1.361,0),.205,GUN,16,.157)
    body.disc((0,1.084,0),Y,.222,.198,DARK,12)
    body.disc((0,1.328,0),Y,.184,.092,STEEL,16)
    recoil = node('Weapon_Recoil',pitch)
    tube = Part('Barrel_Jacket',recoil)
    tube.pin((0,1.052,0),(0,4.072,0),.108,GUN,24,.078)
    for a,b,r,t in [(1.349,1.713,.135,STEEL),(1.682,1.751,.151,BLACK),(1.732,2.653,.143,OLIVE),
                     (1.807,1.87,.151,DARK),(2.441,2.534,.146,GOLD),(2.559,2.729,.151,DARK),
                     (2.721,2.776,.126,STEEL),(3.707,3.773,.102,STEEL),(3.782,3.939,.114,OIL)]:
        tube.pin((0,a,0),(0,b,0),r,t,16)
    tube.loft([(3.868,0,0,.202,.187),(4.023,0,0,.283,.253),(4.429,0,0,.278,.24),(4.492,0,0,.23,.208)],GUN,.009,.61)
    tube.disc((0,4.496,0),Y,.093,.017,EDGE,20)
    tube.disc((0,4.506,0),Y,.072,.01,BLACK,20)
    for s in (-1,1):
        for k in range(4):
            tube.box((s*.142,4.079+.086*k,0),(.011,.043,.095),BLACK,.002,Matrix.Rotation(.18,3,'X'))
        tube.pin((s*.092,1.963,.097),(s*.092,2.411,.097),.019,DARK,8)
    node('MuzzleAnchor',recoil,(0,4.514,0))
    for o,axis,lo,hi in ((pitch,'x',-5,13),(yaw,'z',-180,180)):
        con = o.constraints.new('LIMIT_ROTATION')
        con.owner_space='LOCAL'
        setattr(con,'use_limit_'+axis,True)
        setattr(con,'min_'+axis,radians(lo))
        setattr(con,'max_'+axis,radians(hi))
    slide = recoil.constraints.new('LIMIT_LOCATION')
    slide.owner_space = 'LOCAL'
    slide.use_min_y = slide.use_max_y = True
    slide.min_y = -.18
    slide.max_y = 0



def compact(path):
    """Keep just embedded Basis images. Blender 5.3 also emits PNG fallback for generated maps."""
    blob = path.read_bytes()
    limit = 20 + struct.unpack_from('<I',blob,12)[0]
    doc = json.loads(blob[20:limit])
    binary = memoryview(blob)[limit+8:]
    ext = 'KHR_texture_basisu'
    images = []
    for t in doc['textures']:
        t.pop('source',None)
        ref = t['extensions'][ext]
        image = doc['images'][ref['source']]
        assert image['mimeType']=='image/ktx2'
        ref['source']=len(images)
        images.append(image)
    doc['images']=images
    if ext not in doc['extensionsRequired']:
        doc['extensionsRequired'].append(ext)
    packed = bytearray()
    def copy(view):
        start = view.get('byteOffset',0)
        view['byteOffset'] = len(packed)
        packed.extend(binary[start:start+view['byteLength']])
        packed.extend(bytes(-len(packed)%4))
    views = doc['bufferViews']
    keep = set(a['bufferView'] for a in doc['accessors']+images)
    idx = {}
    for k,view in enumerate(views):
        if k not in keep:
            continue
        idx[k] = len(idx)
        copy(view if view['buffer']==0 else view['extensions']['EXT_meshopt_compression'])
    for a in doc['accessors']+images:
        a['bufferView'] = idx[a['bufferView']]
    doc['bufferViews'] = [views[k] for k in idx]
    doc['buffers'][0]['byteLength'] = len(packed)
    metadata = json.dumps(doc,separators=(',',':')).encode()
    metadata += b' '*(-len(metadata)%4)
    path.write_bytes(struct.pack('<4sIII4s', b'glTF',2,28+len(metadata)+len(packed),len(metadata),b'JSON')
                     +metadata+struct.pack('<I4s',len(packed),b'BIN\0')+packed)


def studio(scene):
    # Render-only studio is added after export. Nothing here goes into the playable model.
    w = bpy.data.worlds.new('Soft grey cyc')
    scene.world = w
    w.node_tree.nodes['Background'].inputs[0].default_value=(.38,.43,.54,1)
    w.node_tree.nodes['Background'].inputs[1].default_value=.32
    def aim(o,target):
        o.rotation_euler=(V(target)-o.location).to_track_quat('-Z','Y').to_euler()
    for pos,power,size,rgb in [((-4,4,7),1050,5,(1,.93,.81)),((3,0,6),790,4,(.77,.87,1)),((1,-6,5),1370,3,(1,1,1))]:
        light=bpy.data.lights.new('Soft box','AREA')
        light.energy=power
        light.size=size
        light.color=rgb
        aim(node('Soft box',pos=pos,data=light),(0,0,1.15))
    bpy.ops.mesh.primitive_plane_add(size=200,location=(0,0,-.001))
    floor=bpy.context.object
    floor.name = 'Studio floor'
    floor_mat = bpy.data.materials.new('Slate')
    floor_mat.diffuse_color = (.065,.082,.097,1)
    floor.data.materials.append(floor_mat)
    cam = node('Review',data=bpy.data.cameras.new('Review'))
    scene.camera=cam
    scene.render.engine='CYCLES'
    scene.cycles.samples=12
    scene.cycles.max_bounces=4
    scene.cycles.use_denoising=True
    try:
        settings=bpy.context.preferences.addons['cycles'].preferences
        settings.compute_device_type='OPTIX'
        settings.get_devices()
        selected=[d for d in settings.devices if d.type=='OPTIX']
        if selected:
            for d in settings.devices:
                d.use=d.type=='OPTIX'
            scene.cycles.device='GPU'
    except (TypeError,RuntimeError,KeyError):
        pass
    scene.render.resolution_percentage=100
    scene.render.image_settings.file_format='PNG'
    scene.view_settings.look='AgX - Medium High Contrast'
    for name,pos in [('quarter',(-6.3,14.8,6.52)),('front',(0,15,2.8)),('side',(-15,0,2.8)),
                     ('rear',(0,-15,3)),('top',(0,.25,16))]:
        cam.location=pos
        aim(cam,(0,.37,1.25))
        cam.data.type='ORTHO' if name!='quarter' else 'PERSP'
        cam.data.lens=60
        cam.data.ortho_scale = 9 if name in ('side','top') else 7.7
        scene.render.resolution_x,scene.render.resolution_y=(1600,1050) if name=='quarter' else ((1000,1000) if name=='top' else (1200,720))
        scene.render.filepath=str(PLATES/(name+'.png'))
        if '--render' in ARGS or ('--preview' in ARGS and name=='quarter'):
            bpy.ops.render.render(write_still=True)


for lod in ([0] if '--preview' in ARGS else [2,1,0]):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system='METRIC'
    scene.unit_settings.scale_length=1
    bpy.context.preferences.filepaths.save_version=0
    bpy.context.preferences.filepaths.file_preview_type='NONE'
    parts = []
    mat,glass = coating()
    root = node('Mech_Root')
    chassis = node('Chassis',root,(0,0,1.385))
    node('CameraAnchor',chassis,(0,.89,.514))
    hull(chassis)
    turret(chassis)
    linked = None
    for code in ('FL','FR','RL','RR'):
        linked = leg(chassis,code,1 if code[1]=='R' else -1,1 if code[0]=='F' else -1,linked)
    for part in parts:
        part.finish()
    bpy.context.view_layer.update()
    count = sum(len(o.data.loop_triangles) for o in scene.objects if o.type=='MESH')
    print('Q07 LOD',lod,'triangles',count, flush=True)
    if lod==0:
        for area in bpy.context.screen.areas:
            if area.type=='VIEW_3D':
                space = area.spaces.active
                space.overlay.show_extras=False
                space.shading.color_type='TEXTURE'
                space.region_3d.view_location=(0,.22,1.23)
                space.region_3d.view_distance=9
                space.region_3d.view_rotation=V((8,-11,-4)).to_track_quat('-Z','Y')
        bpy.ops.wm.save_as_mainfile(filepath=str(SRC/'player-mech.blend'),compress=True)
    filename=EXPORT/('player-mech'+('' if lod==0 else '-lod'+str(lod))+'.glb')
    bpy.ops.export_scene.gltf(filepath=str(filename),export_format='GLB',export_yup=True,export_animations=False,
                              export_meshopt_compression_enable=True,export_meshopt_extension='EXT_meshopt_compression',
                              export_image_add_compressed_images=True,export_compressed_images_type='KTX2',
                              export_compressed_images_fallback=False,export_use_ktx_compression=True)
    compact(filename)
    data = filename.read_bytes()
    info = json.loads(data[20:20+struct.unpack_from('<I',data,12)[0]])
    print(filename.name,len(data),info.get('extensionsUsed'),len(info['materials']),info.get('images'),flush=True)
    if lod==0 and ('--render' in ARGS or '--preview' in ARGS):
        studio(scene)
