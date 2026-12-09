import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const renderer = join(root, 'docker/render-nginx-gate.mjs');

// Runs docker/render-nginx-gate.mjs the way docker/entrypoint.sh does and
// returns what it wrote.
function renderGate(env) {
  const dir = mkdtempSync(join(tmpdir(), 'wm-site-gate-'));
  const paths = ['http.conf', 'server.conf', 'users'].map((name) => join(dir, name));
  try {
    const result = spawnSync(process.execPath, [renderer, ...paths], {
      env: { PATH: process.env.PATH, ...env },
      encoding: 'utf8',
    });
    if (result.status !== 0) return { status: result.status, stderr: result.stderr };
    const [http, server, users] = paths.map((path) => readFileSync(path, 'utf8'));
    return { status: 0, http, server, users, usersMode: statSync(paths[2]).mode & 0o777 };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// The map that decides which Authorization values reach the route handlers.
const UPSTREAM_AUTHORIZATION =
  'map $http_authorization $wm_upstream_authorization { default $http_authorization; "~^Basic " ""; }';

test('with no site password the gate is open and asks for no sign-in', () => {
  const gate = renderGate({});

  assert.equal(gate.status, 0);
  assert.match(gate.http, /^map \$http_authorization \$wm_gate \{ default open; \}$/m);
  assert.doesNotMatch(gate.server, /auth_basic/);
  assert.equal(gate.users, '');
});

test('a caller bearer travels upstream and a Basic sign-in never does, gate or no gate', () => {
  for (const env of [{}, { SITE_PASSWORD: 'fixture-pass' }]) {
    const gate = renderGate(env);
    assert.equal(gate.status, 0);
    assert.ok(gate.http.split('\n').includes(UPSTREAM_AUTHORIZATION), gate.http);
  }
});

test('a site password turns on Basic sign-in and marks only the exact sign-in as passed', () => {
  const gate = renderGate({ SITE_USER: 'operator', SITE_PASSWORD: 'fixture+pass/Word' });
  const basic = Buffer.from('operator:fixture+pass/Word', 'utf8').toString('base64');

  assert.equal(gate.status, 0);
  assert.match(gate.server, /^auth_basic "Private dashboard";$/m);
  assert.match(gate.server, /^auth_basic_user_file \S+users;$/m);

  // The users file holds a salted hash, readable by the owner only.
  assert.match(gate.users, /^operator:\{SSHA\}[A-Za-z0-9+/=]+\n$/);
  assert.doesNotMatch(gate.users, /fixture/);
  assert.equal(gate.usersMode, 0o600);

  // Anything but the exact header is anonymous. The match is a case-sensitive
  // regex anchored at both ends, with base64's "+" escaped.
  const pattern = gate.http.match(/^map \$http_authorization \$wm_gate \{ default anon; "~(\^Basic .+\$)" pass; \}$/m)?.[1];
  assert.ok(pattern, gate.http);
  const signIn = new RegExp(pattern);
  assert.match(`Basic ${basic}`, signIn);
  assert.doesNotMatch(`Basic ${basic.toLowerCase()}`, signIn);
  assert.doesNotMatch(`Basic ${basic}x`, signIn);
  assert.doesNotMatch(`Basic ${Buffer.from('operator:other').toString('base64')}`, signIn);
});

test('the sign-in user defaults to admin', () => {
  const gate = renderGate({ SITE_PASSWORD: 'fixture-pass' });

  assert.equal(gate.status, 0);
  assert.match(gate.users, /^admin:\{SSHA\}/);
});

test('a sign-in user nginx could not parse stops the start', () => {
  const gate = renderGate({ SITE_USER: 'two words', SITE_PASSWORD: 'fixture-pass' });

  assert.equal(gate.status, 1);
  assert.match(gate.stderr, /SITE_USER must not contain/);
});

test('nginx asks for the sign-in on pages only and tells the sidecar who passed it', () => {
  const nginx = readFileSync(join(root, 'docker/nginx.conf'), 'utf8');
  const apiBlocks = [
    nginx.match(/location = \/api\/rss-proxy \{[\s\S]*?\n    \}/)?.[0],
    nginx.match(/location \/api\/ \{[\s\S]*?\n    \}/)?.[0],
  ];

  assert.match(nginx, /include\s+\/tmp\/nginx-gate-http\.conf;/);
  assert.match(nginx, /include\s+\/tmp\/nginx-gate-server\.conf;/);
  for (const block of apiBlocks) {
    assert.ok(block, 'both API locations must exist');
    assert.match(block, /auth_basic off;/);
    assert.match(block, /proxy_set_header X-WorldMonitor-Gate \$wm_gate;/);
    assert.match(block, /proxy_set_header Authorization \$wm_upstream_authorization;/);
  }
});
