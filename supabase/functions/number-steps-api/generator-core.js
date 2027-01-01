globalThis.createNumberStepsGenerator = function createNumberStepsGenerator() {
  const MIN_LEVEL = 4;
  const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
  const OPERATORS = ['+', '−', '×', '÷'];

  function normalizePuzzleId(value) {
    const id = typeof value === 'string' ? value.trim() : '';
    return /^[A-Za-z0-9]{1,6}$/.test(id) ? id.toUpperCase() : '';
  }

  function levelForId(id) {
    return MIN_LEVEL + ALPHABET.indexOf(id[0]) % 6;
  }

  function randomPuzzleId(level, cryptoSource = globalThis.crypto) {
    const word = new Uint32Array(1);
    const randomBelow = limit => {
      const cutoff = Math.floor(4294967296 / limit) * limit;
      do cryptoSource.getRandomValues(word); while (word[0] >= cutoff);
      return word[0] % limit;
    };
    const first = ALPHABET[Number(level) - MIN_LEVEL + 6 * randomBelow(6)];
    return first + randomBelow(36 ** 5).toString(36).toUpperCase().padStart(5, '0');
  }

  function seededPuzzleRandom(id) {
    let state = 2166136261;
    for (const char of id) state = Math.imul(state ^ char.charCodeAt(0), 16777619);
    return () => {
      state = (state + 0x6D2B79F5) | 0;
      let value = Math.imul(state ^ (state >>> 15), state | 1);
      value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
      return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
  }

  const startsByLevel = {
    4: [3, 5, 8, 11, 16, 18, 24, 31, 42, 52, 67, 76, 89, 99],
    5: [3, 5, 8, 11, 16, 18, 24, 31, 42, 52, 67, 76, 89, 99],
    6: [3, 5, 8, 11, 16, 18, 24, 31, 42, 52, 67, 76, 89, 99],
    7: [1, 2, 3, 5, 8, 13, 24, 31, 59, 71, 89, 99],
    8: [1, 2, 3, 5],
    9: [1, 1, 1, 1, 1, 1, 1, 2],
  };

  const higherTargets = {
    4: [6, 200],
    5: [15, 440],
    6: [44, 850],
    7: [100, 1450],
    8: [430, 4000],
    9: [1800, 8500],
  };

  function candidatePairs(id) {
    const level = levelForId(id);
    const choices = startsByLevel[level];
    const random = seededPuzzleRandom(id);
    return {
      next() {
        const start = choices[Math.floor(random() * choices.length)];
        const band = random();
        const [low, high] = level <= 7 && band < .24 ? [3, 95] : higherTargets[level];
        const target = low + Math.floor(random() * (high - low + 1));
        return { start, target };
      }
    };
  }

  function compact(value) {
    return value <= MAX_SAFE ? Number(value) : value;
  }

  function operations(a, b, emit, ai, bi) {
    if (typeof a === 'number' && typeof b === 'number') {
      const total = a + b;
      const product = a * b;
      emit(Number.isSafeInteger(total) ? total : BigInt(a) + BigInt(b), 0, ai, bi);
      emit(Number.isSafeInteger(product) ? product : BigInt(a) * BigInt(b), 2, ai, bi);
      const difference = a - b;
      if (difference > 0) emit(difference, 1, ai, bi);
      else if (difference < 0) emit(-difference, 1, bi, ai);
      if (a >= b && a % b === 0) emit(a / b, 3, ai, bi);
      else if (a < b && b % a === 0) emit(b / a, 3, bi, ai);
      return;
    }
    const x = BigInt(a), y = BigInt(b);
    emit(compact(x + y), 0, ai, bi);
    emit(compact(x * y), 2, ai, bi);
    if (x > y) emit(compact(x - y), 1, ai, bi);
    else if (x < y) emit(compact(y - x), 1, bi, ai);
    if (x >= y && x % y === 0n) emit(compact(x / y), 3, ai, bi);
    else if (x < y && y % x === 0n) emit(compact(y / x), 3, bi, ai);
  }

  function routeFor(state, last, final) {
    const tail = final ? [last, final] : [last];
    for (let node = state; node.previous; node = node.previous) tail.unshift(node.move);
    return tail;
  }

  // Explore exact sets of available numbers, without limiting the intermediates.
  // At a given depth, equivalent sets have the same legal future operations.
  // The final step of a shortest route must use the number added one step before,
  // since otherwise that preceding step could be omitted.
  function solveCandidates(start, targets, level) {
    const outstanding = new Set(targets);
    outstanding.delete(start);
    const found = new Map();
    let states = [{ values: [start], sorted: [start], previous: null }];
    for (let depth = 1; depth < level && outstanding.size; depth++) {
      const lastLayer = depth === level - 1;
      const next = new Map();
      for (const state of states) {
        const { values, sorted } = state;
        const count = values.length;
        for (let a = 0; a < count; a++) {
          for (let b = a; b < count; b++) operations(values[a], values[b], consider, a, b);
        }
        if (!outstanding.size) return found;
        function consider(value, operation, a, b) {
          if (values.includes(value)) return;
          if (outstanding.delete(value)) found.delete(value);
          if (lastLayer) {
            if (!outstanding.size || found.size === outstanding.size) return;
            for (let i = 0; i <= count; i++) operations(value, i === count ? value : values[i], finish, count, i);
          } else {
            let i = 0;
            while (i < count && sorted[i] < value) i++;
            const ordered = [...sorted.slice(0, i), value, ...sorted.slice(i)];
            const key = ordered.join(',');
            if (!next.has(key)) {
              const move = [String(values[a]), OPERATORS[operation], String(values[b])];
              next.set(key, { values: [...values, value], sorted: ordered, previous: state, move });
            }
          }
          function finish(goal, op, i, j) {
            if (!outstanding.has(goal) || found.has(goal)) return;
            const move = [String(values[a]), OPERATORS[operation], String(values[b])];
            const final = [String(i === count ? value : values[i]), OPERATORS[op], String(j === count ? value : values[j])];
            found.set(goal, routeFor(state, move, final));
          }
        }
      }
      states = next.values();
    }
    for (const goal of found.keys()) if (!outstanding.has(goal)) found.delete(goal);
    return found;
  }


  function firstMatchingPair(id, accepts) {
    const level = levelForId(id);
    const pairs = candidatePairs(id);
    for (;;) {
      const { start, target } = pairs.next();
      if (start !== target && accepts(start, target, level)) return { start, target, level };
    }
  }

  function generateNumberPuzzle(value) {
    const code = normalizePuzzleId(value);
    if (!code) throw new Error('题号须为 1 至 6 位英文字母或数字。');
    const minimum = levelForId(code);
    const candidates = candidatePairs(code);
    const solved = new Map();
    for (;;) {
      // Batch tests for the same start without changing the order in which pairs are accepted.
      const batch = Array.from({ length: 12 }, () => candidates.next());
      for (let i = 0; i < batch.length; i++) {
        const { start, target } = batch[i];
        if (start === target) continue;
        if (!solved.has(start)) solved.set(start, new Map());
        const trials = solved.get(start);
        if (!trials.has(target)) {
          const pending = new Set(batch.slice(i)
            .filter(pair => pair.start === start && pair.target !== start && !trials.has(pair.target))
            .map(pair => pair.target));
          const witnesses = solveCandidates(start, pending, minimum);
          for (const pair of pending) trials.set(pair, witnesses.get(pair) ?? null);
        }
        const route = trials.get(target);
        if (route) return { code, start, end: target, minimum, route };
      }
    }
  }


  // Model common mental shortcuts independently of the reference solution.
  // A fixed set of small helpers plus one running value catches doubling,
  // counting up from one, and slight changes to the given number.
  const shortcutKits = [[], [1], [1, 2], [1, 2, 3], [1, 2, 4], [1, 2, 4, 8]];

  // Small adjustments are easy in either direction. Build the difference
  // from one by increments, doubling, or squaring, and then add or subtract it.
  const adjustmentLimit = 16;
  const adjustmentCost = new Map([[1, 0]]);
  const adjustments = [1];
  for (const value of adjustments) {
    for (const next of [value + 1, value * 2, value * value]) {
      if (next <= adjustmentLimit && !adjustmentCost.has(next)) {
        adjustmentCost.set(next, adjustmentCost.get(value) + 1);
        adjustments.push(next);
      }
    }
  }

  function hasDirectAdjustment(start, target, minimum) {
    const cost = adjustmentCost.get(Math.abs(target - start));
    // Creating one costs a step unless it is already the starting number.
    return cost !== undefined && cost + (start === 1 ? 1 : 2) <= minimum;
  }

  function hasOptimalSmallAdjustment(start, target, minimum) {
    const difference = Math.abs(target - start);
    if (difference === 0 || difference > 50) return false;
    // The caller has verified the minimum for the target. If a final add or
    // subtract reaches it, the difference must take exactly one fewer step.
    return solveCandidates(start, [difference], minimum - 1).has(difference);
  }

  function hasEasyRoute(start, target, minimum) {
    if (hasDirectAdjustment(start, target, minimum)) return true;
    for (const kit of shortcutKits) {
      const helpers = [...new Set([start, ...kit])];
      const budget = minimum - (helpers.length - 1);
      if (budget <= 0) continue;

      // A square followed by a small correction is also obvious.
      const adjustment = Math.abs(start * start - target);
      if (adjustment && helpers.includes(adjustment) && budget >= 2) return true;
      if (helpers.includes(target) || hasRunningValueRoute(helpers, target, budget)) return true;
    }
    return hasOptimalSmallAdjustment(start, target, minimum);
  }

  function hasRunningValueRoute(helpers, target, budget) {
    const ceiling = Math.max(target, ...helpers) * 3;
    // The bound only applies to mental shortcuts. The minimum-step solver is unrestricted.
    const before = runningValues(helpers, helpers, Math.floor(budget / 2), ceiling, false);
    const after = runningValues([target], helpers, Math.ceil(budget / 2), ceiling, true);
    for (const value of after) if (before.has(value)) return true;
    return false;
  }

  function runningValues(initial, helpers, distance, ceiling, reverse) {
    let active = initial;
    const reached = new Set(initial);
    for (let step = 0; step < distance && active.length; step++) {
      const next = [];
      for (const value of active) {
        add(reverse ? value / 2 : value * 2);
        for (const helper of helpers) {
          add(value + helper);
          add(value - helper);
          add(helper - value);
          add(value * helper);
          add(value / helper);
          add(helper / value);
        }
      }
      active = next;
      function add(value) {
        if (!Number.isInteger(value) || value <= 0 || value > ceiling || reached.has(value)) return;
        reached.add(value);
        next.push(value);
      }
    }
    return reached;
  }

  function handleGeneration({ data }) {
    try {
      if (data.code) {
        self.postMessage({ puzzle: generateNumberPuzzle(data.code) });
        return;
      }
      const recent = new Set(data.recent);
      for (let attempt = 0; ; attempt++) {
        const puzzle = generateNumberPuzzle(randomPuzzleId(data.level));
        const { start, end, minimum } = puzzle;
        if (data.challenge ? hasEasyRoute(start, end, minimum) : hasDirectAdjustment(start, end, minimum)) continue;
        if (!recent.has(start + ':' + end) || attempt >= 7) {
          self.postMessage({ puzzle });
          return;
        }
      }
    } catch (error) {
      self.postMessage({ error: error.message || '生成题目失败，请重试。' });
    }
  }

  return { normalizePuzzleId, levelForId, randomPuzzleId, seededPuzzleRandom, startsByLevel, higherTargets, candidatePairs, solveCandidates, firstMatchingPair, generateNumberPuzzle, hasDirectAdjustment, hasEasyRoute, handleGeneration };
};
