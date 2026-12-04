import { Geofence, Paginated, type PageParams } from "@mine360/schemas";
import { getApiClientConfig, type PositionsSocket } from "../config";
import { getAccessToken } from "../session";
import { call, requestConfig, seg, type RequestOptions } from "../http";

export function listGeofences(params?: PageParams, options?: RequestOptions) {
  return call("GET /geofences", Paginated(Geofence), { ...requestConfig(options), method: "get", url: "/geofences", params });
}

/**
 * URL of the live positions WebSocket: {VITE_WS_URL}/ws/sites/{site_id}/positions?token=.
 * Without VITE_WS_URL the page origin is used (ws: or wss: to match http: or https:).
 */
export function positionsSocketUrl(siteId: string, token: string): string {
  const configured = getApiClientConfig().wsURL;
  const origin = configured
    ? configured.replace(/\/+$/, "")
    : `${window.location.protocol === "https:" ? "wss:" : "ws:"}//${window.location.host}`;
  return `${origin}/ws/sites/${seg(siteId)}/positions?token=${encodeURIComponent(token)}`;
}

/** Close codes of the positions WebSocket that mean "sign in again" or "not allowed" (CONTRACT-PROPOSAL, see CONTRACT_QUESTIONS.md). */
export const POSITIONS_CLOSE_CODES = { unauthenticated: 4401, forbidden: 4403, notFound: 4404 } as const;

/**
 * Opens WS {VITE_WS_URL}/ws/sites/{site_id}/positions?token= with the current access token.
 * Messages are raw JSON frames; parse each with parsePositionsMessage() from @mine360/schemas.
 */
export function connectPositions(siteId: string): PositionsSocket {
  const url = positionsSocketUrl(siteId, getAccessToken() ?? "");
  const factory = getApiClientConfig().positionsSocketFactory;
  // A browser WebSocket has the same members with DOM event types.
  return factory ? factory(url) : (new WebSocket(url) as unknown as PositionsSocket);
}
