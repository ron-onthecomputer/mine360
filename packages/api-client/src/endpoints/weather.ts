import {
  SiteLocation,
  WeatherAssessment,
  WeatherForecast,
  type ConfirmSiteLocationRequest,
  type CreateWeatherAssessmentRequest,
  type WeatherAssessmentParams,
} from "@mine360/schemas";
import { z } from "zod";
import { call, requestConfig, type RequestOptions } from "../http";

// CONTRACT-PROPOSAL (CQ-79): additions.md Phase 9, weather (ADD-79).
export function getSiteLocation(options?: RequestOptions) {
  return call("GET /weather/location", SiteLocation, { ...requestConfig(options), method: "get", url: "/weather/location" });
}

export function confirmSiteLocation(body: ConfirmSiteLocationRequest, options?: RequestOptions) {
  return call("PUT /weather/location", SiteLocation, { ...requestConfig(options), method: "put", url: "/weather/location", data: body });
}

export function getWeatherForecast(options?: RequestOptions) {
  return call("GET /weather/forecast", WeatherForecast, { ...requestConfig(options), method: "get", url: "/weather/forecast" });
}

export function listWeatherAssessments(params: WeatherAssessmentParams, options?: RequestOptions) {
  return call("GET /weather/assessments", z.array(WeatherAssessment), { ...requestConfig(options), method: "get", url: "/weather/assessments", params });
}

export function createWeatherAssessment(body: CreateWeatherAssessmentRequest, options?: RequestOptions) {
  return call("POST /weather/assessments", WeatherAssessment, { ...requestConfig(options), method: "post", url: "/weather/assessments", data: body });
}
