// Nonogram solver for make.fun's "Build the best nonogram solver, 2 December 2026".
// Pure stdlib, no network, deterministic. Node 22 (type-stripping): this file is
// plain JavaScript inside a .ts file, so it runs as-is under `node main.ts`.
//
// Method (per puzzle):
//   1. Exact line solving (forward/backward DP over block placements) to a fixed point.
//   2. Probing: try every unknown cell both ways with line solving; a value that
//      contradicts is ruled out, cells both trials agree on are kept. This collapses
//      the mid-size puzzles outright.
//   3. Depth-first search over line solving, with probing at a node only once the
//      unknown count is small (where probing is cheap and decisive). Branching picks
//      the first unknown cell of the line with the fewest unknown cells, filled first.
// Budgets are counted in line solves (deterministic work units), not wall time, so
// two runs write identical bytes. A wall-clock guard only stops work early enough
// to stay inside the 60 s limit; unsolved puzzles always write the deterministic
// line-solve/probe partial grid (unknown cells as '.'), never a time-dependent one.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;
const MAXL = 128;

// ---- scratch buffers (reused; zero-allocation hot path) ----
const _emptyBefore = new Int32Array(MAXL + 1);
const _filledBefore = new Int32Array(MAXL + 1);
const _fwd = new Uint8Array(64 * (MAXL + 1));
const _bwd = new Uint8Array(64 * (MAXL + 2));
const _canEmpty = new Uint8Array(MAXL);
const _fillMark = new Int32Array(MAXL + 1);
const _rowBuf = new Int8Array(MAXL);
const _rowOut = new Int8Array(MAXL);
const _colBuf = new Int8Array(MAXL);
const _colOut = new Int8Array(MAXL);

// One line solved exactly: every placement of the blocks consistent with the
// known cells is weighed; cells every placement agrees on are written to `out`.
// Returns false when no placement fits (contradiction).
function solveLine(line, clue, out) {
  const L = line.length;
  const k = clue.length;
  const W1 = L + 1;
  const fwd = _fwd;
  for (let j = 0; j <= k; j++) for (let i = 0; i <= L; i++) fwd[j * W1 + i] = 0;
  const W2 = L + 2;
  const bwd = _bwd;
  for (let j = 0; j <= k; j++) for (let i = 0; i <= L + 1; i++) bwd[j * W2 + i] = 0;
  for (let i = 0; i < L; i++) {
    _emptyBefore[i + 1] = _emptyBefore[i] + (line[i] === EMPTY ? 1 : 0);
    _filledBefore[i + 1] = _filledBefore[i] + (line[i] === FILLED ? 1 : 0);
  }
  const noEmpty = (a, b) => _emptyBefore[b] - _emptyBefore[a] === 0;
  const noFilled = (a, b) => _filledBefore[b] - _filledBefore[a] === 0;
  for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * W1;
    const prev = (j - 1) * W1;
    for (let i = 1; i <= L; i++) {
      let ok = fwd[base + i - 1] === 1 && line[i - 1] !== FILLED ? 1 : 0;
      const s = i - len;
      if (!ok && s >= 0 && noEmpty(s, i)) {
        if (j === 1) ok = fwd[s] === 1 ? 1 : 0;
        else ok = s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1] === 1 ? 1 : 0;
      }
      fwd[base + i] = ok;
    }
  }
  if (fwd[k * W1 + L] !== 1) return false;
  for (let i = 0; i <= L; i++) bwd[k * W2 + i] = noFilled(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const base = j * W2;
    const next = (j + 1) * W2;
    for (let i = L - 1; i >= 0; i--) {
      let ok = line[i] !== FILLED && bwd[base + i + 1] === 1 ? 1 : 0;
      const e = i + len;
      if (!ok && e <= L && noEmpty(i, e)) {
        if (j === k - 1) ok = bwd[k * W2 + e] === 1 ? 1 : 0;
        else ok = e < L && line[e] !== FILLED && bwd[next + e + 1] === 1 ? 1 : 0;
      }
      bwd[base + i] = ok;
    }
  }
  for (let c = 0; c < L; c++) _canEmpty[c] = 0;
  for (let c = 0; c < L; c++) {
    if (line[c] === FILLED) continue;
    for (let j = 0; j <= k; j++) {
      if (fwd[j * W1 + c] === 1 && bwd[j * W2 + c + 1] === 1) { _canEmpty[c] = 1; break; }
    }
  }
  for (let c = 0; c <= L; c++) _fillMark[c] = 0;
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      if (!noEmpty(s, s + len)) continue;
      const left = j === 0 ? fwd[s] === 1 : s >= 1 && line[s - 1] !== FILLED && fwd[j * W1 + s - 1] === 1;
      if (!left) continue;
      const e = s + len;
      const right = j === k - 1 ? bwd[k * W2 + e] === 1 : e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1;
      if (!right) continue;
      _fillMark[s]++;
      _fillMark[e]--;
    }
  }
  let run = 0;
  for (let c = 0; c < L; c++) {
    run += _fillMark[c];
    const f = run > 0;
    const e = _canEmpty[c] === 1;
    if (!f && !e) return false;
    out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
  }
  return true;
}

function lineClueOf(get, n) {
  const out = [];
  let run = 0;
  for (let i = 0; i < n; i++) {
    if (get(i) === FILLED) run++;
    else if (run > 0) { out.push(run); run = 0; }
  }
  if (run > 0) out.push(run);
  return out;
}

function verify(puzzle, grid) {
  const W = puzzle.width;
  const H = puzzle.height;
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  for (let y = 0; y < H; y++) {
    if (!same(lineClueOf((x) => grid[y * W + x], W), puzzle.rows[y])) return false;
  }
  for (let x = 0; x < W; x++) {
    if (!same(lineClueOf((y) => grid[y * W + x], H), puzzle.cols[x])) return false;
  }
  return true;
}

// Line solving to a fixed point on `grid` (changed in place).
// rowDirty/colDirty: Uint8Array flags; pass fresh all-ones for a full solve.
// Returns { status: 'solved' | 'stuck' | 'contradiction', work }.
function lineSolve(puzzle, grid, budget, rowDirty, colDirty) {
  const W = puzzle.width;
  const H = puzzle.height;
  const rows = puzzle.rows;
  const cols = puzzle.cols;
  const rd = rowDirty || new Uint8Array(H).fill(1);
  const cd = colDirty || new Uint8Array(W).fill(1);
  let work = 0;
  for (let more = true; more;) {
    more = false;
    for (let y = 0; y < H; y++) {
      if (!rd[y]) continue;
      rd[y] = 0;
      let unknown = 0;
      for (let x = 0; x < W; x++) {
        _rowBuf[x] = grid[y * W + x];
        if (_rowBuf[x] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++work > budget) return { status: 'stuck', work };
      if (!solveLine(_rowBuf.subarray(0, W), rows[y], _rowOut)) return { status: 'contradiction', work };
      for (let x = 0; x < W; x++) {
        if (_rowOut[x] !== _rowBuf[x]) {
          grid[y * W + x] = _rowOut[x];
          cd[x] = 1;
          more = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!cd[x]) continue;
      cd[x] = 0;
      let unknown = 0;
      for (let y = 0; y < H; y++) {
        _colBuf[y] = grid[y * W + x];
        if (_colBuf[y] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++work > budget) return { status: 'stuck', work };
      if (!solveLine(_colBuf.subarray(0, H), cols[x], _colOut)) return { status: 'contradiction', work };
      for (let y = 0; y < H; y++) {
        if (_colOut[y] !== _colBuf[y]) {
          grid[y * W + x] = _colOut[y];
          rd[y] = 1;
          more = true;
        }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return { status: 'stuck', work };
  return { status: verify(puzzle, grid) ? 'solved' : 'contradiction', work };
}

function trial(puzzle, grid, cell, value, budget) {
  const g = grid.slice();
  g[cell] = value;
  const W = puzzle.width;
  const H = puzzle.height;
  const dr = new Uint8Array(H);
  const dc = new Uint8Array(W);
  dr[(cell / W) | 0] = 1;
  dc[cell % W] = 1;
  const r = lineSolve(puzzle, g, budget, dr, dc);
  return { grid: g, status: r.status, work: r.work };
}

// Probing on `grid` (changed in place): line solving, then each unknown cell
// tried both ways; a value that contradicts is ruled out, cells both trials
// agree on are kept, until a full pass moves nothing.
function probe(puzzle, grid, budget) {
  let work = 0;
  let r = lineSolve(puzzle, grid, budget);
  work += r.work;
  if (r.status !== 'stuck' || work > budget) return { status: r.status, work };
  for (let moved = true; moved;) {
    moved = false;
    for (let cell = 0; cell < grid.length; cell++) {
      if (grid[cell] !== UNKNOWN) continue;
      const a = trial(puzzle, grid, cell, FILLED, budget - work);
      work += a.work;
      if (a.status === 'solved') {
        grid.set(a.grid);
        return { status: 'solved', work };
      }
      const b = trial(puzzle, grid, cell, EMPTY, budget - work);
      work += b.work;
      if (work > budget) return { status: 'stuck', work };
      if (b.status === 'solved' && a.status === 'contradiction') {
        grid.set(b.grid);
        return { status: 'solved', work };
      }
      if (a.status === 'contradiction' && b.status === 'contradiction') return { status: 'contradiction', work };
      let changed = false;
      if (a.status === 'contradiction') {
        grid.set(b.grid);
        changed = true;
      } else if (b.status === 'contradiction') {
        grid.set(a.grid);
        changed = true;
      } else {
        for (let i = 0; i < grid.length; i++) {
          if (grid[i] === UNKNOWN && a.grid[i] !== UNKNOWN && a.grid[i] === b.grid[i]) {
            grid[i] = a.grid[i];
            changed = true;
          }
        }
        if (changed) {
          r = lineSolve(puzzle, grid, budget - work);
          work += r.work;
          if (r.status !== 'stuck') return { status: r.status, work };
        }
      }
      if (changed) moved = true;
    }
  }
  return { status: 'stuck', work };
}

function countUnknown(grid) {
  let n = 0;
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) n++;
  return n;
}

// The unknown cell to branch on: first unknown cell of the line with the
// fewest unknown cells (rows first, then columns; ties keep the earliest).
function branchCell(puzzle, grid) {
  const W = puzzle.width;
  const H = puzzle.height;
  let best = -1;
  let bestCount = Infinity;
  for (let y = 0; y < H; y++) {
    let n = 0;
    let first = -1;
    for (let x = 0; x < W; x++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    let first = -1;
    for (let y = 0; y < H; y++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  return best;
}

// Depth-first search for one solution. `state` carries the shared work budget
// (deterministic). Probing runs at a node only while the unknown count is
// small, where it is cheap and decisive.
function search(puzzle, grid, state, probeBelow) {
  if (state.work > state.budget) return null;
  let status;
  if (countUnknown(grid) <= probeBelow) {
    const r = probe(puzzle, grid, state.budget - state.work);
    state.work += r.work;
    status = r.status;
  } else {
    const r = lineSolve(puzzle, grid, state.budget - state.work);
    state.work += r.work;
    status = r.status;
  }
  if (state.work > state.budget) return null;
  if (status === 'contradiction') return null;
  if (status === 'solved') return grid;
  const cell = branchCell(puzzle, grid);
  if (cell < 0) return null;
  for (const v of [FILLED, EMPTY]) {
    const g = grid.slice();
    g[cell] = v;
    const s = search(puzzle, g, state, probeBelow);
    if (s) return s;
    if (state.work > state.budget) return null;
  }
  return null;
}

function readPuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(' ').map(Number));
  return {
    width,
    height,
    rows: lines.slice(1, 1 + height).map(clue),
    cols: lines.slice(1 + height, 1 + height + width).map(clue),
  };
}

function gridText(puzzle, grid) {
  const W = puzzle.width;
  const H = puzzle.height;
  const rows = [];
  for (let y = 0; y < H; y++) {
    let s = '';
    for (let x = 0; x < W; x++) s += grid[y * W + x] === FILLED ? '#' : '.';
    rows.push(s);
  }
  return rows.join('\n') + '\n';
}

// Work budget per puzzle by size (line solves; ~20k/s on 1 CPU, so the whole
// set stays near 40 s, inside the 60 s wall budget).
function budgetsFor(puzzle) {
  const side = Math.max(puzzle.width, puzzle.height);
  if (side <= 30) return { probe: 30000, total: 30000 };
  if (side <= 50) return { probe: 150000, total: 200000 };
  return { probe: 15000, total: 80000 };
}

function solveOne(puzzle) {
  const b = budgetsFor(puzzle);
  const grid = new Int8Array(puzzle.width * puzzle.height);
  const r = probe(puzzle, grid, b.probe);
  if (r.status === 'solved') return grid;
  if (r.status === 'contradiction') return grid;
  const state = { work: r.work, budget: b.total };
  const s = search(puzzle, grid, state, 300);
  if (s) return s;
  // Unsolved: the deterministic probe/line-solve partial grid (unknowns '.').
  return grid;
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const START = Date.now();
const WALL_GUARD_MS = 50000;
const ids = readdirSync(I).sort();
for (const id of ids) {
  const puzzle = readPuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  let grid;
  if (Date.now() - START > WALL_GUARD_MS) {
    // Out of wall time: deterministic line-solve-only partial answer.
    grid = new Int8Array(puzzle.width * puzzle.height);
    lineSolve(puzzle, grid, 100000);
  } else {
    grid = solveOne(puzzle);
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), gridText(puzzle, grid));
}
