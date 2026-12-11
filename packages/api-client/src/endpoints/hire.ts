import {
  HireAgreementDetail,
  HireAgreementSummary,
  Paginated,
  type CreateHireAgreementRequest,
  type CreateHireOvertimeTermsRequest,
  type CreateHireTimeEntryRequest,
  type EndHireAgreementRequest,
  type HireAgreementListParams,
  type RecordHireMoneyRequest,
} from "@mine360/schemas";
import { call, requestConfig, seg, type RequestOptions } from "../http";

// CONTRACT-PROPOSAL (CQ-76): additions.md Phase 6, rented machines (ADD-78).
const base = (id: string) => `/hire-agreements/${seg(id)}`;

export function listHireAgreements(params?: HireAgreementListParams, options?: RequestOptions) {
  return call("GET /hire-agreements", Paginated(HireAgreementSummary), { ...requestConfig(options), method: "get", url: "/hire-agreements", params });
}

export function getHireAgreement(id: string, options?: RequestOptions) {
  return call("GET /hire-agreements/{id}", HireAgreementDetail, { ...requestConfig(options), method: "get", url: base(id) });
}

export function createHireAgreement(body: CreateHireAgreementRequest, options?: RequestOptions) {
  return call("POST /hire-agreements", HireAgreementDetail, { ...requestConfig(options), method: "post", url: "/hire-agreements", data: body });
}

export function recordHireTime(id: string, body: CreateHireTimeEntryRequest, options?: RequestOptions) {
  return call("POST /hire-agreements/{id}/time-entries", HireAgreementDetail, { ...requestConfig(options), method: "post", url: `${base(id)}/time-entries`, data: body });
}

export function verifyHireTime(id: string, entryId: string, options?: RequestOptions) {
  return call("POST /hire-agreements/{id}/time-entries/{entry_id}/verify", HireAgreementDetail, {
    ...requestConfig(options),
    method: "post",
    url: `${base(id)}/time-entries/${seg(entryId)}/verify`,
  });
}

export function recordHireInvoice(id: string, body: RecordHireMoneyRequest, options?: RequestOptions) {
  return call("POST /hire-agreements/{id}/invoices", HireAgreementDetail, { ...requestConfig(options), method: "post", url: `${base(id)}/invoices`, data: body });
}

export function recordHirePayment(id: string, body: RecordHireMoneyRequest, options?: RequestOptions) {
  return call("POST /hire-agreements/{id}/payments", HireAgreementDetail, { ...requestConfig(options), method: "post", url: `${base(id)}/payments`, data: body });
}

export function endHireAgreement(id: string, body: EndHireAgreementRequest, options?: RequestOptions) {
  return call("POST /hire-agreements/{id}/end", HireAgreementDetail, { ...requestConfig(options), method: "post", url: `${base(id)}/end`, data: body });
}

/** additions.md §L (CQ-86): structured overtime terms from a date. */
export function addHireOvertimeTerms(id: string, body: CreateHireOvertimeTermsRequest, options?: RequestOptions) {
  return call("POST /hire-agreements/{id}/overtime-terms", HireAgreementDetail, { ...requestConfig(options), method: "post", url: `${base(id)}/overtime-terms`, data: body });
}
