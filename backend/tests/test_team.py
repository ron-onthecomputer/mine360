"""User accounts (ADD-22) and the site chat (ADD-33)."""

from __future__ import annotations

from typing import Any

from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from tests.conftest import demo_sign_in, idem


def person(**overrides: Any) -> dict[str, Any]:
    return {
        "name": "Rudo Mhlanga", "role": "employee", "job": "General worker", "section_ids": ["sec_north"],
        "phone": "+263 77 555 0101", "password": "start-here-1", **overrides,
    }  # fmt: skip


async def test_supervisors_create_employees_of_their_sections_only(client: AsyncClient, riverbed: AsyncSession) -> None:
    farai = await demo_sign_in(client, "supervisor", app="supervisor")

    created = await client.post("/api/v1/users", json=person(), headers={**farai.headers, **idem()})
    supervisor = await client.post(
        "/api/v1/users", json=person(role="supervisor", phone="+263 77 555 0102"), headers={**farai.headers, **idem()}
    )
    other_section = await client.post(
        "/api/v1/users", json=person(section_ids=["sec_south"], phone="+263 77 555 0103"),
        headers={**farai.headers, **idem()},
    )  # fmt: skip
    duplicate = await client.post("/api/v1/users", json=person(), headers={**farai.headers, **idem()})
    listed = (await client.get("/api/v1/users", headers=farai.headers)).json()["items"]
    signs_in = await client.post(
        "/api/v1/auth/login", json={"phone_or_email": "+263775550101", "password": "start-here-1"},
        headers={"X-Client-App": "employee"},
    )  # fmt: skip

    assert created.status_code == 201, created.text
    assert created.json()["can_sign_in"] is True
    assert supervisor.status_code == 403
    assert other_section.json()["errors"] == [{"field": "section_ids[0]", "message": "Not one of your sections"}]
    assert duplicate.json()["errors"] == [{"field": "phone", "message": "Already used by another account"}]
    assert {u["role"] for u in listed} == {"employee"}
    assert "usr_nomsa" not in {u["id"] for u in listed}  # South pit
    assert signs_in.status_code == 200


async def test_the_pm_creates_any_tenant_account_but_not_the_platform_team(
    client: AsyncClient, riverbed: AsyncSession
) -> None:
    tatenda = await demo_sign_in(client, "pm")

    supervisor = await client.post(
        "/api/v1/users", json=person(role="supervisor", job="Section Supervisor"), headers={**tatenda.headers, **idem()}
    )
    platform = await client.post(
        "/api/v1/users", json=person(role="platform_admin", phone="+263 77 555 0109"),
        headers={**tatenda.headers, **idem()},
    )  # fmt: skip
    crew = await client.post(
        "/api/v1/users", json=person(phone=None, password=None, name="Kuda Day-worker"),
        headers={**tatenda.headers, **idem()},
    )  # fmt: skip
    everyone = (await client.get("/api/v1/users?limit=200", headers=tatenda.headers)).json()["items"]

    assert supervisor.status_code == 201
    assert platform.status_code == 403
    assert crew.json()["can_sign_in"] is False  # on rosters only
    assert {"boss", "supervisor", "employee", "cashier"} <= {u["role"] for u in everyone}
    assert "platform_admin" not in {u["role"] for u in everyone}


async def test_deactivating_or_resetting_ends_the_sessions(client: AsyncClient, riverbed: AsyncSession) -> None:
    farai = await demo_sign_in(client, "supervisor", app="supervisor")
    tinashe = await demo_sign_in(client, "employee", app="employee")

    own = await client.post("/api/v1/users/usr_farai/deactivate", headers={**farai.headers, **idem()})
    other_supervisor = await client.post("/api/v1/users/usr_blessing/deactivate", headers={**farai.headers, **idem()})
    other_section = await client.post("/api/v1/users/usr_nomsa/deactivate", headers={**farai.headers, **idem()})
    stopped = await client.post("/api/v1/users/usr_tinashe/deactivate", headers={**farai.headers, **idem()})
    tinashe_now = await client.get("/api/v1/me", headers=tinashe.headers)
    reactivated = await client.post("/api/v1/users/usr_tinashe/activate", headers={**farai.headers, **idem()})
    short = await client.post(
        "/api/v1/users/usr_tinashe/password", json={"password": "short"}, headers={**farai.headers, **idem()}
    )

    assert own.status_code == 403
    assert other_supervisor.status_code == 403
    assert other_section.json()["code"] == "SECTION_FORBIDDEN"
    assert stopped.json()["active"] is False
    assert tinashe_now.status_code == 401  # signed out at once
    assert reactivated.json()["active"] is True
    assert short.status_code == 422


async def test_employees_cannot_manage_accounts(client: AsyncClient, riverbed: AsyncSession) -> None:
    tinashe = await demo_sign_in(client, "employee", app="employee")

    assert (await client.get("/api/v1/users", headers=tinashe.headers)).status_code == 403


async def test_everyone_chats_and_acknowledges_once(client: AsyncClient, riverbed: AsyncSession) -> None:
    tinashe = await demo_sign_in(client, "employee", app="employee")
    tatenda = await demo_sign_in(client, "pm")
    admin = await demo_sign_in(client, "admin", app="admin")

    sent = await client.post(
        "/api/v1/chat/messages", json={"body": "Wash plant stops at 12:00 for 30 min"},
        headers={**tatenda.headers, **idem()},
    )  # fmt: skip
    message_id = sent.json()["id"]
    empty = await client.post("/api/v1/chat/messages", json={"body": "   "}, headers={**tinashe.headers, **idem()})
    first = await client.post(f"/api/v1/chat/messages/{message_id}/ack", headers={**tinashe.headers, **idem()})
    again = await client.post(f"/api/v1/chat/messages/{message_id}/ack", headers={**tinashe.headers, **idem()})
    seen = (await client.get("/api/v1/chat/messages", headers=tinashe.headers)).json()["items"]
    acks = (await client.get(f"/api/v1/chat/messages/{message_id}/acks", headers=tatenda.headers)).json()
    platform = await client.get("/api/v1/chat/messages", headers=admin.headers)

    assert sent.status_code == 201
    assert sent.json()["author"] == {
        "id": "usr_tatenda", "name": "Tatenda Moyo", "role": "project_manager", "job": sent.json()["author"]["job"],
    }  # fmt: skip
    assert sent.json()["mine"] is True
    assert empty.status_code == 422
    assert first.json()["ack_count"] == 1
    assert again.json()["ack_count"] == 1
    assert seen[0]["id"] == message_id
    assert seen[0]["acked_by_me"] is True
    assert seen[0]["mine"] is False
    assert [(a["name"], a["role"]) for a in acks] == [("Tinashe Dube", "employee")]
    assert platform.status_code == 403  # the platform team has no business data


async def test_edit_and_delete_accounts(client: AsyncClient, riverbed: AsyncSession) -> None:
    """ADD-22: supervisors edit their employees but never promote them; the PM edits positions.
    A deleted account disappears from lists and rosters, and cannot sign in."""
    farai = await demo_sign_in(client, "supervisor", app="supervisor")
    tatenda = await demo_sign_in(client, "pm")
    created = await client.post("/api/v1/users", json=person(), headers={**farai.headers, **idem()})
    user_id = created.json()["id"]

    renamed = await client.patch(
        f"/api/v1/users/{user_id}", json={"name": "Rudo M. Mhlanga", "job": "Tipper driver"},
        headers={**farai.headers, **idem()},
    )  # fmt: skip
    promoted = await client.patch(
        f"/api/v1/users/{user_id}", json={"role": "supervisor"}, headers={**farai.headers, **idem()}
    )
    by_pm = await client.patch(
        f"/api/v1/users/{user_id}", json={"role": "storekeeper", "section_ids": []},
        headers={**tatenda.headers, **idem()},
    )  # fmt: skip
    deleted = await client.delete(f"/api/v1/users/{user_id}", headers={**tatenda.headers, **idem()})
    again = await client.delete(f"/api/v1/users/{user_id}", headers={**tatenda.headers, **idem()})
    listed = (await client.get("/api/v1/users?limit=200", headers=tatenda.headers)).json()["items"]
    sign_in = await client.post(
        "/api/v1/auth/login", json={"phone_or_email": "+263775550101", "password": "start-here-1"},
        headers={"X-Client-App": "management"},
    )  # fmt: skip

    assert renamed.json()["name"] == "Rudo M. Mhlanga"
    assert renamed.json()["job"] == "Tipper driver"
    assert promoted.status_code == 403
    assert by_pm.json()["role"] == "storekeeper"
    assert deleted.status_code == 204
    assert again.status_code == 404
    assert user_id not in {u["id"] for u in listed}
    assert sign_in.status_code == 401
