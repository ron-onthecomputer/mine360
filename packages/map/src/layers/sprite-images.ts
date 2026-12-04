/** Rasterises the vehicle icon markers and the heading arrow from @mine360/ui into MapLibre images. */
import { VEHICLE_STATES } from "@mine360/schemas";
import { VEHICLE_KINDS, vehicleHeadingSvg, vehicleMarkerSvg } from "@mine360/ui";
import type { Map as MapLibreMap } from "maplibre-gl";
import { spriteImageId } from "./features";
import { HEADING_IMAGE_ID, MARKER_PIXEL_RATIO, MARKER_PX } from "./map-style";

function loadSvg(svg: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Could not load a vehicle marker"));
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}

/** Every image the vehicle layers reference: one marker per kind × state, and the heading arrow. */
export function spriteDefinitions(): { id: string; svg: string; pixelRatio: number }[] {
  const size = MARKER_PX * MARKER_PIXEL_RATIO;
  const out: { id: string; svg: string; pixelRatio: number }[] = [];
  for (const kind of VEHICLE_KINDS) {
    for (const state of VEHICLE_STATES) {
      out.push({ id: spriteImageId(kind, state), svg: vehicleMarkerSvg(kind, state, size), pixelRatio: MARKER_PIXEL_RATIO });
    }
  }
  out.push({ id: HEADING_IMAGE_ID, svg: vehicleHeadingSvg(size), pixelRatio: MARKER_PIXEL_RATIO });
  return out;
}

/** Adds any missing marker images to the map (call on load and after a style change). */
export async function registerSpriteImages(map: MapLibreMap): Promise<void> {
  await Promise.all(
    spriteDefinitions().map(async ({ id, svg, pixelRatio }) => {
      if (map.hasImage(id)) return;
      const image = await loadSvg(svg);
      if (!map.hasImage(id)) map.addImage(id, image, { pixelRatio });
    }),
  );
}
