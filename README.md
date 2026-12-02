# Nonogram Solver

An exact nonogram (paint-by-numbers) solver in pure Node.js stdlib, built for
make.fun's **"Build the best nonogram solver, 2 December 2026"** bounty
(`nonogram-solver-01-run-20261202`, $150 in USDC).

## How it works

`main.ts` (plain JavaScript inside a `.ts` file, so it runs under Node 22
type-stripping with nothing installed) answers a whole set of 10 puzzles in
one run:

1. **Exact line solving** — forward/backward dynamic programming over block
   placements, per row and column to a fixed point. Every cell all placements
   of a line agree on is forced.
2. **Probing** — every unknown cell is tried both ways with line solving; a
   value that contradicts is ruled out, and cells both trials agree on are
   kept, until a full pass moves nothing. This alone collapses the mid-size
   puzzles.
3. **Depth-first search** — branching on the first unknown cell of the line
   with the fewest unknown cells (filled first), with probing at a node once
   the unknown count is small, where probing is cheap and decisive.

Budgets are counted in line solves (deterministic work units), not wall time,
so two runs write identical bytes. Unsolved puzzles get the deterministic
line-solve/probe partial grid (unknown cells as `.`); a solution, when found,
is always written instead. Total work is sized to finish a 10-puzzle set in
about 12 seconds, inside the 60-second wall budget.

## How to run

```sh
# answer every puzzle under <input-dir> (i001..i010, each with puzzle.txt)
MAKEFUN_INPUT_DIR=<input-dir> MAKEFUN_OUTPUT_DIR=<output-dir> node main.ts
# writes <output-dir>/<id>/solution.txt for each instance
```

Local check on the kit's practice set:

```sh
KIT=~/workspace/makefun/nonogram-solver-01-kit/nonogram-solver-01-run-20261202-kit
MAKEFUN_INPUT_DIR=$KIT/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
MAKEFUN_OUTPUT_DIR=out MAKEFUN_REFERENCE_DIR=$KIT/practice/reference \
  MAKEFUN_SCORES_DIR=scores node $KIT/program/scorer/score.ts
```

## Results

Practice set: **600,000 / 1,000,000** (6 of 10 puzzles solved, ~12 s total),
vs the house baseline `line-guess 1.0.0` at 200,000. Solved: i001–i006.
The four 60–70-a-side puzzles (i007–i010) are random-density instances where
line solving settles almost nothing and single-cell probing finds no
contradiction; they remain unsolved within budget. Two fresh sets drawn with
the kit's own generator also score 600,000.

## Layout

- `main.ts` — the whole solver (stdlib only, no network, no native modules).
- `LICENSE` — MIT.
