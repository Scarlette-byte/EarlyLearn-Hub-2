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
    generate_overview_counts_docx,
)
from security import (
    check_rate_limit,
    fetch_report_noted_by,
    fetch_supabase_rows,
    fetch_supabase_rpc,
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


def _student_barangay_name(s: dict, cdc_map: dict[str, dict]) -> str:
    brgy = s.get("barangays")
    if isinstance(brgy, dict) and brgy.get("name"):
        return str(brgy["name"])
    cdc_id = str(s.get("cdc_id") or "")
    if cdc_id and cdc_id in cdc_map:
        return cdc_map[cdc_id].get("barangay_name", "")
    return str(s.get("barangay") or "")


def _compute_age_parts(birthdate_str: str | None, ref_str: str | None = None) -> tuple[str, str, str]:
    if not birthdate_str:
        return "", "", ""
    try:
        dob = date.fromisoformat(str(birthdate_str)[:10])
        ref = date.fromisoformat(str(ref_str)[:10]) if ref_str else date.today()
        months = (ref.year - dob.year) * 12 + (ref.month - dob.month) - (1 if ref.day < dob.day else 0)
        if months < 0:
            return "", "", ""
        years = months // 12
        rem_months = months % 12
        age_label = f"{years} yr{'s' if years != 1 else ''} {rem_months} mo{'s' if rem_months != 1 else ''}"
        return str(months), str(years), age_label
    except Exception:
        return "", "", ""


async def _handle_overview_export(
    auth: dict,
    report_key: str,
    report_title: str,
    fmt: str,
    school_year: str = "",
    barangay: str = "",
    cdc_id: str = "",
    class_id: str = "",
):
    payload = {
        "p_school_year": school_year or None,
        "p_barangay": barangay or None,
        "p_cdc_id": cdc_id or None,
        "p_class_id": class_id or None,
    }
    overview = await fetch_supabase_rpc("get_report_overview_counts", auth["token"], payload) or {}
    noted_by = await fetch_report_noted_by(auth["token"])
    docx_bytes = generate_overview_counts_docx(
        overview,
        {
            "report_title": report_title,
            "noted_by": noted_by,
            "generated_date": date.today().isoformat(),
        },
    )
    await log_report_export(
        auth["token"],
        report_key,
        {"mode": "overview", "barangay": barangay, "cdc_id": cdc_id, "school_year": school_year},
    )
    slug = (barangay or "all").replace(" ", "_")
    return _format_response(docx_bytes, f"{report_key}_overview_{slug}_{date.today().isoformat()}", fmt)


@app.get("/reports/overview")
async def export_overview_summary(
    request: Request,
    report_key: str = Query(default="overview_summary"),
    report_title: str = Query(default="MSWDO Enrollment Overview (Counts Only)"),
    barangay: str = Query(default=""),
    cdc_id: str = Query(default=""),
    class_id: str = Query(default=""),
    school_year: str = Query(default=""),
    fmt: str = Query(default="docx", alias="format"),
    auth: dict = Depends(verify_supabase_jwt),
):
    check_rate_limit(request)
    return await _handle_overview_export(
        auth,
        report_key=report_key,
        report_title=report_title,
        fmt=fmt,
        school_year=school_year,
        barangay=barangay,
        cdc_id=cdc_id,
        class_id=class_id,
    )


@app.get("/reports/cdc-monitoring")
async def export_cdc_monitoring(
    request: Request,
    barangay: str = Query(default=""),
    cdc_id: str = Query(default=""),
    school_year: str = Query(default=""),
    mode: str = Query(default="detailed"),
    fmt: str = Query(default="docx", alias="format"),
    auth: dict = Depends(verify_supabase_jwt),
):
    check_rate_limit(request)
    if str(mode).lower().strip() == "overview":
        return await _handle_overview_export(
            auth,
            report_key="cdc_monitoring",
            report_title="CDC Monitoring Overview (Counts Only)",
            fmt=fmt,
            school_year=school_year,
            barangay=barangay,
            cdc_id=cdc_id,
        )
    cdcs = await fetch_supabase_rows(
        "child_development_centers",
        auth["token"],
        {"select": "id,name,barangay_id,deleted_at,barangays(name)", "deleted_at": "is.null"},
    )
    raw_learners = await fetch_supabase_rows(
        "students",
        auth["token"],
        {"select": "id,approval_status,cdc_id,barangay_id,barangays(name)"},
    )
    teachers = await fetch_supabase_rows(
        "teachers",
        auth["token"],
        {"select": "id,cdc_id,status,is_active,profiles:profiles!teachers_id_fkey(full_name)"},
    )
    learners = _filter_valid_learners(raw_learners, teachers)

    cdc_map: dict[str, dict] = {}
    for c in cdcs:
        cid = str(c.get("id") or "")
        bname = (c.get("barangays") or {}).get("name") if isinstance(c.get("barangays"), dict) else ""
        cdc_map[cid] = {**c, "barangay_name": bname or str(c.get("barangay") or "")}

    selected_cdc = next(
        (
            cdc_map[str(c.get("id"))]
            for c in cdcs
            if (cdc_id and str(c.get("id")) == cdc_id)
            or (barangay and cdc_map.get(str(c.get("id")), {}).get("barangay_name", "").lower() == barangay.lower())
        ),
        cdc_map.get(str(cdcs[0].get("id")), {}) if cdcs else {},
    )
    selected_cdc_id = str(selected_cdc.get("id") or cdc_id or "")
    cdc_teacher = next(
        (
            t
            for t in teachers
            if selected_cdc_id and str(t.get("cdc_id") or "") == selected_cdc_id and t.get("status") == "approved"
        ),
        None,
    )
    teacher_name = ""
    if cdc_teacher:
        prof = cdc_teacher.get("profiles")
        teacher_name = (prof.get("full_name") if isinstance(prof, dict) else "") or str(cdc_teacher.get("full_name") or "")

    filtered_learners = [
        s for s in learners
        if (not cdc_id or str(s.get("cdc_id") or "") == cdc_id)
        and (not barangay or _student_barangay_name(s, cdc_map).lower() == barangay.lower())
    ]
    enrolled_count = len(filtered_learners)
    noted_by = await fetch_report_noted_by(auth["token"])
    docx_bytes = generate_cdc_monitoring_docx(
        {
            "cdc_name": selected_cdc.get("name", ""),
            "barangay": barangay or selected_cdc.get("barangay_name", ""),
            "teacher_name": teacher_name,
            "monitoring_date": date.today().isoformat(),
            "observations": f"Enrolled learners in scope ({school_year or 'All Years'}): {enrolled_count}",
            "noted_by": noted_by,
        }
    )
    await log_report_export(auth["token"], "cdc_monitoring", {"mode": "detailed", "barangay": barangay, "cdc_id": cdc_id, "school_year": school_year})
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
    noted_by = await fetch_report_noted_by(auth["token"])
    docx_bytes = generate_cdc_monitoring_docx(
        {
            "cdc_name": body.get("cdc_name", ""),
            "barangay": body.get("barangay", ""),
            "teacher_name": body.get("teacher_name", ""),
            "monitoring_date": body.get("monitoring_date", date.today().isoformat()),
            "observations": body.get("observations", ""),
            "areas_for_improvement": body.get("areas_for_improvement", ""),
            "recommendations": body.get("recommendations", ""),
            "noted_by": noted_by or body.get("noted_by", ""),
        }
    )
    await log_report_export(auth["token"], "cdc_monitoring", {"mode": "detailed", "cdc_name": body.get("cdc_name", ""), "barangay": body.get("barangay", "")})
    slug = (str(body.get("cdc_name") or "cdc").replace(" ", "_"))[:40]
    return _format_response(docx_bytes, f"cdc-monitoring_{slug}_{date.today().isoformat()}", fmt)


@app.get("/reports/nutritional-status")
async def export_nutritional_status(
    request: Request,
    barangay: str = Query(default=""),
    cdc_id: str = Query(default=""),
    school_year: str = Query(default=""),
    mode: str = Query(default="detailed"),
    fmt: str = Query(default="docx", alias="format"),
    auth: dict = Depends(verify_supabase_jwt),
):
    check_rate_limit(request)
    if str(mode).lower().strip() == "overview":
        return await _handle_overview_export(
            auth,
            report_key="nutritional_status",
            report_title="Nutritional Status Overview (Counts Only)",
            fmt=fmt,
            school_year=school_year,
            barangay=barangay,
            cdc_id=cdc_id,
        )
    cdcs = await fetch_supabase_rows(
        "child_development_centers",
        auth["token"],
        {"select": "id,name,barangays(name)", "deleted_at": "is.null"},
    )
    cdc_map = {
        str(c.get("id")): {
            **c,
            "barangay_name": (c.get("barangays") or {}).get("name") if isinstance(c.get("barangays"), dict) else "",
        }
        for c in cdcs
    }
    raw_learners = await fetch_supabase_rows(
        "students",
        auth["token"],
        {
            "select": "id,first_name,middle_name,last_name,birthdate,sex,cdc_id,barangay_id,approval_status,weight_kg,height_cm,measurement_date,nutritional_status,barangays(name)"
        },
    )
    teachers = await fetch_supabase_rows("teachers", auth["token"], {"select": "id"})
    learners = _filter_valid_learners(raw_learners, teachers)
    filtered = [
        s for s in learners
        if (not cdc_id or str(s.get("cdc_id") or "") == cdc_id)
        and (not barangay or _student_barangay_name(s, cdc_map).lower() == barangay.lower())
    ]
    rows = []
    for s in filtered[:300]:
        age_months, age_years, _ = _compute_age_parts(s.get("birthdate"), s.get("measurement_date"))
        first_mid = " ".join(p for p in [s.get("first_name"), s.get("middle_name")] if p)
        full_name = f"{s.get('last_name', '')}, {first_mid}".strip(", ")
        rows.append(
            {
                "full_name": full_name,
                "sex": s.get("sex", ""),
                "birthdate": s.get("birthdate", ""),
                "weight_kg": s.get("weight_kg", ""),
                "height_cm": s.get("height_cm", ""),
                "measurement_date": s.get("measurement_date", ""),
                "age_months": age_months,
                "age_years": age_years,
                "weight_for_age": s.get("nutritional_status", ""),
            }
        )
    noted_by = await fetch_report_noted_by(auth["token"])
    docx_bytes = generate_nutritional_status_docx(rows, {"noted_by": noted_by})
    await log_report_export(auth["token"], "nutritional_status", {"mode": "detailed", "barangay": barangay, "cdc_id": cdc_id})
    slug = (barangay or "all").replace(" ", "_")
    return _format_response(docx_bytes, f"nutritional-status_{slug}_{date.today().isoformat()}", fmt)


@app.get("/reports/community-mapping")
async def export_community_mapping(
    request: Request,
    learner_id: str = Query(default=""),
    barangay: str = Query(default=""),
    cdc_id: str = Query(default=""),
    school_year: str = Query(default=""),
    mode: str = Query(default="detailed"),
    fmt: str = Query(default="docx", alias="format"),
    auth: dict = Depends(verify_supabase_jwt),
):
    check_rate_limit(request)
    if str(mode).lower().strip() == "overview":
        return await _handle_overview_export(
            auth,
            report_key="community_mapping",
            report_title="Community Mapping Overview (Counts Only)",
            fmt=fmt,
            school_year=school_year,
            barangay=barangay,
            cdc_id=cdc_id,
        )
    raw_learners = await fetch_supabase_rows(
        "students",
        auth["token"],
        {
            "select": (
                "id,first_name,middle_name,last_name,birthdate,sex,approval_status,cdc_id,barangay_id,"
                "barangays(name),"
                "student_parents(relationship,is_primary_contact,parent:parents(address,occupation,profile:profiles(full_name,phone_number,contact_number)))"
            )
        },
    )
    teachers = await fetch_supabase_rows("teachers", auth["token"], {"select": "id"})
    learners = _filter_valid_learners(raw_learners, teachers)
    target = next((s for s in learners if learner_id and str(s.get("id")) == learner_id), learners[0] if learners else {})

    links = target.get("student_parents") or []
    primary_link = next((l for l in links if l.get("is_primary_contact")), links[0] if links else {})
    parent = (primary_link.get("parent") or {}) if isinstance(primary_link, dict) else {}
    parent_prof = (parent.get("profile") or {}) if isinstance(parent, dict) else {}
    brgy_name = (target.get("barangays") or {}).get("name") if isinstance(target.get("barangays"), dict) else ""
    _, _, age_label = _compute_age_parts(target.get("birthdate"))
    child_name = " ".join(p for p in [target.get("first_name"), target.get("middle_name"), target.get("last_name")] if p).strip()

    docx_bytes = generate_community_mapping_docx(
        {
            "child_name": child_name,
            "age": age_label,
            "birthdate": target.get("birthdate", ""),
            "sex": target.get("sex", ""),
            "address": parent.get("address") or barangay or brgy_name,
            "contact_number": parent_prof.get("phone_number") or parent_prof.get("contact_number") or "",
            "parent_name": parent_prof.get("full_name") or "",
            "occupation": parent.get("occupation") or "",
            "relationship": primary_link.get("relationship") if isinstance(primary_link, dict) else "",
        }
    )
    await log_report_export(auth["token"], "community_mapping", {"learner_id": learner_id, "barangay": barangay})
    slug = (barangay or brgy_name or "cdc").replace(" ", "_")
    return _format_response(docx_bytes, f"community-mapping_{slug}_{date.today().isoformat()}", fmt)
