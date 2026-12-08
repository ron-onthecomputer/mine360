"""Phase 8: material chain (INV-16), cost per tonne (INV-19) and corrections (INV-21)."""

from __future__ import annotations

from typing import Any

from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.fuel.models import FuelMovement
from app.modules.production.models import MaterialRecord
from tests.conftest import demo_sign_in, idem

YESTERDAY = {"from": "2026-11-26T22:00:00Z", "to": "2026-11-27T22:00:00Z"}
RECORD: dict[str, Any] = {
    "stage": "excavated",
    "quantity": 100,
    "unit": "t",
    "method": "Truck count × 20 t",
    "occurred_at": "2026-11-28T04:30:00Z",
    "reporting_period": "2026-11-28",
}


async def test_the_funnel_keeps_every_stage_separate(client: AsyncClient, riverbed: AsyncSession) -> None:
    pm = await demo_sign_in(client, "manager")

    funnel = (await client.get("/api/v1/production/funnel", headers=pm.headers)).json()

    assert funnel["from"] == "2026-11-27T22:00:00Z"
    assert funnel["stages"] == [
        {"stage": "excavated", "quantity": 520.0, "unit": "t"},
        # ADD-45: loading to tippers is its own stage (not recorded here); "delivered" became "stockpiled".
        {"stage": "loaded_to_tipper", "quantity": None, "unit": "t"},
        {"stage": "stockpiled", "quantity": 520.0, "unit": "t"},
        {"stage": "plant_fed", "quantity": 520.0, "unit": "t"},
        {"stage": "processed", "quantity": 500.0, "unit": "t"},
        {"stage": "gold_recovered", "quantity": 36.0, "unit": "g"},
    ]


async def test_an_accepted_correction_is_the_current_value_and_the_record_stays(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    """INV-21: yesterday's stockpiled 470 t was corrected to 475 t (accepted by the PM)."""
    pm = await demo_sign_in(client, "manager")

    funnel = (await client.get("/api/v1/production/funnel", params=YESTERDAY, headers=pm.headers)).json()
    records = (await client.get("/api/v1/material-records", params=YESTERDAY, headers=pm.headers)).json()["items"]

    stockpiled = next(s for s in funnel["stages"] if s["stage"] == "stockpiled")
    assert stockpiled["quantity"] == 475
    assert next(r for r in records if r["id"] == "mr_y_del")["quantity"] == 475
    stored = await riverbed.get(MaterialRecord, "mr_y_del")
    assert stored is not None and stored.quantity == 470  # never edited in place


async def test_material_record_rules(client: AsyncClient, riverbed: AsyncSession) -> None:
    pm = await demo_sign_in(client, "manager")

    gold_in_tonnes = await client.post(
        "/api/v1/material-records", json={**RECORD, "stage": "gold_recovered"}, headers={**pm.headers, **idem()}
    )
    material_in_grams = await client.post(
        "/api/v1/material-records", json={**RECORD, "unit": "g"}, headers={**pm.headers, **idem()}
    )
    backwards = await client.post(
        "/api/v1/material-records", json={**RECORD, "linked_from_id": "mr_proc"}, headers={**pm.headers, **idem()}
    )
    twice = await client.post(
        "/api/v1/material-records",
        json={**RECORD, "stage": "stockpiled", "linked_from_id": "mr_exc", "pile_id": "pile_hg1"},
        headers={**pm.headers, **idem()},
    )
    created = await client.post("/api/v1/material-records", json=RECORD, headers={**pm.headers, **idem()})

    assert gold_in_tonnes.json()["errors"] == [{"field": "unit", "message": "Use g"}]
    assert material_in_grams.json()["errors"] == [{"field": "unit", "message": "Use t or m³"}]
    assert backwards.json()["errors"] == [{"field": "linked_from_id", "message": "Must be an earlier stage"}]
    assert twice.json()["errors"] == [{"field": "linked_from_id", "message": "Already linked at this stage"}]
    assert created.status_code == 201
    assert created.json()["confirmed_by_name"] == "Tatenda Moyo"


async def test_cost_per_tonne_uses_processed_tonnes_and_lists_its_costs(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    """INV-19: verified receipts $180 + 500 L × $1.60 = $980 over 500 t processed."""
    boss = await demo_sign_in(client, "boss")

    report = (await client.get("/api/v1/reports/cost-per-tonne", headers=boss.headers)).json()

    assert report["total_cost"] == {"amount": "980.00", "currency": "USD"}
    assert report["processed_t"] == 500
    assert report["cost_per_tonne"] == {"amount": "1.96", "currency": "USD"}
    assert report["included_costs"] == [
        "Cash spend: verified receipts (180.00 USD)",
        "Diesel issued: 500 L at 1.60 USD/L (assumed rate, not from invoices)",
    ]


# --- corrections ---------------------------------------------------------------------------------


async def test_a_correction_needs_another_person_to_decide(client: AsyncClient, riverbed: AsyncSession) -> None:
    farai = await demo_sign_in(client, "farai", app="supervisor")
    pm = await demo_sign_in(client, "manager")

    requested = await client.post(
        "/api/v1/corrections",
        json={"target_type": "material_record", "target_id": "mr_exc", "field": "quantity", "new_value": 530,
              "reason": "Missed ticket WB-1201"},
        headers={**farai.headers, **idem()},
    )  # fmt: skip
    correction_id = requested.json()["id"]
    duplicate = await client.post(
        "/api/v1/corrections",
        json={"target_type": "material_record", "target_id": "mr_exc", "field": "quantity", "new_value": 531,
              "reason": "Again"},
        headers={**farai.headers, **idem()},
    )  # fmt: skip
    own = await client.post(
        f"/api/v1/corrections/{correction_id}/decision",
        json={"decision": "accepted", "note": "Mine"},
        headers={**farai.headers, **idem()},
    )
    accepted = await client.post(
        f"/api/v1/corrections/{correction_id}/decision",
        json={"decision": "accepted", "note": "Ticket checked"},
        headers={**pm.headers, **idem()},
    )
    again = await client.post(
        f"/api/v1/corrections/{correction_id}/decision",
        json={"decision": "rejected", "note": "Changed my mind"},
        headers={**pm.headers, **idem()},
    )
    records = (await client.get("/api/v1/material-records", headers=pm.headers)).json()["items"]

    assert requested.status_code == 201
    assert requested.json()["old_value"] == 520
    assert requested.json()["decision"] == "pending"
    assert duplicate.status_code == 409
    assert own.status_code == 403
    assert accepted.json()["decided_by_name"] == "Tatenda Moyo"
    assert accepted.json()["decision_note"] == "Ticket checked"
    assert again.status_code == 409
    assert next(r for r in records if r["id"] == "mr_exc")["quantity"] == 530
    stored = await riverbed.get(MaterialRecord, "mr_exc")
    assert stored is not None and stored.quantity == 520


async def test_fuel_ledger_corrections_apply_on_read(client: AsyncClient, riverbed: AsyncSession) -> None:
    """SCP-07: nobody edits a fuel transaction; a correction does it."""
    chipo = await demo_sign_in(client, "storekeeper")
    pm = await demo_sign_in(client, "manager")
    requested = await client.post(
        "/api/v1/corrections",
        json={"target_type": "fuel_movement", "target_id": "fm_tt02", "field": "litres", "new_value": 65,
              "reason": "Pump meter shows 65 L"},
        headers={**pm.headers, **idem()},
    )  # fmt: skip
    boss = await demo_sign_in(client, "boss")
    await client.post(
        f"/api/v1/corrections/{requested.json()['id']}/decision",
        json={"decision": "accepted", "note": "Meter photo checked"},
        headers={**boss.headers, **idem()},
    )

    movements = (await client.get("/api/v1/fuel/movements", headers=chipo.headers)).json()["items"]

    assert next(m for m in movements if m["id"] == "fm_tt02")["litres"] == 65
    stored = await riverbed.get(FuelMovement, "fm_tt02")
    assert stored is not None and stored.litres == 55


async def test_correction_targets_fields_and_scope_are_checked(client: AsyncClient, riverbed: AsyncSession) -> None:
    farai = await demo_sign_in(client, "farai", app="supervisor")

    def body(**overrides: Any) -> dict[str, Any]:
        return {"target_type": "deployment", "target_id": "dep_ex01", "field": "one_way_distance_km",
                "new_value": 4.2, "reason": "Measured", **overrides}  # fmt: skip

    bad_type = await client.post(
        "/api/v1/corrections", json=body(target_type="cash_request"), headers={**farai.headers, **idem()}
    )
    bad_field = await client.post("/api/v1/corrections", json=body(field="status"), headers={**farai.headers, **idem()})
    bad_value = await client.post(
        "/api/v1/corrections", json=body(new_value="far"), headers={**farai.headers, **idem()}
    )
    south = await client.post(
        "/api/v1/corrections", json=body(target_id="dep_ex02"), headers={**farai.headers, **idem()}
    )
    history = (await client.get("/api/v1/corrections", headers=farai.headers)).json()["items"]

    assert bad_type.json()["errors"][0]["field"] == "target_type"
    assert bad_field.json()["errors"] == [{"field": "field", "message": "Not a correctable field"}]
    assert bad_value.json()["errors"] == [{"field": "new_value", "message": "Must be a number"}]
    # ADD-37: a Site manager requests and sees corrections for every section.
    assert south.status_code == 201, south.text
    assert {c["id"] for c in history} >= {"cor_ex01_start", "cor_y_delivered", "cor_ex02_distance"}
