/** A position fix from the browser's Geolocation API. */
export interface DevicePosition {
  lat: number;
  lon: number;
  /** Radius of uncertainty in metres. */
  accuracyM: number;
}

export type PositionErrorKind = "unsupported" | "denied" | "unavailable" | "timeout";

export class PositionError extends Error {
  constructor(readonly kind: PositionErrorKind) {
    super(
      {
        unsupported: "This phone cannot share its location.",
        denied: "Location is blocked. Allow location for this app in the browser settings, then try again.",
        unavailable: "The phone could not find its location. Move to open sky and try again.",
        timeout: "Finding the location took too long. Try again.",
      }[kind],
    );
    this.name = "PositionError";
  }
}

/** One high-accuracy fix (GPS where available). Rejects with a PositionError the user can read. */
export function getDevicePosition(options: { timeoutMs?: number; maxAgeMs?: number } = {}): Promise<DevicePosition> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      reject(new PositionError("unsupported"));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude, accuracyM: Math.round(p.coords.accuracy) }),
      (e) => reject(new PositionError(e.code === 1 ? "denied" : e.code === 3 ? "timeout" : "unavailable")),
      { enableHighAccuracy: true, timeout: options.timeoutMs ?? 20_000, maximumAge: options.maxAgeMs ?? 30_000 },
    );
  });
}
