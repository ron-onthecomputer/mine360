import { CashBook, CashRequest, Paginated, ProblemDetails, SupplierObligation } from "@mine360/schemas";
import { describe, expect, it } from "vitest";
import { SEED_IDS } from "./seed";
import { useMockApi, type CallResult } from "./test/harness";

/**
 * additions.md §L phases 12–13 (CQ-82, CQ-83): changes after release, closing goods that will never
 * arrive, what suppliers owe, and the site cash book. The same cases as backend/tests/test_after_release.py.
 * Seed day 26 Nov, now 19:00 Harare.
 */
const { call, login } = useMockApi();
const problemOf = (res: CallResult) => ProblemDetails.parse(res.body);
const usd = (amount: string) => ({ amount, currency: "USD" as const });
const cash = (res: CallResult) => CashRequest.parse(res.body);
const HOSE = SEED_IDS.exampleCashRequest; // $200 released, $180 verified, $20 returned (parts, $10 left on the line)

describe("changes after release (CQ-82)", () => {
  it("keeps the released amount, approves the extra at the new total's level, then the cashier releases it", async () => {
    const farai = await login("farai");
    const boss = await login("boss");
    const cashier = await login("cashier");
    const revise = await call("POST", `/cash-requests/${HOSE}/revise`, { token: farai, body: { reason: "Price went up", amount: usd("250.00") } });
    const changed = cash(await call("POST", `/cash-requests/${HOSE}/amendments`, { token: farai, body: { reason: "Two more fittings at the shop", extra: usd("50.00") } }));
    const another = await call("POST", `/cash-requests/${HOSE}/amendments`, { token: farai, body: { reason: "x", extra: usd("1.00") }, key: "another" });
    const early = await call("POST", `/cash-requests/${HOSE}/release`, { token: cashier, body: {} });
    const amendmentId = changed.amendments?.[0]?.id ?? "";
    const own = await call("POST", `/cash-requests/${HOSE}/amendments/${amendmentId}/approve`, { token: farai, body: {} });
    const approved = cash(await call("POST", `/cash-requests/${HOSE}/amendments/${amendmentId}/approve`, { token: boss, body: {} }));
    const released = cash(await call("POST", `/cash-requests/${HOSE}/release`, { token: cashier, body: {}, key: "extra" }));

    expect(problemOf(revise).detail).toMatch(/Ask for a change after release/);
    expect(changed).toMatchObject({ amount: usd("200.00"), released: usd("200.00") });
    expect(changed.amendments?.[0]).toMatchObject({ extra: usd("50.00"), new_total: usd("250.00"), status: "requested", approvals_required: 1, within_budget: false });
    expect(problemOf(another).code).toBe("SEQUENCE_VIOLATION");
    expect(problemOf(early).detail).toMatch(/waits for approval/);
    expect(own.status).toBe(403);
    expect(approved).toMatchObject({ amount: usd("250.00"), released: usd("200.00") });
    expect(approved.amendments?.[0]).toMatchObject({ status: "approved", decided_by_name: "Simba Mutasa", approvals: [{ by_name: "Simba Mutasa" }] });
    expect(released).toMatchObject({ released: usd("250.00"), unexplained: usd("50.00"), state: "partially_accounted" });
    expect(released.amendments?.[0]?.status).toBe("released");
    expect(released.events.at(-1)).toMatchObject({ kind: "released", amount: usd("50.00"), note: "Extra for change 1: Two more fittings at the shop" });
  });

  it("lets the System approve an extra that fits what remains of the request's own budget line", async () => {
    const farai = await login("farai");
    const changed = cash(await call("POST", `/cash-requests/${HOSE}/amendments`, { token: farai, body: { reason: "Thread tape", extra: usd("5.00") } }));
    expect(changed.amendments?.[0]).toMatchObject({ status: "approved", approvals_required: 0, within_budget: true, decided_by_name: "System" });
    expect(changed.amount).toEqual(usd("205.00"));
  });

  it("needs two different executives when the new total is above USD 500, and a reason to reject", async () => {
    const farai = await login("farai");
    const boss = await login("boss");
    const changed = cash(await call("POST", `/cash-requests/${HOSE}/amendments`, { token: farai, body: { reason: "Bigger pump", extra: usd("400.00") } }));
    const id = changed.amendments?.[0]?.id ?? "";
    const first = cash(await call("POST", `/cash-requests/${HOSE}/amendments/${id}/approve`, { token: boss, body: {} }));
    const twice = await call("POST", `/cash-requests/${HOSE}/amendments/${id}/approve`, { token: boss, body: {}, key: "twice" });
    const noReason = await call("POST", `/cash-requests/${HOSE}/amendments/${id}/reject`, { token: await login("boss2"), body: {} });

    expect(changed.amendments?.[0]).toMatchObject({ approvals_required: 2, total_usd: usd("600.00") });
    expect(first.amendments?.[0]).toMatchObject({ status: "requested", approvals: [{ by_name: "Simba Mutasa" }] });
    expect(problemOf(twice).code).toBe("APPROVAL_ALREADY_GIVEN");
    expect(problemOf(noReason).errors).toEqual([{ field: "note", message: "A reason is required" }]);
  });
});

describe("goods that will never arrive, and what suppliers owe (CQ-82)", () => {
  const goods = {
    section_id: SEED_IDS.sectionNorth, purpose: "Grinding discs", category: "other", supplier: "Bindura Spares", fulfilment: "direct_purchase",
    amount: usd("100.00"), lines: [{ description: "Grinding disc", amount: usd("100.00"), quantity: 10, unit: "pcs" }],
  };

  async function paidAndPartlyReceived() {
    const manager = await login("manager");
    const request = cash(await call("POST", "/cash-requests", { token: manager, body: goods }));
    await call("POST", `/cash-requests/${request.id}/approve`, { token: await login("boss"), body: {} });
    const cashier = await login("cashier");
    await call("POST", `/cash-requests/${request.id}/release`, { token: cashier, body: { reference: "EcoCash 9001" } });
    const delivered = cash(await call("POST", `/cash-requests/${request.id}/deliveries`, { token: cashier, body: { lines: [{ line_index: 0, quantity: 6 }] } }));
    await call("POST", `/cash-requests/${request.id}/deliveries/${delivered.deliveries?.[0]?.id}/receive`, { token: manager, body: { lines: [{ line_index: 0, accepted: 5, damaged: 1 }], note: "One cracked" } });
    return request.id;
  }

  it("closes the outstanding quantity only on an executive's approval; a paid direct purchase leaves a refund owed", async () => {
    const id = await paidAndPartlyReceived();
    const manager = await login("manager");
    const tooMany = await call("POST", `/cash-requests/${id}/closures`, { token: manager, body: { lines: [{ line_index: 0, quantity: 6 }], reason: "Supplier out of stock" } });
    const proposed = cash(await call("POST", `/cash-requests/${id}/closures`, { token: manager, body: { lines: [{ line_index: 0, quantity: 5 }], reason: "Supplier out of stock" }, key: "ok" }));
    const closureId = proposed.closures?.[0]?.id ?? "";
    const byProposer = await call("POST", `/cash-requests/${id}/closures/${closureId}/approve`, { token: manager, body: {} });
    const approved = cash(await call("POST", `/cash-requests/${id}/closures/${closureId}/approve`, { token: await login("boss"), body: {} }));

    expect(problemOf(tooMany).errors).toEqual([{ field: "lines[0].quantity", message: "At most 5 outstanding" }]);
    expect(proposed.closures?.[0]).toMatchObject({ status: "proposed", value: usd("50.00"), proposed_by_name: "Tatenda Moyo" });
    expect(proposed.delivery_status).toBe("partly_received");
    expect(byProposer.status).toBe(403);
    expect(approved).toMatchObject({ delivery_status: "closed_short", closures: [{ status: "approved", decided_by_name: "Simba Mutasa" }] });
    expect(approved.deliveries).toHaveLength(1); // the partial delivery stays
    expect(approved.obligations).toMatchObject([{ kind: "refund", amount: usd("50.00"), status: "open", supplier: "Bindura Spares" }]);
  });

  it("keeps a replacement, refund or credit open until settled by the right person, or waived by an executive", async () => {
    const id = await paidAndPartlyReceived();
    const manager = await login("manager");
    const cashier = await login("cashier");
    const noItem = await call("POST", `/cash-requests/${id}/obligations`, { token: manager, body: { kind: "replacement", reason: "Cracked disc" } });
    const raised = cash(await call("POST", `/cash-requests/${id}/obligations`, { token: manager, body: { kind: "replacement", reason: "Cracked disc", line_index: 0, quantity: 1 }, key: "r" }));
    const credit = cash(await call("POST", `/cash-requests/${id}/obligations`, { token: manager, body: { kind: "credit", reason: "Late delivery discount", amount: usd("5.00") }, key: "c" }));
    const [replacement, owed] = credit.obligations ?? [];
    const cashierReplaces = await call("POST", `/supplier-obligations/${replacement?.id}/settle`, { token: cashier, body: { settlement: "replaced" } });
    const replaced = SupplierObligation.parse((await call("POST", `/supplier-obligations/${replacement?.id}/settle`, { token: manager, body: { settlement: "replaced", note: "New disc arrived" } })).body);
    const wrongWay = await call("POST", `/supplier-obligations/${owed?.id}/settle`, { token: cashier, body: { settlement: "replaced" } });
    const waivedByRaiser = await call("POST", `/supplier-obligations/${owed?.id}/waive`, { token: manager, body: { reason: "x" } });
    const open = Paginated(SupplierObligation).parse((await call("GET", "/supplier-obligations?status=open", { token: await login("boss") })).body).items;
    const waived = SupplierObligation.parse((await call("POST", `/supplier-obligations/${owed?.id}/waive`, { token: await login("boss"), body: { reason: "Supplier closed down" } })).body);

    expect(problemOf(noItem).errors?.[0]?.field).toBe("line_index");
    expect(raised.obligations?.[0]).toMatchObject({ kind: "replacement", item: "Grinding disc", quantity: 1, status: "open" });
    expect(cashierReplaces.status).toBe(403);
    expect(replaced).toMatchObject({ status: "settled", settlement: "replaced", settled_by_name: "Tatenda Moyo" });
    expect(problemOf(wrongWay).errors).toEqual([{ field: "settlement", message: "Use credited" }]);
    expect(waivedByRaiser.status).toBe(403);
    expect(open.map((o) => o.kind)).toEqual(["credit"]);
    expect(waived).toMatchObject({ status: "waived", settlement: "waived", settlement_note: "Supplier closed down", settled_by_name: "Simba Mutasa" });
  });
});

describe("the site cash book (CQ-83)", () => {
  const PERIOD = "from=2026-11-20&to=2026-11-27";
  const book = async (token: string) => CashBook.parse((await call("GET", `/cash-book?${PERIOD}`, { token })).body);
  const usdBalance = (b: CashBook) => b.balances.find((x) => x.currency === "USD");

  it("is not configured before an opening balance; then every release, return, transfer and cashier pay moves it", async () => {
    const cashier = await login("cashier");
    const boss = await login("boss");
    const before = await book(boss);
    const noOpening = await call("POST", "/cash-book/entries", { token: cashier, body: { kind: "transfer_in", amount: usd("100.00"), occurred_at: "2026-11-26T10:00:00Z", reference: "T1" } });
    const byManager = await call("POST", "/cash-book/entries", { token: await login("manager"), body: { kind: "opening", amount: usd("1000.00"), occurred_at: "2026-11-24T04:00:00Z" } });
    await call("POST", "/cash-book/entries", { token: cashier, body: { kind: "opening", amount: usd("1000.00"), occurred_at: "2026-11-24T04:00:00Z", note: "Safe count" } });
    const twice = await call("POST", "/cash-book/entries", { token: cashier, body: { kind: "opening", amount: usd("5.00"), occurred_at: "2026-11-24T04:00:00Z" }, key: "twice" });
    const opened = await book(boss);
    const noReference = await call("POST", "/cash-book/entries", { token: cashier, body: { kind: "transfer_in", amount: usd("100.00"), occurred_at: "2026-11-26T10:00:00Z" }, key: "noref" });
    await call("POST", "/cash-book/entries", { token: cashier, body: { kind: "transfer_in", amount: usd("100.00"), occurred_at: "2026-11-26T10:00:00Z", reference: "CBZ-1" }, key: "in" });
    await call("POST", "/pay-runs/pr_week/approve", { token: boss });
    await call("POST", "/pay-runs/pr_week/payments", { token: cashier, body: { employee_id: "usr_tinashe", amount: "10", date: "2026-11-26", reference: "V-1", method: "cash", funding_source: "site_cash" } });
    await call("POST", "/pay-runs/pr_week/payments", { token: await login("manager"), body: { employee_id: "usr_tafadzwa", amount: "14", date: "2026-11-26", reference: "HO-1", method: "bank_transfer", funding_source: "head_office", paid_by: "Head office" } });
    const after = await book(boss);

    expect(usdBalance(before)).toMatchObject({ opening: null, balance: null });
    expect(before.lines.every((l) => l.balance_after === null)).toBe(true);
    expect(problemOf(noOpening).errors).toEqual([{ field: "kind", message: "Opening balance first" }]);
    expect(byManager.status).toBe(403);
    expect(problemOf(twice).code).toBe("SEQUENCE_VIOLATION");
    expect(problemOf(noReference).errors).toEqual([{ field: "reference", message: "Bank or voucher reference" }]);
    const openedBalance = Number(usdBalance(opened)?.balance?.amount);
    // The opening, less what was released to people since, plus what they handed back.
    const moves = opened.lines.filter((l) => Date.parse(l.occurred_at) >= Date.parse("2026-11-24T04:00:00Z") && l.kind !== "opening");
    const expected = 1000 + moves.reduce((s, l) => s + (l.direction === "in" ? 1 : -1) * Number(l.amount.amount), 0);
    expect(openedBalance).toBeCloseTo(expected, 2);
    expect(opened.lines.at(-1)?.balance_after).toEqual(usdBalance(opened)?.balance);
    expect(Number(usdBalance(after)?.balance?.amount)).toBeCloseTo(openedBalance + 100 - 10, 2);
    expect(after.lines.filter((l) => l.kind === "salary_paid")).toMatchObject([{ direction: "out", amount: usd("10.00"), recorded_by_name: "Nyasha Gumbo" }]);
    expect(after.lines.some((l) => l.reference === "HO-1")).toBe(false);
  });
});
