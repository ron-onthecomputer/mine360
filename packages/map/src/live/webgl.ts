let supported: boolean | null = null;

/**
 * MapLibre needs WebGL. Checked once per page load (each probe creates a GL context, and browsers
 * drop the oldest context — possibly the map's own — after about 16), before MapLibre is loaded,
 * so devices without WebGL keep the list view.
 */
export function canRenderMap(): boolean {
  if (supported !== null) return supported;
  supported = probe();
  return supported;
}

function probe(): boolean {
  if (typeof window === "undefined") return false;
  if (typeof window.WebGL2RenderingContext === "undefined" && typeof window.WebGLRenderingContext === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
    // Give the probe context back straight away.
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return gl !== null;
  } catch {
    return false;
  }
}
