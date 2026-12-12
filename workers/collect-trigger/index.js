// Cron: start the Collect workflow unless one is already queued or running
// (the workflow's concurrency group would cancel a second pending run anyway).
const api = (env, path, init = {}) =>
  fetch(`https://api.github.com/repos/${env.REPO}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${env.GH_TOKEN}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'upcanyon-collect-trigger',
      ...(init.body ? { 'content-type': 'application/json' } : {}),
    },
  });

async function trigger(env) {
  for (const status of ['in_progress', 'queued']) {
    const r = await api(env, `/actions/workflows/${env.WORKFLOW}/runs?status=${status}&per_page=1`);
    if (!r.ok) throw new Error(`list runs ${r.status}: ${await r.text()}`);
    if ((await r.json()).total_count > 0) return `skip: a run is ${status}`;
  }
  const r = await api(env, `/actions/workflows/${env.WORKFLOW}/dispatches`, {
    method: 'POST',
    body: JSON.stringify({ ref: 'main' }),
  });
  if (r.status !== 204) throw new Error(`dispatch ${r.status}: ${await r.text()}`);
  return 'dispatched';
}

export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(trigger(env).then((m) => console.log(m)));
  },
};
