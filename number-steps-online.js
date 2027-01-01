(() => {
  'use strict';

  const byId = id => document.getElementById(id);
  const game = globalThis.NumberStepsGame;
  const ranking = byId('ranking');
  const account = byId('rank-auth');
  const finish = byId('rank-finish');
  const backend = 'https://tizztcgzrmatufrluylk.supabase.co';
  const key = 'sb_publishable_9auH1V7VlKOj3WoaC4oXVw_WVfvmmfh';
  const endpoint = backend + '/functions/v1/number-steps-api';
  const homeUrl = 'https://steven-xie-x.github.io/SXGames/NumberSteps.html';
  const client = globalThis.supabase?.createClient(backend, key, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  });
  const storageKey = 'sxgames.number-steps.challenges.v1';
  const bankVersion = 2;
  const metrics = {
    Best: '最佳单次',
    MO3: '连续 3 次成绩的算术平均',
    AO5: '连续 5 次成绩，去掉最快和最慢后平均',
    AO12: '连续 12 次成绩，去掉最快和最慢后平均'
  };
  const dateFormat = new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  });

  let journal = { queue: [], active: [], streams: {}, recent: {} };
  let session = null;
  let name = null;
  let current = null;
  let selectedLevel = game.level();
  let metric = 'Best';
  let requestId = 0;
  let uploading = false;
  let generating = false;
  let register = false;
  let resumeUpload = false;

  function readJournal() {
    try {
      const text = localStorage.getItem(storageKey);
      if (!text) return journal;
      const data = JSON.parse(text);
      if (Array.isArray(data.queue) && Array.isArray(data.active) && data.streams && data.recent) journal = data;
    } catch { /* Local storage may be unavailable. */ }
    return journal;
  }

  function editJournal(edit) {
    readJournal();
    edit(journal);
    try { localStorage.setItem(storageKey, JSON.stringify(journal)); }
    catch { /* The current session can still upload from memory. */ }
  }

  function owner() { return session?.user.id ?? null; }
  function isOwn(row) { return row.owner === null || row.owner === owner(); }
  function pending() { return readJournal().queue.filter(isOwn); }
  function saved(level) { return readJournal().active.find(row => row.level === Number(level) && isOwn(row)); }

  function persistActive() {
    editJournal(data => {
      const index = data.active.findIndex(row => row.id === current.id);
      const snapshot = { ...current };
      if (index === -1) data.active.push(snapshot);
      else data.active[index] = snapshot;
    });
  }

  function wallFinish(run) { return Math.max(run.started + 1, Date.now()); }

  function closeEvent(run, outcome, moves, ended, keepActive = false) {
    editJournal(data => {
      if (!keepActive) data.active = data.active.filter(row => row.id !== run.id);
      if (run.assisted || data.queue.some(row => row.id === run.id)) return;
      data.queue.push({
        id: run.id, device: run.device, seq: run.seq, level: run.level, index: run.index, bank: run.bank ?? 1,
        seed: run.puzzle?.code, owner: run.owner, started: run.started, outcome, ended, moves: outcome === 'solved' ? moves : []
      });
    });
  }

  function openStatus(text) {
    byId('rank-upload-status').textContent = text;
    byId('rank-upload-status').hidden = !text;
  }

  async function request(url, body, token) {
    let response;
    try {
      response = await fetch(url, {
        method: body ? 'POST' : 'GET',
        headers: {
          apikey: key, ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...(token ? { Authorization: 'Bearer ' + token } : {})
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(12000)
      });
    } catch { throw new Error('连接在线服务失败，挑战和待上传成绩仍保存在本机。'); }
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) throw new Error(data?.error || '在线服务暂时不可用，请稍后重试。');
    return data;
  }

  function asTime(ms) {
    const seconds = Math.floor(ms / 1000);
    return String(Math.floor(seconds / 60)).padStart(2, '0') + ':'
      + String(seconds % 60).padStart(2, '0') + '.' + String(ms % 1000).padStart(3, '0');
  }

  function updateAccount() {
    const display = session ? name || session.user.user_metadata?.username || '玩家' : '未登录';
    byId('rank-player').textContent = display;
    byId('rank-avatar').textContent = session ? [...display][0] : '♙';
    byId('rank-identity').textContent = session ? '已登录' : '游客也能挑战';
    byId('rank-account').textContent = session ? '账号管理' : '登录 / 注册';
    const count = pending().filter(item => item.outcome === 'solved').length;
    byId('rank-upload').textContent = count ? '上传成绩 · ' + count : '上传成绩';
    byId('rank-upload').disabled = uploading;
  }

  function updateControls() {
    for (const button of byId('rank-levels').children) {
      button.setAttribute('aria-pressed', String(button.dataset.level === selectedLevel));
    }
    for (const button of byId('rank-metrics').children) {
      button.setAttribute('aria-pressed', String(button.dataset.metric === metric));
    }
    const same = current && !current.ended && current.level === Number(selectedLevel);
    byId('rank-start').textContent = same ? '返回挑战' : '开始 ' + selectedLevel + ' 步挑战';
    byId('rank-resume').hidden = same || !saved(selectedLevel);
    byId('rank-exit').hidden = !current;
    byId('rank-description').textContent = metrics[metric];
    byId('rank-time-title').textContent = metric === 'Best' ? '最佳用时' : '最佳平均';
    updateAccount();
  }

  function tableMessage(message) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 4;
    td.textContent = message;
    tr.append(td);
    byId('rank-rows').replaceChildren(tr);
  }

  async function loadRanking() {
    const id = ++requestId;
    updateControls();
    tableMessage('正在加载…');
    try {
      const query = new URLSearchParams({ level: selectedLevel, metric, bank: bankVersion });
      const { rows } = await request(endpoint + '?' + query);
      if (id !== requestId) return;
      if (!rows.length) {
        tableMessage('此步数还没有 ' + metric + ' 成绩。');
        return;
      }
      const tableRows = rows.map(row => {
        const tr = document.createElement('tr');
        for (const value of [row.rank, row.player, asTime(Number(row.elapsed_ms)), dateFormat.format(new Date(row.finished_at))]) {
          const td = document.createElement('td');
          td.textContent = value;
          tr.append(td);
        }
        return tr;
      });
      byId('rank-rows').replaceChildren(...tableRows);
    } catch (error) {
      if (id === requestId) tableMessage(error.message);
    }
  }

  function open(level = game.level()) {
    selectedLevel = String(level);
    if (finish.open) finish.close();
    if (!ranking.open) ranking.showModal();
    openStatus('');
    loadRanking();
  }

  function enter(run) {
    if (game.hasChallengeShortcut(run)) {
      open(String(run.level));
      openStatus('这道旧题有明显捷径，请开始一局新挑战。');
      return;
    }
    current = run;
    if (ranking.open) ranking.close();
    if (finish.open) finish.close();
    game.enter(String(run.level), run.index, run.moves, run.bank ?? 1, run.puzzle);
  }

  function abandon(run) {
    closeEvent(run, 'abandoned', [], wallFinish(run));
    upload();
  }

  async function newRound(level) {
    if (generating) return;
    const previous = saved(level);
    if (previous) {
      const prompt = game.hasChallengeShortcut(previous)
        ? '本档的旧题已不符合挑战筛选条件。放弃旧题并开始新题？这会中断本档连续成绩。'
        : '已有未完成的这一档挑战。放弃本题并开始新题？这会中断本档连续成绩。';
      if (!confirm(prompt)) return;
    }
    generating = true;
    openStatus('正在筛选挑战题并验证最少步数…');
    let puzzle;
    try {
      puzzle = await game.generate(level);
    } catch (error) {
      open(level);
      openStatus(error.message);
      return;
    } finally {
      generating = false;
    }
    if (previous) abandon(previous);
    let run;
    editJournal(data => {
      const identity = (owner() || 'guest') + ':bank2';
      const stream = data.streams[identity] ??= { device: crypto.randomUUID(), counts: {} };
      const numberLevel = Number(level);
      stream.counts[level] = (stream.counts[level] || 0) + 1;
      run = {
        id: crypto.randomUUID(), device: stream.device, seq: stream.counts[level], level: numberLevel, bank: bankVersion,
        owner: owner(), started: Date.now(), moves: [], assisted: false, puzzle
      };
      data.active.push(run);
    });
    enter(run);
  }

  function leave() {
    if (!current) return;
    current = null;
    if (ranking.open) ranking.close();
    game.leave();
  }

  function saveMoves(moves) {
    if (!current || current.ended) return;
    current.moves = moves;
    persistActive();
  }

  function reveal() {
    if (current.assisted) return true;
    if (!confirm('查看答案后仍可继续本题，但成绩不计入排行榜，并会中断本档连续成绩。继续查看？')) return false;
    closeEvent(current, 'abandoned', [], wallFinish(current), true);
    current.assisted = true;
    persistActive();
    upload();
    return true;
  }

  function complete(moves, code) {
    if (!current || current.ended) return;
    current.ended = wallFinish(current);
    closeEvent(current, 'solved', moves, current.ended);
    byId('rank-finish-time').textContent = asTime(current.ended - current.started);
    const note = current.assisted ? ' · 已查看答案，本局不计榜'
      : current.bank !== bankVersion ? ' · 旧版挑战成绩单独保留' : '';
    byId('rank-finish-note').textContent = '编号 ' + code + note;
    finish.showModal();
    upload();
  }

  globalThis.NumberStepsRank = {
    elapsed: () => current ? Math.max(0, (current.ended || Date.now()) - current.started) : 0,
    finished: () => Boolean(current?.ended),
    assisted: () => Boolean(current?.assisted),
    open, newRound, saveMoves, reveal, complete
  };

  async function upload(manual = false) {
    if (uploading) return;
    const queue = pending();
    if (!queue.length) {
      if (manual) openStatus('没有待上传的成绩。');
      return;
    }
    if (!session) {
      if (manual) {
        resumeUpload = true;
        showAccount();
        byId('auth-message').textContent = '登录后即可上传本机待上传的成绩。';
      }
      return;
    }
    if (!navigator.onLine) {
      if (manual) openStatus('当前离线，待上传成绩已保留。');
      return;
    }
    const accountId = owner();
    const token = session.access_token;
    uploading = true;
    updateAccount();
    try {
      for (let at = 0; at < queue.length && owner() === accountId; at += 40) {
        const events = queue.slice(at, at + 40);
        const ids = new Set(events.map(event => event.id));
        editJournal(data => {
          for (const row of data.queue) if (ids.has(row.id) && row.owner === null) row.owner = accountId;
        });
        const { accepted } = await request(endpoint, { action: 'upload', events }, token);
        const confirmed = new Set(accepted);
        editJournal(data => { data.queue = data.queue.filter(row => !confirmed.has(row.id)); });
        if (confirmed.size !== ids.size) throw new Error('部分成绩尚未上传，已保留。');
      }
      if (manual) openStatus('成绩已上传。');
      if (ranking.open) loadRanking();
    } catch (error) {
      if (manual || ranking.open) openStatus(error.message);
    } finally {
      uploading = false;
      updateAccount();
    }
  }

  async function loadName() {
    if (!session || !navigator.onLine) return;
    const id = owner();
    try {
      const data = await request(endpoint, { action: 'me' }, session.access_token);
      if (id !== owner()) return;
      name = data.name;
      if (account.open && session) byId('rank-name').value = name || '';
      updateAccount();
    } catch { /* The account remains usable offline. */ }
  }

  function authMode(next) {
    register = next;
    byId('auth-login').setAttribute('aria-pressed', String(!register));
    byId('auth-register').setAttribute('aria-pressed', String(register));
    byId('auth-id-label').textContent = register ? '名称' : '名称或邮箱';
    byId('auth-email').hidden = byId('auth-email-label').hidden = !register;
    byId('auth-email').required = register;
    byId('auth-password').autocomplete = register ? 'new-password' : 'current-password';
    byId('auth-submit').textContent = register ? '注册' : '登录';
  }

  function showAccount() {
    byId('rank-auth-form').hidden = Boolean(session);
    byId('rank-name-form').hidden = !session;
    byId('rank-name').value = name || '';
    byId('auth-password').value = '';
    authMode(false);
    byId('auth-message').textContent = '';
    if (!account.open) account.showModal();
  }

  byId('ranking-button').addEventListener('click', () => open());
  byId('rank-levels').addEventListener('click', event => {
    const button = event.target.closest('[data-level]');
    if (button) { selectedLevel = button.dataset.level; loadRanking(); }
  });
  byId('rank-metrics').addEventListener('click', event => {
    const button = event.target.closest('[data-metric]');
    if (button) { metric = button.dataset.metric; loadRanking(); }
  });
  byId('rank-start').addEventListener('click', () => {
    if (current && !current.ended && current.level === Number(selectedLevel)) ranking.close();
    else newRound(selectedLevel);
  });
  byId('rank-resume').addEventListener('click', () => {
    const found = saved(selectedLevel);
    if (found) enter(found);
  });
  byId('rank-exit').addEventListener('click', leave);
  byId('rank-again').addEventListener('click', () => newRound(String(current.level)));
  byId('rank-finish-board').addEventListener('click', () => open());
  byId('rank-upload').addEventListener('click', () => upload(true));
  byId('rank-account').addEventListener('click', () => { resumeUpload = false; showAccount(); });
  byId('auth-login').addEventListener('click', () => authMode(false));
  byId('auth-register').addEventListener('click', () => authMode(true));

  byId('rank-auth-form').addEventListener('submit', async event => {
    event.preventDefault();
    const message = byId('auth-message');
    try {
      if (!client) throw new Error('账号组件未载入，请刷新页面。');
      const id = byId('auth-id').value.trim().normalize('NFC');
      const password = byId('auth-password').value;
      const submit = byId('auth-submit');
      submit.disabled = true;
      try {
        let result;
        if (register) {
          if (!/^[A-Za-z0-9_\u4e00-\u9fff]{3,20}$/.test(id) || password.length < 8) {
            throw new Error('名称须为 3–20 位字母、数字、汉字或下划线，密码至少 8 位。');
          }
          const email = byId('auth-email').value.trim();
          result = await client.auth.signUp({ email, password, options: {
            emailRedirectTo: homeUrl, data: { username: id, display_name: id }
          } });
        } else if (id.includes('@')) {
          result = await client.auth.signInWithPassword({ email: id, password });
        } else {
          const data = await request(endpoint, { action: 'login_name', name: id, password });
          result = await client.auth.setSession(data.session);
        }
        if (result.error) throw new Error(register ? '注册失败，请检查邮箱、名称或稍后重试。' : '登录失败，请检查密码和邮箱确认状态。');
        if (!result.data.session) {
          message.textContent = '请打开邮箱中的确认链接后再登录。';
          return;
        }
        session = result.data.session;
        const tryUpload = resumeUpload;
        resumeUpload = false;
        account.close();
        await loadName();
        updateAccount();
        upload(tryUpload);
      } finally {
        submit.disabled = false;
      }
    } catch (error) { message.textContent = error.message; }
  });

  byId('rank-name-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (!session) return;
    try {
      const data = await request(endpoint, { action: 'profile', name: byId('rank-name').value }, session.access_token);
      name = data.name;
      updateAccount();
      byId('auth-message').textContent = '名称已保存。';
      if (ranking.open) loadRanking();
      upload();
    } catch (error) { byId('auth-message').textContent = error.message; }
  });
  byId('rank-logout').addEventListener('click', async () => {
    const { error } = await client.auth.signOut();
    if (error) byId('auth-message').textContent = '退出登录失败，请稍后重试。';
    else account.close();
  });

  if (client) {
    client.auth.onAuthStateChange((_, next) => {
      const changed = owner() !== (next?.user.id ?? null);
      session = next;
      if (current?.owner && !isOwn(current)) leave();
      if (changed) name = null;
      updateAccount();
      setTimeout(() => { loadName(); upload(); }, 0);
    });
  }
  addEventListener('online', () => { loadName(); upload(); if (ranking.open) loadRanking(); });
  addEventListener('storage', event => { if (event.key === storageKey) updateControls(); });
  setInterval(() => upload(), 30000);
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('./number-steps-sw.js').catch(() => {});
  }
})();
