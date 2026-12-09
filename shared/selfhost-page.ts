/**
 * The page templates are written for the hosted site. They preconnect to that
 * site's API and asset hosts, name its address as the canonical one, and
 * describe that product in structured data. A self-hosted build serves its own
 * pages from its own origin, so none of that holds for it, and the preconnects
 * make every visitor's browser open a connection to hosts the copy never uses.
 */

interface SelfHostEnv {
  VITE_SELFHOST_PLAN?: string;
}

const HOSTED = String.raw`https:\/\/(?:[a-z0-9-]+\.)*worldmonitor\.app`;
const LINE = (tag: string) => new RegExp(String.raw`[ \t]*${tag}[ \t]*\r?\n?`, 'g');

const PRECONNECT_RE = LINE(String.raw`<link rel="(?:preconnect|dns-prefetch)" href="${HOSTED}"[^>]*>`);
const CANONICAL_RE = LINE(String.raw`<link rel="(?:canonical|alternate)"[^>]*\bhref="${HOSTED}[^"]*"[^>]*>`);
const PAGE_URL_META_RE = LINE(String.raw`<meta (?:property|name)="(?:og|twitter):url" content="[^"]*"[^>]*>`);
const STRUCTURED_DATA_RE = LINE(String.raw`<script type="application\/ld\+json"[^>]*>[\s\S]*?<\/script>`);
const SHARE_IMAGE_RE = new RegExp(String.raw`(<meta (?:property|name)="(?:og|twitter):image" content=")${HOSTED}(\/[^"]*")`, 'g');
const CODE_BLOCK_RE = /(<script\b[\s\S]*?<\/script>|<style\b[\s\S]*?<\/style>)/gi;

/**
 * Whether this build is a self-hosted one. The Dockerfile sets
 * VITE_SELFHOST_PLAN by default; an unset or empty value is the hosted build.
 */
export function isSelfHostBuild(env: SelfHostEnv): boolean {
  return Boolean(env.VITE_SELFHOST_PLAN?.trim());
}

/**
 * Make a page stand on its own origin.
 *
 * Removes the preconnects to the hosted site, the canonical and alternate
 * links and page-address tags that point at it, and the structured data that
 * describes it. Points the share image at this origin. Replaces the upstream
 * name with the site's name in the page body. Scripts and styles are left
 * byte for byte as they were, so the hashes the Content-Security-Policy pins
 * still match.
 *
 * Args:
 *   html: the page text.
 *   names: the site's own name and the upstream name it replaces.
 * Returns:
 *   the page text for a self-hosted build.
 */
export function detachPageFromHostedSite(html: string, names: { site: string; upstream: string }): string {
  const head = html
    .replace(PRECONNECT_RE, '')
    .replace(CANONICAL_RE, '')
    .replace(PAGE_URL_META_RE, '')
    .replace(STRUCTURED_DATA_RE, '')
    .replace(SHARE_IMAGE_RE, '$1$2');
  const bodyStart = head.search(/<body\b/i);
  if (bodyStart < 0) return head;
  const body = head
    .slice(bodyStart)
    .split(CODE_BLOCK_RE)
    .map((part, index) => (index % 2 === 1 ? part : part.split(names.upstream).join(names.site)))
    .join('');
  return head.slice(0, bodyStart) + body;
}
