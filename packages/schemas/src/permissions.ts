import { z } from "zod";
import type { Role } from "./enums";

// CONTRACT-PROPOSAL: the contract gives Me.permissions as string[] but does not name the strings.
// Proposed vocabulary below (from the technical specification §20.1); see CONTRACT_QUESTIONS.md.
// The UI hides or disables actions from these (INV-20); the server stays the authority.
export const PERMISSIONS = [
  "overview.view",
  "map.view",
  "shift.view",
  "shift.plan",
  // CONTRACT-PROPOSAL (CQ-49): the Project Manager sets shift targets; supervisors plan (ADD-15).
  "shift.target",
  "equipment.view",
  "equipment.register.edit",
  "equipment.operating_profile.edit",
  "deployment.view",
  "deployment.release",
  "deployment.actions",
  "attendance.view",
  "attendance.mark",
  "clock.self",
  "camera.view",
  "camera.review",
  "fuel.view",
  "fuel.issue",
  "fuel.count",
  // CONTRACT-PROPOSAL (CQ-32): fuel requests (SCP-10).
  "fuel.request",
  "fuel.request.decide",
  "cash.view",
  "cash.request",
  "cash.approve",
  "cash.release",
  // CONTRACT-PROPOSAL (CQ-67): ADD-38 the Site manager plans the weekly budget, the Boss approves each line.
  "budget.plan",
  "budget.approve",
  "receipt.upload",
  "receipt.verify",
  "production.view",
  "production.record",
  // CONTRACT-PROPOSAL (CQ-69): ADD-49 the guard counts tipper trips per stockpile.
  "trip.count",
  // CONTRACT-PROPOSAL (CQ-70): ADD-59 the Executive portal's summaries.
  "executive.view",
  // CONTRACT-PROPOSAL (CQ-73): ADD-65 "Delivered on site" and "Received" are separate steps by
  // different people; the Site manager confirms receipt.
  "delivery.record",
  "delivery.receive",
  // CONTRACT-PROPOSAL (CQ-77): ADD-71/72 the kitchen plan and kitchen stores (the Site manager records;
  // the cook is named on the plan until a cook role is agreed).
  "kitchen.manage",
  // CONTRACT-PROPOSAL (CQ-78): ADD-73/74 the Site manager keeps pay terms and prepares pay runs; an
  // executive approves them. Employees see only their own pay (GET /me/pay).
  "pay.manage",
  "pay.approve",
  // CONTRACT-PROPOSAL (CQ-83): additions.md §L the cashier pays salaries from site cash.
  "pay.pay",
  // CONTRACT-PROPOSAL (CQ-85): additions.md §L the storekeeper receives and issues kitchen store stock;
  // the cook confirms receipt into the kitchen and records use and meals.
  "kitchen.stores",
  "kitchen.cook",
  "correction.request",
  "correction.decide",
  "field_report.create",
  // CONTRACT-PROPOSAL (CQ-33…37): role scope v2 (docs/role-scope.md).
  "request.create",
  // CONTRACT-PROPOSAL (CQ-48): supervisors escalate crew requests; management decides (ADD-11).
  "request.escalate",
  "request.decide",
  "inspection.record",
  "checklist.self",
  "shift.close",
  // CONTRACT-PROPOSAL (CQ-41): resolve problem reports.
  "problem.resolve",
  "people.view",
  "report.view",
  "report.export",
  "settings.manage",
  // CONTRACT-PROPOSAL (CQ-50): accounts (ADD-22) and the site chat (ADD-33).
  "user.manage",
  "user.manage.crew",
  "chat.use",
  // CONTRACT-PROPOSAL (CQ-52): register a new machine (ADD-23).
  "equipment.add",
  // CONTRACT-PROPOSAL (CQ-53): give crew tasks for the shift (ADD-35).
  "task.assign",
  // CONTRACT-PROPOSAL (CQ-62, CQ-63): record daily costs and gold sold (ADD-29, ADD-30).
  "cost.record",
  "income.record",
  "platform.health",
  "platform.devices",
  "platform.tenants",
  "platform.audit",
  "platform.flags",
] as const;
export const Permission = z.enum(PERMISSIONS);
export type Permission = z.infer<typeof Permission>;

/**
 * Roles whose permissions apply to the whole site. Every other role is limited to
 * Me.section_ids (403 SECTION_FORBIDDEN outside them) or to their own records.
 */
// CONTRACT-PROPOSAL: scope per role, from the technical specification §20.1.
export const SITE_WIDE_ROLES: readonly Role[] = ["boss", "site_manager", "storekeeper", "cashier", "guard", "cook"];
