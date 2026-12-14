import type {RegionId} from '../shared/protocol.js';

export const REGION_NAMES = ['北境', '东垒', '中枢', '西隘', '南湾'] as const;
export const MAP_WIDTH = 12.9;
export const MAP_HEIGHT = 11.4;
export const VIEW_Y = 13;
export const VIEW_Z = 10;
export const SECTOR_POSITION: Record<RegionId, readonly [number, number]> = {
  A: [-4, -4],
  B: [4, -4],
  C: [0, 0],
  D: [-4, 3.15],
  E: [4, 3.15],
};

// Place labels just below the front edges of the hexagons in the camera's projection.
export function sectorLabelPosition(region: RegionId) {
  const [x, z] = SECTOR_POSITION[region];
  const y = z * VIEW_Y / Math.hypot(VIEW_Y, VIEW_Z) + 2.05;
  return { left: `${(0.5 + x / MAP_WIDTH) * 100}%`, top: `${(0.5 + y / MAP_HEIGHT) * 100}%` };
}
