const STAGE_W = 1280;
const STAGE_H = 720;
const TILE = 32;
const GRID_X = 64;
const GRID_Y = 80;
const COLS = 36;
const ROWS = 18;
const HUD_TOP = 80;
const HUD_BOTTOM = 64;
const PLAYER_SPEED = 128;
const PREDATOR_SPEED = 116;
const GLOAM_CHASE_SPEED = 134;
const DRIFTER_SPEED = 64;
const SONAR_COOLDOWN = 1.5;
const INK_COOLDOWN = 8;
const INK_DURATION = 3;
const INK_RADIUS = 80;
const FLARE_INTERVAL = 7;
const FLARE_CHARGE = 0.5;
const FLARE_BLOOM = 1;
const FLARE_RADIUS = 192;
const GLOAM_PING_INTERVAL = 4;
const GLOAM_PING_MIN_GAP = 3;
const GLOAM_HEARING = TILE * 2;

const COLORS = {
  bg: '#03060c',
  floor: '#0a1422',
  wall: '#16293d',
  wallEdge: '#24506b',
  player: '#46f0e0',
  plankton: '#b8f5c8',
  sonar: '#5ef2ff',
  lantern: '#ffd166',
  gloam: '#c46bff',
  flare: '#ff7a59',
  ink: '#0b0a1f',
  text: '#e6edf3',
  muted: '#8a94a6',
  orangePing: '#ff9b54',
};

type Dir = 'up' | 'down' | 'left' | 'right' | 'none';
type TileKind = 'wall' | 'open' | 'gate' | 'den';
type GameMode =
  | 'title'
  | 'how'
  | 'countdown'
  | 'playing'
  | 'paused'
  | 'cleared'
  | 'gameover';
type PredatorType = 'lantern' | 'gloam' | 'flare';
type PredatorState = 'den' | 'wander' | 'chase' | 'search';

interface Vec2 {
  x: number;
  y: number;
}

interface Entity {
  x: number;
  y: number;
  dir: Dir;
  desiredDir: Dir;
  speed: number;
  animTime: number;
}

interface Predator extends Entity {
  type: PredatorType;
  state: PredatorState;
  color: string;
  releaseDelay: number;
  releaseTimer: number;
  fixTile: number | null;
  lastSeenTimer: number;
  searchTimer: number;
  flareTimer: number;
  flareActive: number;
  flareCharge: number;
  detectionFlash: number;
  markedTimer: number;
  pingTimer: number;
  pingGap: number;
  speedBoostTimer: number;
  currentSpeed: number;
  disguiseFrame: number;
}

interface Drifter extends Entity {
  id: number;
  animOffset: number;
}

interface Pulse {
  type: 'player' | 'gloam' | 'orange';
  sourceId?: number;
  sourceTile: number;
  times: Map<number, number>;
  maxTime: number;
  elapsed: number;
  range: number;
  color: string;
}

interface InkCloud {
  x: number;
  y: number;
  timer: number;
}

interface AudioNote {
  freq: number;
  duration: number;
  type?: OscillatorType;
  gain?: number;
}

interface Maze {
  tiles: TileKind[];
  spawnTile: number;
  gateTile: number;
  denTiles: Set<number>;
  wrapRow: number;
}

const DIRS: Record<Exclude<Dir, 'none'>, Vec2> = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

const menuItems = ['DIVE', 'HOW TO PLAY'];
const pauseItems = ['RESUME', 'RESTART', 'QUIT TO MENU'];
const gameOverItems = ['PLAY AGAIN', 'MENU'];

const imageModules = import.meta.glob('../assets/**/*.png', {
  eager: true,
  import: 'default',
}) as Record<string, string>;

class AudioEngine {
  ctx: AudioContext | null = null;
  muted = false;

  ensure() {
    if (this.ctx) {
      return this.ctx;
    }
    const AC = window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) {
      return null;
    }
    this.ctx = new AC();
    return this.ctx;
  }

  unlock() {
    const ctx = this.ensure();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
  }

  play(notes: AudioNote[]) {
    const ctx = this.ensure();
    if (!ctx || this.muted) return;
    const start = ctx.currentTime;
    notes.forEach((note, index) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = note.type ?? 'sine';
      osc.frequency.value = note.freq;
      const noteStart = start + index * 0.045;
      const peak = note.gain ?? 0.06;
      gain.gain.setValueAtTime(0, noteStart);
      gain.gain.linearRampToValueAtTime(peak, noteStart + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, noteStart + note.duration);
      osc.connect(gain).connect(ctx.destination);
      osc.start(noteStart);
      osc.stop(noteStart + note.duration + 0.03);
    });
  }
}

function clamp(v: number, a: number, b: number) {
  return Math.max(a, Math.min(b, v));
}

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

function easeOutQuad(t: number) {
  return 1 - (1 - t) * (1 - t);
}

function dist(a: Vec2, b: Vec2) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}

function tileIndex(col: number, row: number) {
  return row * COLS + col;
}

function colRow(index: number) {
  return { col: index % COLS, row: Math.floor(index / COLS) };
}

function tileCenter(index: number): Vec2 {
  const { col, row } = colRow(index);
  return {
    x: GRID_X + col * TILE + TILE / 2,
    y: GRID_Y + row * TILE + TILE / 2,
  };
}

function pixelToTile(x: number, y: number) {
  const col = clamp(Math.floor((x - GRID_X) / TILE), 0, COLS - 1);
  const row = clamp(Math.floor((y - GRID_Y) / TILE), 0, ROWS - 1);
  return tileIndex(col, row);
}

function sameDir(a: Dir, b: Dir) {
  return a === b;
}

function oppositeDir(dir: Dir): Dir {
  if (dir === 'up') return 'down';
  if (dir === 'down') return 'up';
  if (dir === 'left') return 'right';
  if (dir === 'right') return 'left';
  return 'none';
}

function lineCircleIntersects(a: Vec2, b: Vec2, center: Vec2, radius: number) {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const t = clamp(((center.x - a.x) * abx + (center.y - a.y) * aby) / (abx * abx + aby * aby || 1), 0, 1);
  const px = a.x + abx * t;
  const py = a.y + aby * t;
  return Math.hypot(px - center.x, py - center.y) <= radius;
}

function createMaze(): Maze {
  const tiles = new Array<TileKind>(COLS * ROWS).fill('wall');
  const denTiles = new Set<number>();
  const wrapRow = 13;

  const openH = (row: number, start: number, end: number) => {
    for (let col = start; col <= end; col += 1) {
      tiles[tileIndex(col, row)] = 'open';
    }
  };
  const openV = (col: number, start: number, end: number) => {
    for (let row = start; row <= end; row += 1) {
      if (tiles[tileIndex(col, row)] === 'wall') {
        tiles[tileIndex(col, row)] = 'open';
      }
    }
  };

  [1, 3, 5, 11, 15].forEach((row) => openH(row, 2, 33));
  openH(13, 0, 35);
  openH(7, 2, 14);
  openH(7, 21, 33);
  openH(9, 2, 14);
  openH(9, 21, 33);
  openH(16, 2, 33);

  [
    [1, 3, [4, 10, 17, 25, 31]],
    [3, 5, [6, 14, 21, 29]],
    [5, 7, [8, 12, 17, 23, 27]],
    [7, 9, [6, 12, 23, 29]],
    [9, 11, [8, 14, 21, 27]],
    [11, 13, [6, 12, 17, 23, 29]],
    [13, 15, [4, 10, 17, 25, 31]],
    [15, 16, [8, 14, 21, 27]],
  ].forEach(([from, to, cols]) => {
    (cols as number[]).forEach((col) => openV(col, from as number, to as number));
  });

  openV(17, 5, 7);
  openV(18, 13, 17);
  openV(17, 13, 17);
  for (let row = 8; row <= 9; row += 1) {
    for (let col = 15; col <= 20; col += 1) {
      const idx = tileIndex(col, row);
      tiles[idx] = 'den';
      denTiles.add(idx);
    }
  }

  const gateTile = tileIndex(17, 7);
  tiles[gateTile] = 'gate';
  openV(17, 7, 8);

  const spawnTile = tileIndex(17, 15);
  return { tiles, spawnTile, gateTile, denTiles, wrapRow };
}

function getAssetFrames(folder: string, count: number, offset = 0) {
  return Array.from({ length: count }, (_, index) => {
    const key = `../assets/${folder}/${index + offset}.png`;
    const src = imageModules[key];
    if (!src) {
      throw new Error(`Missing asset: ${key}`);
    }
    const img = new Image();
    img.src = src;
    return img;
  });
}

function buildDistanceMap(maze: Maze, startTile: number, allowGate = false) {
  const distances = new Array<number>(COLS * ROWS).fill(Infinity);
  const queue = [startTile];
  distances[startTile] = 0;
  for (let i = 0; i < queue.length; i += 1) {
    const tile = queue[i];
    for (const next of getNeighbors(maze, tile, allowGate)) {
      if (distances[next] !== Infinity) continue;
      distances[next] = distances[tile] + 1;
      queue.push(next);
    }
  }
  return distances;
}

function getNeighbors(maze: Maze, tile: number, allowGate = false) {
  const { col, row } = colRow(tile);
  const neighbors: number[] = [];
  const tryAdd = (nextCol: number, nextRow: number) => {
    if (row === maze.wrapRow && ((col === 0 && nextCol === -1) || (col === COLS - 1 && nextCol === COLS))) {
      const wrapTile = tileIndex(nextCol < 0 ? COLS - 1 : 0, row);
      neighbors.push(wrapTile);
      return;
    }
    if (nextCol < 0 || nextCol >= COLS || nextRow < 0 || nextRow >= ROWS) return;
    const next = tileIndex(nextCol, nextRow);
    const kind = maze.tiles[next];
    if (kind === 'wall') return;
    if (kind === 'gate' && !allowGate) return;
    neighbors.push(next);
  };
  tryAdd(col, row - 1);
  tryAdd(col + 1, row);
  tryAdd(col, row + 1);
  tryAdd(col - 1, row);
  return neighbors;
}

function tileInVisionCircle(tile: number, center: Vec2, radius: number) {
  return dist(tileCenter(tile), center) <= radius + TILE * 0.9;
}

export class FathomGame {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  worldCanvas = document.createElement('canvas');
  worldCtx = this.worldCanvas.getContext('2d')!;
  maskCanvas = document.createElement('canvas');
  maskCtx = this.maskCanvas.getContext('2d')!;
  maze = createMaze();
  floorFrames = getAssetFrames('trench-walls', 19);
  glimmerfin = getAssetFrames('glimmerfin', 8);
  gloamfin = getAssetFrames('gloamfin', 8);
  flarefish = getAssetFrames('flarefish', 8);
  lanternjaw = getAssetFrames('lanternjaw', 16);
  flareBloom = getAssetFrames('flare-bloom', 8);
  drifterFrames = getAssetFrames('lanternjaw', 8, 8);
  mode: GameMode = 'title';
  lastFrame = 0;
  accumulator = 0;
  fixedDt = 1 / 120;
  scale = 1;
  menuIndex = 0;
  pauseIndex = 0;
  gameOverIndex = 0;
  countdown = 2.4;
  clearedTimer = 0;
  score = 0;
  depth = 1;
  lives = 3;
  brightness = 0;
  brightnessHold = 0;
  sonarReady = 0;
  inkReady = 0;
  remainingPlankton = 0;
  revealed = new Array<boolean>(COLS * ROWS).fill(false);
  litNow = new Array<number>(COLS * ROWS).fill(0);
  flareLit = new Array<number>(COLS * ROWS).fill(0);
  plankton = new Array<boolean>(COLS * ROWS).fill(false);
  player: Entity = { x: 0, y: 0, dir: 'left', desiredDir: 'left', speed: PLAYER_SPEED, animTime: 0 };
  predators: Predator[] = [];
  drifters: Drifter[] = [];
  pulses: Pulse[] = [];
  inks: InkCloud[] = [];
  keys = new Set<string>();
  audio = new AudioEngine();
  mute = false;
  drifterTimer = 8;
  drifterId = 1;
  debug = {
    forceGameOver: () => {
      this.lives = 1;
      this.catchPlayer();
    },
    startNow: () => {
      this.mode = 'playing';
      this.countdown = 0;
    },
    setPlayerTile: (col: number, row: number) => {
      const center = tileCenter(tileIndex(col, row));
      this.player.x = center.x;
      this.player.y = center.y;
    },
    setBrightness: (value: number) => {
      this.brightness = clamp(value, 0, 1);
      this.brightnessHold = 1;
      this.revealPlayerLight();
    },
    setPredatorTile: (type: PredatorType, col: number, row: number, marked = true) => {
      const predator = this.predators.find((entry) => entry.type === type);
      if (!predator) return;
      const center = tileCenter(tileIndex(col, row));
      predator.x = center.x;
      predator.y = center.y;
      predator.state = 'wander';
      predator.releaseTimer = predator.releaseDelay;
      if (marked) predator.markedTimer = 1.5;
    },
    triggerSonar: () => this.emitPlayerPulse(),
    triggerFlare: () => {
      const flare = this.predators.find((p) => p.type === 'flare');
      if (flare) {
        flare.state = 'wander';
        flare.releaseTimer = flare.releaseDelay;
        flare.flareTimer = 0;
      }
    },
    revealAll: () => {
      this.revealed.fill(true);
    },
  };

  constructor(canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D unavailable');
    }
    this.canvas = canvas;
    this.ctx = ctx;
    this.ctx.imageSmoothingEnabled = false;
    this.worldCanvas.width = STAGE_W;
    this.worldCanvas.height = STAGE_H;
    this.maskCanvas.width = STAGE_W;
    this.maskCanvas.height = STAGE_H;
    (window as typeof window & { __fathom?: typeof this.debug; __fathomGame?: FathomGame }).__fathom = this.debug;
    (window as typeof window & { __fathom?: typeof this.debug; __fathomGame?: FathomGame }).__fathomGame = this;
    this.attachEvents();
    this.resetRun();
    this.mode = 'title';
  }

  attachEvents() {
    window.addEventListener('resize', () => this.layout());
    window.addEventListener('keydown', (event) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' ', 'Escape'].includes(event.key)) {
        event.preventDefault();
      }
      this.audio.unlock();
      if (event.key.toLowerCase() === 'm') {
        this.audio.muted = !this.audio.muted;
        return;
      }
      this.keys.add(event.key);
      this.handleImmediateKey(event.key);
    });
    window.addEventListener('keyup', (event) => {
      this.keys.delete(event.key);
    });
    this.layout();
  }

  layout() {
    const scale = Math.min(window.innerWidth / STAGE_W, window.innerHeight / STAGE_H);
    this.scale = scale;
    this.canvas.style.width = `${Math.floor(STAGE_W * scale)}px`;
    this.canvas.style.height = `${Math.floor(STAGE_H * scale)}px`;
  }

  start() {
    requestAnimationFrame((t) => this.frame(t));
  }

  frame(time: number) {
    if (!this.lastFrame) this.lastFrame = time;
    const dt = Math.min(0.05, (time - this.lastFrame) / 1000);
    this.lastFrame = time;
    this.accumulator += dt;
    while (this.accumulator >= this.fixedDt) {
      this.update(this.fixedDt);
      this.accumulator -= this.fixedDt;
    }
    this.render();
    requestAnimationFrame((t) => this.frame(t));
  }

  resetRun() {
    this.score = 0;
    this.depth = 1;
    this.lives = 3;
    this.startDepth();
  }

  startDepth() {
    this.revealed.fill(false);
    this.litNow.fill(0);
    this.flareLit.fill(0);
    this.brightness = 0;
    this.brightnessHold = 0;
    this.sonarReady = 0;
    this.inkReady = 0;
    this.pulses = [];
    this.inks = [];
    this.drifters = [];
    this.drifterTimer = 6;
    this.populatePlankton();
    this.resetLife(true);
  }

  resetLife(fullDepth = false) {
    const spawn = tileCenter(this.maze.spawnTile);
    this.player = {
      x: spawn.x,
      y: spawn.y,
      dir: 'left',
      desiredDir: 'left',
      speed: PLAYER_SPEED,
      animTime: 0,
    };
    this.predators = this.makePredators();
    this.pulses = [];
    this.inks = [];
    this.drifters = [];
    this.countdown = fullDepth ? 2.4 : 2;
    this.revealPlayerLight();
    this.mode = 'countdown';
  }

  populatePlankton() {
    this.plankton.fill(false);
    this.remainingPlankton = 0;
    for (let i = 0; i < this.maze.tiles.length; i += 1) {
      const kind = this.maze.tiles[i];
      const { col, row } = colRow(i);
      const wrapEdge = row === this.maze.wrapRow && (col === 0 || col === COLS - 1);
      if (kind === 'open' && !wrapEdge) {
        this.plankton[i] = true;
        this.remainingPlankton += 1;
      }
    }
    this.plankton[this.maze.spawnTile] = false;
    this.remainingPlankton -= 1;
  }

  makePredators(): Predator[] {
    const denPositions = [tileIndex(16, 8), tileIndex(18, 8), tileIndex(17, 9)];
    const types: [PredatorType, number, string][] = [
      ['lantern', 0, COLORS.lantern],
      ['gloam', 5, COLORS.gloam],
      ['flare', 10, COLORS.flare],
    ];
    return types.map(([type, delay, color], idx) => {
      const center = tileCenter(denPositions[idx]);
      return {
        type,
        color,
        releaseDelay: delay,
        releaseTimer: 0,
        state: 'den',
        x: center.x,
        y: center.y,
        dir: 'up',
        desiredDir: 'up',
        speed: PREDATOR_SPEED,
        currentSpeed: PREDATOR_SPEED,
        animTime: Math.random(),
        fixTile: null,
        lastSeenTimer: 0,
        searchTimer: 0,
        flareTimer: type === 'flare' ? FLARE_INTERVAL : 0,
        flareActive: 0,
        flareCharge: 0,
        detectionFlash: 0,
        markedTimer: 0,
        pingTimer: type === 'gloam' ? GLOAM_PING_INTERVAL : 0,
        pingGap: GLOAM_PING_MIN_GAP,
        speedBoostTimer: 0,
        disguiseFrame: 0,
      };
    });
  }

  handleImmediateKey(key: string) {
    const lower = key.toLowerCase();
    if (this.mode === 'title') {
      if (lower === 'arrowup' || lower === 'w') this.menuIndex = (this.menuIndex + menuItems.length - 1) % menuItems.length;
      if (lower === 'arrowdown' || lower === 's') this.menuIndex = (this.menuIndex + 1) % menuItems.length;
      if (lower === 'enter' || key === ' ') {
        if (this.menuIndex === 0) {
          this.resetRun();
        } else {
          this.mode = 'how';
        }
      }
      return;
    }
    if (this.mode === 'how') {
      if (lower === 'escape' || lower === 'enter' || key === ' ') this.mode = 'title';
      return;
    }
    if (this.mode === 'paused') {
      if (lower === 'arrowup' || lower === 'w') this.pauseIndex = (this.pauseIndex + pauseItems.length - 1) % pauseItems.length;
      if (lower === 'arrowdown' || lower === 's') this.pauseIndex = (this.pauseIndex + 1) % pauseItems.length;
      if (lower === 'escape' || lower === 'p') {
        this.mode = 'playing';
      }
      if (lower === 'enter' || key === ' ') {
        if (this.pauseIndex === 0) this.mode = 'playing';
        if (this.pauseIndex === 1) this.resetRun();
        if (this.pauseIndex === 2) this.mode = 'title';
      }
      return;
    }
    if (this.mode === 'gameover') {
      if (lower === 'arrowup' || lower === 'w') this.gameOverIndex = (this.gameOverIndex + gameOverItems.length - 1) % gameOverItems.length;
      if (lower === 'arrowdown' || lower === 's') this.gameOverIndex = (this.gameOverIndex + 1) % gameOverItems.length;
      if (lower === 'enter' || key === ' ') {
        if (this.gameOverIndex === 0) this.resetRun();
        else this.mode = 'title';
      }
      return;
    }
    if (this.mode === 'playing') {
      if (lower === 'escape' || lower === 'p') {
        this.pauseIndex = 0;
        this.mode = 'paused';
        return;
      }
      if (key === ' ') this.emitPlayerPulse();
      if (lower === 'shift') this.emitInk();
    }
  }

  update(dt: number) {
    if (this.mode === 'countdown') {
      this.revealPlayerLight();
      this.countdown -= dt;
      if (this.countdown <= 0) this.mode = 'playing';
      return;
    }
    if (this.mode === 'cleared') {
      this.clearedTimer -= dt;
      if (this.clearedTimer <= 0) {
        this.depth += 1;
        this.startDepth();
      }
      return;
    }
    if (this.mode !== 'playing') {
      return;
    }

    this.sonarReady = Math.max(0, this.sonarReady - dt);
    this.inkReady = Math.max(0, this.inkReady - dt);
    this.drifterTimer -= dt;
    if (this.drifterTimer <= 0 && this.drifters.length < 2 && this.remainingPlankton > 0) {
      this.spawnDrifter();
      this.drifterTimer = 25;
    }

    if (this.brightnessHold > 0) {
      this.brightnessHold -= dt;
    } else {
      this.brightness *= 0.5 ** (dt / 0.9);
    }
    this.brightness = clamp(this.brightness, 0, 1);

    this.updatePlayer(dt);
    this.updatePulses(dt);
    this.updateInks(dt);
    this.updateDrifters(dt);
    this.updatePredators(dt);
    this.revealPlayerLight();
    this.checkCollisions();
  }

  currentVisionRadius() {
    return 192 + 128 * this.brightness;
  }

  currentLightRadius() {
    return 96 + 64 * this.brightness;
  }

  currentLanternSense() {
    return 128 + 192 * this.brightness;
  }

  sonarRange() {
    return Math.max(5, 9 - (this.depth - 1));
  }

  predatorScale() {
    return Math.min(1.4, 1 + 0.08 * (this.depth - 1));
  }

  setDesiredDirFromKeys() {
    if (this.keys.has('ArrowUp') || this.keys.has('w') || this.keys.has('W')) this.player.desiredDir = 'up';
    else if (this.keys.has('ArrowDown') || this.keys.has('s') || this.keys.has('S')) this.player.desiredDir = 'down';
    else if (this.keys.has('ArrowLeft') || this.keys.has('a') || this.keys.has('A')) this.player.desiredDir = 'left';
    else if (this.keys.has('ArrowRight') || this.keys.has('d') || this.keys.has('D')) this.player.desiredDir = 'right';
  }

  updatePlayer(dt: number) {
    this.setDesiredDirFromKeys();
    this.moveCorridorEntity(this.player, dt, false);
    const tile = pixelToTile(this.player.x, this.player.y);
    if (this.plankton[tile]) {
      this.plankton[tile] = false;
      this.remainingPlankton -= 1;
      this.score += 10;
      this.brightness = clamp(this.brightness + 0.34, 0, 1);
      this.brightnessHold = 1;
      this.audio.play([
        { freq: 700, duration: 0.08, type: 'triangle', gain: 0.045 },
        { freq: 920, duration: 0.1, type: 'triangle', gain: 0.03 },
      ]);
      if (this.remainingPlankton <= 0) {
        this.score += 500;
        this.mode = 'cleared';
        this.clearedTimer = 2.5;
        this.audio.play([
          { freq: 440, duration: 0.15, type: 'sine', gain: 0.05 },
          { freq: 660, duration: 0.18, type: 'sine', gain: 0.05 },
          { freq: 880, duration: 0.22, type: 'sine', gain: 0.04 },
        ]);
      }
    }
  }

  emitPlayerPulse() {
    if (this.mode !== 'playing' || this.sonarReady > 0) return;
    this.sonarReady = SONAR_COOLDOWN;
    const sourceTile = pixelToTile(this.player.x, this.player.y);
    this.pulses.push(this.makePulse(sourceTile, this.sonarRange(), 'player', COLORS.sonar));
    this.audio.play([
      { freq: 260, duration: 0.18, type: 'sine', gain: 0.04 },
      { freq: 410, duration: 0.22, type: 'sine', gain: 0.035 },
    ]);
  }

  emitInk() {
    if (this.mode !== 'playing' || this.inkReady > 0) return;
    this.inkReady = INK_COOLDOWN;
    this.inks.push({ x: this.player.x, y: this.player.y, timer: INK_DURATION });
    this.audio.play([{ freq: 180, duration: 0.24, type: 'sawtooth', gain: 0.04 }]);
  }

  spawnDrifter() {
    const center = tileCenter(this.maze.gateTile);
    this.drifters.push({
      id: this.drifterId += 1,
      x: center.x,
      y: center.y,
      dir: 'left',
      desiredDir: 'left',
      speed: DRIFTER_SPEED,
      animTime: 0,
      animOffset: Math.random(),
    });
  }

  updateDrifters(dt: number) {
    for (const drifter of this.drifters) {
      drifter.speed = DRIFTER_SPEED;
      this.moveCorridorEntity(drifter, dt, false, true);
      drifter.animTime += dt;
    }
    this.drifters = this.drifters.filter((drifter) => {
      if (dist(drifter, this.player) < 18) {
        this.score += 200;
        this.audio.play([
          { freq: 660, duration: 0.1, type: 'sine', gain: 0.05 },
          { freq: 990, duration: 0.14, type: 'sine', gain: 0.04 },
        ]);
        return false;
      }
      return true;
    });
  }

  updatePredators(dt: number) {
    for (const predator of this.predators) {
      predator.animTime += dt;
      predator.markedTimer = Math.max(0, predator.markedTimer - dt);
      predator.detectionFlash = Math.max(0, predator.detectionFlash - dt);
      predator.pingGap += dt;
      const scale = this.predatorScale();

      if (predator.state === 'den') {
        predator.releaseTimer += dt;
        if (predator.releaseTimer >= predator.releaseDelay) {
          predator.state = 'wander';
          predator.fixTile = null;
        }
      }

      if (predator.type === 'lantern') {
        predator.speed = (predator.state === 'wander' ? DRIFTER_SPEED : PREDATOR_SPEED) * scale;
      } else if (predator.type === 'gloam') {
        if (predator.state === 'chase') {
          if (predator.speedBoostTimer > 0) {
            predator.speedBoostTimer -= dt;
            predator.currentSpeed = lerp(115 * scale, GLOAM_CHASE_SPEED * scale, easeOutQuad(1 - predator.speedBoostTimer / 2));
          } else {
            predator.currentSpeed = GLOAM_CHASE_SPEED * scale;
          }
          predator.speed = predator.currentSpeed;
        } else {
          predator.speed = PREDATOR_SPEED * scale;
        }
      } else {
        predator.speed = PREDATOR_SPEED * scale;
      }

      if (predator.type === 'flare') {
        if (predator.state === 'wander') {
          if (predator.flareCharge > 0) {
            predator.flareCharge -= dt;
            if (predator.flareCharge <= 0) {
              predator.flareActive = FLARE_BLOOM;
              this.audio.play([{ freq: 320, duration: 0.3, type: 'sawtooth', gain: 0.04 }]);
            }
          } else if (predator.flareActive > 0) {
            predator.flareActive -= dt;
          } else {
            predator.flareTimer -= dt;
            if (predator.flareTimer <= 0) {
              predator.flareCharge = FLARE_CHARGE;
              predator.flareTimer = FLARE_INTERVAL;
            }
          }
        } else {
          predator.flareCharge = 0;
          predator.flareActive = 0;
        }
      }

      if (predator.type === 'gloam' && predator.state !== 'den') {
        const hearing = dist(predator, this.player) <= GLOAM_HEARING;
        if (hearing) {
          if (predator.fixTile !== pixelToTile(this.player.x, this.player.y)) {
            this.acquirePredator(predator, pixelToTile(this.player.x, this.player.y));
          }
          predator.pingTimer = GLOAM_PING_INTERVAL;
        } else {
          predator.pingTimer -= dt;
          if (predator.pingTimer <= 0 && predator.pingGap >= GLOAM_PING_MIN_GAP) {
            this.emitGloamPing(predator, 'gloam');
            predator.pingTimer = GLOAM_PING_INTERVAL;
            predator.pingGap = 0;
          }
        }
      }

      if (predator.state !== 'den') {
        this.sensePredator(predator);
        if (predator.fixTile !== null && predator.state !== 'search') {
          predator.state = 'chase';
        }
        if (predator.state === 'search') {
          predator.searchTimer -= dt;
          if (predator.searchTimer <= 0) {
            predator.state = 'wander';
            predator.fixTile = null;
          }
        }
        if (predator.state === 'chase' && predator.fixTile !== null) {
          const currentTile = pixelToTile(predator.x, predator.y);
          if (currentTile === predator.fixTile && dist(predator, tileCenter(currentTile)) < 5) {
            if (predator.type === 'gloam') {
              predator.state = 'search';
              predator.searchTimer = 5;
              if (predator.pingGap >= GLOAM_PING_MIN_GAP) {
                predator.pingTimer = 1.2;
              }
            } else {
              predator.lastSeenTimer -= dt;
              if (predator.lastSeenTimer <= 0) {
                predator.state = 'wander';
                predator.fixTile = null;
                if (predator.type === 'flare') {
                  predator.flareTimer = FLARE_INTERVAL;
                }
              }
            }
          }
        }
        this.movePredator(predator, dt);
      }
    }
  }

  movePredator(predator: Predator, dt: number) {
    const tile = pixelToTile(predator.x, predator.y);
    const atCenter = dist(predator, tileCenter(tile)) < 2.5;
    if (atCenter) {
      if (predator.state === 'wander' || predator.state === 'search') {
        predator.desiredDir = this.pickWanderDirection(tile, predator.dir);
      } else if (predator.fixTile !== null) {
        predator.desiredDir = this.directionToward(predator, predator.fixTile);
      }
    }
    const beforeDir = predator.dir;
    this.moveCorridorEntity(predator, dt, true, predator.type === 'lantern' && predator.state === 'wander');
    if (
      predator.type === 'gloam' &&
      predator.state === 'chase' &&
      beforeDir !== predator.dir &&
      beforeDir !== 'none' &&
      predator.dir !== oppositeDir(beforeDir)
    ) {
      predator.speedBoostTimer = 2;
      predator.currentSpeed = 115 * this.predatorScale();
    }
  }

  directionToward(predator: Predator, targetTile: number): Dir {
    const start = pixelToTile(predator.x, predator.y);
    const distances = buildDistanceMap(this.maze, targetTile, true);
    const candidates = getNeighbors(this.maze, start, true)
      .map((next) => {
        const c = colRow(start);
        const n = colRow(next);
        let dir: Dir = 'none';
        if (n.col > c.col || (c.col === COLS - 1 && n.col === 0)) dir = 'right';
        else if (n.col < c.col || (c.col === 0 && n.col === COLS - 1)) dir = 'left';
        else if (n.row > c.row) dir = 'down';
        else if (n.row < c.row) dir = 'up';
        return { next, dist: distances[next], dir };
      })
      .filter((entry) => Number.isFinite(entry.dist))
      .sort((a, b) => a.dist - b.dist);
    return candidates[0]?.dir ?? predator.dir;
  }

  pickWanderDirection(tile: number, currentDir: Dir) {
    const options = getNeighbors(this.maze, tile, true)
      .map((next) => {
        const c = colRow(tile);
        const n = colRow(next);
        if (n.col > c.col || (c.col === COLS - 1 && n.col === 0)) return 'right';
        if (n.col < c.col || (c.col === 0 && n.col === COLS - 1)) return 'left';
        if (n.row > c.row) return 'down';
        return 'up';
      }) as Dir[];
    const filtered = options.filter((dir) => dir !== oppositeDir(currentDir));
    const pool = filtered.length > 0 ? filtered : options;
    return pool[Math.floor(Math.random() * pool.length)] ?? currentDir;
  }

  sensePredator(predator: Predator) {
    const playerTile = pixelToTile(this.player.x, this.player.y);
    const playerPos = { x: this.player.x, y: this.player.y };
    const blockedByInk = this.inks.some((ink) => dist(predator, ink) <= INK_RADIUS || lineCircleIntersects(predator, playerPos, ink, INK_RADIUS));
    if (predator.type === 'gloam') {
      return;
    }
    const senseRange = this.currentLanternSense();
    const canSee = !blockedByInk && dist(predator, playerPos) <= senseRange && this.hasLineOfSight(predator, playerPos);
    const flareHit =
      predator.type === 'flare' &&
      predator.flareActive > 0 &&
      !blockedByInk &&
      dist(predator, playerPos) <= FLARE_RADIUS;
    if (canSee || flareHit) {
      this.acquirePredator(predator, playerTile);
      predator.lastSeenTimer = 2;
    } else if (predator.fixTile !== null && predator.state === 'chase' && predator.type !== 'gloam') {
      predator.lastSeenTimer -= this.fixedDt;
      if (predator.lastSeenTimer <= 0) {
        predator.fixTile = playerTile;
      }
    }
  }

  acquirePredator(predator: Predator, tile: number) {
    const changed = predator.fixTile !== tile || predator.state !== 'chase';
    predator.fixTile = tile;
    predator.state = 'chase';
    if (changed && predator.type !== 'lantern') {
      predator.detectionFlash = 0.5;
      this.audio.play([
        { freq: predator.type === 'gloam' ? 300 : 220, duration: 0.12, type: 'square', gain: 0.05 },
        { freq: predator.type === 'gloam' ? 420 : 330, duration: 0.16, type: 'triangle', gain: 0.04 },
      ]);
    }
  }

  emitGloamPing(predator: Predator, kind: 'gloam' | 'orange') {
    const sourceTile = pixelToTile(predator.x, predator.y);
    this.pulses.push(this.makePulse(sourceTile, 9, kind === 'gloam' ? 'gloam' : 'orange', kind === 'gloam' ? COLORS.gloam : COLORS.orangePing, predator));
    this.audio.play([{ freq: kind === 'gloam' ? 180 : 260, duration: 0.2, type: 'triangle', gain: 0.035 }]);
  }

  makePulse(sourceTile: number, range: number, type: 'player' | 'gloam' | 'orange', color: string, predator?: Predator): Pulse {
    const times = new Map<number, number>();
    const queue = [sourceTile];
    times.set(sourceTile, 0);
    for (let i = 0; i < queue.length; i += 1) {
      const tile = queue[i];
      const t = times.get(tile)!;
      if (t >= range) continue;
      for (const next of getNeighbors(this.maze, tile, true)) {
        if (!times.has(next)) {
          times.set(next, t + 1);
          queue.push(next);
        }
      }
    }
    return {
      type,
      sourceId: predator ? this.predators.indexOf(predator) : undefined,
      sourceTile,
      times,
      maxTime: range * 0.11,
      elapsed: 0,
      range,
      color,
    };
  }

  updatePulses(dt: number) {
    const playerTile = pixelToTile(this.player.x, this.player.y);
    for (const pulse of this.pulses) {
      pulse.elapsed += dt;
      for (const [tile, steps] of pulse.times.entries()) {
        const arrival = steps * 0.11;
        if (pulse.elapsed >= arrival && pulse.type === 'player') {
          this.revealed[tile] = true;
          for (const neighbor of getNeighbors(this.maze, tile, true)) this.revealed[neighbor] = true;
          const center = tileCenter(tile);
          this.predators.forEach((predator) => {
            if (predator.type === 'lantern') return;
            if (pixelToTile(predator.x, predator.y) === tile) predator.markedTimer = 1.5;
          });
          if (pixelToTile(this.player.x, this.player.y) === tile) {
            void center;
          }
        }
        if (pulse.type === 'player') {
          this.predators.forEach((predator) => {
            if (predator.type === 'gloam' && pixelToTile(predator.x, predator.y) === tile && pulse.elapsed >= arrival) {
              this.acquirePredator(predator, playerTile);
            }
          });
        } else {
          this.predators.forEach((predator) => {
            if (predator.type === 'gloam' && pixelToTile(predator.x, predator.y) === pulse.sourceTile) {
              return;
            }
          });
          if (pulse.elapsed >= arrival && tile === playerTile) {
            const gloam = this.predators.find((p) => p.type === 'gloam' && pixelToTile(p.x, p.y) === pulse.sourceTile);
            if (gloam) this.acquirePredator(gloam, playerTile);
          }
        }
      }
    }
    this.pulses = this.pulses.filter((pulse) => pulse.elapsed <= pulse.maxTime + 1.5);
  }

  updateInks(dt: number) {
    this.inks.forEach((ink) => {
      ink.timer -= dt;
    });
    this.inks = this.inks.filter((ink) => ink.timer > 0);
  }

  revealPlayerLight() {
    this.litNow.fill(0);
    this.flareLit.fill(0);
    const lightR = this.currentLightRadius();
    const playerPos = { x: this.player.x, y: this.player.y };
    for (let tile = 0; tile < this.maze.tiles.length; tile += 1) {
      const kind = this.maze.tiles[tile];
      if (kind === 'wall' || kind === 'open' || kind === 'gate' || kind === 'den') {
        const center = tileCenter(tile);
        const d = dist(playerPos, center);
        if (d <= lightR && this.hasLineOfSight(playerPos, center)) {
          this.revealed[tile] = true;
          this.litNow[tile] = Math.max(this.litNow[tile], 1 - d / (lightR + 1));
          if (kind !== 'wall') {
            for (const neighbor of this.cardinalTiles(tile)) {
              if (this.maze.tiles[neighbor] === 'wall') {
                this.revealed[neighbor] = true;
                this.litNow[neighbor] = Math.max(this.litNow[neighbor], 0.7 - d / (lightR + 1));
              }
            }
          }
        }
      }
    }
    for (const pulse of this.pulses) {
      if (pulse.type !== 'player') continue;
      for (const [tile, steps] of pulse.times.entries()) {
        const arrival = steps * 0.11;
        const delta = pulse.elapsed - arrival;
        if (delta >= 0 && delta <= 1.5) {
          this.litNow[tile] = Math.max(this.litNow[tile], 0.85 - delta * 0.35);
        }
      }
    }
    for (const predator of this.predators) {
      if (predator.type === 'flare' && (predator.flareCharge > 0 || predator.flareActive > 0)) {
        const center = { x: predator.x, y: predator.y };
        const radius = FLARE_RADIUS;
        for (let tile = 0; tile < this.maze.tiles.length; tile += 1) {
          const d = dist(center, tileCenter(tile));
          if (d <= radius) {
            this.revealed[tile] = true;
            this.flareLit[tile] = Math.max(this.flareLit[tile], predator.flareActive > 0 ? 1 : 0.55);
          }
        }
      }
    }
  }

  hasLineOfSight(a: Vec2, b: Vec2) {
    const steps = Math.ceil(dist(a, b) / 8);
    for (let i = 1; i < steps; i += 1) {
      const t = i / steps;
      const x = lerp(a.x, b.x, t);
      const y = lerp(a.y, b.y, t);
      const tile = pixelToTile(x, y);
      if (this.maze.tiles[tile] === 'wall') return false;
    }
    return true;
  }

  cardinalTiles(tile: number) {
    const { col, row } = colRow(tile);
    const result: number[] = [];
    if (row > 0) result.push(tileIndex(col, row - 1));
    if (col < COLS - 1) result.push(tileIndex(col + 1, row));
    if (row < ROWS - 1) result.push(tileIndex(col, row + 1));
    if (col > 0) result.push(tileIndex(col - 1, row));
    return result;
  }

  moveCorridorEntity(entity: Entity, dt: number, allowGate: boolean, wandering = false) {
    const currentTile = pixelToTile(entity.x, entity.y);
    const currentCenter = tileCenter(currentTile);
    const close = dist(entity, currentCenter) <= 2.5;
    const tryDir = (dir: Dir) => {
      if (dir === 'none') return false;
      const next = this.tileInDirection(currentTile, dir);
      if (next === null) return false;
      const kind = this.maze.tiles[next];
      if (kind === 'wall') return false;
      if (kind === 'gate' && !allowGate) return false;
      if (kind === 'den' && !allowGate) return false;
      entity.dir = dir;
      return true;
    };
    if (entity.dir !== 'none' && entity.desiredDir === oppositeDir(entity.dir)) {
      entity.dir = entity.desiredDir;
    } else if (close) {
      entity.x = currentCenter.x;
      entity.y = currentCenter.y;
      if (entity.desiredDir !== entity.dir && tryDir(entity.desiredDir)) {
        // turn taken
      } else if (!tryDir(entity.dir) && wandering) {
        entity.dir = this.pickWanderDirection(currentTile, entity.dir);
      } else if (!tryDir(entity.dir)) {
        entity.dir = 'none';
      }
    }
    if (entity.dir === 'none') return;
    const vector = DIRS[entity.dir];
    entity.x += vector.x * entity.speed * dt;
    entity.y += vector.y * entity.speed * dt;
    if (entity.y > GRID_Y + this.maze.wrapRow * TILE && entity.y < GRID_Y + (this.maze.wrapRow + 1) * TILE) {
      if (entity.x < GRID_X - TILE / 2) entity.x = GRID_X + (COLS - 0.5) * TILE;
      if (entity.x > GRID_X + (COLS - 0.5) * TILE) entity.x = GRID_X - TILE / 2;
    }
  }

  tileInDirection(tile: number, dir: Dir) {
    const { col, row } = colRow(tile);
    if (dir === 'left') {
      if (row === this.maze.wrapRow && col === 0) return tileIndex(COLS - 1, row);
      if (col === 0) return null;
      return tileIndex(col - 1, row);
    }
    if (dir === 'right') {
      if (row === this.maze.wrapRow && col === COLS - 1) return tileIndex(0, row);
      if (col === COLS - 1) return null;
      return tileIndex(col + 1, row);
    }
    if (dir === 'up') {
      if (row === 0) return null;
      return tileIndex(col, row - 1);
    }
    if (dir === 'down') {
      if (row === ROWS - 1) return null;
      return tileIndex(col, row + 1);
    }
    return null;
  }

  checkCollisions() {
    for (const predator of this.predators) {
      if (predator.state === 'den') continue;
      if (dist(predator, this.player) < 18) {
        this.catchPlayer();
        return;
      }
    }
  }

  catchPlayer() {
    this.audio.play([
      { freq: 180, duration: 0.2, type: 'square', gain: 0.05 },
      { freq: 120, duration: 0.3, type: 'sawtooth', gain: 0.04 },
    ]);
    this.lives -= 1;
    if (this.lives <= 0) {
      this.mode = 'gameover';
      this.gameOverIndex = 0;
    } else {
      this.resetLife();
    }
  }

  render() {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, STAGE_W, STAGE_H);
    this.drawBackdrop(ctx);
    if (this.mode === 'title') {
      this.drawTrenchScene(ctx, true);
      this.drawTitle(ctx);
      return;
    }
    if (this.mode === 'how') {
      this.drawTrenchScene(ctx, true);
      this.drawHowTo(ctx);
      return;
    }
    this.drawTrenchScene(ctx, false);
    if (this.mode === 'countdown') this.drawCountdown(ctx);
    if (this.mode === 'paused') this.drawPause(ctx);
    if (this.mode === 'cleared') this.drawCleared(ctx);
    if (this.mode === 'gameover') this.drawGameOver(ctx);
  }

  drawBackdrop(ctx: CanvasRenderingContext2D) {
    const gradient = ctx.createLinearGradient(0, 0, 0, STAGE_H);
    gradient.addColorStop(0, '#071120');
    gradient.addColorStop(1, COLORS.bg);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, STAGE_W, STAGE_H);
    for (let i = 0; i < 36; i += 1) {
      ctx.fillStyle = `rgba(94,242,255,${0.02 + (i % 7) * 0.004})`;
      ctx.beginPath();
      ctx.arc(80 + (i * 73) % STAGE_W, 40 + (i * 97) % STAGE_H, 1 + (i % 3), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  drawTrenchScene(ctx: CanvasRenderingContext2D, attractMode: boolean) {
    this.drawTerrainMasked();
    ctx.drawImage(this.worldCanvas, 0, 0);
    this.drawEntities(ctx, attractMode);
    this.drawEffects(ctx);
    if (!attractMode) {
      this.drawHud(ctx);
    }
  }

  drawTerrainMasked() {
    const wctx = this.worldCtx;
    const mctx = this.maskCtx;
    wctx.clearRect(0, 0, STAGE_W, STAGE_H);
    mctx.clearRect(0, 0, STAGE_W, STAGE_H);
    const playerPos = { x: this.player.x, y: this.player.y };
    const vision = this.currentVisionRadius();

    for (let tile = 0; tile < this.maze.tiles.length; tile += 1) {
      const kind = this.maze.tiles[tile];
      const { col, row } = colRow(tile);
      const x = GRID_X + col * TILE;
      const y = GRID_Y + row * TILE;
      const flareLevel = this.flareLit[tile];
      const litLevel = Math.max(this.litNow[tile], flareLevel);
      const remembered = this.revealed[tile];
      let frame = 17;
      if (kind === 'open' || kind === 'den') frame = 16;
      if (kind === 'gate') frame = 18;
      if (kind === 'wall') {
        let mask = 0;
        const north = row > 0 && this.maze.tiles[tileIndex(col, row - 1)] === 'wall';
        const east = col < COLS - 1 && this.maze.tiles[tileIndex(col + 1, row)] === 'wall';
        const south = row < ROWS - 1 && this.maze.tiles[tileIndex(col, row + 1)] === 'wall';
        const west = col > 0 && this.maze.tiles[tileIndex(col - 1, row)] === 'wall';
        if (north) mask |= 1;
        if (east) mask |= 2;
        if (south) mask |= 4;
        if (west) mask |= 8;
        frame = mask;
      }

      if (!remembered && flareLevel <= 0 && litLevel <= 0) {
        wctx.drawImage(this.floorFrames[17], x, y, TILE, TILE);
      } else {
        wctx.fillStyle =
          kind === 'wall'
            ? flareLevel > 0 || litLevel > 0
              ? 'rgba(22,41,61,0.95)'
              : 'rgba(22,41,61,0.42)'
            : flareLevel > 0 || litLevel > 0
              ? 'rgba(10,20,34,0.92)'
              : 'rgba(10,20,34,0.34)';
        wctx.fillRect(x, y, TILE, TILE);
        wctx.save();
        const alpha = flareLevel > 0 ? 1 : litLevel > 0 ? 1 : 0.32;
        wctx.globalAlpha = alpha;
        wctx.drawImage(this.floorFrames[frame], x, y, TILE, TILE);
        wctx.restore();
      }

      if (kind !== 'wall' && this.plankton[tile] && (remembered || litLevel > 0 || flareLevel > 0)) {
        const center = tileCenter(tile);
        const plankAlpha = flareLevel > 0 ? 1 : litLevel > 0 ? 1 : 0.3;
        wctx.fillStyle = `rgba(184,245,200,${plankAlpha})`;
        wctx.shadowColor = 'rgba(184,245,200,0.5)';
        wctx.shadowBlur = 12;
        wctx.beginPath();
        wctx.arc(center.x, center.y, 3.4, 0, Math.PI * 2);
        wctx.fill();
        wctx.shadowBlur = 0;
      }
    }

    mctx.fillStyle = '#fff';
    mctx.beginPath();
    mctx.arc(playerPos.x, playerPos.y, vision, 0, Math.PI * 2);
    mctx.fill();
    for (const predator of this.predators) {
      if (predator.type === 'flare' && (predator.flareCharge > 0 || predator.flareActive > 0)) {
        mctx.save();
        mctx.globalAlpha = predator.flareActive > 0 ? 1 : 0.7;
        mctx.beginPath();
        mctx.arc(predator.x, predator.y, FLARE_RADIUS, 0, Math.PI * 2);
        mctx.fill();
        mctx.restore();
      }
    }
    wctx.save();
    wctx.globalCompositeOperation = 'destination-in';
    wctx.drawImage(this.maskCanvas, 0, 0);
    wctx.restore();

    wctx.save();
    const glow = wctx.createRadialGradient(playerPos.x, playerPos.y, 0, playerPos.x, playerPos.y, vision);
    glow.addColorStop(0, 'rgba(70,240,224,0.22)');
    glow.addColorStop(1, 'rgba(70,240,224,0)');
    wctx.fillStyle = glow;
    wctx.beginPath();
    wctx.arc(playerPos.x, playerPos.y, vision, 0, Math.PI * 2);
    wctx.fill();
    wctx.restore();
  }

  drawEntities(ctx: CanvasRenderingContext2D, attractMode: boolean) {
    const vision = this.currentVisionRadius();
    const playerPos = { x: this.player.x, y: this.player.y };
    const glow = ctx.createRadialGradient(playerPos.x, playerPos.y, 0, playerPos.x, playerPos.y, this.currentLightRadius());
    glow.addColorStop(0, 'rgba(70,240,224,0.3)');
    glow.addColorStop(1, 'rgba(70,240,224,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(playerPos.x, playerPos.y, this.currentLightRadius(), 0, Math.PI * 2);
    ctx.fill();

    if (!attractMode) {
      this.drawSprite(ctx, this.glimmerfin, this.player, this.playerFrame());
    }

    const amberVisible = (pos: Vec2) => dist(pos, playerPos) <= vision;
    this.drifters.forEach((drifter) => {
      if (!amberVisible(drifter)) return;
      this.drawAmberLight(ctx, drifter.x, drifter.y);
      if (this.entityLit(drifter)) {
        this.drawSprite(ctx, this.drifterFrames, drifter, Math.floor((drifter.animTime * 8 + drifter.animOffset * 8) % 8));
      }
    });

    this.predators.forEach((predator) => {
      const visible = this.predatorVisible(predator);
      if (predator.type === 'lantern' && amberVisible(predator)) {
        this.drawAmberLight(ctx, predator.x, predator.y);
      }
      if (!visible && predator.detectionFlash <= 0) return;
      if (predator.detectionFlash > 0) {
        this.drawAlert(ctx, predator);
      }
      if (!visible && predator.detectionFlash <= 0) return;
      if (predator.type === 'lantern') {
        if (predator.state === 'wander') {
          this.drawSprite(ctx, this.drifterFrames, predator, Math.floor((predator.animTime * 8) % 8));
        } else {
          this.drawSprite(ctx, this.lanternjaw, predator, this.predatorFrame(predator));
        }
      } else if (predator.type === 'gloam') {
        this.drawSprite(ctx, this.gloamfin, predator, this.predatorFrame(predator));
      } else {
        this.drawSprite(ctx, this.flarefish, predator, this.predatorFrame(predator));
      }
    });
  }

  entityLit(entity: Vec2) {
    const tile = pixelToTile(entity.x, entity.y);
    return this.litNow[tile] > 0 || this.flareLit[tile] > 0;
  }

  predatorVisible(predator: Predator) {
    const tile = pixelToTile(predator.x, predator.y);
    return this.litNow[tile] > 0 || this.flareLit[tile] > 0 || predator.markedTimer > 0 || predator.detectionFlash > 0;
  }

  playerFrame() {
    const moving = this.player.dir !== 'none';
    const pair = this.player.dir === 'up' ? 2 : this.player.dir === 'left' ? 4 : this.player.dir === 'right' ? 6 : 0;
    return pair + (moving && Math.floor(this.player.animTime * 9) % 2 ? 1 : 0);
  }

  predatorFrame(predator: Predator) {
    const offset = predator.dir === 'up' ? 2 : predator.dir === 'left' ? 4 : predator.dir === 'right' ? 6 : 0;
    const step = Math.floor(predator.animTime * (predator.type === 'lantern' ? 7 : 8)) % 2;
    return offset + step;
  }

  drawSprite(ctx: CanvasRenderingContext2D, frames: HTMLImageElement[], entity: Vec2, frame: number) {
    const img = frames[frame];
    const size = img.width === 128 ? 128 : 32;
    ctx.drawImage(img, entity.x - size / 2, entity.y - size / 2, size, size);
  }

  drawAmberLight(ctx: CanvasRenderingContext2D, x: number, y: number) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, 20);
    g.addColorStop(0, 'rgba(255,209,102,0.95)');
    g.addColorStop(0.35, 'rgba(255,209,102,0.35)');
    g.addColorStop(1, 'rgba(255,209,102,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, 20, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = COLORS.lantern;
    ctx.beginPath();
    ctx.arc(x, y, 3.5, 0, Math.PI * 2);
    ctx.fill();
  }

  drawAlert(ctx: CanvasRenderingContext2D, predator: Predator) {
    const t = predator.detectionFlash / 0.5;
    const r = 40 + (1 - t) * 70;
    ctx.save();
    ctx.strokeStyle = predator.color;
    ctx.fillStyle = predator.color;
    ctx.globalAlpha = 0.35 * t;
    ctx.beginPath();
    ctx.arc(predator.x, predator.y, r, 0, Math.PI * 2);
    ctx.stroke();
    for (let i = 0; i < 8; i += 1) {
      const angle = (Math.PI * 2 * i) / 8;
      ctx.beginPath();
      ctx.moveTo(predator.x + Math.cos(angle) * 14, predator.y + Math.sin(angle) * 14);
      ctx.lineTo(predator.x + Math.cos(angle) * r, predator.y + Math.sin(angle) * r);
      ctx.stroke();
    }
    ctx.restore();
  }

  drawEffects(ctx: CanvasRenderingContext2D) {
    for (const pulse of this.pulses) {
      this.drawPulse(ctx, pulse);
    }
    for (const ink of this.inks) {
      const alpha = clamp(ink.timer / INK_DURATION, 0, 1);
      const g = ctx.createRadialGradient(ink.x, ink.y, 6, ink.x, ink.y, INK_RADIUS);
      g.addColorStop(0, `rgba(11,10,31,${0.95 * alpha})`);
      g.addColorStop(1, 'rgba(11,10,31,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(ink.x, ink.y, INK_RADIUS, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const predator of this.predators) {
      if (predator.type === 'flare' && (predator.flareCharge > 0 || predator.flareActive > 0)) {
        if (predator.flareCharge > 0) {
          const charge = 1 - predator.flareCharge / FLARE_CHARGE;
          const g = ctx.createRadialGradient(predator.x, predator.y, 0, predator.x, predator.y, FLARE_RADIUS * 0.45);
          g.addColorStop(0, `rgba(255,122,89,${0.35 + charge * 0.25})`);
          g.addColorStop(1, 'rgba(255,122,89,0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(predator.x, predator.y, FLARE_RADIUS * 0.5, 0, Math.PI * 2);
          ctx.fill();
        }
        const t = predator.flareActive > 0 ? 1 - predator.flareActive / FLARE_BLOOM : 0;
        const frame = predator.flareCharge > 0 ? Math.min(2, Math.floor((1 - predator.flareCharge / FLARE_CHARGE) * 3)) : predator.flareActive > 0 ? 3 + Math.min(4, Math.floor(t * 5)) : 0;
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        ctx.globalAlpha = predator.flareCharge > 0 ? 0.8 : 0.9;
        ctx.drawImage(this.flareBloom[frame], predator.x - FLARE_RADIUS, predator.y - FLARE_RADIUS, FLARE_RADIUS * 2, FLARE_RADIUS * 2);
        ctx.restore();
      }
    }
  }

  drawPulse(ctx: CanvasRenderingContext2D, pulse: Pulse) {
    ctx.save();
    ctx.strokeStyle = pulse.color;
    ctx.lineWidth = 2;
    ctx.shadowColor = pulse.color;
    ctx.shadowBlur = 8;
    for (const [tile, steps] of pulse.times.entries()) {
      const arrival = steps * 0.11;
      const delta = pulse.elapsed - arrival;
      if (delta < 0 || delta > 0.45) continue;
      const center = tileCenter(tile);
      const alpha = 1 - delta / 0.45;
      ctx.globalAlpha = alpha;
      const source = tileCenter(pulse.sourceTile);
      const angle = Math.atan2(center.y - source.y, center.x - source.x);
      const radius = 12 + delta * 18;
      ctx.beginPath();
      if (steps === 0) {
        ctx.arc(center.x, center.y, radius, 0, Math.PI * 2);
      } else {
        ctx.arc(center.x, center.y, radius, angle - 0.9, angle + 0.9);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  drawHud(ctx: CanvasRenderingContext2D) {
    ctx.fillStyle = 'rgba(3,6,12,0.92)';
    ctx.fillRect(0, 0, STAGE_W, HUD_TOP);
    ctx.fillRect(0, STAGE_H - HUD_BOTTOM, STAGE_W, HUD_BOTTOM);
    ctx.fillStyle = COLORS.text;
    ctx.font = '48px monospace';
    ctx.fillText(`${this.score}`.padStart(6, '0'), 48, 54);
    ctx.font = '18px monospace';
    ctx.fillStyle = COLORS.muted;
    ctx.fillText('KINDLE', STAGE_W - 120, 30);
    ctx.fillText(this.audio.muted ? 'AUDIO MUTE' : 'AUDIO LIVE', STAGE_W - 170, 54);
    for (let i = 0; i < this.lives; i += 1) {
      ctx.drawImage(this.glimmerfin[6], 40 + i * 30, STAGE_H - 46, 22, 22);
    }
    ctx.fillStyle = COLORS.text;
    ctx.fillText(`DEPTH ${this.depth}`, STAGE_W - 170, STAGE_H - 22);
    this.drawGauge(ctx, 430, STAGE_H - 43, 160, 16, 1 - this.sonarReady / SONAR_COOLDOWN, COLORS.sonar, 'SONAR');
    this.drawGauge(ctx, 640, STAGE_H - 43, 160, 16, 1 - this.inkReady / INK_COOLDOWN, COLORS.flare, 'INK');
  }

  drawGauge(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, fill: number, color: string, label: string) {
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w * clamp(fill, 0, 1), h);
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.strokeRect(x, y, w, h);
    ctx.fillStyle = COLORS.muted;
    ctx.font = '16px monospace';
    ctx.fillText(label, x, y - 8);
  }

  drawTitle(ctx: CanvasRenderingContext2D) {
    ctx.fillStyle = 'rgba(3,6,12,0.78)';
    ctx.fillRect(180, 120, 920, 460);
    ctx.strokeStyle = 'rgba(94,242,255,0.18)';
    ctx.strokeRect(180, 120, 920, 460);
    ctx.fillStyle = COLORS.text;
    ctx.font = '92px monospace';
    ctx.fillText('FATHOM', 290, 250);
    ctx.fillStyle = COLORS.player;
    ctx.font = '28px monospace';
    ctx.fillText('HUNT IN THE DARK', 410, 298);
    ctx.font = '30px monospace';
    menuItems.forEach((item, idx) => {
      const y = 390 + idx * 54;
      const selected = idx === this.menuIndex;
      ctx.fillStyle = selected ? COLORS.sonar : COLORS.muted;
      ctx.fillText(`${selected ? '>' : ' '} ${item}`, 470, y);
    });
    ctx.fillStyle = COLORS.muted;
    ctx.font = '18px monospace';
    ctx.fillText('ARROWS / WASD NAVIGATE  ENTER OR SPACE SELECT  M TO MUTE', 285, 520);
  }

  drawHowTo(ctx: CanvasRenderingContext2D) {
    ctx.fillStyle = 'rgba(3,6,12,0.88)';
    ctx.fillRect(120, 80, 1040, 560);
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.strokeRect(120, 80, 1040, 560);
    ctx.fillStyle = COLORS.text;
    ctx.font = '48px monospace';
    ctx.fillText('HOW TO PLAY', 380, 150);
    ctx.font = '22px monospace';
    const lines = [
      'MOVE  ARROWS OR WASD',
      'SONAR  SPACE  REVEALS CORRIDORS AROUND CORNERS BUT DRAWS THE GLOAMFIN',
      'INK  SHIFT  BLINDS LANTERNJAW AND FLAREFISH, NEVER THE GLOAMFIN',
      'LANTERNJAW HUNTS YOUR LIGHT. GO DIM OR INK IT.',
      'GLOAMFIN HUNTS SOUND. CUT CORNERS TO SHAKE IT AFTER A PING.',
      'FLAREFISH HUNTS IN ITS FLARE. STAY OUT OF THE ORANGE DISC OR INK THROUGH IT.',
      'EATING PLANKTON GROWS YOUR GLOW, YOUR VISION CIRCLE, AND THEIR HUNT RANGE.',
      'AMBER GLIMMERS ARE BAIT: SOME ARE BONUS DRIFTERS, ONE MAY BE JAWS.',
    ];
    lines.forEach((line, idx) => {
      ctx.fillStyle = idx < 3 ? COLORS.sonar : idx === 3 ? COLORS.lantern : idx === 4 ? COLORS.gloam : idx === 5 ? COLORS.flare : COLORS.text;
      ctx.fillText(line, 160, 220 + idx * 42);
    });
    ctx.fillStyle = COLORS.muted;
    ctx.fillText('ESC, ENTER, OR SPACE RETURNS TO MENU', 300, 590);
  }

  drawCountdown(ctx: CanvasRenderingContext2D) {
    ctx.fillStyle = 'rgba(3,6,12,0.56)';
    ctx.fillRect(0, 0, STAGE_W, STAGE_H);
    ctx.fillStyle = COLORS.text;
    ctx.font = '72px monospace';
    const word = this.countdown > 1.6 ? 'DIVE' : this.countdown > 0.8 ? '2' : '1';
    ctx.fillText(word, 560, 360);
  }

  drawPause(ctx: CanvasRenderingContext2D) {
    ctx.fillStyle = 'rgba(3,6,12,0.76)';
    ctx.fillRect(380, 180, 520, 320);
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.strokeRect(380, 180, 520, 320);
    ctx.fillStyle = COLORS.text;
    ctx.font = '46px monospace';
    ctx.fillText('PAUSED', 500, 250);
    ctx.font = '28px monospace';
    pauseItems.forEach((item, idx) => {
      ctx.fillStyle = idx === this.pauseIndex ? COLORS.sonar : COLORS.muted;
      ctx.fillText(`${idx === this.pauseIndex ? '>' : ' '} ${item}`, 470, 330 + idx * 52);
    });
  }

  drawCleared(ctx: CanvasRenderingContext2D) {
    ctx.fillStyle = 'rgba(3,6,12,0.6)';
    ctx.fillRect(0, 0, STAGE_W, STAGE_H);
    ctx.fillStyle = COLORS.plankton;
    ctx.font = '58px monospace';
    ctx.fillText(`DEPTH ${this.depth} CLEARED`, 330, 340);
    ctx.fillStyle = COLORS.text;
    ctx.font = '28px monospace';
    ctx.fillText('DESCENDING DEEPER', 450, 390);
  }

  drawGameOver(ctx: CanvasRenderingContext2D) {
    ctx.fillStyle = 'rgba(3,6,12,0.82)';
    ctx.fillRect(280, 120, 720, 460);
    ctx.strokeStyle = 'rgba(255,122,89,0.28)';
    ctx.strokeRect(280, 120, 720, 460);
    ctx.fillStyle = COLORS.text;
    ctx.font = '72px monospace';
    ctx.fillText('GAME OVER', 390, 235);
    ctx.font = '30px monospace';
    ctx.fillText(`FINAL SCORE  ${this.score}`, 420, 320);
    ctx.fillText(`DEPTH REACHED  ${this.depth}`, 390, 370);
    gameOverItems.forEach((item, idx) => {
      ctx.fillStyle = idx === this.gameOverIndex ? COLORS.sonar : COLORS.muted;
      ctx.fillText(`${idx === this.gameOverIndex ? '>' : ' '} ${item}`, 480, 450 + idx * 48);
    });
  }
}
