(() => {
  'use strict';

  const api = 'https://tizztcgzrmatufrluylk.supabase.co';
  const key = 'sb_publishable_9auH1V7VlKOj3WoaC4oXVw_WVfvmmfh';
  const game = globalThis.MosaicGame;
  const byId = id => document.getElementById(id);
  const ranking = byId('ranking-dialog');
  const account = byId('account-dialog');
  const rankStatus = byId('rank-status');
  const accountStatus = byId('account-status');
  const accountName = byId('ranking-account');
  const rankingRows = byId('ranking-rows');
  const login = byId('ranking-login');
  const logout = byId('ranking-logout');
  const rankStart = byId('rank-start');
  const rankExit = byId('rank-exit');
  const formatPicker = byId('rank-format');
  const rankDimensions = byId('ranking-dimensions');
  const username = byId('account-username');
  const email = byId('account-email');
  const password = byId('account-password');
  const accountSubmit = byId('account-submit');
  const full = byId('rank-full');
  const random = byId('rank-random');
  const achievedFormat = new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  });
  let client;
  let session;
  let rankMode = 'full';
  let rankFormat = '3x15';
  let registering = false;
  let rankingRequest = 0;

  async function request(path, {body, token} = {}) {
    let response;
    try {
      response = await fetch(`${api}${path}`, {
        method: body ? 'POST' : 'GET',
        headers: {apikey: key, ...(body ? {'Content-Type': 'application/json'} : {}),
          ...(token ? {Authorization: `Bearer ${token}`} : {})},
        ...(body ? {body: JSON.stringify(body)} : {}),
        signal: AbortSignal.timeout(16000)
      });
    } catch {
      throw new Error('连接在线服务失败，请稍后重试。');
    }
    const data = await response.json().catch(() => null);
    if (response.ok && data && !data.error) return data;
    if (response.status === 429) throw new Error('操作过于频繁，请稍后重试。');
    if (['email_exists', 'user_already_exists'].includes(data?.error_code ?? data?.code)) throw new Error('该邮箱已注册，请直接登录。');
    if (typeof data?.error === 'string' && !/^[a-z_]+$/i.test(data.error)) throw new Error(data.error);
    if (path === '/auth/v1/signup' && response.status === 500) throw new Error('注册未完成，用户名可能已被使用。');
    throw new Error('在线服务暂时不可用，请稍后重试。');
  }

  function identity() {
    accountName.textContent = session?.user?.user_metadata?.username ?? session?.user?.user_metadata?.display_name ?? (session ? '已登录' : '访客');
    login.hidden = Boolean(session);
    logout.hidden = !session;
    rankExit.hidden = !game.isChallenge();
  }

  function authClient() {
    if (client) return client;
    if (!globalThis.supabase?.createClient) throw new Error('账号组件未能加载，请刷新页面。');
    client = globalThis.supabase.createClient(api, key, {
      auth: {flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true}
    });
    client.auth.onAuthStateChange((_, next) => {
      const previousId = session?.user?.id;
      session = next;
      if (previousId && previousId !== next?.user?.id) game.leaveChallenge(false);
      identity();
    });
    return client;
  }

  async function currentSession() {
    const {data, error} = await authClient().auth.getSession();
    if (error) throw new Error('登录已失效，请重新登录。');
    session = data.session;
    identity();
    return session;
  }

  globalThis.MosaicOnline = {
    async play(action, fields) {
      const active = await currentSession();
      if (!active) throw new Error('请先登录 SXGames 账号。');
      return request('/functions/v1/mosaic-api', {token: active.access_token, body: {action, ...fields}});
    }
  };

  async function refreshRanking() {
    const id = ++rankingRequest;
    full.setAttribute('aria-pressed', rankMode === 'full');
    random.setAttribute('aria-pressed', rankMode === 'random');
    for (const button of formatPicker.querySelectorAll('button')) button.setAttribute('aria-pressed', button.dataset.format === rankFormat);
    rankingRows.replaceChildren();
    rankStatus.textContent = '正在加载排行榜…';
    try {
      const {boardSize, optionSize} = game.rankingDimensions();
      rankDimensions.textContent = `盘面 ${boardSize} × ${boardSize} · 选项 ${optionSize} × ${optionSize}，按此尺寸分榜。`;
      const query = new URLSearchParams({mode: rankMode, format: rankFormat, board_size: boardSize, option_size: optionSize});
      const {rows} = await request(`/functions/v1/mosaic-api?${query}`);
      if (id !== rankingRequest) return;
      rows.forEach((result, index) => {
        const row = document.createElement('tr');
        [index + 1, result.display_name, game.formatTime(result.duration_ms, true)].forEach(value => {
          const cell = document.createElement('td');
          cell.textContent = value;
          row.append(cell);
        });
        const dateCell = document.createElement('td');
        const stamp = result.completed_at ? new Date(result.completed_at) : null;
        if (stamp && Number.isFinite(stamp.valueOf())) {
          const time = document.createElement('time');
          time.dateTime = stamp.toISOString();
          time.textContent = achievedFormat.format(stamp);
          dateCell.append(time);
        } else {
          dateCell.textContent = '—';
        }
        row.append(dateCell);
        rankingRows.append(row);
      });
      rankStatus.textContent = rows.length ? '' : '这个模式还没有上榜成绩。';
    } catch (error) {
      if (id === rankingRequest) rankStatus.textContent = error.message;
    }
  }

  function openRanking() {
    identity();
    ranking.showModal();
    currentSession().catch(() => {});
    refreshRanking();
  }

  function accountMode(register) {
    registering = register;
    byId('account-login-mode').setAttribute('aria-pressed', !register);
    byId('account-register-mode').setAttribute('aria-pressed', register);
    byId('account-email-row').hidden = !register;
    email.required = register;
    password.autocomplete = register ? 'new-password' : 'current-password';
    accountSubmit.textContent = register ? '注册' : '登录';
    accountStatus.textContent = '';
  }

  function openAccount() {
    if (ranking.open) ranking.close();
    accountMode(false);
    account.showModal();
  }

  byId('show-ranking').addEventListener('click', openRanking);
  full.addEventListener('click', () => { rankMode = 'full'; refreshRanking(); });
  random.addEventListener('click', () => { rankMode = 'random'; refreshRanking(); });
  formatPicker.addEventListener('click', event => {
    const button = event.target.closest('button[data-format]');
    if (!button || button.dataset.format === rankFormat) return;
    rankFormat = button.dataset.format;
    refreshRanking();
  });
  login.addEventListener('click', openAccount);
  logout.addEventListener('click', async () => {
    try {
      await game.leaveChallenge();
      const {error} = await authClient().auth.signOut({scope: 'local'});
      if (error) throw error;
      session = null;
      identity();
    } catch {
      rankStatus.textContent = '退出登录失败，请重试。';
    }
  });
  rankStart.addEventListener('click', async () => {
    rankStart.disabled = true;
    try {
      const active = await currentSession();
      if (!ranking.open) return;
      if (!active) {
        openAccount();
        return;
      }
      game.enterChallenge(rankMode, rankFormat);
      ranking.close();
    } catch (error) {
      rankStatus.textContent = error.message;
    } finally {
      rankStart.disabled = false;
    }
  });
  rankExit.addEventListener('click', () => {
    game.leaveChallenge();
    ranking.close();
  });
  byId('account-login-mode').addEventListener('click', () => accountMode(false));
  byId('account-register-mode').addEventListener('click', () => accountMode(true));
  account.addEventListener('close', () => { password.value = ''; });
  byId('account-form').addEventListener('submit', async event => {
    event.preventDefault();
    const name = username.value.trim().normalize('NFC');
    if (!/^[A-Za-z0-9_\u4e00-\u9fff]{3,20}$/.test(name)) {
      accountStatus.textContent = '用户名需为 3–20 位中英文、数字或下划线。';
      return;
    }
    const register = registering;
    accountSubmit.disabled = true;
    accountStatus.textContent = register ? '正在注册…' : '正在登录…';
    try {
      const result = register
        ? await request('/auth/v1/signup', {body: {email: email.value.trim(), password: password.value, data: {username: name, display_name: name}}})
        : (await request('/functions/v1/qkm-api', {body: {action: 'login', username: name, password: password.value}})).session;
      if (!result?.access_token || !result?.refresh_token) {
        if (!register) throw new Error('未取得登录会话，请重试。');
        accountMode(false);
        accountStatus.textContent = '请先通过注册邮件确认邮箱，再用用户名登录。';
        return;
      }
      const {data, error} = await authClient().auth.setSession({access_token: result.access_token, refresh_token: result.refresh_token});
      if (error || !data.session) throw new Error('登录会话未建立，请重试。');
      session = data.session;
      const visible = account.open;
      account.close();
      if (visible) openRanking();
    } catch (error) {
      accountStatus.textContent = error.message;
    } finally {
      password.value = '';
      accountSubmit.disabled = false;
    }
  });
})();
