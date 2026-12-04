import {
  CostPerTonne,
  MaterialRecord,
  Paginated,
  ProductionFunnel,
  type CreateMaterialRecordRequest,
  type MaterialRecordListParams,
  type ProductionPeriodParams,
} from "@mine360/schemas";
import { call, requestConfig, type RequestOptions } from "../http";

export function listMaterialRecords(params?: MaterialRecordListParams, options?: RequestOptions) {
  return call("GET /material-records", Paginated(MaterialRecord), {
    ...requestConfig(options),
    method: "get",
    url: "/material-records",
    params,
  });
}

export function createMaterialRecord(body: CreateMaterialRecordRequest, options?: RequestOptions) {
  return call("POST /material-records", MaterialRecord, {
    ...requestConfig(options),
    method: "post",
    url: "/material-records",
    data: body,
  });
}

export function getProductionFunnel(params: ProductionPeriodParams, options?: RequestOptions) {
  return call("GET /production/funnel", ProductionFunnel, {
    ...requestConfig(options),
    method: "get",
    url: "/production/funnel",
    params,
  });
}

export function getCostPerTonne(params: ProductionPeriodParams, options?: RequestOptions) {
  return call("GET /reports/cost-per-tonne", CostPerTonne, {
    ...requestConfig(options),
    method: "get",
    url: "/reports/cost-per-tonne",
    params,
  });
}
