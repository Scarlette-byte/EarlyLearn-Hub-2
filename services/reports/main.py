from datetime import date
import io
import os
from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse

from generator import (
    convert_docx_to_pdf_if_available,
    generate_cdc_monitoring_docx,
    generate_community_mapping_docx,
    generate_nutritional_status_docx,
)
from security import (
    check_rate_limit,
    fetch_supabase_rows,
    log_report_export,
    verify_supabase_jwt,
)

app = FastAPI(title="EarlyLearn Hub Report Service", version="1.0.0")

raw_origins = os.getenv("APP_ORIGIN", "http://localhost:5173")
allowed_origins = [o.strip().rstrip("/") for o in raw_origins.split(",") if o.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)


def _format_response(docx_bytes: bytes, base_name: str, fmt: str):
    if fmt == "pdf":
        pdf_bytes = convert_docx_to_pdf_if_available(docx_bytes)
        if not pdf_bytes:
            raise HTTPException(
                status_code=501,
                detail="PDF conversion requires LibreOffice in the container; request .docx instead.",
            )
        return StreamingResponse(
            io.BytesIO(pdf_bytes),
            media_type="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="{base_name}.pdf"'},
        )
    return StreamingResponse(
        io.BytesIO(docx_bytes),
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        headers={"Content-Disposition": f'attachment; filename="{base_name}.docx"'},
    )


@app.get("/health")
def health():
    return {"status": "ok"}


def _filter_valid_learners(learners: list[dict], teachers: list[dict] | None = None) -> list[dict]:
    teacher_ids = {str(t.get("id")) for t in (teachers or []) if t.get("id")}
    seen: set[str] = set()
    result: list[dict] = []
    for s in learners:
        sid = str(s.get("id") or "").strip()
        if not sid or sid in seen or sid in teacher_ids:
            continue
        if str(s.get("approval_status") or "").lower() == "rejected":
            continue
        seen.add(sid)
        result.append(s)
    return result


@app.get("/reports/cdc-monitoring")
async def export_cdc_monitoring(
    request: Request,
    barangay: str = Query(default=""),
    cdc_id: str = Query(default=""),
    school_year: str = Query(default=""),
    fmt: str = Query(default="docx", alias="format"),
    auth: dict = Depends(verify_supabase_jwt),
):
    check_rate_limit(request)
    cdcs = await fetch_supabase_rows("child_development_centers", auth["token"])
    raw_learners = await fetch_supabase_rows("students", auth["token"])
    teachers = await fetch_supabase_rows("teachers", auth["token"], {"select": "id"})
    learners = _filter_valid_learners(raw_learners, teachers)

    selected_cdc = next(
        (c for c in cdcs if (cdc_id and str(c.get("id")) == cdc_id) or (barangay and str(c.get("barangay", "")).lower() == barangay.lower())),
        cdcs[0] if cdcs else {},
    )
    filtered_learners = [
        s for s in learners
        if (not cdc_id or str(s.get("cdc_id") or "") == cdc_id)
        and (not barangay or str(s.get("barangay") or "").lower() == barangay.lower())
    ]
    enrolled_count = len(filtered_learners)
    docx_bytes = generate_cdc_monitoring_docx(
        {
            "cdc_name": selected_cdc.get("name", ""),
            "barangay": barangay or selected_cdc.get("barangay", ""),
            "teacher_name": selected_cdc.get("teacher_name", ""),
            "monitoring_date": date.today().isoformat(),
            "observations": f"Enrolled learners in scope ({school_year or 'All Years'}): {enrolled_count}",
        }
    )
    await log_report_export(auth["token"], "cdc_monitoring", {"barangay": barangay, "cdc_id": cdc_id, "school_year": school_year})
    slug = (barangay or "all").replace(" ", "_")
    return _format_response(docx_bytes, f"cdc-monitoring_{slug}_{date.today().isoformat()}", fmt)


@app.post("/reports/cdc-monitoring")
async def export_cdc_monitoring_post(
    request: Request,
    auth: dict = Depends(verify_supabase_jwt),
):
    check_rate_limit(request)
    body = await request.json()
    fmt = str(body.get("format") or "docx").lower()
    docx_bytes = generate_cdc_monitoring_docx(
        {
            "cdc_name": body.get("cdc_name", ""),
            "barangay": body.get("barangay", ""),
            "teacher_name": body.get("teacher_name", ""),
            "monitoring_date": body.get("monitoring_date", date.today().isoformat()),
            "observations": body.get("observations", ""),
            "areas_for_improvement": body.get("areas_for_improvement", ""),
            "recommendations": body.get("recommendations", ""),
        }
    )
    await log_report_export(auth["token"], "cdc_monitoring", {"cdc_name": body.get("cdc_name", ""), "barangay": body.get("barangay", "")})
    slug = (str(body.get("cdc_name") or "cdc").replace(" ", "_"))[:40]
    return _format_response(docx_bytes, f"cdc-monitoring_{slug}_{date.today().isoformat()}", fmt)


@app.get("/reports/nutritional-status")
async def export_nutritional_status(
    request: Request,
    barangay: str = Query(default=""),
    cdc_id: str = Query(default=""),
    fmt: str = Query(default="docx", alias="format"),
    auth: dict = Depends(verify_supabase_jwt),
):
    check_rate_limit(request)
    raw_learners = await fetch_supabase_rows("students", auth["token"])
    teachers = await fetch_supabase_rows("teachers", auth["token"], {"select": "id"})
    learners = _filter_valid_learners(raw_learners, teachers)
    filtered = [
        s for s in learners
        if (not cdc_id or str(s.get("cdc_id") or "") == cdc_id)
        and (not barangay or str(s.get("barangay") or "").lower() == barangay.lower())
    ]
    rows = [
        {
            "full_name": f"{s.get('last_name', '')}, {s.get('first_name', '')}".strip(", "),
            "sex": s.get("sex", ""),
            "birthdate": s.get("birthdate", ""),
            "weight_kg": s.get("weight_kg", ""),
            "height_cm": s.get("height_cm", ""),
            "measurement_date": s.get("measurement_date", ""),
            "weight_for_age": s.get("nutritional_status", ""),
        }
        for s in filtered[:300]
    ]
    docx_bytes = generate_nutritional_status_docx(rows)
    await log_report_export(auth["token"], "nutritional_status", {"barangay": barangay, "cdc_id": cdc_id})
    slug = (barangay or "all").replace(" ", "_")
    return _format_response(docx_bytes, f"nutritional-status_{slug}_{date.today().isoformat()}", fmt)


@app.get("/reports/community-mapping")
async def export_community_mapping(
    request: Request,
    learner_id: str = Query(default=""),
    barangay: str = Query(default=""),
    fmt: str = Query(default="docx", alias="format"),
    auth: dict = Depends(verify_supabase_jwt),
):
    check_rate_limit(request)
    raw_learners = await fetch_supabase_rows("students", auth["token"])
    teachers = await fetch_supabase_rows("teachers", auth["token"], {"select": "id"})
    learners = _filter_valid_learners(raw_learners, teachers)
    target = next((s for s in learners if learner_id and str(s.get("id")) == learner_id), learners[0] if learners else {})
    docx_bytes = generate_community_mapping_docx(
        {
            "child_name": f"{target.get('first_name', '')} {target.get('last_name', '')}".strip(),
            "birthdate": target.get("birthdate", ""),
            "sex": target.get("sex", ""),
            "address": barangay or target.get("address", ""),
            "parent_name": target.get("parent_name", ""),
            "contact_number": target.get("contact_number", ""),
        }
    )
    await log_report_export(auth["token"], "community_mapping", {"learner_id": learner_id, "barangay": barangay})
    slug = (barangay or "cdc").replace(" ", "_")
    return _format_response(docx_bytes, f"community-mapping_{slug}_{date.today().isoformat()}", fmt)
