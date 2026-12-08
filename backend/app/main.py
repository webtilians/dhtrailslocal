"""DH Trails Local — local FastAPI server + PostgreSQL.

Run from backend/: python run.py
API docs: http://127.0.0.1:8000/docs
"""
import uuid
import secrets
from datetime import datetime
from pathlib import Path

from defusedxml.ElementTree import fromstring as safe_xml
from fastapi import BackgroundTasks, Depends, FastAPI, File, Form, HTTPException, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, RedirectResponse
from sqlalchemy import delete, func, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from . import config, coverage
from .competition import retime_entries, router as competition_router
from .training import router as training_router, scan_routes_for_circuit
from .friends import router as friends_router
from .accounts import router as accounts_router
from .mail import mail_ready
from .records import router as records_router
from .feed import router as feed_router
from .groups import router as groups_router
from .config import CORS_ORIGINS, GPS_STORAGE_DIR, MAX_UPLOAD_BYTES, REPO_ROOT, require_secret, LOCAL_SINGLE_USER, LOCAL_PILOT_ID
from .database import get_db
from .models import Activity, Attempt, AttemptSplit, Circuit, Pilot, Sector, WeakZone, utcnow
from .circuit_rules import repeated
from .ratelimit import RateLimit, client_key
from .schemas import AttemptIn, CircuitIn, CoverageIn, Credentials, RegisterIn
from .security import current_pilot, is_organizer, issue_token, password_hash, pilot_payload, require_organizer, verify_password

app=FastAPI(title="DH Trails Local API",version="0.6.0",description="GPS training and monthly competition API; times are GPS estimates")
app.add_middleware(CORSMiddleware,allow_origins=CORS_ORIGINS,allow_methods=["GET","POST","PUT","DELETE"],allow_headers=["Authorization","Content-Type"])
app.include_router(competition_router)
app.include_router(training_router)
app.include_router(friends_router)
app.include_router(accounts_router)
app.include_router(records_router)
app.include_router(feed_router)
app.include_router(groups_router)

# Per client address: slows password guessing and mass sign-up on a public server.
login_limit=RateLimit(10,300)
circuit_limit=RateLimit(30,3600)
RIDER_CIRCUITS=20  # circuits a rider (not an organizer) may have
register_limit=RateLimit(5,3600)
@app.on_event("startup")
def validate_settings():
    require_secret()

@app.get("/api/health")
def health(db:Session=Depends(get_db)):
    db.execute(text("SELECT 1"))
    return {"ok":True,"service":"dhtrailslocal-fastapi","database":"postgresql","local_mode":LOCAL_SINGLE_USER,
            "invite_required":bool(config.INVITE_CODE),"password_reset":mail_ready()}

@app.post("/api/auth/local")
def local_session(request:Request, db:Session=Depends(get_db)):
    # A remote page must never obtain a token for the desktop database.
    if not LOCAL_SINGLE_USER:
        raise HTTPException(404, "Modo local no habilitado")
    host=request.url.hostname
    origin=request.headers.get("origin")
    if (not request.client or request.client.host not in {"127.0.0.1", "::1"}
        or host not in {"127.0.0.1", "localhost", "::1"}
        or request.headers.get("x-dh-local") != "1"
        or (origin and origin != str(request.base_url).rstrip("/"))
        or request.headers.get("sec-fetch-site") not in {None, "same-origin", "none"}):
        raise HTTPException(403, "Acceso exclusivo desde esta aplicación local")
    pilot=db.get(Pilot,LOCAL_PILOT_ID)
    if not pilot:
        pilot=Pilot(id=LOCAL_PILOT_ID,email="desktop@dhtrails.invalid",
                    password_hash=password_hash(secrets.token_urlsafe(48)))
        db.add(pilot)
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            pilot=db.get(Pilot,LOCAL_PILOT_ID)
            if not pilot:
                raise
    return {"access_token":issue_token(pilot),
            "user":{**pilot_payload(pilot),"local":True,"name":"Mis datos en este PC"}}

@app.post("/api/auth/register",status_code=201)
def register(credentials:RegisterIn,request:Request,db:Session=Depends(get_db)):
    register_limit.hit(client_key(request))
    if config.INVITE_CODE and not secrets.compare_digest((credentials.invite_code or "").strip().encode(),config.INVITE_CODE.encode()):
        raise HTTPException(403,"Código de invitación incorrecto. Pídeselo a la organización.")
    email=str(credentials.email).strip().lower()
    if db.scalar(select(Pilot.id).where(Pilot.email==email)):
        raise HTTPException(409,"El correo ya está registrado")
    name=credentials.display_name
    if name and db.scalar(select(Pilot.id).where(func.lower(Pilot.display_name)==name.lower())):
        raise HTTPException(409,"Ese nombre de piloto ya está en uso")
    p=Pilot(email=email,password_hash=password_hash(credentials.password),display_name=name)
    db.add(p)
    try: db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409,"El correo ya está registrado")
    db.refresh(p)
    return {"access_token":issue_token(p),"user":pilot_payload(p)}

@app.post("/api/auth/login")
def login(credentials:Credentials,request:Request,db:Session=Depends(get_db)):
    login_limit.hit(client_key(request))
    p=db.scalar(select(Pilot).where(Pilot.email==str(credentials.email).strip().lower()))
    if not p or not verify_password(credentials.password,p.password_hash):
        raise HTTPException(401,"Credenciales incorrectas")
    return {"access_token":issue_token(p),"user":pilot_payload(p)}

@app.get("/api/auth/me")
def whoami(p:Pilot=Depends(current_pilot)):
    return pilot_payload(p)

@app.post("/api/auth/refresh")
def refresh_session(p:Pilot=Depends(current_pilot)):
    """A new session for a rider who still has a valid one (the app asks once a day)."""
    return {"access_token":issue_token(p),"user":pilot_payload(p)}

def stored_runs(db:Session)->coverage.Runs:
    """Every stored run's fixes and every circuit's line, to tell how well the GPS times a start or a finish."""
    rows=db.execute(select(Attempt.id,Attempt.activity_id,Attempt.circuit_id,Attempt.started_at,Attempt.profile)
                    .where(Attempt.profile.is_not(None),Attempt.started_at.is_not(None))).all()
    lines=dict(db.execute(select(Circuit.id,Circuit.reference_points)).all())
    return coverage.Runs([(activity or run,circuit,started.timestamp()*1000,profile)
                          for run,activity,circuit,started,profile in rows],lines)

def circuit_payload(c:Circuit,p:Pilot|None=None,owner:str|None=None,entries:int=0,runs:coverage.Runs|None=None):
    return {
        "id":str(c.id),"cloud_id":str(c.id),"version":2,"name":c.name,
        "points":c.reference_points,"gateRadius":c.gate_radius_m,
        "createdAt":c.created_at.isoformat(),
        "published":c.published_at is not None,
        # Riders draw circuits too: they count for training at once, for tournaments once approved.
        "approved":c.approved_at is not None,"owner":owner,
        "mine":p is not None and c.owner_id==p.id,
        # Its rider changes it until a tournament uses it; an organizer, always (the times follow).
        "can_edit":p is not None and (is_organizer(p) or (c.owner_id==p.id and c.published_at is None)),
        "can_delete":p is not None and (c.owner_id==p.id or is_organizer(p)) and c.published_at is None,
        "entries":entries,  # time trial entries timed on it
        "sectors":[{"index":s.gate_index,"name":s.name} for s in c.sectors],
        "weakZones":[{"from":z.start_index,"to":z.end_index,"name":z.name} for z in c.weak_zones],
        # How well the GPS times its start and finish, from the runs stored (app/coverage.py)
        **({"coverage":coverage.circuit_coverage(runs,c.reference_points,c.id)} if runs else {})
    }

def circuit_for_user(db:Session,circuit_id:uuid.UUID,user_id:uuid.UUID)->Circuit:
    c=db.scalar(select(Circuit).options(selectinload(Circuit.sectors),selectinload(Circuit.weak_zones))
       .where(Circuit.id==circuit_id,Circuit.owner_id==user_id))
    if not c:raise HTTPException(404,"Circuito no encontrado")
    return c

def circuit_to_change(db:Session,circuit_id:uuid.UUID,p:Pilot)->Circuit:
    """A circuit its rider, or an organizer, may change or delete."""
    c=db.scalar(select(Circuit).options(selectinload(Circuit.sectors),selectinload(Circuit.weak_zones))
       .where(Circuit.id==circuit_id))
    if not c or (c.owner_id!=p.id and not is_organizer(p)):raise HTTPException(404,"Circuito no encontrado")
    return c

def refuse_if_repeated(db:Session,p:Pilot,payload:CircuitIn,exclude:uuid.UUID|None=None):
    """A rider may not add a circuit that already exists (organizers get the editor's warning)."""
    if is_organizer(p):return
    others=db.scalars(select(Circuit).where(Circuit.id!=exclude) if exclude else select(Circuit)).all()
    same=repeated(payload.points,others)
    if same:raise HTTPException(409,f"Ese circuito ya existe: «{same.name}». Búscalo en la lista de circuitos")

def assign_circuit(c:Circuit,payload:CircuitIn):
    c.name=payload.name.strip()
    c.reference_points=payload.points
    c.gate_radius_m=payload.gateRadius
    c.sectors=[Sector(sort_order=i,gate_index=s.index,name=s.name.strip()) for i,s in enumerate(payload.sectors)]
    c.weak_zones=[WeakZone(start_index=z.from_index,end_index=z.to,name=z.name.strip()) for z in payload.weakZones]

def refuse_if_published(c:Circuit,p:Pilot|None=None):
    # Ranked splits refer to these exact gates: only an organizer changes them, and every entry is timed again.
    if c.published_at is not None and not (p is not None and is_organizer(p)):
        raise HTTPException(409,"Este circuito se usa en un torneo: no se puede borrar, y solo la organización puede cambiarlo")

@app.get("/api/circuits")
def list_circuits(db:Session=Depends(get_db),p:Pilot=Depends(current_pilot)):
    """Every circuit, who drew it, and whether it is approved: riders see which exist before drawing one."""
    rows=db.execute(select(Circuit,Pilot.display_name).join(Pilot,Pilot.id==Circuit.owner_id)
        .options(selectinload(Circuit.sectors),selectinload(Circuit.weak_zones))
        .order_by(Circuit.updated_at.desc()).limit(500)).all()
    entries=dict(db.execute(select(Attempt.circuit_id,func.count()).where(Attempt.tournament_id.is_not(None))
        .group_by(Attempt.circuit_id)).all())
    runs=stored_runs(db)
    return [circuit_payload(c,p,owner,entries.get(c.id,0),runs) for c,owner in rows]

@app.post("/api/circuits/coverage")
def circuit_coverage(payload:CoverageIn,db:Session=Depends(get_db),p:Pilot=Depends(current_pilot)):
    """While drawing a circuit: how well the GPS would time its start and finish where they are."""
    return coverage.circuit_coverage(stored_runs(db),payload.points,payload.circuit_id)

@app.post("/api/circuits",status_code=201)
def create_circuit(payload:CircuitIn,background:BackgroundTasks,db:Session=Depends(get_db),p:Pilot=Depends(current_pilot)):
    # Any rider may draw the circuits of their area: they count for training at once, and an organizer
    # approves them before a tournament can use them.
    circuit_limit.hit(str(p.id))
    organizer=is_organizer(p)
    if not organizer and db.scalar(select(func.count()).select_from(Circuit).where(Circuit.owner_id==p.id))>=RIDER_CIRCUITS:
        raise HTTPException(409,f"Ya tienes {RIDER_CIRCUITS} circuitos: borra alguno antes de crear otro")
    refuse_if_repeated(db,p,payload)
    c=Circuit(owner_id=p.id,name=payload.name.strip(),reference_points=[],approved_at=utcnow() if organizer else None)
    assign_circuit(c,payload)
    db.add(c)
    db.commit()
    db.refresh(c)
    # Routes uploaded before this circuit existed may contain runs on it, anyone's.
    background.add_task(scan_routes_for_circuit,c.id)
    return circuit_payload(c,p,p.display_name)

@app.post("/api/circuits/{circuit_id}/approve")
def approve_circuit(circuit_id:uuid.UUID,db:Session=Depends(get_db),p:Pilot=Depends(current_pilot)):
    require_organizer(p)
    c=circuit_to_change(db,circuit_id,p)
    if c.approved_at is None:c.approved_at=utcnow()
    db.commit()
    return circuit_payload(c,p)

@app.get("/api/circuits/{circuit_id}")
def get_circuit(circuit_id:uuid.UUID,db:Session=Depends(get_db),p:Pilot=Depends(current_pilot)):
    return circuit_payload(circuit_for_user(db,circuit_id,p.id))

@app.put("/api/circuits/{circuit_id}")
def update_circuit(circuit_id:uuid.UUID,payload:CircuitIn,background:BackgroundTasks,db:Session=Depends(get_db),p:Pilot=Depends(current_pilot)):
    c=circuit_to_change(db,circuit_id,p)
    refuse_if_published(c,p)
    refuse_if_repeated(db,p,payload,exclude=c.id)
    published=c.published_at is not None
    # A rider's change is reviewed again.
    if not is_organizer(p):c.approved_at=None
    # Delete old sector gates first: PostgreSQL enforces (circuit_id,sort_order)
    # uniqueness immediately. Keep deletions + replacements in ONE transaction.
    c.sectors.clear()
    c.weak_zones.clear()
    db.flush()
    assign_circuit(c,payload)
    db.commit()
    # Tournament entries timed again on the new line, then the training runs found again, then the
    # entries checked and judged (none is compared with a run still timed on the old line).
    if published:background.add_task(retime_entries,c.id,False)
    background.add_task(scan_routes_for_circuit,c.id)
    if published:background.add_task(retime_entries,c.id)
    return circuit_payload(circuit_to_change(db,circuit_id,p),p)

@app.delete("/api/circuits/{circuit_id}",status_code=204)
def delete_circuit(circuit_id:uuid.UUID,db:Session=Depends(get_db),p:Pilot=Depends(current_pilot)):
    c=circuit_to_change(db,circuit_id,p)
    refuse_if_published(c)
    db.delete(c)
    db.commit()
    return Response(status_code=204)

@app.post("/api/attempts",status_code=201)
def create_attempt(payload:AttemptIn,db:Session=Depends(get_db),p:Pilot=Depends(current_pilot)):
    c=circuit_for_user(db,payload.circuit_id,p.id)
    if payload.activity_id and not db.scalar(select(Activity.id).where(Activity.id==payload.activity_id,Activity.owner_id==p.id)):
        raise HTTPException(404,"Actividad GPS no encontrada")
    if len(payload.sector_splits_ms)!=len(c.sectors)+1:
        raise HTTPException(422,"El número de parciales no coincide con los sectores del circuito")
    a=Attempt(pilot_id=p.id,circuit_id=c.id,activity_id=payload.activity_id,
        source_filename=payload.source_filename,started_at=payload.started_at,elapsed_ms=payload.elapsed_ms,
        confidence=payload.confidence,gps_status=payload.gps_status,notes=payload.notes)
    a.splits=[AttemptSplit(sort_order=i,elapsed_ms=ms) for i,ms in enumerate(payload.sector_splits_ms)]
    db.add(a);db.commit();db.refresh(a)
    return {"id":str(a.id),"gps_status":a.gps_status}

@app.get("/api/attempts")
def list_attempts(circuit_id:uuid.UUID|None=None,db:Session=Depends(get_db),p:Pilot=Depends(current_pilot)):
    q=select(Attempt).options(selectinload(Attempt.splits)).where(Attempt.pilot_id==p.id)
    if circuit_id:q=q.where(Attempt.circuit_id==circuit_id)
    attempts=db.scalars(q.order_by(Attempt.created_at.desc()).limit(200)).all()
    return [{"id":str(a.id),"circuit_id":str(a.circuit_id),"elapsed_ms":a.elapsed_ms,
      "sector_splits_ms":[s.elapsed_ms for s in a.splits],"gps_status":a.gps_status,
      "source_filename":a.source_filename,"created_at":a.created_at.isoformat()}
      for a in attempts]

def activity_payload(a:Activity):
    return {"id":str(a.id),"filename":a.filename,"format":a.format,
            "gps_points":a.gps_points,"distance_m":a.distance_m,"created_at":a.created_at.isoformat()}

@app.post("/api/activities",status_code=201)
async def upload_activity(file:UploadFile=File(...),gps_points:int|None=Form(None),distance_m:float|None=Form(None),
    db:Session=Depends(get_db),p:Pilot=Depends(current_pilot)):
    filename=Path(file.filename or "activity.gpx").name[:200]
    ext=filename.rsplit(".",1)[-1].lower()
    if ext not in ("gpx","tcx"):raise HTTPException(422,"Solo se admiten GPX o TCX")
    data=await file.read(MAX_UPLOAD_BYTES+1)
    if not data or len(data)>MAX_UPLOAD_BYTES:raise HTTPException(413,"Archivo vacío o superior a 20 MB")
    try:
        root=safe_xml(data)
        root_name=root.tag.rsplit("}",1)[-1].lower()
        if root_name not in ("gpx","trainingcenterdatabase"):
            raise ValueError("El formato XML no coincide con GPX/TCX")
        if ext=="gpx" and root_name!="gpx" or ext=="tcx" and root_name!="trainingcenterdatabase":
            raise ValueError("Extensión y tipo de XML no coinciden")
    except Exception as exc:
        raise HTTPException(422,"Archivo GPS XML no válido") from exc
    if gps_points is not None and not 2<=gps_points<=80000:raise HTTPException(422,"Número de puntos fuera de rango")
    if distance_m is not None and not 0<=distance_m<=10000000:raise HTTPException(422,"Distancia fuera de rango")
    activity_id=uuid.uuid4()
    safe_name=f"{activity_id}.{ext}"
    path=GPS_STORAGE_DIR/str(p.id)/safe_name
    path.parent.mkdir(parents=True,exist_ok=True)
    path.write_bytes(data)
    a=Activity(id=activity_id,owner_id=p.id,filename=filename,storage_name=safe_name,
        format=ext,file_bytes=len(data),gps_points=gps_points,distance_m=distance_m)
    try:
        db.add(a);db.commit();db.refresh(a)
    except Exception:
        db.rollback();path.unlink(missing_ok=True)
        raise
    return activity_payload(a)

@app.get("/api/activities")
def list_activities(db:Session=Depends(get_db),p:Pilot=Depends(current_pilot)):
    return [activity_payload(a) for a in db.scalars(select(Activity)
        .where(Activity.owner_id==p.id).order_by(Activity.created_at.desc()).limit(100)).all()]

def activity_for_user(db:Session,id:uuid.UUID,p:Pilot):
    a=db.scalar(select(Activity).where(Activity.id==id,Activity.owner_id==p.id))
    if not a:raise HTTPException(404,"Actividad no encontrada")
    return a

@app.get("/api/activities/{activity_id}/file")
def download_activity(activity_id:uuid.UUID,db:Session=Depends(get_db),p:Pilot=Depends(current_pilot)):
    a=activity_for_user(db,activity_id,p)
    path=GPS_STORAGE_DIR/str(a.owner_id)/a.storage_name
    if not path.is_file():raise HTTPException(404,"El archivo no está en el servidor")
    return FileResponse(path,filename=a.filename,media_type="application/xml")

@app.delete("/api/activities/{activity_id}",status_code=204)
def delete_activity(activity_id:uuid.UUID,db:Session=Depends(get_db),p:Pilot=Depends(current_pilot)):
    a=activity_for_user(db,activity_id,p)
    if db.scalar(select(Attempt.id).where(Attempt.activity_id==a.id,Attempt.tournament_id.is_not(None)).limit(1)):
        raise HTTPException(409,"Este GPS es una bajada presentada a un torneo y no se puede borrar")
    path=GPS_STORAGE_DIR/str(a.owner_id)/a.storage_name
    # Training runs found in this route go with it.
    db.execute(delete(Attempt).where(Attempt.activity_id==a.id,Attempt.timed_by=="server"))
    db.delete(a);db.commit()
    path.unlink(missing_ok=True)
    return Response(status_code=204)

# Serve ONLY the public frontend files. Never mount the repository root:
# that would expose backend/.env, database passwords, uploads and Git metadata.
_PUBLIC_FILES={"index.html","tablon.html","tablon.mjs","entrenamiento.html","circuitos.html","torneos.html","app.css","app-shell.mjs",
               "timetrial.mjs","entrenamiento.mjs","circuitos.mjs","torneos.mjs","telemetry.mjs","charts.mjs",
               "gps-engine.mjs","api-client.mjs","sector-comparison.mjs","competition-core.mjs","podium-image.mjs","gopro.mjs","motion.mjs","voice.mjs","circuit-checks.mjs","insights.mjs","gate-sounds.mjs",
               "records.html","records.mjs","contrasena.html","contrasena.mjs","youtube.mjs","bumps.mjs","i18n.mjs","en.mjs","grabar.html","grabar.mjs","recorder.mjs","app.html","app.mjs","fit.mjs","cuenta.html","cuenta.mjs","privacidad.html","privacidad.mjs",
               "social.html","social.mjs","grupos.html","group-share.mjs",  # grupos.html only redirects old links
               "ayuda.html","ayuda.mjs","first-steps.mjs",
               "editor.html","competicion.html",  # these two only redirect old links
               "manifest.json","sw.js","icon-192.png","icon-512.png","icon-maskable-512.png","apple-touch-icon.png"}
# Pages and modules change together on every update: browsers must check before reusing a copy.
_REVALIDATE={"Cache-Control":"no-cache"}
# Where the installed app receives a shared GPX (manifest.json). Its service worker takes the file
# first; when it was not running, the file cannot be kept (a plain form carries no session), so back to
# the training page, which says that nothing arrived.
@app.post("/compartir",include_in_schema=False)
def shared_without_worker():
    return RedirectResponse("./entrenamiento.html?compartido",status_code=303)

# The app for Android, to install without the Play Store (app.html says how). Only APK files of that
# folder; a new build replaces the file and is downloaded again.
@app.get("/descargas/{name}",include_in_schema=False)
def download(name:str):
    path=(config.DOWNLOADS_DIR/name).resolve()
    if path.parent!=config.DOWNLOADS_DIR or path.suffix.lower()!=".apk" or not path.is_file():
        raise HTTPException(404,"Recurso no encontrado")
    return FileResponse(path,media_type="application/vnd.android.package-archive",filename=name,headers=_REVALIDATE)

@app.get("/",include_in_schema=False)
def home():
    return FileResponse(REPO_ROOT/"tablon.html",headers=_REVALIDATE)

@app.get("/{asset_name}",include_in_schema=False)
def frontend_asset(asset_name:str):
    if asset_name not in _PUBLIC_FILES:
        raise HTTPException(404,"Recurso no encontrado")
    return FileResponse(REPO_ROOT/asset_name,headers=_REVALIDATE)
