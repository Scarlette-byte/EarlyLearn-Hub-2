from copy import deepcopy
import io
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import docx

ROOT_DIR = Path(__file__).resolve().parents[2]
TEMPLATES_DIR = ROOT_DIR / "templates" / "reports"


def clean_val(v) -> str:
    if v is None:
        return ""
    s = str(v).strip()
    return "" if s.lower() in ("none", "null", "undefined") else s


def _set_cell_text_preserve(cell, value: str) -> None:
    text = clean_val(value)
    if not cell.paragraphs:
        cell.text = text
        return
    p = cell.paragraphs[0]
    if p.runs:
        p.runs[0].text = text
        for r in p.runs[1:]:
            r.text = ""
    else:
        p.text = text


def _append_label_value(paragraph, value: str) -> None:
    text = clean_val(value)
    if not text:
        return
    if paragraph.runs:
        paragraph.add_run(f" {text}")
    else:
        paragraph.text = f"{paragraph.text} {text}"


def generate_cdc_monitoring_docx(data: dict) -> bytes:
    tpl_path = TEMPLATES_DIR / "CHILD-DEVELOPMENT-CENTER-MONITORING-REPORT.docx"
    doc = docx.Document(str(tpl_path))

    if doc.tables:
        t0 = doc.tables[0]
        if len(t0.rows) > 0:
            _set_cell_text_preserve(t0.rows[0].cells[1], data.get("cdc_name"))
        if len(t0.rows) > 1:
            _set_cell_text_preserve(t0.rows[1].cells[1], data.get("barangay"))
        if len(t0.rows) > 2:
            _set_cell_text_preserve(t0.rows[2].cells[1], data.get("teacher_name"))
        if len(t0.rows) > 3:
            _set_cell_text_preserve(
                t0.rows[3].cells[1],
                data.get("monitoring_date") or data.get("enrolled_summary"),
            )

    if len(doc.paragraphs) > 3 and data.get("observations"):
        doc.paragraphs[3].text = clean_val(data.get("observations"))
    if len(doc.paragraphs) > 5 and data.get("areas_for_improvement"):
        doc.paragraphs[5].text = clean_val(data.get("areas_for_improvement"))
    if len(doc.paragraphs) > 7 and data.get("recommendations"):
        doc.paragraphs[7].text = clean_val(data.get("recommendations"))

    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


def generate_nutritional_status_docx(learners: list[dict]) -> bytes:
    tpl_path = TEMPLATES_DIR / "UPON-ENTRY-Nutritional-Status.docx"
    doc = docx.Document(str(tpl_path))
    table = doc.tables[0]

    start_row = 3
    template_row = table.rows[start_row]._tr
    while len(table.rows) < start_row + len(learners):
        table._tbl.append(deepcopy(template_row))

    for idx, item in enumerate(learners):
        row = table.rows[start_row + idx]
        # 18 columns aligned strictly to UPON-ENTRY-Nutritional-Status.docx headers (cols 0..17)
        values = [
            str(idx + 1),
            clean_val(item.get("full_name")),
            clean_val(item.get("sex")),
            clean_val(item.get("birthdate")),
            clean_val(item.get("household_id")),
            clean_val(item.get("disability_flag")),
            clean_val(item.get("ip_flag")),
            clean_val(item.get("solo_parent_flag")),
            clean_val(item.get("dewormed_date")),
            clean_val(item.get("vit_a_date")),
            clean_val(item.get("measurement_date")),
            clean_val(item.get("weight_kg")),
            clean_val(item.get("height_cm")),
            clean_val(item.get("age_months")),
            clean_val(item.get("age_years")),
            clean_val(item.get("weight_for_age")),
            clean_val(item.get("height_for_age")),
            clean_val(item.get("weight_for_height")),
        ]
        for ci, val in enumerate(values):
            if ci < len(row.cells):
                _set_cell_text_preserve(row.cells[ci], val)

    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


def generate_community_mapping_docx(record: dict) -> bytes:
    tpl_path = TEMPLATES_DIR / "COMMUNITY-MAPPING-2.0.docx"
    doc = docx.Document(str(tpl_path))

    field_entries = [
        ("Child’s Name:", record.get("child_name")),
        ("Child's Name:", record.get("child_name")),
        ("Age:", record.get("age")),
        ("Birth date:", record.get("birthdate")),
        ("Sex:", record.get("sex")),
        ("Address:", record.get("address")),
        ("Contact Number:", record.get("contact_number")),
        ("Parent/Guardian:", record.get("parent_name")),
        ("Guardian:", record.get("parent_name")),
        ("Occupation:", record.get("occupation")),
        ("Relationship to the Child:", record.get("relationship")),
    ]

    for p in doc.paragraphs:
        if ":" not in p.text:
            continue
        # Handles both single-field paragraphs (Form 1) and dual-field lines (Forms 2-4)
        updated = p.text
        changed = False
        low = updated.lower()
        for label, raw_val in field_entries:
            val = clean_val(raw_val)
            if not val:
                continue
            token_low = label.lower()
            pos = low.find(token_low)
            if pos == -1:
                continue
            # Avoid matching 'Guardian:' inside 'Parent/Guardian:'
            if label == "Guardian:" and pos >= 7 and low[pos - 7 : pos] == "parent/":
                continue
            end_pos = pos + len(label)
            updated = f"{updated[:end_pos]} {val}{updated[end_pos:]}"
            low = updated.lower()
            changed = True
        if changed:
            if p.runs:
                p.runs[0].text = updated
                for r in p.runs[1:]:
                    r.text = ""
            else:
                p.text = updated

    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


def convert_docx_to_pdf_if_available(docx_bytes: bytes) -> bytes | None:
    soffice = shutil.which("soffice") or shutil.which("libreoffice")
    if not soffice:
        return None
    with tempfile.TemporaryDirectory() as tmpdir:
        in_path = os.path.join(tmpdir, "report.docx")
        with open(in_path, "wb") as f:
            f.write(docx_bytes)
        res = subprocess.run(
            [soffice, "--headless", "--convert-to", "pdf", "--outdir", tmpdir, in_path],
            capture_output=True,
            timeout=30,
        )
        pdf_path = os.path.join(tmpdir, "report.pdf")
        if res.returncode == 0 and os.path.exists(pdf_path):
            with open(pdf_path, "rb") as f:
                return f.read()
    return None
