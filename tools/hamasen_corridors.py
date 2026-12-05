"""Measured cross sections for the Hamasen scene; x is east and z is south."""
from bisect import bisect_right
from collections import defaultdict
import math

from shapely.geometry import LineString, Point, Polygon
from shapely.ops import unary_union


def legacy_margin(road):
    sidewalk = road.get('sidewalk')
    return 1.35 if road.get('name') in {'臨海一路','臨海二路','鼓山一路','濱海一路','濱海二路'} or (
        sidewalk and sidewalk not in {'no','none','separate'}) else .42


def _legacy(road):
    return (road['width']/2, road['width']/2, legacy_margin(road), legacy_margin(road))


def _values(row):
    return tuple(row[k][s] for k in ('kerbM','sidewalkM') for s in ('left','right'))


def _fields(values):
    return {'kerbM':dict(zip(('left','right'), values[:2])), 'sidewalkM':dict(zip(('left','right'),values[2:]))}


def _mix(a,b,f):
    return tuple(x+(y-x)*f for x,y in zip(a,b))


def _stations(points):
    positions=[0.]
    for a,b in zip(points,points[1:]):
        positions.append(positions[-1]+math.dist(a,b))
    return positions


def _normal(a,b):
    dx,dz=b[0]-a[0],b[1]-a[1]
    length=math.hypot(dx,dz)
    return (dz/length,-dx/length)


def _joint(a,b):
    dot=1+a[0]*b[0]+a[1]*b[1]
    if dot<.08:  # prevent an unbounded spike at a near U-turn
        return b
    return ((a[0]+b[0])/dot,(a[1]+b[1])/dot)


def _at(points, stations, at):
    i=min(max(0,bisect_right(stations,at)-1),len(stations)-2)
    length=stations[i+1]-stations[i]
    frac=(at-stations[i])/length
    return _mix(points[i],points[i+1],frac),i,frac


def widths_at(road, point):
    """Return kerb and sidewalk distances at the projection of an x,z point."""
    profile=road.get('widthProfile')
    if not profile:
        data=road if 'kerbM' in road else _fields(_legacy(road))
        return data['kerbM'],data['sidewalkM']
    line=LineString(road['points'])
    at=line.project(point if isinstance(point,Point) else Point(point))
    _,i,t=_at(road['points'],_stations(road['points']),at)
    data=_fields(_mix(_values(profile[i]),_values(profile[i+1]),t))
    return data['kerbM'],data['sidewalkM']


def road_surface(road, *, sidewalk=True):
    """Actual profiled carriageway, optionally including the sidewalk on either side."""
    points=road['points']
    if not road.get('widthProfile'):
        line=LineString(points)
        vals=_values(road) if 'kerbM' in road else _legacy(road)
        left=vals[0]+(vals[2] if sidewalk else 0)
        right=vals[1]+(vals[3] if sidewalk else 0)
        if left==right:
            return line.buffer(left,cap_style='flat',join_style='mitre')
        return unary_union([line.buffer(-left,single_sided=True,cap_style='flat',join_style='mitre'),
                            line.buffer(right,single_sided=True,cap_style='flat',join_style='mitre')])
    edges=[]
    for (x,z),p in zip(points,road['widthProfile']):
        nx,nz=p['normal']
        k,w=p['kerbM'],p['sidewalkM']
        l=k['left']+(w['left'] if sidewalk else 0)
        r=k['right']+(w['right'] if sidewalk else 0)
        edges.append(((x+nx*l,z+nz*l),(x-nx*r,z-nz*r)))
    cells=[Polygon([a,b,d,c]).buffer(0) for (a,c),(b,d) in zip(edges,edges[1:])]
    return unary_union(cells)


def corridor_road_records(records, corridors, *, measured=True):
    """Convert unsplit (road, OSM tags, line) records to rendered and walkable sections."""
    records=list(records)
    if not measured:
        return records
    owners={way:(cid,c) for cid,c in corridors.items() if 'kerbM' in c for way in c.get('osmWayIds',())}
    sections=[]
    for road,tags,line in records:
        owner=owners.get(road.get('osmId'))
        if not owner:
            sections.append((road,tags,line,None))
            continue
        cid,c=owner
        pts=road['points']
        pos=_stations(pts)
        rg=[r for r in c.get('wayRanges',[]) if r['contextRoadId']==road['id']]
        bounds=sorted({0,len(pts)-1,*[r[k] for r in rg for k in ('fromPoint','toPoint')]})
        def station(index):
            i=min(int(index),len(pts)-2)
            return pos[i]+(index-i)*(pos[i+1]-pos[i])
        wings=[]
        if cid.startswith('fallback-'):
            for a,b in zip(bounds,bounds[1:]):
                if any(r['fromPoint']<=(a+b)/2<r['toPoint'] for r in rg):continue
                for t,step in ((a,2.),(b,-2.)):
                    if any(t in (r['fromPoint'],r['toPoint']) for r in rg):
                        x=min(station(b),max(station(a),station(t)+step))
                        _,ii,frac=_at(pts,pos,x)
                        wings.append(tuple(sorted((t,ii+frac))))
            bounds=sorted({*bounds,*(v for pair in wings for v in pair)})
        normals=[_normal(a,b) for a,b in zip(pts,pts[1:])]
        if min(bounds)<0 or max(bounds)>=len(pts):
            raise ValueError(f"{road['id']}: invalid corridor point range")
        for j,(i1,i2) in enumerate(zip(bounds,bounds[1:])):
            mid=(i1+i2)/2
            hits=[r for r in rg if r['fromPoint']<=mid<r['toPoint']]
            if len(hits)>1:
                raise ValueError(f"{road['id']}: overlapping corridor ranges at point {mid}")
            cfg=hits[0] if hits else None if cid.startswith('fallback-') else c
            if cfg is None and any(a<=mid<b for a,b in wings):cfg=_fields(_legacy(road))
            lo,hi=station(i1),station(i2)
            stops=[lo,*(v for v in pos if lo+1e-6<v<hi-1e-6),hi]
            coords=[list(_at(pts,pos,t)[0]) for t in stops]
            part=LineString(coords)
            row={**road,'id':road['id'] if j==0 else f"{road['id']}-w{j}",'sourceRoadId':road['id'],
                 'sourceRange':[i1,i2], 'points':coords}
            if cfg is None:
                sections.append((row,tags,part,None))
                continue
            width=_values(cfg)
            row.update(corridorId=cid,width=round(sum(width[:2]),5),**_fields(width))
            extra=dict(lo=lo,hi=hi,stops=stops,normals=normals,pos=pos,points=pts,ends=[None,None],width=width,measureIds=cfg.get('measureIds'))
            sections.append((row,tags,part,extra))

    # Match continuation endpoints, including differently oriented OSM ways.
    endpoints=defaultdict(list)
    for idx,(r,_,_,_) in enumerate(sections):
        pts=r['points']
        for e,(p,q) in enumerate(((pts[0],pts[1]),(pts[-1],pts[-2]))):
            v=_normal(q,p)
            endpoints[tuple(round(x,2) for x in p)].append((idx,e,v))
    for records_at in endpoints.values():
        for idx,end,v in records_at:
            r,_,line,profile=sections[idx]
            if not profile:
                continue
            other=[]
            for j,k,w in records_at:
                n=sections[j][0]
                if j==idx or (r.get('name')!=n.get('name') and r.get('osmId')!=n.get('osmId')):continue
                dot=v[0]*w[0]+v[1]*w[1]
                if dot<-.7:other.append((dot,j,k))
            if not other:continue
            _,j,k=min(other)
            nbr,_,_,otherprofile=sections[j]
            W=otherprofile['width'] if otherprofile else _legacy(nbr)
            if k==end:W=(W[1],W[0],W[3],W[2])
            if W==profile['width']:continue
            if otherprofile:
                capped = r['sourceRoadId']==nbr['sourceRoadId'] and profile['measureIds']==otherprofile['measureIds']
                # Two observations meet over 1 m on either side. A pinned-facade cap
                # cannot widen in its own interval: narrow on the wider side before the joint.
                target=tuple(min(a,b) for a,b in zip(profile['width'],W)) if capped else _mix(profile['width'],W,.5)
                length=2. if capped else 1.
            else:
                target=W
                length=2.
            profile['ends'][end]=(min(length,line.length if length==2 else line.length/2),target)

    treads=_exit_steps() if any(r.get('osmId')==526535908 for r,_,_,_ in sections) else None
    out=[]
    for r,tags,line,k in sections:
        if not k:
            if r.get('osmId')==526535908:
                r=_station_approach(r,treads);line=LineString(r['points'])
            out.append((r,tags,line))
            continue
        lo,hi=k['lo'],k['hi']
        if all(k['ends']):
            total=sum(blend[0] for blend in k['ends'])
            if total>hi-lo:k['ends']=[(span*(hi-lo)/total,target) for span,target in k['ends']]
        stops=list(k['stops'])
        for e,blend in enumerate(k['ends']):
            if blend:stops.append((hi-blend[0]) if e else (lo+blend[0]))
        coords=[]; prof=[]
        for t in sorted(set(stops)):
            xy,i,f=_at(k['points'],k['pos'],t)
            width=k['width']
            for e,blend in enumerate(k['ends']):
                along=hi-t if e else t-lo
                if blend and along<blend[0]:
                    width=_mix(blend[1],width,along/blend[0])
            norm=k['normals'][i]
            if f<.00001 and i:
                norm=_joint(k['normals'][i-1],norm)
            elif f>.99999 and i<len(k['normals'])-1:
                norm=_joint(norm,k['normals'][i+1])
            point=[round(x,5) for x in xy]
            if coords and coords[-1]==point:continue
            coords.append(point)
            vals=tuple(round(x,5) for x in width)
            prof.append({**_fields(vals),'normal':[round(x,8) for x in norm]})
        r.update(points=coords,widthProfile=prof)
        if r.get('osmId')==526535908:r=_station_approach(r,treads)
        out.append((r,tags,LineString(r['points'])))
    return out


def outside_road_sections(road, corridor_id, neighbors):
    """Follow the actual district seam, tapering back to the original outside road within 12 m."""
    points=road['points']
    stations=_stations(points)
    end=stations[-1]
    legacy=_legacy(road)
    normals=[_normal(a,b) for a,b in zip(points,points[1:])]
    joins={}
    for e,p in ((0,points[0]),(1,points[-1])):
        hits=[]
        for other in neighbors:
            if other.get('osmId')!=road['osmId'] or not other.get('widthProfile'):continue
            for k,q in enumerate((other['points'][0],other['points'][-1])):
                dist=math.dist(p,q)
                if dist>.3:continue
                profile=other['widthProfile'][0 if k==0 else -1]
                w=_values(profile)
                if k==e:w=(w[1],w[0],w[3],w[2])
                hits.append((dist,other['id'],w))
        if hits:joins[e]=min(hits)[2]
    span=min(12.,end/(2 if len(joins)==2 else 1))
    def width_at(t):
        for e,target in joins.items():
            d=end-t if e else t
            if d<=span:return _mix(target,legacy,d/span)
        return legacy
    cuts={0.,end}
    for e in joins:
        # Short sections keep older fixed-width road consumers close to the physical taper.
        for i in range(1,math.ceil(span/2)+1):
            t=min(i*2.,span)
            cuts.add(end-t if e else t)
    result=[]
    for j,(lo,hi) in enumerate(zip(sorted(cuts),sorted(cuts)[1:])):
        knots=[lo,*(s for s in stations if lo+1e-6<s<hi-1e-6),hi]
        coords=[];profile=[]
        for t in knots:
            p,i,f=_at(points,stations,t)
            n=normals[i]
            if i and f<1e-6:n=_joint(normals[i-1],n)
            coords.append([round(x,5) for x in p])
            profile.append({**_fields(tuple(round(x,5) for x in width_at(t))),'normal':[round(x,8) for x in n]})
        representative=tuple(round(x,5) for x in width_at((lo+hi)/2))
        result.append({**road,'id':road['id'] if j==0 else f"{road['id']}-w{j}",'sourceRoadId':road['id'],
                       'corridorId':corridor_id,'points':coords,'widthProfile':profile,
                       'width':round(sum(representative[:2]),5),**_fields(representative)})
    return result


def _exit_steps():
    """Walkable lowest treads at exit 2 already supply the ground surface for the approach."""
    import json
    from pathlib import Path
    from shapely import affinity
    from shapely.geometry import box
    folder=Path(__file__).resolve().parents[1]/'public/models/landmarks'
    name='hamasen-mrt-exit-2'
    placement=json.loads((folder/'placements.json').read_text())[name]
    treads=[]
    boundary=[]
    for b in json.loads((folder/f'{name}.collision.json').read_text())['boxes']:
        x,y,z=b['center'];w,h,d=b['size']
        rect=affinity.rotate(box(-w/2,-d/2,w/2,d/2),-b['yaw'],origin=(0,0),use_radians=True)
        rect=affinity.translate(rect,x,z)
        boundary.append(rect)
        if b.get('walkable') and y+h/2<=.65:treads.append(rect)
    def world(boxes):
        footprint=affinity.rotate(unary_union(boxes),-placement['yaw'],origin=(0,0),use_radians=True)
        return affinity.translate(footprint,*placement['centroid'])
    return world(treads),world(boundary)


def _station_approach(road, station):
    """End the exterior walkway at the stair nosing; keep its OSM centreline for navigation."""
    treads,station_edge=station
    line=LineString(road['points'])
    if line.distance(treads)>3:return road
    # The cm-scale offset accounts for the surveyed centreline/output precision at a skew threshold.
    edge=station_edge.buffer(.055,join_style='mitre')
    if not road_surface(road).intersects(edge):return road
    old=road['points'];stations=_stations(old);end=stations[-1]
    crossings=line.intersection(treads.buffer(.055,join_style='mitre'))
    intervals=[(min(s),max(s)) for g in ([crossings] if crossings.geom_type=='LineString' else getattr(crossings,'geoms',()))
               if g.geom_type=='LineString' and not g.is_empty
               for s in [[line.project(Point(g.coords[k])) for k in (0,-1)]]]
    nearby=road_surface(road).intersection(edge)
    geom=nearby.envelope
    if geom.is_empty:return road
    extent=[line.project(Point(p)) for p in geom.exterior.coords]
    start=max(0.,min(extent)-2.);finish=min(end,max(extent)+2.)
    count=max(1,math.ceil((finish-start)/.20))
    knots={*stations,*(start+(finish-start)*i/count for i in range(count+1))}
    for a,b in intervals:knots.update((a,b,max(0.,a-2),min(end,b+2)))
    profile=[];points=[]
    for at in sorted(knots):
        xy,i,f=_at(old,stations,at)
        if points and math.dist(points[-1],xy)<.0001:continue
        n=_normal(old[i],old[i+1])
        if i and f<1e-5:n=_joint(_normal(old[i-1],old[i]),n)
        if road.get('widthProfile'):
            bp=road['widthProfile']
            vals=_mix(_values(bp[i]),_values(bp[i+1]),f)
            if f<1e-5:n=bp[i]['normal']
            if f>.99999:n=bp[i+1]['normal']
        else:vals=_legacy(road)
        k=[vals[0],vals[1]];w=[vals[2],vals[3]]
        # Preserve any clear strip next to the nosing while the centreline is outside.
        # At its entry into a tread, the mapped foot link continues on the landmark itself.
        distance=min((max(a-at,at-b,0.) for a,b in intervals),default=2.)
        for side,sign in enumerate((1,-1)):
            full=(k[side]+w[side])*min(1.,distance/2.)
            if full>0:
                ray=LineString([xy,(xy[0]+n[0]*sign*full,xy[1]+n[1]*sign*full)])
                boundary=ray.intersection(edge)
                if not boundary.is_empty:
                    full=min(full,Point(xy).distance(boundary)/math.hypot(*n))
            k[side]=min(full,k[side]);w[side]=max(0.,full-k[side])
        points.append([round(x,5) for x in xy])
        profile.append({**_fields(tuple(round(x,5) for x in [*k,*w])),'normal':[round(x,8) for x in n]})
    # At the flank of a skew tread a normal can miss its corner at one sample and
    # meet it at the next. Start the narrowing one sample earlier instead of cutting that corner.
    old_values=[_values(p) for p in profile]
    for i,p in enumerate(profile):
        if not start-.21<=line.project(Point(points[i]))<=finish+.21:continue
        nearby=old_values[max(0,i-1):i+2]
        kerbs=[min(v[side] for v in nearby) for side in (0,1)]
        totals=[min(v[side]+v[side+2] for v in nearby) for side in (0,1)]
        p.update(_fields([*kerbs,*(round(t-k,5) for t,k in zip(totals,kerbs))]))
    # This path may continue across multiple treads. Only the profile controls the local paving.
    result={**road,'points':points,'widthProfile':profile,'pavementHandoff':'hamasen-mrt-exit-2'}
    if 'kerbM' not in road:
        # Surface geometry changes at a genuine landmark threshold even on a legacy-width path.
        representative=_values(profile[len(profile)//2])
        result.update(width=round(sum(representative[:2]),5),**_fields(representative))
    return result


def _reference_samples(road):
    """Width and cross-section direction at every original vertex, including mitred bends."""
    if road.get('widthProfile'):
        return road['widthProfile']
    pts=road['points']
    normals=[_normal(a,b) for a,b in zip(pts,pts[1:])]
    endpoint=_joint(normals[-1],normals[0]) if pts[0]==pts[-1] else None
    normals=[endpoint or normals[0],*[_joint(a,b) for a,b in zip(normals,normals[1:])],endpoint or normals[-1]]
    data=_fields(_values(road) if 'kerbM' in road else _legacy(road))
    return [{**data,'normal':n} for n in normals]


def _half_cell(a,b,p,q,side,walk):
    def offset(pt,section):
        dx,dz=section['normal']
        w=section['kerbM'][side]+(section['sidewalkM'][side] if walk else 0.)
        if side=='right':w=-w
        return pt[0]+w*dx,pt[1]+w*dz
    return Polygon([a,b,offset(b,q),offset(a,p)]).buffer(0)


def _replace_profile(record, stations, adjust):
    """Add knots at which a physical half-width changes; keep the OSM centreline and ID."""
    road,tags,_=record
    pts=road['points']
    old=_reference_samples(road)
    pos=_stations(pts)
    knots=set(pos)
    for t in sorted(stations):
        if 0<t<pos[-1] and all(abs(t-s)>.0001 for s in knots):
            knots.add(t)
    points=[]; profile=[]
    for s in sorted(knots):
        (x,z),i,t=_at(pts,pos,s)
        xy=[round(x,5),round(z,5)]
        if points and xy==points[-1]:continue
        raw=_mix(_values(old[i]),_values(old[i+1]),t)
        n=_mix(old[i]['normal'],old[i+1]['normal'],t)
        values=adjust(s,raw,xy,n)
        profile.append({**_fields([round(max(0.,v),6) for v in values]),'normal':[round(v,8) for v in n]})
        points.append(xy)
    result={**road,'points':points,'widthProfile':profile}
    k,w=widths_at(result,LineString(points).interpolate(.5,normalized=True))
    result.update(kerbM=k,sidewalkM=w,width=round(k['left']+k['right'],6))
    return result,tags,LineString(points)


def _approach_limits(records):
    """An oblique terminating street may meet, but not project past, the through street's far kerb."""
    from shapely.strtree import STRtree
    groups=defaultdict(list)
    for i,(r,_,_) in enumerate(records):
        if not r.get('bridge') and not r.get('tunnel') and r['kind'] in {'residential','tertiary','unclassified','service','living_street'}:
            groups[r.get('sourceRoadId',r['id'])].append(i)
    # Search original way ends, not artificial W2 width boundaries.
    lines=[line for _,_,line in records];tree=STRtree(lines)
    result=list(records)
    rules=defaultdict(list)
    for source,indices in groups.items():
        for e,i in ((0,indices[0]),(-1,indices[-1])):
            r=records[i][0];p=r['points'][e];q=r['points'][1 if e==0 else -2]
            dx,dz=p[0]-q[0],p[1]-q[1];length=math.hypot(dx,dz)
            toward=(dx/length,dz/length)
            endpoint=Point(p);near=tree.query(endpoint.buffer(.03))
            hits=[];continuing=False
            for j in near:
                main=records[j][0]
                if main.get('sourceRoadId',main['id']) not in groups or main.get('sourceRoadId',main['id'])==source:continue
                line=lines[j]
                if line.distance(endpoint)>.03:continue
                at=line.project(endpoint);mp=main['points'];_,k,_=_at(mp,_stations(mp),at)
                n=_normal(mp[k],mp[k+1])
                dot=toward[0]*n[0]+toward[1]*n[1]
                # A same-street continuation traverses this junction in its own right.
                if abs(dot)<.45 and (main.get('osmId')==r.get('osmId') or (r.get('name') and r['name']==main.get('name'))):
                    continuing=True
                if abs(dot)<.15:continue
                interior=.03<at<line.length-.03
                tangent=( -n[1],n[0])
                if not interior and at>=line.length-.03:tangent=(-tangent[0],-tangent[1])
                hits.append((j,n,dot,interior,tangent))
            if continuing:continue
            for j,n,dot,interior,tan in hits:
                main=records[j][0]
                if not interior and not any(other!=j and
                     (main.get('osmId')==records[other][0].get('osmId') or
                      (main.get('name') and main.get('name')==records[other][0].get('name'))) and
                     tan[0]*ot[0]+tan[1]*ot[1]<-.85 for other,_,_,_,ot in hits):
                    continue
                kerb,_=widths_at(main,endpoint)
                side='left' if dot>0 else 'right'
                far=n if dot>0 else (-n[0],-n[1])
                # The bound is local to the terminal tangent; all remaining way bends
                # and the opposite end keep their own pavement.
                for idx in (indices if e==0 else reversed(indices)):
                    row=records[idx][0];pts=row['points'];pos=_stations(pts)
                    a=pts[0 if e==0 else -1]
                    start=math.hypot(a[0]-p[0],a[1]-p[1])
                    if start>30:break
                    span=0.
                    ordered=pts if e==0 else list(reversed(pts))
                    for u,v in zip(ordered,ordered[1:]):
                        L=math.dist(u,v)
                        # Use only points along the same approach direction.
                        if ((u[0]-v[0])*toward[0]+(u[1]-v[1])*toward[1])/L<.97:break
                        span+=L
                    if span<=0:break
                    rules[idx].append((0 if e==0 else pos[-1]-span,span if e==0 else pos[-1],p,far,kerb[side],main['id']))
                    if span<pos[-1]-.02:break
                # The far-side curb is taken from the actual intersecting main road(s).
    for i,restrictions in rules.items():
        road=records[i][0]
        pos=_stations(road['points'])
        def dims(s,values,xy,normal):
            values=list(values)
            for lo,hi,p,n,far,_ in restrictions:
                if not lo-1e-6<=s<=hi+1e-6:continue
                gap=far-((xy[0]-p[0])*n[0]+(xy[1]-p[1])*n[1])
                for side,sgn in ((0,1),(1,-1)):
                    projection=sgn*(normal[0]*n[0]+normal[1]*n[1])
                    if projection<=.001:continue
                    limit=max(0.,gap/projection)
                    values[side]=min(values[side],limit)
                    values[side+2]=min(values[side+2],max(0.,limit-values[side]))
            return values
        original=_reference_samples(road)
        if not any(any(abs(a-b)>1e-5 for a,b in zip(_values(p),dims(s,_values(p),xy,p['normal'])))
                   for xy,s,p in zip(road['points'],pos,original)):continue
        # Sample the short junction taper. Collinear, constant-width runs are left alone.
        knots={s for lo,hi,_,_,_,_ in restrictions for s in (lo,hi)}
        for lo,hi,p,n,far,_ in restrictions:
            for s in range(math.ceil(lo),math.ceil(hi)):
                xy,_,_=_at(road['points'],pos,s)
                if math.dist(xy,p)<=25:knots.add(s)
        result[i]=_replace_profile(records[i],knots,dims)
        result[i][0]['junctionKerbs']=sorted({rid for *_,rid in restrictions})
    return result


def limit_street_walls(records, corridors, walls, protected, remaining_area):
    """Keep measured kerbs unless their combined reserve threatens a protected or severely cut building."""
    from shapely.strtree import STRtree
    # Keep the unmodified W2 records available to off-mode and replay callers.
    records=[({**r, 'arcadeSidewalk':True} if corridors.get(r.get('corridorId'),{}).get('arcade',{}).get('present') else r, tags, line)
             for r,tags,line in records]
    records=_approach_limits(records)
    wall_ids=list(walls)
    geoms=[walls[k] for k in wall_ids]
    tree=STRtree(geoms)
    intersections=defaultdict(list)
    cuts=defaultdict(list)
    offsets={}
    totals=defaultdict(float)
    for idx,(road,tags,line) in enumerate(records):
        source=road.get('sourceRoadId',road['id'])
        offsets[idx]=totals[source]
        totals[source]+=_stations(road['points'])[-1]
        if road.get('bridge') or road.get('osmId')==203577800:continue
        points=road['points'];pos=_stations(points);samples=_reference_samples(road)
        walk=not road.get('arcadeSidewalk')
        for i,(a,b) in enumerate(zip(points,points[1:])):
            segment=LineString([a,b]);u=(b[0]-a[0])/segment.length,(b[1]-a[1])/segment.length
            for h,side in enumerate(('left','right')):
                cell=_half_cell(a,b,samples[i],samples[i+1],side,walk)
                if cell.is_empty:continue
                cell=cell.buffer(.025,join_style='mitre')
                for j in tree.query(cell,predicate='intersects'):
                    # Fixed models already supply the landings and through passages
                    # of legacy access ways. Only surveyed kerbs can move there.
                    if 'model-landmark' in protected.get(wall_ids[j], ()) and 'kerbM' not in road:
                        continue
                    clipped=geoms[j].intersection(cell)
                    if clipped.area<=1e-7:continue
                    intersections[idx,side,int(j)].append((i,clipped,segment,u,offsets[idx]+pos[i]))
                    cuts[int(j)].append(clipped)
    exceptions={}
    for j, pieces in cuts.items():
        ident, wall = wall_ids[j], geoms[j]
        kept = remaining_area(ident, wall, unary_union(pieces))
        reasons = list(protected.get(ident, ()))
        if kept < .6*wall.area:
            reasons.append('loss-over-40pct')
        if kept < 14:
            reasons.append('under-14m2')
        if reasons:
            exceptions[j] = (reasons, kept)
    rules=defaultdict(list);report=[]
    for (idx,side,j),items in sorted(intersections.items()):
        if j not in exceptions:continue
        road=records[idx][0]
        source=road.get('sourceRoadId',road['id'])
        h=int(side=='right')
        wall=geoms[j];wall_id=wall_ids[j]
        loss=unary_union([clipped for _,clipped,*_ in items]).area
        reasons,kept=exceptions[j]
        for i,clipped,line,u,start in items:
            a,b=line.coords
            # Include what a miter can reach longitudinally as well as the projected frontage.
            vals=[(x-a[0])*u[0]+(z-a[1])*u[1] for x,z in wall.exterior.coords]
            first=max(0.,min(line.length,min(vals)));last=max(0.,min(line.length,max(vals)))
            p,q=_reference_samples(road)[i:i+2]
            extent=max(abs((v['normal'][0]*u[0]+v['normal'][1]*u[1])*
                           (v['kerbM'][side]+(0 if road.get('arcadeSidewalk') else v['sidewalkM'][side]))) for v in (p,q))
            lo=max(0.,first-extent-.05);hi=min(line.length,last+extent+.05)
            clearance=line.distance(wall)
            limit=max(0.,clearance-.3)
            walk=not road.get('arcadeSidewalk')
            rules[source].append((start+lo,start+hi,h,limit,walk))
            report.append(dict(wayId=road.get('osmId'),sourceRoadId=source,roadId=road['id'],street=road.get('name'),side=side,
                               fromM=round(start+lo,5),toM=round(start+hi,5),buildingIds=[wall_id],
                               facadeDistanceM=round(clearance,5),maxBuildingReserveM=round(limit,5),
                               overlapM2=round(loss,6),buildingAreaM2=round(wall.area,6),overlapRatio=round(loss/wall.area,7),
                               localOverlapM2=round(clipped.area,6),triggerScope='building',
                               reasons=reasons, projectedRetainedM2=round(kept,6)))
    out=[]
    for idx,rec in enumerate(records):
        road=rec[0];source=road.get('sourceRoadId',road['id']);origin=offsets[idx];length=rec[2].length
        active=[c for c in rules[source] if c[0]-2 < origin+length and c[1]+2>origin]
        if not active:
            out.append(rec);continue
        knots={v-origin for a,b,_,_,_ in active for v in (a-2,a,b,b+2)}
        def dims(s,raw,xy,n):
            result=list(raw)
            for lo,hi,h,cap,walk in active:
                d=max(lo-(s+origin),s+origin-hi,0.)
                if d>=2:continue
                k=min(raw[h],cap);w=min(raw[h+2],max(0.,cap-k)) if walk else raw[h+2]
                result[h]=min(result[h],k+(raw[h]-k)*d/2)
                result[h+2]=min(result[h+2],w+(raw[h+2]-w)*d/2)
            return result
        out.append(_replace_profile(rec,knots,dims))
    # A through street may itself have narrowed at this junction.
    out=_approach_limits(out)
    by_id={road['id']:i for i,(road,_,_) in enumerate(records)}
    for row in report:
        idx=by_id[row['roadId']]
        lo,hi=(row[k]-offsets[idx] for k in ('fromM','toM'))
        for prefix,road in (('before',records[idx][0]),('after',out[idx][0])):
            # Overlapping caps and junction limits may lower the achieved width further.
            pos=_stations(road['points'])
            samples=_reference_samples(road)
            vertices=[_values(v) for s,v in zip(pos,samples) if lo<s<hi]
            for s in (lo,hi):
                _,i,t=_at(road['points'],pos,min(pos[-1],max(0.,s)))
                vertices.append(_mix(_values(samples[i]),_values(samples[i+1]),t))
            side=int(row['side']=='right')
            row[prefix+'KerbM']=round(max(v[side] for v in vertices),5)
            row[prefix+'SidewalkM']=round(max(v[side+2] for v in vertices),5)
    return out,report
