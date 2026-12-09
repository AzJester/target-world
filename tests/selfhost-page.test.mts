import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

import { detachPageFromHostedSite, isSelfHostBuild } from '../shared/selfhost-page.ts';
import { SITE_NAME, UPSTREAM_NAME } from '../src/config/brand.ts';

const repoRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
const read = (path: string) => readFileSync(join(repoRoot, path), 'utf8');

const names = { site: SITE_NAME, upstream: UPSTREAM_NAME };
const template = read('index.html');
const page = detachPageFromHostedSite(template, names);

/** Tags that make a browser open a connection or fetch when the page loads. */
const FETCHING_TAG_RE = /<(?:link|script|img|iframe|source|video|audio)\b[^>]*\b(?:href|src)="(https?:)?\/\/[^"]+"[^>]*>/g;
const HOSTED_HOST_RE = /\/\/(?:[a-z0-9-]+\.)*worldmonitor\.app/;
const codeBlocks = (html: string) => html.match(/<(script|style)\b(?![^>]*application\/ld\+json)[\s\S]*?<\/\1>/gi) ?? [];
const body = (html: string) => html.slice(html.search(/<body\b/i));
const withoutCode = (html: string) => html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '');

describe('VITE_SELFHOST_PLAN marks a self-hosted build', () => {
  it('is off when unset or empty and on for any plan', () => {
    assert.equal(isSelfHostBuild({}), false);
    assert.equal(isSelfHostBuild({ VITE_SELFHOST_PLAN: '' }), false);
    assert.equal(isSelfHostBuild({ VITE_SELFHOST_PLAN: '  ' }), false);
    assert.equal(isSelfHostBuild({ VITE_SELFHOST_PLAN: 'free' }), true);
    assert.equal(isSelfHostBuild({ VITE_SELFHOST_PLAN: 'pro_business_annual' }), true);
  });
});

describe('a self-hosted dashboard page', () => {
  it('starts from a template that does reach the hosted site', () => {
    const tags = template.match(FETCHING_TAG_RE) ?? [];
    assert.ok(tags.some((tag) => HOSTED_HOST_RE.test(tag)), 'the template preconnects to the hosted site');
    assert.match(template, /<script type="application\/ld\+json"/);
    assert.ok(withoutCode(body(template)).includes(UPSTREAM_NAME));
  });

  it('has no tag that makes the browser contact the hosted site', () => {
    const tags = (page.match(FETCHING_TAG_RE) ?? []).filter((tag) => HOSTED_HOST_RE.test(tag));
    assert.deepEqual(tags, []);
  });

  it('does not name the hosted site as its own address or describe that product', () => {
    assert.doesNotMatch(page, /<link rel="canonical"/);
    assert.doesNotMatch(page, /hreflang=/);
    assert.doesNotMatch(page, /(?:og|twitter):url/);
    assert.doesNotMatch(page, /application\/ld\+json/);
    for (const tag of page.match(/<meta (?:property|name)="(?:og|twitter):image"[^>]*>/g) ?? []) {
      assert.match(tag, /content="\/[^/]/, `${tag} points at this origin`);
    }
  });

  it('carries the site name, not the upstream name, in its body text', () => {
    const text = withoutCode(body(page));
    assert.ok(!text.includes(UPSTREAM_NAME), `body text still says ${UPSTREAM_NAME}`);
    assert.ok(text.includes(SITE_NAME));
  });

  it('leaves every script and style byte for byte, so the pinned hashes still match', () => {
    assert.deepEqual(codeBlocks(page), codeBlocks(template));
  });

  it('keeps the title, the description and the app mount point', () => {
    assert.equal(page.match(/<title>.*?<\/title>/)?.[0], template.match(/<title>.*?<\/title>/)?.[0]);
    assert.match(page, /<meta name="description" content="[^"]+" \/>/);
    assert.match(page, /<div id="app"/);
  });

  it('changes nothing more when applied twice', () => {
    assert.equal(detachPageFromHostedSite(page, names), page);
  });
});

describe('the image and compose defaults keep a visitor off the hosted site', () => {
  const OVERRIDES = '/data/country-boundary-overrides.geojson';

  it('bundles the boundary overrides it points at', () => {
    assert.ok(existsSync(join(repoRoot, 'public', OVERRIDES)), `public${OVERRIDES} exists`);
  });

  it('Dockerfile turns the tracker off and serves the bundled overrides', () => {
    const dockerfile = read('Dockerfile');
    assert.match(dockerfile, /^ARG VITE_ANALYTICS_ENABLED=false$/m);
    assert.match(dockerfile, new RegExp(`^ARG VITE_COUNTRY_OVERRIDES_URL=${OVERRIDES}$`, 'm'));
  });

  it('docker-compose.yml passes the same defaults, which would otherwise replace them', () => {
    const compose = read('docker-compose.yml');
    assert.ok(compose.includes('VITE_ANALYTICS_ENABLED: "${VITE_ANALYTICS_ENABLED:-false}"'));
    assert.ok(compose.includes(`VITE_COUNTRY_OVERRIDES_URL: "\${VITE_COUNTRY_OVERRIDES_URL:-${OVERRIDES}}"`));
  });

  it('vite.config.ts applies the page change to self-hosted builds only, after the variant pages are derived', () => {
    const config = read('vite.config.ts');
    const variantPages = config.indexOf("activeVariant === 'full' && variantDashboardHtmlPlugin(),");
    const selfHostPages = config.indexOf('...(isSelfHostBuild(process.env) ? [selfHostPagePlugin()] : []),');
    assert.ok(variantPages > 0 && selfHostPages > variantPages, 'the self-host step follows the variant pages in the plugin list');
    assert.match(config, /name: 'wm-selfhost-page',\s*apply: 'build',\s*enforce: 'post',/);
  });
});
