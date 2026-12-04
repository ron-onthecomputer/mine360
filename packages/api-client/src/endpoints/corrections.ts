import {
  Correction,
  Paginated,
  type CorrectionDecisionRequest,
  type CorrectionListParams,
  type CreateCorrectionRequest,
} from "@mine360/schemas";
import { call, requestConfig, seg, type RequestOptions } from "../http";

export function listCorrections(params?: CorrectionListParams, options?: RequestOptions) {
  return call("GET /corrections", Paginated(Correction), { ...requestConfig(options), method: "get", url: "/corrections", params });
}

/** Creates a correction request; history is never edited in place (INV-21). */
export function createCorrection(body: CreateCorrectionRequest, options?: RequestOptions) {
  return call("POST /corrections", Correction, { ...requestConfig(options), method: "post", url: "/corrections", data: body });
}

export function decideCorrection(correctionId: string, body: CorrectionDecisionRequest, options?: RequestOptions) {
  return call("POST /corrections/{id}/decision", Correction, {
    ...requestConfig(options),
    method: "post",
    url: `/corrections/${seg(correctionId)}/decision`,
    data: body,
  });
}
