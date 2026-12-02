export const CELL_SIZE = 4.0;
export const WALL_HEIGHT = 3.8;
export const WALL_THICKNESS = 0.28;
export const EYE_HEIGHT = 1.65;
export const PLAYER_RADIUS = 0.42;

export interface CellCoord {
  col: number;
  row: number;
}

export interface WallSegment {
  id: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  height: number;
  kind: 'exterior' | 'lobby' | 'maze' | 'atrium';
}

export interface DoorSpec {
  id: number; // 0 = entrance door, 1..10 = checkpoint doors
  label: string;
  x: number;
  z: number;
  hingeX: number;
  hingeZ: number;
  orientation: 'ns' | 'ew'; // 'ns' = blocks North/South movement (width along X), 'ew' = blocks East/West movement (width along Z)
  swingDir: 1 | -1;
  approachX: number;
  approachZ: number;
  approachYaw: number;
  throughX: number;
  throughZ: number;
  fromCell?: CellCoord;
  toCell?: CellCoord;
}

export function cellToWorld(col: number, row: number): { x: number; z: number } {
  return {
    x: col * CELL_SIZE,
    z: -6.0 - row * CELL_SIZE,
  };
}

export function worldToCell(x: number, z: number): CellCoord {
  return {
    col: Math.round(x / CELL_SIZE),
    row: Math.round((-6.0 - z) / CELL_SIZE),
  };
}

function cellKey(col: number, row: number): string {
  return `${col},${row}`;
}

function edgeKey(a: CellCoord, b: CellCoord): string {
  const k1 = cellKey(a.col, a.row);
  const k2 = cellKey(b.col, b.row);
  return k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`;
}

// Explicit maze cell list & open adjacency graph so every checkpoint door is an exact choke point.
const MAZE_CELLS: CellCoord[] = [
  { col: 0, row: 0 },
  { col: 0, row: 1 },
  { col: 1, row: 1 }, // side alcove 1

  { col: 0, row: 2 },
  { col: -1, row: 2 },
  { col: -2, row: 2 },
  { col: -3, row: 2 }, // side alcove 2
  { col: -2, row: 3 },

  { col: -2, row: 4 },
  { col: -1, row: 4 },
  { col: -1, row: 5 }, // side alcove 3
  { col: 0, row: 4 },
  { col: 1, row: 4 },

  { col: 2, row: 4 },
  { col: 2, row: 5 },
  { col: 3, row: 5 }, // side alcove 4
  { col: 2, row: 6 },

  { col: 2, row: 7 },
  { col: 1, row: 7 },
  { col: 1, row: 6 }, // side alcove 5
  { col: 0, row: 7 },

  { col: -1, row: 7 },
  { col: -2, row: 7 },
  { col: -2, row: 8 },
  { col: -3, row: 8 }, // side alcove 6
  { col: -2, row: 9 },

  { col: -2, row: 10 },
  { col: -1, row: 10 },
  { col: -1, row: 11 }, // side alcove 7
  { col: 0, row: 10 },

  { col: 1, row: 10 },
  { col: 2, row: 10 },
  { col: 2, row: 11 },
  { col: 3, row: 11 }, // side alcove 8
  { col: 2, row: 12 },

  { col: 2, row: 13 },
  { col: 1, row: 13 },
  { col: 0, row: 13 },
  { col: -1, row: 13 }, // side alcove 9
  { col: 0, row: 14 },

  { col: 0, row: 15 },
  { col: -1, row: 15 }, // side alcove 10L
  { col: 1, row: 15 }, // side alcove 10R
  { col: 0, row: 16 },

  // Final EPAM Team Atrium (3x3 open hall)
  { col: -1, row: 17 },
  { col: 0, row: 17 },
  { col: 1, row: 17 },
  { col: -1, row: 18 },
  { col: 0, row: 18 },
  { col: 1, row: 18 },
  { col: -1, row: 19 },
  { col: 0, row: 19 },
  { col: 1, row: 19 },
];

const OPEN_LINKS: Array<[CellCoord, CellCoord]> = [
  // Lobby -> Door 1
  [{ col: 0, row: 0 }, { col: 0, row: 1 }],
  [{ col: 0, row: 1 }, { col: 1, row: 1 }],
  [{ col: 0, row: 1 }, { col: 0, row: 2 }], // Door 1 boundary

  // Door 1 -> Door 2
  [{ col: 0, row: 2 }, { col: -1, row: 2 }],
  [{ col: -1, row: 2 }, { col: -2, row: 2 }],
  [{ col: -2, row: 2 }, { col: -3, row: 2 }],
  [{ col: -2, row: 2 }, { col: -2, row: 3 }],
  [{ col: -2, row: 3 }, { col: -2, row: 4 }], // Door 2 boundary

  // Door 2 -> Door 3
  [{ col: -2, row: 4 }, { col: -1, row: 4 }],
  [{ col: -1, row: 4 }, { col: -1, row: 5 }],
  [{ col: -1, row: 4 }, { col: 0, row: 4 }],
  [{ col: 0, row: 4 }, { col: 1, row: 4 }],
  [{ col: 1, row: 4 }, { col: 2, row: 4 }], // Door 3 boundary

  // Door 3 -> Door 4
  [{ col: 2, row: 4 }, { col: 2, row: 5 }],
  [{ col: 2, row: 5 }, { col: 3, row: 5 }],
  [{ col: 2, row: 5 }, { col: 2, row: 6 }],
  [{ col: 2, row: 6 }, { col: 2, row: 7 }], // Door 4 boundary

  // Door 4 -> Door 5
  [{ col: 2, row: 7 }, { col: 1, row: 7 }],
  [{ col: 1, row: 7 }, { col: 1, row: 6 }],
  [{ col: 1, row: 7 }, { col: 0, row: 7 }],
  [{ col: 0, row: 7 }, { col: -1, row: 7 }], // Door 5 boundary

  // Door 5 -> Door 6
  [{ col: -1, row: 7 }, { col: -2, row: 7 }],
  [{ col: -2, row: 7 }, { col: -2, row: 8 }],
  [{ col: -2, row: 8 }, { col: -3, row: 8 }],
  [{ col: -2, row: 8 }, { col: -2, row: 9 }],
  [{ col: -2, row: 9 }, { col: -2, row: 10 }], // Door 6 boundary

  // Door 6 -> Door 7
  [{ col: -2, row: 10 }, { col: -1, row: 10 }],
  [{ col: -1, row: 10 }, { col: -1, row: 11 }],
  [{ col: -1, row: 10 }, { col: 0, row: 10 }],
  [{ col: 0, row: 10 }, { col: 1, row: 10 }], // Door 7 boundary

  // Door 7 -> Door 8
  [{ col: 1, row: 10 }, { col: 2, row: 10 }],
  [{ col: 2, row: 10 }, { col: 2, row: 11 }],
  [{ col: 2, row: 11 }, { col: 3, row: 11 }],
  [{ col: 2, row: 11 }, { col: 2, row: 12 }],
  [{ col: 2, row: 12 }, { col: 2, row: 13 }], // Door 8 boundary

  // Door 8 -> Door 9
  [{ col: 2, row: 13 }, { col: 1, row: 13 }],
  [{ col: 1, row: 13 }, { col: 0, row: 13 }],
  [{ col: 0, row: 13 }, { col: -1, row: 13 }],
  [{ col: 0, row: 13 }, { col: 0, row: 14 }],
  [{ col: 0, row: 14 }, { col: 0, row: 15 }], // Door 9 boundary

  // Door 9 -> Door 10
  [{ col: 0, row: 15 }, { col: -1, row: 15 }],
  [{ col: 0, row: 15 }, { col: 1, row: 15 }],
  [{ col: 0, row: 15 }, { col: 0, row: 16 }],
  [{ col: 0, row: 16 }, { col: 0, row: 17 }], // Door 10 boundary

  // Open interior of Final Atrium (rows 17..19, cols -1..1)
  [{ col: -1, row: 17 }, { col: 0, row: 17 }],
  [{ col: 0, row: 17 }, { col: 1, row: 17 }],
  [{ col: -1, row: 18 }, { col: 0, row: 18 }],
  [{ col: 0, row: 18 }, { col: 1, row: 18 }],
  [{ col: -1, row: 19 }, { col: 0, row: 19 }],
  [{ col: 0, row: 19 }, { col: 1, row: 19 }],
  [{ col: -1, row: 17 }, { col: -1, row: 18 }],
  [{ col: -1, row: 18 }, { col: -1, row: 19 }],
  [{ col: 0, row: 17 }, { col: 0, row: 18 }],
  [{ col: 0, row: 18 }, { col: 0, row: 19 }],
  [{ col: 1, row: 17 }, { col: 1, row: 18 }],
  [{ col: 1, row: 18 }, { col: 1, row: 19 }],
];

function createDoorSpec(
  id: number,
  fromCell: CellCoord,
  toCell: CellCoord,
): DoorSpec {
  const from = cellToWorld(fromCell.col, fromCell.row);
  const to = cellToWorld(toCell.col, toCell.row);
  const midX = (from.x + to.x) / 2;
  const midZ = (from.z + to.z) / 2;
  const dx = to.x - from.x;
  const dz = to.z - from.z;

  if (Math.abs(dz) > Math.abs(dx)) {
    // North/South doorway (moving in -Z direction)
    return {
      id,
      label: id === 10 ? '10 · TEAM' : String(id).padStart(2, '0'),
      x: midX,
      z: midZ,
      hingeX: midX - 0.9,
      hingeZ: midZ,
      orientation: 'ns',
      swingDir: 1,
      approachX: midX,
      approachZ: midZ + 1.55,
      approachYaw: 0,
      throughX: midX,
      throughZ: midZ - 1.5,
      fromCell,
      toCell,
    };
  }

  // East/West doorway
  const movingEast = dx > 0;
  return {
    id,
    label: String(id).padStart(2, '0'),
    x: midX,
    z: midZ,
    hingeX: midX,
    hingeZ: midZ - 0.9,
    orientation: 'ew',
    swingDir: movingEast ? -1 : 1,
    approachX: midX + (movingEast ? -1.55 : 1.55),
    approachZ: midZ,
    approachYaw: movingEast ? -Math.PI / 2 : Math.PI / 2,
    throughX: midX + (movingEast ? 1.5 : -1.5),
    throughZ: midZ,
    fromCell,
    toCell,
  };
}

export const ENTRANCE_DOOR: DoorSpec = {
  id: 0,
  label: 'EPAM',
  x: 0,
  z: 4.0,
  hingeX: -1.0,
  hingeZ: 4.0,
  orientation: 'ns',
  swingDir: 1,
  approachX: 0,
  approachZ: 8.6,
  approachYaw: 0,
  throughX: 0,
  throughZ: 0.4,
};

export const CHECKPOINT_DOORS: DoorSpec[] = [
  createDoorSpec(1, { col: 0, row: 1 }, { col: 0, row: 2 }),
  createDoorSpec(2, { col: -2, row: 3 }, { col: -2, row: 4 }),
  createDoorSpec(3, { col: 1, row: 4 }, { col: 2, row: 4 }),
  createDoorSpec(4, { col: 2, row: 6 }, { col: 2, row: 7 }),
  createDoorSpec(5, { col: 0, row: 7 }, { col: -1, row: 7 }),
  createDoorSpec(6, { col: -2, row: 9 }, { col: -2, row: 10 }),
  createDoorSpec(7, { col: 0, row: 10 }, { col: 1, row: 10 }),
  createDoorSpec(8, { col: 2, row: 12 }, { col: 2, row: 13 }),
  createDoorSpec(9, { col: 0, row: 14 }, { col: 0, row: 15 }),
  createDoorSpec(10, { col: 0, row: 16 }, { col: 0, row: 17 }),
];

export const ALL_DOORS: DoorSpec[] = [ENTRANCE_DOOR, ...CHECKPOINT_DOORS];

export interface MazeFloorTile {
  x: number;
  z: number;
  col: number;
  row: number;
  isAtrium: boolean;
}

export interface MazeGeometryData {
  cells: MazeFloorTile[];
  walls: WallSegment[];
  adjacency: Map<string, CellCoord[]>;
}

export const MAZE_DATA: MazeGeometryData = (() => {
  const cellSet = new Set<string>(MAZE_CELLS.map((c) => cellKey(c.col, c.row)));
  const edgeSet = new Set<string>(OPEN_LINKS.map(([a, b]) => edgeKey(a, b)));
  const adjacency = new Map<string, CellCoord[]>();

  for (const c of MAZE_CELLS) {
    adjacency.set(cellKey(c.col, c.row), []);
  }
  for (const [a, b] of OPEN_LINKS) {
    adjacency.get(cellKey(a.col, a.row))?.push(b);
    adjacency.get(cellKey(b.col, b.row))?.push(a);
  }

  const walls: WallSegment[] = [];
  const half = CELL_SIZE / 2;
  const ht = WALL_THICKNESS / 2;
  const seenWallKeys = new Set<string>();

  const addWall = (
    key: string,
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
    height = WALL_HEIGHT,
    kind: WallSegment['kind'] = 'maze',
  ) => {
    if (seenWallKeys.has(key)) return;
    seenWallKeys.add(key);
    walls.push({ id: key, minX, maxX, minZ, maxZ, height, kind });
  };

  // Exterior courtyard perimeter & front building facade (at z = 4.0, doorway gap x in [-1.0, 1.0])
  addWall('facade-left', -7.0, -1.0, 4.0 - ht, 4.0 + ht, 5.4, 'exterior');
  addWall('facade-right', 1.0, 7.0, 4.0 - ht, 4.0 + ht, 5.4, 'exterior');
  // Lobby side walls (x = -6 and x = 6, z from -4 to 4)
  addWall('lobby-west', -6.0 - ht, -6.0 + ht, -4.0, 4.0, 4.2, 'lobby');
  addWall('lobby-east', 6.0 - ht, 6.0 + ht, -4.0, 4.0, 4.2, 'lobby');
  // Lobby north wall (z = -4.0, portal gap x in [-2.0, 2.0] into cell (0,0))
  addWall('lobby-north-left', -6.0, -2.0, -4.0 - ht, -4.0 + ht, 4.2, 'lobby');
  addWall('lobby-north-right', 2.0, 6.0, -4.0 - ht, -4.0 + ht, 4.2, 'lobby');

  // Courtyard safety bounds (so player can look/step slightly around outside entrance)
  addWall('court-west', -7.0 - ht, -7.0 + ht, 4.0, 13.0, 1.6, 'exterior');
  addWall('court-east', 7.0 - ht, 7.0 + ht, 4.0, 13.0, 1.6, 'exterior');
  addWall('court-south', -7.0, 7.0, 13.0 - ht, 13.0 + ht, 1.6, 'exterior');

  const dirs: Array<{ dc: number; dr: number; side: 'n' | 's' | 'e' | 'w' }> = [
    { dc: 0, dr: 1, side: 'n' },
    { dc: 0, dr: -1, side: 's' },
    { dc: 1, dr: 0, side: 'e' },
    { dc: -1, dr: 0, side: 'w' },
  ];

  for (const c of MAZE_CELLS) {
    const center = cellToWorld(c.col, c.row);
    const isAtrium = c.row >= 17;

    for (const d of dirs) {
      const n: CellCoord = { col: c.col + d.dc, row: c.row + d.dr };
      // South of (0,0) opens directly into the Lobby
      if (c.col === 0 && c.row === 0 && d.side === 's') continue;

      const hasNeighbor = cellSet.has(cellKey(n.col, n.row));
      const isOpen = hasNeighbor && edgeSet.has(edgeKey(c, n));

      if (!isOpen) {
        if (d.side === 'n') {
          const wz = center.z - half;
          addWall(
            `w-h-${c.col}-${c.row}-n`,
            center.x - half - ht,
            center.x + half + ht,
            wz - ht,
            wz + ht,
            isAtrium ? 4.6 : WALL_HEIGHT,
            isAtrium ? 'atrium' : 'maze',
          );
        } else if (d.side === 's') {
          const wz = center.z + half;
          addWall(
            `w-h-${c.col}-${c.row - 1}-n`,
            center.x - half - ht,
            center.x + half + ht,
            wz - ht,
            wz + ht,
            isAtrium ? 4.6 : WALL_HEIGHT,
            isAtrium ? 'atrium' : 'maze',
          );
        } else if (d.side === 'e') {
          const wx = center.x + half;
          addWall(
            `w-v-${c.col}-${c.row}-e`,
            wx - ht,
            wx + ht,
            center.z - half - ht,
            center.z + half + ht,
            isAtrium ? 4.6 : WALL_HEIGHT,
            isAtrium ? 'atrium' : 'maze',
          );
        } else if (d.side === 'w') {
          const wx = center.x - half;
          addWall(
            `w-v-${c.col - 1}-${c.row}-e`,
            wx - ht,
            wx + ht,
            center.z - half - ht,
            center.z + half + ht,
            isAtrium ? 4.6 : WALL_HEIGHT,
            isAtrium ? 'atrium' : 'maze',
          );
        }
      }
    }
  }

  // Doorway frame wing walls (narrow the 4m cell opening to a 1.8m architectural doorway!)
  for (const door of CHECKPOINT_DOORS) {
    if (door.orientation === 'ns') {
      addWall(
        `doorframe-l-${door.id}`,
        door.x - half,
        door.x - 0.9,
        door.z - ht,
        door.z + ht,
        WALL_HEIGHT,
        'maze',
      );
      addWall(
        `doorframe-r-${door.id}`,
        door.x + 0.9,
        door.x + half,
        door.z - ht,
        door.z + ht,
        WALL_HEIGHT,
        'maze',
      );
    } else {
      addWall(
        `doorframe-l-${door.id}`,
        door.x - ht,
        door.x + ht,
        door.z - half,
        door.z - 0.9,
        WALL_HEIGHT,
        'maze',
      );
      addWall(
        `doorframe-r-${door.id}`,
        door.x - ht,
        door.x + ht,
        door.z + 0.9,
        door.z + half,
        WALL_HEIGHT,
        'maze',
      );
    }
  }

  const cells: MazeFloorTile[] = MAZE_CELLS.map((c) => {
    const pos = cellToWorld(c.col, c.row);
    return {
      x: pos.x,
      z: pos.z,
      col: c.col,
      row: c.row,
      isAtrium: c.row >= 17,
    };
  });

  return { cells, walls, adjacency };
})();

export function getDoorCollisionBox(door: DoorSpec): WallSegment {
  const ht = 0.16;
  if (door.orientation === 'ns') {
    return {
      id: `door-blocker-${door.id}`,
      minX: door.x - 0.92,
      maxX: door.x + 0.92,
      minZ: door.z - ht,
      maxZ: door.z + ht,
      height: 3.0,
      kind: 'maze',
    };
  }
  return {
    id: `door-blocker-${door.id}`,
    minX: door.x - ht,
    maxX: door.x + ht,
    minZ: door.z - 0.92,
    maxZ: door.z + 0.92,
    height: 3.0,
    kind: 'maze',
  };
}

export function resolveCircleWallCollisions(
  x: number,
  z: number,
  radius: number,
  unlockedDoors: number[],
): { x: number; z: number } {
  let px = x;
  let pz = z;

  const blockers: WallSegment[] = [...MAZE_DATA.walls];
  for (const door of ALL_DOORS) {
    if (!unlockedDoors.includes(door.id)) {
      blockers.push(getDoorCollisionBox(door));
    }
  }

  // Two passes resolve corner sliding cleanly
  for (let pass = 0; pass < 2; pass++) {
    for (const w of blockers) {
      const closestX = Math.max(w.minX, Math.min(px, w.maxX));
      const closestZ = Math.max(w.minZ, Math.min(pz, w.maxZ));
      const dx = px - closestX;
      const dz = pz - closestZ;
      const distSq = dx * dx + dz * dz;

      if (distSq < radius * radius) {
        const dist = Math.sqrt(distSq);
        if (dist > 0.0001) {
          const push = radius - dist;
          px += (dx / dist) * push;
          pz += (dz / dist) * push;
        } else {
          // Inside AABB fallback: push out along shallowest axis
          const leftPen = Math.abs(px - w.minX);
          const rightPen = Math.abs(w.maxX - px);
          const topPen = Math.abs(pz - w.minZ);
          const botPen = Math.abs(w.maxZ - pz);
          const minPen = Math.min(leftPen, rightPen, topPen, botPen);
          if (minPen === leftPen) px = w.minX - radius;
          else if (minPen === rightPen) px = w.maxX + radius;
          else if (minPen === topPen) pz = w.minZ - radius;
          else pz = w.maxZ + radius;
        }
      }
    }
  }

  return { x: px, z: pz };
}

export interface GuideWaypoint {
  x: number;
  z: number;
  yaw?: number;
}

/**
 * Computes shortest path from player's current world position to the active checkpoint door.
 */
export function computeGuidePath(
  fromX: number,
  fromZ: number,
  targetCheckpoint: number,
): GuideWaypoint[] {
  const door = CHECKPOINT_DOORS.find((d) => d.id === targetCheckpoint);
  if (!door || !door.fromCell) return [];

  const waypoints: GuideWaypoint[] = [];

  // If still in lobby (z > -4.0), route through lobby portal (0, -4.0) to cell (0,0)
  let startCell: CellCoord;
  if (fromZ > -4.0) {
    waypoints.push({ x: 0, z: -2.0 });
    waypoints.push({ x: 0, z: -4.2 });
    startCell = { col: 0, row: 0 };
  } else {
    startCell = worldToCell(fromX, fromZ);
    // Clamp to nearest valid maze cell if slightly off
    if (!MAZE_DATA.adjacency.has(cellKey(startCell.col, startCell.row))) {
      let bestDist = Infinity;
      for (const c of MAZE_DATA.cells) {
        const d = (c.x - fromX) ** 2 + (c.z - fromZ) ** 2;
        if (d < bestDist) {
          bestDist = d;
          startCell = { col: c.col, row: c.row };
        }
      }
    }
  }

  const targetKey = cellKey(door.fromCell.col, door.fromCell.row);
  const startKey = cellKey(startCell.col, startCell.row);

  if (startKey !== targetKey) {
    const queue: CellCoord[] = [startCell];
    const parent = new Map<string, CellCoord | null>();
    parent.set(startKey, null);

    while (queue.length > 0) {
      const curr = queue.shift()!;
      const currK = cellKey(curr.col, curr.row);
      if (currK === targetKey) break;
      const neighbors = MAZE_DATA.adjacency.get(currK) ?? [];
      for (const next of neighbors) {
        const nk = cellKey(next.col, next.row);
        if (!parent.has(nk)) {
          parent.set(nk, curr);
          queue.push(next);
        }
      }
    }

    const cellPath: CellCoord[] = [];
    let trace: CellCoord | null | undefined = door.fromCell;
    while (trace) {
      cellPath.push(trace);
      trace = parent.get(cellKey(trace.col, trace.row));
    }
    cellPath.reverse();

    // Skip start cell center if we're already inside it and have further cells
    const startIdx = cellPath.length > 1 ? 1 : 0;
    for (let i = startIdx; i < cellPath.length; i++) {
      const pt = cellToWorld(cellPath[i].col, cellPath[i].row);
      waypoints.push({ x: pt.x, z: pt.z });
    }
  }

  // Final precise stop right in front of the checkpoint door
  waypoints.push({
    x: door.approachX,
    z: door.approachZ,
    yaw: door.approachYaw,
  });

  return waypoints;
}
