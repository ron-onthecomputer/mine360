import {
  Camera,
  CvObservation,
  Paginated,
  type CvObservationListParams,
  type PageParams,
  type ReviewObservationRequest,
} from "@mine360/schemas";
import { call, requestConfig, seg, type RequestOptions } from "../http";

export function listCameras(params?: PageParams, options?: RequestOptions) {
  return call("GET /cameras", Paginated(Camera), { ...requestConfig(options), method: "get", url: "/cameras", params });
}

export function listCvObservations(params?: CvObservationListParams, options?: RequestOptions) {
  return call("GET /cv/observations", Paginated(CvObservation), {
    ...requestConfig(options),
    method: "get",
    url: "/cv/observations",
    params,
  });
}

export function reviewCvObservation(observationId: string, body: ReviewObservationRequest, options?: RequestOptions) {
  return call("POST /cv/observations/{id}/review", CvObservation, {
    ...requestConfig(options),
    method: "post",
    url: `/cv/observations/${seg(observationId)}/review`,
    data: body,
  });
}
