import type { VehicleState } from "@mine360/schemas";
import type { SVGProps } from "react";
import { cn } from "../lib/utils";
import { MARKER_INK, VEHICLE_ICON_GLYPHS, VEHICLE_STATE_STYLES, type VehicleKind } from "./vehicle-sprites";

/** React renderings of the map markers and state badges (data in vehicle-sprites.ts). */

export interface VehicleIconProps extends Omit<SVGProps<SVGSVGElement>, "children"> {
  kind: VehicleKind;
  state?: VehicleState;
  /** Accessible name; without it the icon is decorative. */
  title?: string;
}

/**
 * The map marker as inline SVG (legend, lists, side panel): a white face, a ring in the state
 * colour, the machine-type icon and the state glyph. Square; size it with size-* (default size-8).
 */
export function VehicleIcon({ kind, state = "off", title, className, ...props }: VehicleIconProps) {
  const { colour, glyph } = VEHICLE_STATE_STYLES[state];
  return (
    <svg
      viewBox="0 0 48 48"
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      data-kind={kind}
      data-state={state}
      className={cn("size-8 shrink-0", className)}
      {...props}
    >
      <circle cx={24} cy={24} r={19} fill="#FFFFFF" stroke={colour} strokeWidth={4} />
      <g transform="translate(11 11) scale(1.08)" fill="none" stroke={MARKER_INK} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round">
        {VEHICLE_ICON_GLYPHS[kind].map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
      <circle cx={38} cy={38} r={9} fill={colour} stroke="#FFFFFF" strokeWidth={2} />
      <g transform="translate(32 32) scale(0.5)" fill="none" stroke="#FFFFFF" strokeWidth={3.6} strokeLinecap="round" strokeLinejoin="round">
        {glyph.map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
    </svg>
  );
}


export interface VehicleStateIconProps extends Omit<SVGProps<SVGSVGElement>, "children"> {
  state: VehicleState;
}

/** The round state badge used on the map (decorative: always shown next to the state word). */
export function VehicleStateIcon({ state, className, ...props }: VehicleStateIconProps) {
  const { colour, glyph } = VEHICLE_STATE_STYLES[state];
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" data-state={state} className={cn("size-5 shrink-0", className)} {...props}>
      <circle cx={12} cy={12} r={11} fill={colour} stroke="#FFFFFF" strokeWidth={1.5} />
      <g fill="none" stroke="#FFFFFF" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round">
        {glyph.map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
    </svg>
  );
}

export interface VehicleStateLabelProps {
  state: VehicleState;
  className?: string;
}

/** State as icon + word (never colour alone). */
export function VehicleStateLabel({ state, className }: VehicleStateLabelProps) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 font-medium", className)} data-state={state}>
      <VehicleStateIcon state={state} />
      <span>{VEHICLE_STATE_STYLES[state].label}</span>
    </span>
  );
}
