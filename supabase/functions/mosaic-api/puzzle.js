(() => {
  'use strict';
  const inverse = {R: 'G', G: 'R', Y: 'P', P: 'Y', B: 'O', O: 'B'};
  const colors = Object.keys(inverse);
  const boardSize = 12;
  const size = 5;
  const target = 6;
  const rankingFormats = Object.freeze({
    '1x5': Object.freeze({boardCount: 1, optionCount: 5, answerCount: 2, label: '1 图 5 选 2'}),
    '2x10': Object.freeze({boardCount: 2, optionCount: 10, answerCount: 4, label: '2 图 10 选 4'}),
    '3x15': Object.freeze({boardCount: 3, optionCount: 15, answerCount: 6, label: '3 图 15 选 6'})
  });
  const colorPair = {R: 'a', G: 'a', Y: 'b', P: 'b', B: 'c', O: 'c'};
  const directions = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  function geometry(side, tile) {
    const positions = [];
    for (let row = 0; row <= side - tile; row++) {
      for (let col = 0; col <= side - tile; col++) positions.push({row, col});
    }
    return {positions, reserved: positions.map(origin => ({
      origin, available: positions.filter(other => overlap(origin, other, tile) === 0)
    }))};
  }
  const defaultGeometry = geometry(boardSize, size);
  // Retain the original candidate order and random draws for previously shared 12 × 12 / 5 × 5 puzzles.
  const defaultPairs = defaultGeometry.reserved.flatMap(({origin, available}) => available.map(second => ({
    regions: [origin, second], available: available.filter(other => overlap(other, second, size) === 0)
  })).filter(window => window.available.length >= target));

  function dimensionsFit(side, tile, answersPerBoard = 1) {
    return Number.isInteger(side) && Number.isInteger(tile) && side >= 8 && side <= 18 && tile >= 3 && tile <= 7
      && side >= 2 * tile && (side - 2 * tile + 1) * (side - tile + 1) >= answersPerBoard;
  }

  function choosePair(layout, tile, count, random) {
    if (layout === defaultGeometry) {
      return pick(count <= target ? defaultPairs : defaultPairs.filter(window => window.available.length >= count), random);
    }
    for (const {origin, available} of shuffle(layout.reserved, random)) {
      if (available.length <= count) continue;
      for (const second of shuffle(available, random)) {
        const rest = available.filter(other => overlap(other, second, tile) === 0);
        if (rest.length >= count) return {regions: [origin, second], available: rest};
      }
    }
    throw new RangeError('当前盘面容不下配对目标和干扰区域。');
  }

  function pick(items, random) {
    return items[Math.floor(random() * items.length)];
  }

  function shuffle(items, random) {
    const shuffled = items.slice();
    for (let index = shuffled.length - 1; index > 0; index--) {
      const swap = Math.floor(random() * (index + 1));
      [shuffled[index], shuffled[swap]] = [shuffled[swap], shuffled[index]];
    }
    return shuffled;
  }

  function patch(board, {row, col}, tile) {
    return board.slice(row, row + tile).flatMap(line => line.slice(col, col + tile));
  }

  function patternRows(pattern) {
    const tile = Math.sqrt(pattern.length);
    return Array.from({length: tile}, (_, row) => pattern.slice(row * tile, (row + 1) * tile));
  }

  function colorFits(grid, row, col, color) {
    for (const [dy, dx] of [[0, 1], [1, 0]]) {
      const back = grid[row - dy]?.[col - dx] === color;
      const forward = grid[row + dy]?.[col + dx] === color;
      if ((back && (forward || grid[row - 2 * dy]?.[col - 2 * dx] === color)) ||
          (forward && grid[row + 2 * dy]?.[col + 2 * dx] === color)) return false;
    }

    const connected = [[row, col]];
    for (const [y, x] of connected) {
      for (const [dy, dx] of directions) {
        const ny = y + dy;
        const nx = x + dx;
        if (grid[ny]?.[nx] !== color || connected.some(([py, px]) => py === ny && px === nx)) continue;
        connected.push([ny, nx]);
        if (connected.length > 3) return false;
      }
    }
    return true;
  }

  function fillArea(board, origin, width, random, preferred = [], altered = new Set(), mixed = false) {
    for (let y = origin.row; y < origin.row + width; y++) board[y].fill(null, origin.col, origin.col + width);
    for (let index = 0; index < width * width; index++) {
      const row = origin.row + Math.floor(index / width);
      const col = origin.col + index % width;
      const source = preferred[index];
      const preserve = source && !altered.has(index) && colorFits(board, row, col, source);
      if (preserve) {
        board[row][col] = source;
        continue;
      }
      const candidates = shuffle(colors, random).filter(color => color !== source && colorFits(board, row, col, color));
      board[row][col] = candidates.find(color => !mixed || inverse[source] !== color) ?? candidates[0];
    }
  }

  function overlap(a, b, tile) {
    return Math.max(0, tile - Math.abs(a.row - b.row)) * Math.max(0, tile - Math.abs(a.col - b.col));
  }

  function spread(candidates, count, board, tile, random) {
    const pool = shuffle(candidates, random);
    const chosen = [];
    while (chosen.length < count) {
      let best = 0;
      let least = Infinity;
      pool.forEach((position, index) => {
        const score = chosen.reduce((sum, used) => sum + overlap(position, used, tile), 0);
        if (score < least) {
          least = score;
          best = index;
        }
      });
      chosen.push({board, ...pool.splice(best, 1)[0]});
    }
    return chosen;
  }

  function matchKey(pattern, mixed) {
    return mixed ? pattern.map(color => colorPair[color]).join('') : pattern.join('');
  }

  function addBoardDistractor(board, position, source, mixed, random) {
    const tile = Math.sqrt(source.length);
    const offsets = Array.from(source.keys());
    const wanted = matchKey(source, mixed);
    for (let attempt = 0; attempt < 18; attempt++) {
      const edits = new Set(shuffle(offsets, random).slice(0, 3));
      fillArea(board, position, tile, random, source, edits, mixed);
      const actual = matchKey(patch(board, position, tile), mixed);
      const differences = offsets.filter(index => wanted[index] !== actual[index]).length;
      if (differences >= 3 && differences <= 6) return true;
    }
    return false;
  }

  function reflect(source, mixed, random) {
    if (!mixed) return source.map(color => inverse[color]);
    const rows = patternRows(source);
    const tile = rows.length;
    const offsets = Array.from(source.keys());
    const order = shuffle(offsets, random);
    const flip = index => {
      const row = Math.floor(index / tile);
      const col = index % tile;
      const color = inverse[source[index]];
      if (!colorFits(rows, row, col, color)) return false;
      rows[row][col] = color;
      return true;
    };
    let flipped = 0;
    for (const index of order) {
      if (flipped < offsets.length - 1 && random() < .5 && flip(index)) flipped++;
    }
    if (!flipped && !order.some(flip)) return null;
    return rows.flat();
  }

  function makeOptionDistractor(source, edits, mixed, random) {
    const rows = patternRows(source);
    const tile = rows.length;
    for (const index of shuffle(Array.from(source.keys()), random)) {
      const row = Math.floor(index / tile);
      const col = index % tile;
      const prior = rows[row][col];
      const color = shuffle(colors, random).find(candidate => candidate !== prior &&
        (!mixed || candidate !== inverse[prior]) && colorFits(rows, row, col, candidate));
      if (!color) continue;
      rows[row][col] = color;
      if (--edits === 0) return rows.flat();
    }
    return null;
  }

  function generatePuzzle({boardCount, optionCount, answerCount = target, boardSize: side = boardSize, optionSize: tile = size}, mixed = false, random = Math.random) {
    if (!dimensionsFit(side, tile, Math.ceil(answerCount / boardCount))) throw new RangeError('盘面太小，无法容纳配对目标和干扰区域。');
    const layout = side === boardSize && tile === size ? defaultGeometry : geometry(side, tile);
    for (let attempt = 0; attempt < 150; attempt++) {
      const originals = [];
      const answers = [];
      const reserved = [];
      const pairedBoard = Math.floor(random() * Math.min(boardCount, answerCount));
      for (let board = 0; board < boardCount; board++) {
        const grid = Array.from({length: side}, () => Array(side).fill(null));
        fillArea(grid, {row: 0, col: 0}, side, random);
        originals.push(grid);
        const count = Math.floor(answerCount / boardCount) + (board < answerCount % boardCount ? 1 : 0);
        if (board === pairedBoard) {
          const {regions, available} = choosePair(layout, tile, count, random);
          reserved.push(regions);
          answers.push(...spread(available, count, board, tile, random));
        } else {
          const {origin, available} = pick(layout.reserved.filter(window => window.available.length >= count), random);
          reserved.push([origin]);
          answers.push(...spread(available, count, board, tile, random));
        }
      }

      const sources = answers.map(location => patch(originals[location.board], location, tile));
      const pairedSource = sources[answers.findIndex(location => location.board === pairedBoard)];
      const cluesPlaced = reserved.every((regions, board) => regions.every(position => {
        const source = board === pairedBoard ? pairedSource : pick(sources, random);
        return addBoardDistractor(originals[board], position, source, mixed, random);
      }));
      if (!cluesPlaced) continue;

      // Index the finished boards, including the planted distractors, before grading any option.
      const counts = new Map();
      const windows = originals.flatMap(board => layout.positions.map(position => {
        const pattern = patch(board, position, tile);
        const key = matchKey(mixed ? pattern : pattern.map(color => inverse[color]), mixed);
        counts.set(key, (counts.get(key) ?? 0) + 1);
        return pattern;
      }));
      const correct = sources.map(pattern => reflect(pattern, mixed, random));
      if (correct.some(pattern => !pattern || counts.get(matchKey(pattern, mixed)) !== 1)) continue;
      const answerLocations = new Map(correct.map((pattern, index) => [matchKey(pattern, mixed), answers[index]]));

      // Two visually similar options derived from the same near miss must both fail the board scan.
      const sample = reflect(patch(originals[pairedBoard], reserved[pairedBoard][0], tile), mixed, random);
      const firstWrong = sample && makeOptionDistractor(sample, 2, mixed, random);
      const secondWrong = firstWrong && makeOptionDistractor(firstWrong, 1, mixed, random);
      if (!secondWrong) continue;
      const wrongKeys = [firstWrong, secondWrong].map(pattern => matchKey(pattern, mixed));
      if (wrongKeys.some(key => counts.has(key))) continue;

      const options = [...correct, firstWrong, secondWrong];
      const distractors = new Set(wrongKeys);
      for (let tries = 0; options.length < optionCount && tries < 160; tries++) {
        const source = distractors.size % 3 === 2 ? reflect(pick(windows, random), mixed, random) : pick(correct, random);
        const variant = source && makeOptionDistractor(source, pick([2, 3], random), mixed, random);
        if (!variant) continue;
        const key = matchKey(variant, mixed);
        if (counts.has(key) || distractors.has(key)) continue;
        distractors.add(key);
        options.push(variant);
      }
      if (options.length !== optionCount) continue;

      const shuffled = shuffle(options, random);
      const solutions = new Map();
      shuffled.forEach((pattern, option) => {
        const location = answerLocations.get(matchKey(pattern, mixed));
        if (location) solutions.set(option, location);
      });
      return {originals, tiles: shuffled.map(patternRows), solutions};
    }
    throw new Error('未生成符合设置的唯一解，请换个编号或调整尺寸。');
  }

  function seededRandom(seed) {
    let state = seed;
    return () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 4294967296;
    };
  }

  globalThis.MosaicPuzzle = Object.freeze({colors, boardSize, size, target, rankingFormats, dimensionsFit, generatePuzzle, seededRandom});
})();
