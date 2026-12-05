/** Axis-aligned world extents, in metres, ordered xmin, zmin, xmax, zmax. */
export type Bounds = [number, number, number, number];
export const PLAY_BOUNDS: Bounds = [-700, -1060, 1000, 744];
export const SEA_BOUNDS: Bounds = [-880, -700, -180, 616];
/** PLAY_BOUNDS plus the v14 sea (x ≥ -880) and, since protocol v4, 濱海一路 in front of the ferry (z ≤ 764, world/ferry-front.ts). */
export const WORLD_BOUNDS: Bounds = [-880, -1060, 1000, 764];
export const SEA_MARGIN = 4;
