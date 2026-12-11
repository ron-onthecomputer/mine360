import type { ConfirmSiteLocationRequest, CreateWeatherAssessmentRequest, SiteLocation, WeatherAssessment, WeatherAssessmentParams, WeatherForecast } from "@mine360/schemas";
import { useQuery } from "@tanstack/react-query";
import { confirmSiteLocation, createWeatherAssessment, getSiteLocation, getWeatherForecast, listWeatherAssessments } from "../endpoints/weather";
import { queryKeys } from "../query-keys";
import { invalidate, useCommand, type CommandOptions, type IdempotentVariables, type QueryOptions } from "./shared";

export function useSiteLocation(options?: QueryOptions<SiteLocation>) {
  return useQuery({ ...options, queryKey: queryKeys.weather.location(), queryFn: ({ signal }) => getSiteLocation({ signal }) });
}

/** ADD-79: the server's cached forecast (never fetched by the browser). */
export function useWeatherForecast(options?: QueryOptions<WeatherForecast>) {
  return useQuery({ staleTime: 10 * 60_000, ...options, queryKey: queryKeys.weather.forecast(), queryFn: ({ signal }) => getWeatherForecast({ signal }) });
}

export function useWeatherAssessments(params: WeatherAssessmentParams, options?: QueryOptions<WeatherAssessment[]>) {
  return useQuery({ ...options, queryKey: queryKeys.weather.assessments(params), queryFn: ({ signal }) => listWeatherAssessments(params, { signal }) });
}

export interface ConfirmSiteLocationVariables extends IdempotentVariables {
  body: ConfirmSiteLocationRequest;
}

export function useConfirmSiteLocationMutation(options?: CommandOptions<SiteLocation, ConfirmSiteLocationVariables>) {
  return useCommand(({ body }, idempotencyKey) => confirmSiteLocation(body, { idempotencyKey }), (qc) => invalidate(qc, queryKeys.weather.all()), options);
}

export interface CreateWeatherAssessmentVariables extends IdempotentVariables {
  body: CreateWeatherAssessmentRequest;
}

export function useCreateWeatherAssessmentMutation(options?: CommandOptions<WeatherAssessment, CreateWeatherAssessmentVariables>) {
  return useCommand(({ body }, idempotencyKey) => createWeatherAssessment(body, { idempotencyKey }), (qc) => invalidate(qc, queryKeys.weather.all()), options);
}
