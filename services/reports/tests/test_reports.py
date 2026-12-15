import io
import docx
from fastapi.testclient import TestClient
import jwt

from generator import (
    generate_cdc_monitoring_docx,
    generate_community_mapping_docx,
    generate_nutritional_status_docx,
)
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
        }
    )
    doc = docx.Document(io.BytesIO(raw))
    assert doc.tables[0].rows[0].cells[1].text.strip() == "Dalirig Child Development Center"
    assert doc.tables[0].rows[2].cells[1].text.strip() == "Ma. Peña-Cruz"
    full_text = "\n".join(p.text for p in doc.paragraphs)
    assert "None" not in full_text and "null" not in full_text


def test_nutritional_status_handles_empty_and_large_datasets():
    empty_doc = docx.Document(io.BytesIO(generate_nutritional_status_docx([])))
    assert len(empty_doc.tables) == 1

    many = [{"full_name": f"Bata Niño {i}", "sex": "M", "weight_kg": "14.5", "age_months": "48"} for i in range(70)]
    large_doc = docx.Document(io.BytesIO(generate_nutritional_status_docx(many)))
    assert len(large_doc.tables[0].rows) >= 73
    assert large_doc.tables[0].rows[72].cells[1].text.strip() == "Bata Niño 69"
    assert large_doc.tables[0].rows[72].cells[11].text.strip() == "14.5"
    assert large_doc.tables[0].rows[72].cells[13].text.strip() == "48"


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
