import io
import docx
from fastapi.testclient import TestClient
import jwt

from generator import (
    generate_cdc_monitoring_docx,
    generate_community_mapping_docx,
    generate_nutritional_status_docx,
    generate_overview_counts_docx,
)
import main
from main import app


def _make_token(role: str) -> str:
    return jwt.encode({"sub": "user-1", "app_metadata": {"role": role}}, "dev-secret", algorithm="HS256")


def test_cdc_monitoring_preserves_layout_and_handles_filipino_chars():
    raw = generate_cdc_monitoring_docx(
        {
            "cdc_name": "Dalirig Child Development Center",
            "barangay": "Dalirig",
            "teacher_name": "Ma. Peña-Cruz",
            "observations": None,
            "noted_by": "Sample Signatory",
        }
    )
    doc = docx.Document(io.BytesIO(raw))
    assert doc.tables[0].rows[0].cells[1].text.strip() == "Dalirig Child Development Center"
    assert doc.tables[0].rows[2].cells[1].text.strip() == "Ma. Peña-Cruz"
    full_text = "\n".join(p.text for p in doc.paragraphs)
    assert "Sample Signatory" in full_text
    assert "MSWDO" in full_text
    assert "None" not in full_text and "null" not in full_text


def test_nutritional_status_handles_empty_and_large_datasets():
    empty_doc = docx.Document(io.BytesIO(generate_nutritional_status_docx([], {"noted_by": "Sample Signatory"})))
    assert len(empty_doc.tables) == 1
    footer_txt = "\n".join(p.text for p in empty_doc.sections[0].footer.paragraphs)
    assert "SAMPLE SIGNATORY" in footer_txt
    assert "SFP Focal Person" in footer_txt

    many = [{"full_name": f"Bata Niño {i}", "sex": "M", "weight_kg": "14.5", "age_months": "48"} for i in range(70)]
    large_doc = docx.Document(io.BytesIO(generate_nutritional_status_docx(many)))
    assert len(large_doc.tables[0].rows) >= 73
    assert large_doc.tables[0].rows[72].cells[1].text.strip() == "Bata Niño 69"
    assert large_doc.tables[0].rows[72].cells[11].text.strip() == "14.5"
    assert large_doc.tables[0].rows[72].cells[13].text.strip() == "48"


def test_overview_counts_docx_contains_only_aggregates():
    raw = generate_overview_counts_docx(
        {
            "scope": {"barangay": "Dalirig"},
            "totals": {"total_children": 14, "approved_children": 12, "pending_children": 2, "total_cdcs": 2, "total_barangays": 1},
            "by_barangay": [{"barangay": "Dalirig", "cdc_count": 2, "total_children": 14, "approved_children": 12, "pending_children": 2, "ited_count": 1, "prek1_count": 6, "prek2_count": 7, "kinder_count": 0}],
            "by_cdc": [{"cdc_name": "Dalirig CDC", "barangay": "Dalirig", "total_children": 14, "approved_children": 12, "pending_children": 2}],
        },
        {"report_title": "Class Enrollment Overview", "noted_by": "Sample Signatory", "generated_date": "2026-12-15"},
    )
    doc = docx.Document(io.BytesIO(raw))
    full_text = "\n".join(p.text for p in doc.paragraphs)
    assert "Total Children: 14" in full_text
    assert "Dalirig CDC" in full_text
    assert "Sample Signatory" in full_text


def test_overview_mode_never_fetches_student_rows(monkeypatch):
    monkeypatch.setenv("SUPABASE_JWT_SECRET", "dev-secret")
    called_tables = []

    async def fake_fetch_rows(table, token, params=None):
        called_tables.append(table)
        raise AssertionError(f"Overview mode must not fetch detailed rows from {table}")

    async def fake_fetch_rpc(rpc_name, token, payload=None):
        if rpc_name == "get_report_overview_counts":
            return {"scope": {}, "totals": {"total_children": 5, "approved_children": 5, "pending_children": 0, "total_cdcs": 1, "total_barangays": 1}, "by_barangay": [], "by_cdc": []}
        return {}

    async def fake_noted_by(token):
        return "Sample Signatory"

    async def fake_log(token, key, filters):
        return None

    monkeypatch.setattr(main, "fetch_supabase_rows", fake_fetch_rows)
    monkeypatch.setattr(main, "fetch_supabase_rpc", fake_fetch_rpc)
    monkeypatch.setattr(main, "fetch_report_noted_by", fake_noted_by)
    monkeypatch.setattr(main, "log_report_export", fake_log)

    client = TestClient(app)
    admin_token = _make_token("admin")
    resp = client.get("/reports/nutritional-status?mode=overview", headers={"Authorization": f"Bearer {admin_token}"})
    assert resp.status_code == 200
    assert called_tables == []


def test_community_mapping_fills_fields_without_nulls():
    raw = generate_community_mapping_docx(
        {
            "child_name": "Juan Niño Dela Cruz",
            "age": "4 yrs 2 mos",
            "sex": "M",
            "address": "Tankulan, Manolo Fortich",
            "parent_name": None,
        }
    )
    doc = docx.Document(io.BytesIO(raw))
    texts = [p.text for p in doc.paragraphs]
    assert any("Juan Niño Dela Cruz" in t for t in texts)
    assert any("Child’s Name: Juan Niño Dela Cruz" in t and "Age: 4 yrs 2 mos" in t for t in texts)
    assert not any("None" in t for t in texts)


def test_api_rejects_missing_auth_and_parent_role(monkeypatch):
    monkeypatch.setenv("SUPABASE_JWT_SECRET", "dev-secret")
    client = TestClient(app)
    assert client.get("/reports/cdc-monitoring").status_code == 401
    parent_token = _make_token("student")
    resp = client.get("/reports/cdc-monitoring", headers={"Authorization": f"Bearer {parent_token}"})
    assert resp.status_code == 403
