// Renders the optional site gate for docker/nginx.conf.
//
// With SITE_PASSWORD set, every page asks for HTTP Basic sign-in. /api/ stays
// reachable without it, because the dashboard reads public data with
// `credentials: 'omit'`, which also omits Basic credentials. nginx tells the
// sidecar which requests carried the sign-in (X-WorldMonitor-Gate), and only
// those are served as the instance operator.
//
// With no SITE_PASSWORD the gate is open: nothing asks for sign-in.
import { createHash, randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const [httpPath = '/tmp/nginx-gate-http.conf', serverPath = '/tmp/nginx-gate-server.conf', usersPath = '/tmp/nginx-gate-users'] =
  process.argv.slice(2);

const user = process.env.SITE_USER?.trim() || 'admin';
const password = process.env.SITE_PASSWORD ?? '';

// A Basic header is only ever the site sign-in, which is for nginx. Route
// handlers read Authorization as a caller bearer, so it never travels
// upstream, including one a browser still sends after the gate was removed.
const UPSTREAM_AUTHORIZATION =
  'map $http_authorization $wm_upstream_authorization { default $http_authorization; "~^Basic " ""; }';

if (!password) {
  writeFileSync(httpPath, [
    '# No SITE_PASSWORD: the site is open.',
    'map $http_authorization $wm_gate { default open; }',
    UPSTREAM_AUTHORIZATION,
    '',
  ].join('\n'));
  writeFileSync(serverPath, '# No SITE_PASSWORD: no sign-in.\n');
  writeFileSync(usersPath, '');
} else {
  if (/[:\s]/.test(user) || /[\r\n]/.test(password)) {
    console.error('SITE_USER must not contain ":" or whitespace, and SITE_PASSWORD must be a single line.');
    process.exit(1);
  }
  const salt = randomBytes(8);
  const digest = createHash('sha1').update(password, 'utf8').update(salt).digest();
  // A map matches plain strings without regard to case, which base64 cannot
  // afford, so the header is matched as a case-sensitive regex. "+" is the
  // only base64 character with a meaning in one.
  const basic = Buffer.from(`${user}:${password}`, 'utf8').toString('base64').replace(/\+/g, '[+]');

  writeFileSync(usersPath, `${user}:{SSHA}${Buffer.concat([digest, salt]).toString('base64')}\n`, { mode: 0o600 });
  writeFileSync(httpPath, [
    `map $http_authorization $wm_gate { default anon; "~^Basic ${basic}$" pass; }`,
    UPSTREAM_AUTHORIZATION,
    '',
  ].join('\n'), { mode: 0o600 });
  writeFileSync(serverPath, [
    'auth_basic "Private dashboard";',
    `auth_basic_user_file ${usersPath};`,
    '',
  ].join('\n'));
}
