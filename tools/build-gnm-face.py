"""Привязка GNM v4 OpenXR Head к игровой сетке. Нужны NumPy и SciPy.
На входе официальный gnm_openxr_head.npz. --ear готовит хрящ для Blender.
После сборки GLB для стенда запустить без флага и с --head gnm_head.npz.
Для экспорта на ПК при сборке нужны также пакет GNM и Node 22.15+.
"""
from pathlib import Path
from collections import Counter
import argparse
import hashlib
import io
import json
import struct
import subprocess
import sys

import numpy as np
from scipy.spatial import cKDTree
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import connected_components, dijkstra

ROOT = Path(__file__).resolve().parents[1]
MODEL = ROOT / 'models' / 'player.glb'
OUT = ROOT / 'models' / 'gnm-face.bin'
SOURCE = '92b12b276fa9612c529ff58ff68847691ba31ec3551f498f8f7e32a5dc544229'
HEAD = '89bfb586614cf9baf7afbbe552877d6e96ea9d1877117fb8d01ebca0b0a2fc44'


def cartilage(gnm):
    """Привязка хряща к боковой поверхности черепа, в сотых мм.
    Этот небольшой исходник нужен Blender до сборки всего игрока.
    В игровом клиенте ничего дополнительно не загружается.
    """
    groups = dict(zip(gnm['vertex_group_names'], gnm['vertex_groups'] > .5))
    quads = gnm['quads']
    mask = groups['ears'] & groups['left']
    ids, faces = np.unique(quads[mask[quads].all(axis=1)], return_inverse=True)
    faces = faces.reshape((-1, 4))
    edges = Counter(tuple(sorted((a,b))) for face in faces for a,b in zip(face,np.roll(face,1)))
    border = [edge for edge,n in edges.items() if n == 1]
    vertices = gnm['template_vertex_positions'][ids]*1000.
    x,h,z = vertices.T
    # Профиль за ухом в координатах GNM. Глубину рельефа оставляем,
    # а высоту и ширину канавки подгоняем под игровой профиль.
    base = np.interp(h,[242,250,263,277,287,302],[66,66,68,71,74,76.5])
    relief = x - base + 1.05
    # Расстояние вдоль кожи. Радиус по прямой захватывал бы ещё и
    # наружный завиток, лежащий прямо над основанием за ухом.
    a,b = np.array(list(edges)).T
    lengths = np.linalg.norm(vertices[a]-vertices[b],axis=1)
    graph = csr_matrix((lengths,(a,b)),shape=(len(ids),len(ids)))
    distance = dijkstra(graph,directed=False,indices=np.unique(border),min_only=True)
    relief -= (relief+3.8)*np.exp(-(distance/6.1)**2)
    depth = 23.5 - z
    height = 1.025*(h-272.)
    hollow = np.exp(-((depth-.6)/6.)**2-((height+5.)/8.)**2)
    shade = np.clip(.3-.023*relief+.45*hollow,0.,.84)
    points = np.column_stack((100*relief,100*depth,100*height,255*shade))
    data = dict(source='Google GNM v4.0, adapted auricle, see models/gnm-face.LICENSE.txt',
                points=np.round(points).astype(int).tolist(),faces=faces.tolist())
    path = ROOT / 'tools' / 'gnm-ear.json'
    path.write_text(json.dumps(data,separators=(',',':'))+'\n',encoding='utf-8')
    print(f'{path.name} · {len(points)} точек')


def head(triangles=False):
    buf = MODEL.read_bytes()
    end = 20 + struct.unpack_from('<I', buf, 12)[0]
    doc = json.loads(buf[20:end])
    mesh = next(m for m in doc['meshes'][0]['primitives']
                if doc['materials'][m['material']]['name'] == 'head')

    def attr(key, cols):
        a = doc['accessors'][mesh['attributes'][key]]
        v = doc['bufferViews'][a['bufferView']]
        if a['componentType'] != 5126 or v.get('byteStride', cols*4) != cols*4:
            raise ValueError('Проверь упаковку '+key)
        offset = end + 8 + v.get('byteOffset', 0) + a.get('byteOffset', 0)
        return np.frombuffer(buf, '<f4', a['count']*cols, offset).reshape(-1, cols)
    data=attr('POSITION', 3), attr('TEXCOORD_0', 2), attr('TEXCOORD_1', 2)
    if not triangles:
        return data
    a=doc['accessors'][mesh['indices']]
    offset=end+8+doc['bufferViews'][a['bufferView']].get('byteOffset',0)+a.get('byteOffset',0)
    dtype={5123:'<u2',5125:'<u4'}[a['componentType']]
    return (*data,np.frombuffer(buf,dtype,a['count'],offset).reshape(-1,3))


def fade(a, b, x):
    t = np.clip((x-a)/(b-a), 0, 1)
    return t*t*(3-2*t)


def align(vertices):
    """GNM и игра, в миллиметрах. Начала координат у них разные."""
    ref = vertices.copy()
    y = ref[:, 1]
    ref[:, 2] -= np.interp(y,[182,196,232,268,303,327,355],[40,38,33,33,29,27,25])
    ref[:, 1] = np.interp(y,[182,200,232,268,303,320,355,408],
                         [1575,1594,1626.5,1658,1691,1707,1741,1817])
    return ref


def tooth_arcs(points,faces,mask):
    """Разделяем коронки по связности, затем идём от резцов к молярам."""
    ids=np.flatnonzero(mask)
    edges=(faces.ravel(),np.roll(faces,1,axis=1).ravel())
    graph=csr_matrix((np.ones(faces.size),edges),shape=(len(points),len(points)))
    n,parts=connected_components(graph[ids][:,ids],directed=False)
    crowns=[ids[parts==i] for i in range(n)]
    for side in (-1,1):
        row=[v for v in crowns if side*points[v,0].mean()>0]
        yield sorted(row,key=lambda v:points[v,2].max(),reverse=True)


def teeth_map(gnm,group,identity,pos,tags,triangles,shapes):
    """В GNM 16 коронок в ряду, в игре 12. Сопоставляем передние
    пять пар на каждой дуге. Моляры у двух сеток уходят на разную глубину.
    """
    # Геометрия и личные смещения хранятся в метрах. Обе части
    # переводим в миллиметры, как и базис GNM.
    game=np.concatenate((pos[None],shapes))*1000.
    rest=gnm['template_vertex_positions']*1000.
    teeth=group['teeth']
    # Первые 170 параметров черепа уже сдвинули обе дуги.
    # Вычитаем этот ход, оставляя 80 параметрам только разницу.
    basis=gnm['vertex_identity_basis'][:,teeth].astype(float)*1000.
    above=rest[teeth,1]>=232
    # Местные наклоны тех же отрезков преобразования, что и в align.
    basis[:,:,2]+=np.where(above,0.,5./36)*basis[:,:,1]
    basis[:,:,1]*=np.where(above,31.5/36,32.5/32)
    base=np.einsum('ij,jkl->ikl',identity,basis[:170])
    aligned=align(rest)
    base[0]+=aligned[teeth]
    aligned[teeth]=base[0]
    source=np.concatenate((base,basis[173:]))
    order=np.cumsum(teeth)-1

    def extent(mesh,axis):
        # Небольшой участок поверхности вместо единственной вершины.
        along=mesh@axis
        return along[:,along[0]>=along[0].max()-.43].mean(axis=1)

    coefficients,targets=[],[]
    for k,name in enumerate(('upper','lower')):
        ref=tooth_arcs(aligned,gnm['quads'],teeth & group[name+'_teeth_and_gums'])
        dst=tooth_arcs(game[0],triangles,tags[:,0]==20+k)
        tip=np.array([0.,1. if k else -1.,0.])
        for old,new in zip(ref,dst):
            if len(old)!=8 or len(new)!=6:
                raise ValueError('Нарушена связность зубной дуги '+name)
            for i,j,strength in zip(old,new,(1.,1.,.77,.52,.3)):
                # Режущий край, передняя стенка, скос и ширина зуба.
                front=game[0,j].mean(axis=0)-[0.,0.,60.]
                front[1]=0
                front/=np.linalg.norm(front)
                across=np.cross(tip,front)
                for axis,weight in [(tip,1.),(front,.77),(.8*front+.6*tip,.68),
                                    (across,.55),(-across,.55),(-tip,.26)]:
                    ref_shape=extent(source[:,order[i]],axis)
                    delta=extent(game[:,j],axis)-ref_shape[:len(game)]
                    coefficients.append(ref_shape[len(game):]*weight*strength)
                    targets.append(delta*weight*strength)
    # Регуляризация удерживает корни около исходного положения.
    a=np.array(coefficients)
    return np.linalg.solve(a.T@a+np.eye(80)*12.,a.T@np.array(targets)).T


def identity_map(gnm):
    """Приближаем основу игрового лица и личные пропорции.
    Подгонка в пространстве GNM оставляет исходную топологию Google.
    Внешность постоянна для всей записи и независима от движения мышц.
    """
    pos,_,tags,triangles = head(triangles=True)
    result = subprocess.check_output(['node',str(ROOT/'tools'/'gnm-morphs.mjs')])
    names,body = result.split(b'\n',1)
    shapes = np.frombuffer(body,'<f4').reshape((len(names.split()),len(pos),3))
    # Спереди переход под подбородком уже принадлежит шее. Без него
    # ближайшая точка уходит на наружную сторону нижней челюсти.
    valid = ((tags[:,0]>8) & (tags[:,0]<12)) | (tags[:,0]<0)
    player = pos[valid]*1000.
    tree = cKDTree(player)
    group = dict(zip(gnm['vertex_group_names'],gnm['vertex_groups']>.5))
    ref = align(gnm['template_vertex_positions']*1000.)
    skin = group['skin_exterior'] & ~group['ears']
    # Принимаем только область пересечения двух лиц. Отдельные
    # параметры глазного яблока в GNM остаются нейтральными.
    ids = np.flatnonzero(skin & (ref[:,1]>1576) & (ref[:,1]<1772) & (ref[:,2]>10))
    dist,near = tree.query(ref[ids],k=12)
    weights = np.exp(-((dist-dist[:,:1])/(1.8+dist[:,:1]*.35))**2)
    weights /= weights.sum(1,keepdims=True)
    offset = np.einsum('ij,ijk->ik',weights,player[near])-ref[ids]
    deltas = np.einsum('ij,aijk->aik',weights,shapes[:,valid][:,near])*1000.
    basis = gnm['vertex_identity_basis'][:170,ids].astype(float)*1000.
    # Не заставляем форму с одними краями ноздрей или губ воспроизводить
    # мелкие заломы другой сетки. Регуляризация подавляет такие поправки.
    importance = (.3+.7*fade(14,3,dist[:,0]))[:,None]
    b = (basis*importance).reshape(len(basis),-1)
    y = (deltas*importance).reshape(len(shapes),-1)
    # У нейтральной сетки постоянная поправка. Для личных изменений
    # с большим размахом сильнее ограничиваем крайние значения.
    gram = b@b.T
    base = np.linalg.solve(gram+np.eye(len(b))*80.,b@(offset*importance).ravel())
    projection = np.linalg.solve(gram+np.eye(len(b))*190.,b@y.T).T
    head_shapes=np.vstack([base,projection])
    crowns=teeth_map(gnm,group,head_shapes,pos,tags,triangles,shapes)
    return [b'neutral',*names.split()],np.hstack((head_shapes,np.zeros((len(head_shapes),3)),crowns))


def head_export(path,model):
    """Для обратного пути с игрового стенда в GNM Head v4 на ПК."""
    from gnm.shape import gnm_numpy
    from gnm.shape.conversion.openxr.openxr_to_pca.openxr_to_pca_converter import OpenXRToPCAConverter
    if hashlib.sha256(model.read_bytes()).hexdigest()!=HEAD:
        raise ValueError('Ожидается google/gnm-v4, v4_0/gnm_head.npz')
    with np.load(model,allow_pickle=False) as gnm:
        names,identity=identity_map(gnm)
    pca=gnm_numpy.GNM.from_custom_file(str(model))
    xr=gnm_numpy.GNM.from_custom_file(str(path))
    to_head=OpenXRToPCAConverter(pca,xr)
    matrix=to_head(np.eye(68,dtype='f'))
    buf=io.BytesIO()
    buf.write(struct.pack('<4sI',b'HED4',len(names)))
    for name in names:
        buf.write(struct.pack('16s',name))
    buf.write(identity.astype('<f4').tobytes())
    buf.write(matrix.astype('<f4').tobytes())
    out=ROOT/'models'/'gnm-head.bin'
    out.write_bytes(buf.getvalue())
    print(f'{out.name} · {len(names)} форм · {buf.tell()} байт')


def transfer(gnm, pos, uv, tags):
    # Все расстояния до упаковки в миллиметрах. Совмещаем два профиля
    # по подбородку, линии губ, кончику носа, глазам и лбу.
    src = gnm['template_vertex_positions']*1000.
    groups = dict(zip(gnm['vertex_group_names'], gnm['vertex_groups'] > .5))
    ids = np.flatnonzero(groups['skin_exterior'] & ~groups['ears'])
    ref = align(src[ids])
    dst = pos*1000
    x, h, z = dst.T
    tag = tags[:, 0]
    line = 1815 - 241*uv[:, 1] - 1626.5
    # Две почти совпадающие поверхности губ нельзя искать только по XYZ.
    # Разделяем слои четвёртой координатой на время поиска соседей.
    side = groups['upper_lip'][ids]*1. - groups['lower_lip'][ids]*1.
    upper = np.tanh(line/.44)*fade(28, 14, abs(x))*fade(13, 5, abs(line))
    factor = [1.,1.,.45,4.]
    tree = cKDTree(np.column_stack((ref,side))*factor)
    distance, indices = tree.query(np.column_stack((dst,upper))*factor, k=22)
    weights = np.exp(-((distance-distance[:, :1])/(2.+.28*distance[:, :1]))**2)
    weights /= weights.sum(1,keepdims=True)
    # Волосы, уши, зубы и край у воротника неподвижны. Шея следует за
    # челюстью лишь вверху. Ресницы и центр глаза двигает игровой шейдер.
    live = fade(18,65,z)*fade(1734,1713,h)*fade(1549,1580,h)
    live *= np.where(tag<0, -1.-tag, (tag>8) & (tag<20))
    orbit = np.hypot((abs(x)-31.)/16., (h-1691.)/6.7)
    live *= fade(.91,1.75,orbit)
    live *= np.where(tag>=12, fade(13.,12.15,tag),1.)
    # Глаза, смыкание губ и ход челюсти должны точно попадать в кромки
    # игровой модели. Они получают отдельное управление в gnm-face.js.
    nearest = ids[indices]
    for name, basis in zip(gnm['expression_names'], gnm['expression_basis']):
        motion = np.zeros_like(dst)
        if name == 'lips_toward':
            # Возвращаем обе каймы к общей линии перед резцами,
            # сохраняя движение подбородка и нижней дуги зубов.
            a = np.abs(uv[:,0]%1-.5)*2*np.pi
            lip = np.maximum(0.,1.-(a/.38)**2)**.63
            lip *= fade(14,56,z)*fade(24,5,np.abs(line))*(tag>8)*(tag<20)
            lower = fade(.64,-.64,line)
            motion[:,1] = lip*(27.*lower-6.9)
            motion[:,2] = lip*(8.6*lower-.8)
        elif not (name.startswith('eyes_') or name=='jaw_drop'):
            motion = np.einsum('ij,ijk->ik',weights,basis[nearest])*1000.
            motion *= live[:,None]
            # Деформация языка не передаётся коже и зубам.
            if name.startswith('tongue_'):
                motion.fill(0)
                tongue = tag == 22
                tip = fade(42.,77.5,z[tongue])
                if name=='tongue_out':
                    # Спинка выходит вместе с кончиком, который
                    # опускается за нижнюю губу, сохраняя толщину.
                    front = fade(68.,77.5,z[tongue])
                    motion[tongue,0] = -tip*x[tongue]*.16
                    motion[tongue,1] = tip*(12.-4.2*front-.18*(h[tongue]-1618))
                    motion[tongue,2] = 34.*fade(39.,66.,z[tongue])
                elif name in ('tongue_left','tongue_right'):
                    # Кончик и спинка поворачиваются по дуге. Внизу у
                    # моляров ткань сжимается, сохраняя место для зубов.
                    direction = 1. if name=='tongue_left' else -1.
                    top = fade(1617.,1628.,h[tongue])
                    bend = tip*(3.4+8.4*top)*fade(12.,-1.,direction*x[tongue])
                    motion[tongue,0] = direction*bend
                    motion[tongue,1] = tip*(1.+1.6*top)
                    motion[tongue,2] = -.60*bend
                else:
                    amount = {'up':[0,7,1], 'down':[0,-5,1]}[name[7:]]
                    motion[tongue] = tip[:,None]*amount
            elif name.startswith('jaw_'):
                # Одинаковый жёсткий перенос нижних зубов одной дугой.
                motion[(tag==21)|(tag==22)|(tag==24)] = basis[groups['lower_teeth_and_gums']].mean(0)*1000.
            if name.startswith(('lip_suck','lip_pressor','lip_tightener','chin_raiser')):
                motion *= .50
            # У середины губы сходятся обе стороны. В исходной паре
            # депрессоров это почти 11 мм вниз поверх хода челюсти.
            # У игрового прикуса оставляем 5 мм для обнажения резцов.
            if name.startswith('lower_lip_depressor'):
                motion[:,1] *= .46
            # При разной ширине зубной дуги отступ от губ остаётся общим.
            motion[:,2] = np.maximum(motion[:,2],-3.3-.16*abs(line))
        yield str(name), motion


def write(path,ear=False,model=None):
    raw = path.read_bytes()
    if hashlib.sha256(raw).hexdigest() != SOURCE:
        raise ValueError('Ожидается google/gnm-v4, v4_0/gnm_openxr_head.npz')
    if model:
        return head_export(path,model)
    if ear:
        with np.load(io.BytesIO(raw),allow_pickle=False) as gnm:
            cartilage(gnm)
        return
    pos, uv, tags = head()
    # Сверка порядка вершин даже при совпадении их числа.
    fingerprint = 2166136261
    for byte in pos.tobytes():
        fingerprint = ((fingerprint ^ byte)*16777619) & 0xffffffff
    if len(pos)>65535:
        raise ValueError('Индексы не помещаются в 16 бит')
    buf=io.BytesIO()
    buf.write(struct.pack('<4sII',b'GNM4',len(pos),fingerprint))
    with np.load(io.BytesIO(raw),allow_pickle=False) as gnm:
        for name, delta in transfer(gnm,pos,uv,tags):
            # 0,03 мм и мельче оставляем в покое. У каждой мышцы свой шаг.
            unit = max(.032,np.abs(delta).max()/126.)
            values = np.rint(delta/unit).astype('i1')
            active = np.flatnonzero((values!=0).any(1))
            buf.write(struct.pack('<24sfI', name.encode(),unit/1000,len(active)))
            buf.write(active.astype('<u2').tobytes())
            buf.write(values[active].tobytes())
    OUT.write_bytes(buf.getvalue())
    print(f'{OUT.name} · {len(pos)} вершин · {buf.tell()} байт')


if __name__ == '__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source',type=Path)
    option=parser.add_mutually_exclusive_group()
    option.add_argument('--ear',action='store_true')
    option.add_argument('--head',type=Path)
    args=parser.parse_args()
    try:
        write(args.source,args.ear,args.head)
    except (OSError, ValueError, KeyError, ImportError,subprocess.CalledProcessError) as err:
        sys.exit(f'Не удалось собрать движения лица. {err}')
