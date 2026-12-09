/**
 * Identity of this deployment.
 *
 * This is a fork of World Monitor (https://github.com/koala73/worldmonitor),
 * AGPL-3.0-only. Upstream's trademark policy (TRADEMARK.md) keeps the name
 * "World Monitor" for its own site and apps, so the fork carries its own name
 * and says what it is based on. AGPL section 13 asks a modified network
 * service to offer its users the corresponding source: SOURCE_URL is that
 * offer, shown in the dashboard footer.
 *
 * Plain constants with no imports: vite.config.ts reads this through
 * variant-meta.ts at build time.
 */
export const SITE_NAME = 'Target World';
export const UPSTREAM_NAME = 'World Monitor';
export const UPSTREAM_URL = 'https://github.com/koala73/worldmonitor';
export const SOURCE_URL = 'https://github.com/AzJester/target-world';
