// A tiny browser for the tests: keeps cookies and the CSRF token between requests.
class Client {
  constructor(getBase) {
    this.getBase = getBase;
    this.cookies = new Map();
    this.token = null;
  }

  async req(url, { method = 'GET', form, json, multipart, headers: extra = {} } = {}) {
    const headers = { ...extra };
    if (this.cookies.size) headers.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    let body;
    if (form) {
      const entries = Array.isArray(form) ? form : Object.entries(form);
      body = new URLSearchParams([['_csrf', this.token || ''], ...entries.map(([k, v]) => [k, String(v)])]);
    }
    if (json) {
      headers['content-type'] = 'application/json';
      headers['x-csrf-token'] = this.token || '';
      body = JSON.stringify(json);
    }
    if (multipart) {
      // multipart: { fields: {k: v}, file: { name, type, data(Buffer|string) } }
      body = new FormData();
      body.append('_csrf', this.token || '');
      for (const [k, v] of Object.entries(multipart.fields || {})) body.append(k, String(v));
      if (multipart.file) {
        body.append('file', new Blob([multipart.file.data], { type: multipart.file.type || 'application/octet-stream' }), multipart.file.name);
      }
    }
    const res = await fetch(this.getBase() + url, { method, headers, body, redirect: 'manual' });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      this.cookies.set(pair.slice(0, i), pair.slice(i + 1));
    }
    res.buffer_ = Buffer.from(await res.arrayBuffer());
    res.body_ = res.buffer_.toString('utf8');
    return res;
  }

  get(url) { return this.req(url); }
  post(url, form = {}) { return this.req(url, { method: 'POST', form }); }
  postJson(url, json) { return this.req(url, { method: 'POST', json }); }
  upload(url, multipart) { return this.req(url, { method: 'POST', multipart }); }

  async refreshToken(url = '/signup') {
    const res = await this.get(url);
    const m = res.body_.match(/name="_csrf" value="([^"]+)"/);
    if (m) this.token = m[1];
    return res;
  }

  /** Create a workspace (or join one with an invite code) and stay logged in. */
  async signup(name, email, { workspace, invite, password = 'testpass123' } = {}) {
    await this.refreshToken(invite ? `/signup?invite=${invite}` : '/signup');
    const form = { name, email, password };
    if (workspace) form.workspace = workspace;
    if (invite) form.invite = invite;
    const res = await this.post('/signup', form);
    if (res.status !== 302) throw new Error(`signup failed (${res.status})`);
    await this.refreshToken('/dashboard');
    return this;
  }

  async login(email, password = 'testpass123') {
    await this.refreshToken('/login');
    const res = await this.post('/login', { email, password });
    if (res.status !== 302) throw new Error(`login failed (${res.status})`);
    await this.refreshToken('/dashboard');
    return this;
  }

  /** Create a project and return its id. */
  async project(name) {
    const res = await this.post('/projects', { name });
    return Number(res.headers.get('location').split('/').pop());
  }

  /** Create a task and return its id (found through the board page). */
  async task(projectId, fields) {
    await this.post(`/projects/${projectId}/tasks`, fields);
    const page = await this.get(`/projects/${projectId}`);
    const ids = [...page.body_.matchAll(/data-id="(\d+)"/g)].map((m) => Number(m[1]));
    return Math.max(...ids);
  }
}

module.exports = { Client };
