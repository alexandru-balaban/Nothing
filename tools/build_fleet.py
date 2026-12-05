"""Build the editable vehicle collection, optimized GLBs and matching portraits with Blender 5."""
from pathlib import Path
from math import cos, sin, pi

import bpy
from mathutils import Matrix, Vector

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "tools" / "fleet-assets"
OUT.mkdir(exist_ok=True, parents=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
M = {}


def material(name, hex_color, metal=0, roughness=.42, light=0):
    rgb = [int(hex_color[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    color = [c / 12.92 if c < .04045 else ((c + .055) / 1.055) ** 2.4 for c in rgb]
    m = bpy.data.materials.new(name)
    m.diffuse_color = (*color, 1)
    m.use_nodes = True
    s = m.node_tree.nodes['Principled BSDF']
    s.inputs["Base Color"].default_value = (*color, 1)
    s.inputs["Metallic"].default_value = metal
    s.inputs["Roughness"].default_value = roughness
    if light:
        s.inputs["Emission Color"].default_value = (*color, 1)
        s.inputs["Emission Strength"].default_value = light
    M[name] = m


material('Porcelain', 'e9f1f2', .12, .28)
material('Light grey', 'a9bdc6', .32)
material('Glass', '274a5e', .13, .26)
M['Glass'].node_tree.nodes['Principled BSDF'].inputs['Specular IOR Level'].default_value=.27
material('Glint', '7eacba', .55, .22)
material('Graphite', '283944', .35)
material('Rubber', '18212a', 0, .78)
material('Alloy', 'b7c8ce', .64, .26)
material('Teal', '27c4d7', .22)
material('Mint', '58d5a1', .18)
material('Amber', 'f8af55', .12)
material('Navy', '233b4d', .25)
material('Cardboard', 'ca975f', 0, .86)
material('Light cardboard', 'e8c190', 0, .86)
material('Strap', '548393', .15)
material('Leather', 'bd8465', 0, .62)
material('Light', 'e6fcff', 0, .2, .8)
material('Tail light', 'ff5f53', .05, .24, .3)
active = None


def point(x, t, z):
    return Vector((x, -t, z))


def start(name):
    global active
    active = bpy.data.collections.new(name)
    scene.collection.children.link(active)
    return active


def finish_obj(o, name, mat):
    o.name = name
    for c in list(o.users_collection):
        c.objects.unlink(o)
    active.objects.link(o)
    o.data.materials.append(M[mat])
    return o


def soften(o, amount, segments=2):
    if amount:
        m = o.modifiers.new("Edge radius", 'BEVEL')
        m.width = amount
        m.segments = segments
        m = o.modifiers.new("Flat panels", 'WEIGHTED_NORMAL')
        m.keep_sharp = True
    return o


def box(name, p, size, mat, radius=.035):
    bpy.ops.mesh.primitive_cube_add(size=1, location=point(*p))
    o = bpy.context.object
    for v in o.data.vertices:
        v.co.x *= size[0]
        v.co.y *= size[1]
        v.co.z *= size[2]
    return soften(finish_obj(o, name, mat), radius)


def mesh(name, verts, faces, mat, radius=0):
    import bmesh
    data = bpy.data.meshes.new(name)
    data.from_pydata([point(*v) for v in verts], [], faces)
    data.update()
    if len(faces) > 1:
        bm = bmesh.new()
        bm.from_mesh(data)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
        bm.to_mesh(data)
        bm.free()
    o = bpy.data.objects.new(name, data)
    return soften(finish_obj(o, name, mat), radius)


def hull(name, slices, mat, radius=.05):
    verts, faces = [], []
    for t, w, low, high in slices:
        verts.extend([(-w/2,t,low), (w/2,t,low), (w/2,t,high), (-w/2,t,high)])
    for k in range(len(slices)-1):
        a=k*4
        for i in range(4):
            j=(i+1)%4
            faces.append((a+i, a+j, a+4+j, a+4+i))
    faces.extend([(0,1,2,3),tuple(range(len(verts)-4,len(verts)))])
    return mesh(name,verts,faces,mat,radius)


def panel(name, verts, mat):
    o = mesh(name, verts,[tuple(range(len(verts)))],mat)
    s = o.modifiers.new("Sheet", 'SOLIDIFY')
    s.thickness=.008
    return o


def rod(name, a, b, radius, mat, sides=12):
    v1,v2=point(*a),point(*b)
    delta=v2-v1
    bpy.ops.mesh.primitive_cylinder_add(vertices=sides, radius=radius, depth=delta.length, location=(v1+v2)/2)
    o=bpy.context.object
    o.rotation_euler=delta.to_track_quat('Z','Y').to_euler()
    return finish_obj(o,name,mat)


def ball(name,p,size,mat):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=18,ring_count=10,radius=1,location=point(*p))
    o=bpy.context.object
    for v in o.data.vertices:
        v.co.x*=size[0]
        v.co.y*=size[1]
        v.co.z*=size[2]
    for poly in o.data.polygons: poly.use_smooth=True
    return finish_obj(o,name,mat)


def wheel(x,t,z,r,thick):
    side=1 if x>0 else -1
    rod('Tire',(x-thick/2,t,z),(x+thick/2,t,z),r,'Rubber',32)
    outer=x+side*thick/2
    rod('Steel wheel rim',(outer,t,z),(outer+side*.028,t,z),r*.66,'Alloy',24)
    rod('Hub inset',(outer+side*.029,t,z),(outer+side*.040,t,z),r*.48,'Graphite',24)
    rod('Axle cap',(outer+side*.042,t,z),(outer+side*.052,t,z),r*.23,'Alloy',16)
    for i in range(6):
        a=2*pi*i/6
        p=t+r*.35*cos(a)
        h=z+r*.35*sin(a)
        rod('Wheel nut',(outer+side*.041,p,h),(outer+side*.055,p,h),r*.052,'Alloy',8)


def headlight(x,t,z,width=.48):
    box('Headlight surround',(x,t,z),(width,.045,.16),'Graphite',.023)
    box('LED headlight',(x,t+.027,z+.013),(width*.83,.026,.080),'Light',.015)


def mirrors(w,t,z):
    for sg in (-1,1):
        rod('Mirror mounting arm',(sg*(w-.01),t,z),(sg*(w+.23),t+.08,z+.06),.033,'Graphite')
        box('Wing mirror',(sg*(w+.22),t+.06,z+.07),(.14,.18,.26),'Graphite',.04)


def delivery_truck():
    start('Electric box truck')
    box('Ladder chassis',(0,-.03,.73),(1.65,7.44,.37),'Graphite',.07)
    for x in (-.95,.95):
        for t in (-2.39,2.37): wheel(x,t,.57,.57,.32)
    box('Cargo floor',(0,-1.22,1.21),(2.35,5.05,.22),'Alloy')
    box('Insulated cargo box',(0,-1.22,2.43),(2.30,5.00,2.31),'Porcelain',.11)
    box('Roof cap',(0,-1.22,3.57),(2.35,5.04,.105),'Light grey',.05)
    for s in (-1,1):
        side=s*1.156
        panel('Cyan livery',[(side,-3.58,1.56),(side,.95,1.56),(side,.74,1.82),(side,-3.58,1.82)],'Teal')
        panel('Slanted livery',[(side,-2.94,1.80),(side,-2.47,1.80),(side,-.85,3.32),(side,-1.32,3.32)],'Teal')
        for t in (-3.56,1.11):
            box('Cargo corner trim',(side,t,2.47),(.034,.074,1.96),'Light grey',.012)
        for t in (-2.95,-1,.55): box('Side reflector',(side*1.018,t,1.32),(.026,.15,.063),'Amber',.008)
        box('Side underrun rail',(s*1.03,-.25,.72),(.105,1.92,.12),'Light grey')
    box('Rear liftgate',(0,-3.77,2.36),(2.13,.075,1.94),'Light grey')
    for x in (-.77,.77): rod('Gate lock rod',(x,-3.822,1.52),(x,-3.822,3.23),.027,'Alloy')
    hull('Cab shell',[(1.23,2.12,1.0,2.92),(1.53,2.22,.98,3.03),(2.70,2.22,.98,3.0),(3.48,2.18,.92,2.10),(3.65,2.13,.9,1.76)],'Porcelain',.092)
    hull('Cab roof fairing',[(1.28,2.04,2.85,3.32),(1.55,2.10,2.94,3.33),(2.64,2.11,2.97,3.04)],'Light grey',.055)
    panel('Windscreen',[(-.955,2.734,2.966),(.955,2.734,2.966),(.955,3.43,2.164),(-.955,3.43,2.164)],'Glass')
    for s in (-1,1):
        x=1.117*s
        panel('Side window',[(x,1.76,2.91),(x,2.66,2.91),(x,3.27,2.19),(x,1.76,2.19)],'Glass')
        box('Cab accent',(x,2.45,1.85),(.034,2.17,.10),'Teal',.015)
        box('Door handle',(x*1.003,1.94,2.03),(.035,.19,.055),'Graphite',.013)
        box('Step',(s*1.02,1.51,.87),(.35,.65,.17),'Graphite')
    box('Front bumper',(0,3.58,1.03),(2.18,.21,.38),'Graphite',.06)
    box('Front access panel',(0,3.62,1.56),(1.11,.08,.37),'Graphite',.05)
    for z in (1.48,1.59): box('Grille slot',(0,3.677,z),(.77,.022,.029),'Light grey',.01)
    for x in (-.81,.81):
        headlight(x,3.625,1.67)
        box('Rear lamp',(x,-3.795,1.15),(.28,.04,.11),'Tail light',.014)
    mirrors(1.09,2.79,2.32)
    return active


def van():
    start('Urban electric van')
    box('Underbody',(0,-.1,.49),(1.60,4.52,.30),'Graphite',.14)
    for s in (-1,1):
        for t in (-1.45,1.47): wheel(s*.92,t,.375,.375,.22)
    hull('Panel van body',[(-2.36,1.88,.62,2.18),(-2.16,1.98,.60,2.35),(.62,1.98,.60,2.36),(1.05,1.96,.60,2.29),(1.81,1.90,.61,1.53),(2.31,1.87,.57,1.39)],'Porcelain',.085)
    panel('Windshield',[(-.826,1.05,2.298),(.826,1.05,2.298),(.85,1.798,1.553),(-.85,1.798,1.553)],'Glass')
    for s in (-1,1):
        x=s*.995
        panel('Door glass',[(x*.99,.46,2.22),(x*.98,.99,2.21),(x*.962,1.68,1.56),(x,.46,1.56)],'Glass')
        box('Door handle',(x,.61,1.41),(.028,.18,.05),'Graphite',.012)
        box('Sliding door rail',(x,-1.04,1.54),(.025,1.95,.038),'Light grey',.01)
        panel('Amber signature',[(x,-2.16,.85),(x,.28,.85),(x,-.78,1.34),(x,-2.16,1.34)],'Amber')
        panel('Upper amber band',[(x,-2.12,1.48),(x,-1.13,1.48),(x,-1.28,1.59),(x,-2.12,1.59)],'Amber')
        box('Lower cladding',(x,-.01,.68),(.048,4.33,.18),'Graphite',.028)
    box('Rear door seam',(0,-2.382,1.45),(.035,.033,1.43),'Graphite',.01)
    for x in (-.85,.85):
        box('Rear lamp',(x,-2.37,1.42),(.115,.05,.46),'Tail light',.026)
        headlight(x*.87,2.32,1.245,.40)
    box('Grille',(0,2.33,1.03),(.88,.05,.18),'Graphite',.036)
    box('Front skirt',(0,2.28,.70),(1.88,.20,.28),'Graphite',.06)
    mirrors(.95,1.33,1.70)
    return active


def bike():
    start('Electric cargo cycle')
    # A long-john cargo cycle. Open spoke wheels and fork make its narrow silhouette legible.
    for t,r in [(-.97,.38),(1.27,.32)]:
        bpy.ops.mesh.primitive_torus_add(major_segments=32,minor_segments=8,location=point(0,t,r),major_radius=r-.043,minor_radius=.043)
        o=bpy.context.object; o.rotation_euler.y=pi/2; finish_obj(o,'Pneumatic tire','Rubber')
        for i in range(10):
            a=2*pi*i/10
            rod('Wheel spoke',(.018*(1 if i%2 else -1),t,r),(0,t+(r-.068)*cos(a),r+(r-.068)*sin(a)),.009,'Alloy',6)
        rod('Axle',(-.08,t,r),(.08,t,r),.044,'Graphite')
    A=(0,-.97,.38); B=(0,-.43,.33); C=(0,-.70,.89); D=(0,-.16,1.02)
    for a,b,r in [(A,B,.034),(A,C,.031),(C,B,.045),(B,D,.057),(C,D,.032),(B,(0,.03,.25),.045),((0,.03,.25),(0,.91,.25),.048),((0,.91,.25),(0,1.09,.71),.049)]:
        rod('Mint frame',a,b,r,'Mint')
    for s in (-1,1): rod('Front fork',(s*.07,1.27,.32),(s*.07,1.09,.71),.027,'Graphite')
    rod('Steerer',(0,-.16,1.02),(0,-.22,1.19),.024,'Alloy')
    rod('Handlebar',(-.29,-.22,1.19),(.29,-.22,1.19),.026,'Graphite')
    box('Cargo bed',(0,.50,.38),(.63,.99,.085),'Graphite',.031)
    box('Front load box',(0,.5,.595),(.66,.96,.47),'Mint',.06)
    box('Box lid',(0,.5,.851),(.69,.99,.073),'Graphite',.03)
    for s in (-1,1):
        box('Side reflector',(s*.337,.5,.625),(.012,.24,.052),'Light',.01)
    rod('Seatpost',(0,-.70,.89),(0,-.73,1.01),.031,'Alloy')
    ball('Saddle',(0,-.75,1.03),(.12,.17,.036),'Rubber')
    box('Integrated battery',(0,-.33,.66),(.11,.13,.39),'Graphite',.042)
    # Seated rider with bent limbs and a bicycle helmet.
    pelvis=(0,-.73,1.10); shoulder=(0,-.56,1.47)
    rod('Jacket',pelvis,shoulder,.143,'Teal',14)
    ball('Jacket shoulders',shoulder,(.199,.125,.112),'Teal')
    ball('Hips',pelvis,(.153,.12,.124),'Navy')
    rod('Neck',(0,-.55,1.48),(0,-.50,1.58),.066,'Leather')
    ball('Head',(0,-.50,1.68),(.105,.105,.144),'Leather')
    ball('Helmet shell',(0,-.51,1.777),(.127,.137,.083),'Porcelain')
    box('Helmet brim',(0,-.401,1.753),(.19,.09,.025),'Graphite',.011)
    for s in (-1,1):
        arm=(s*.15,-.55,1.47); elbow=(s*.213,-.49,1.245); hand=(s*.235,-.22,1.20)
        rod('Jacket sleeve',arm,elbow,.062,'Teal')
        rod('Forearm',elbow,hand,.044,'Navy')
        ball('Glove',hand,(.049,.058,.046),'Rubber')
        hip=(s*.10,-.73,1.10); knee=(s*.11,-.38 if s<0 else -.66,.73 if s<0 else .70); foot=(s*.12,-.49 if s<0 else -.81,.42 if s<0 else .28)
        rod('Cycling trousers',hip,knee,.078,'Navy')
        rod('Lower leg',knee,foot,.058,'Navy')
        ball('Shoe',(foot[0],foot[1]+.043,foot[2]),(.060,.112,.047),'Porcelain')
    return active


def shuttle():
    start('Rail pallet shuttle')
    for s in (-1,1):
        for t in (-1.05,1.05):
            x=s*.56
            rod('Rail wheel',(x-.086,t,.222),(x+.086,t,.222),.222,'Graphite',24)
            rod('Wheel flange',(x-s*.09,t,.222),(x-s*.073,t,.222),.245,'Alloy',24)
    hull('Automated chassis',[(-1.66,1.16,.33,.55),(-1.47,1.52,.29,.72),(1.21,1.52,.29,.72),(1.62,1.21,.36,.53)],'Teal',.074)
    box('Cargo platform',(0,-.10,.73),(1.44,2.55,.12),'Graphite',.055)
    for x in (-.49,0,.49): box('Pallet block',(x,-.10,.83),(.16,2.07,.13),'Cardboard',.018)
    for t in (-.91,-.51,-.11,.29,.69):
        box('Pallet deckboard',(0,t,.92),(1.24,.26,.084),'Light cardboard',.012)
    for x in (-.325,.325):
        for t in (-.61,.36):
            box('Pallet load',(x,t,1.24),(.62,.92,.57),'Cardboard' if x*t>0 else 'Light cardboard',.02)
            box('Tape around carton',(x,t,1.535),(.09,.89,.013),'Strap',.005)
    for t in (-.44,.34):
        box('Top carton',(0,t,1.795),(1.24,.71,.505),'Light cardboard',.019)
        box('Securing band top',(0,t,2.054),(1.22,.071,.014),'Strap',.004)
        for x in (-.625,.625): box('Securing band side',(x,t,1.495),(.016,.071,1.08),'Strap',.004)
    for s in (-1,1):
        x=s*.75
        box('Side status lamp',(x,0,.51),(.016,1.65,.055),'Light',.01)
        headlight(s*.47,1.58,.48,.21)
    return active


collections={key:fun() for key,fun in [('truck',delivery_truck),('van',van),('bike',bike),('shuttle',shuttle)]}
scene.render.engine='CYCLES'
scene.cycles.device='CPU'
scene.cycles.samples=16
scene.cycles.use_denoising=True
scene.render.threads_mode='FIXED'
scene.render.threads=6
scene.render.resolution_x=480
scene.render.resolution_y=294
scene.render.resolution_percentage=100
scene.render.film_transparent=True
scene.render.image_settings.file_format='PNG'
scene.render.image_settings.color_mode='RGBA'
scene.render.image_settings.color_depth='8'
scene.view_settings.view_transform='AgX'
world=bpy.data.worlds.new("Soft daylight studio")
scene.world=world
world.use_nodes=True
world.node_tree.nodes['Background'].inputs[0].default_value=(.65,.74,.82,1)
world.node_tree.nodes['Background'].inputs[1].default_value=.46

def light(name,where,energy,size,color):
    d=bpy.data.lights.new(name,'AREA'); d.energy=energy; d.shape='DISK'; d.size=size; d.color=color
    o=bpy.data.objects.new(name,d); scene.collection.objects.link(o); o.location=where
    o.rotation_euler=(Vector((0,0,1))-o.location).to_track_quat('-Z','Y').to_euler()


light('Large softbox',(-5,-4,9),1100,5,(.93,.97,1))
light('Fill',(4,-3,5),650,5,(1,.87,.73))
light('Rim',(0,5,7),1300,5,(.74,.91,1))
camdata=bpy.data.cameras.new('Portrait lens'); cam=bpy.data.objects.new('Portrait camera',camdata)
scene.collection.objects.link(cam); scene.camera=cam
camdata.type='ORTHO'
for key,col in collections.items():
    bpy.ops.object.select_all(action='DESELECT')
    # Optimize the exported vehicles while preserving independently editable parts in the Blender file.
    for obj in col.objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active=col.objects[0]
    bpy.ops.object.duplicate()
    bpy.ops.object.convert(target='MESH')
    bpy.ops.object.join()
    joined=bpy.context.object
    joined.name=key
    joined.data.transform(joined.matrix_world.copy())
    joined.matrix_world=Matrix.Identity(4)
    vertices=joined.data.vertices
    center_x=(min(v.co.x for v in vertices)+max(v.co.x for v in vertices))/2
    center_y=(min(v.co.y for v in vertices)+max(v.co.y for v in vertices))/2
    floor_z=min(v.co.z for v in vertices)
    joined.data.transform(Matrix.Translation((-center_x,-center_y,-floor_z)))
    bpy.ops.export_scene.gltf(filepath=str(OUT/f'{key}.glb'),export_format='GLB',use_selection=True,export_animations=False,export_cameras=False,export_lights=False,export_extras=False)
    bpy.data.objects.remove(joined,do_unlink=True)
    for group in collections.values(): group.hide_render=group != col
    bounds=[o.matrix_world@Vector(corner) for o in col.objects for corner in o.bound_box]
    center=Vector([(min(v[i] for v in bounds)+max(v[i] for v in bounds))/2 for i in range(3)])
    cam.location=center+Vector((-8,-5.4,3.95)).normalized()*18
    cam.rotation_euler=(center-cam.location).to_track_quat('-Z','Y').to_euler()
    bpy.context.view_layer.update()
    inv=cam.matrix_world.inverted()
    corners=[inv@p for p in bounds]
    width=max(v.x for v in corners)-min(v.x for v in corners)
    height=max(v.y for v in corners)-min(v.y for v in corners)
    xc=(max(v.x for v in corners)+min(v.x for v in corners))/2
    yc=(max(v.y for v in corners)+min(v.y for v in corners))/2
    cam.location+=cam.rotation_euler.to_quaternion()@Vector((xc,yc,0))
    camdata.ortho_scale=max(width, height*scene.render.resolution_x/scene.render.resolution_y)*1.07
    scene.render.filepath=str(OUT/f'{key}.png')
    bpy.ops.render.render(write_still=True)

# Spread models across the editable source so the fleet is visible on opening the .blend.
for key,col in collections.items():
    col.hide_render=False
    for o in col.objects: o.location.x += {'truck':-5.2,'van':-2.1,'bike':.7,'shuttle':3.2}[key]
bpy.ops.object.select_all(action='DESELECT')
for screen in bpy.data.screens:
    for area in screen.areas:
        if area.type=='VIEW_3D':
            space=area.spaces.active
            space.region_3d.view_distance=14
            space.region_3d.view_rotation=cam.rotation_euler.to_quaternion()
            space.region_3d.view_location=(0,0,1)
            space.shading.color_type='MATERIAL'
            space.overlay.show_extras=False
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.save_as_mainfile(filepath=str(ROOT/'tools'/'Zurich freight fleet.blend'),compress=True)
