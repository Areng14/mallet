/** Which version is newer, and what to download for it. */
const numbers = (v: string) => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v)?.slice(1).map(Number) ?? null;
/** Whether version a comes after b. Anything that does not look like 1.2.3 never does. */
export function newer(a: string, b: string): boolean { const x = numbers(a), y = numbers(b); if (!x || !y) return false; const i = x.findIndex((n, k) => n !== y[k]); return i >= 0 && x[i] > y[i]; }

export interface Found { version: string; url: string; size: number; sha256: string }
/** The download in what GitHub says about a release, or null when it has none that can be checked. */
export function pick(r: any, home: string): Found | null {
  const version = String(r?.tag_name ?? '').replace(/^v/, ''); if (!numbers(version) || r.draft || r.prerelease || !Array.isArray(r.assets)) return null;
  const a = r.assets.find((x: any) => x?.name === `Mallet-${version}-windows.zip`), sha256 = /^sha256:([0-9a-f]{64})$/i.exec(a?.digest ?? '')?.[1].toLowerCase(), url = String(a?.browser_download_url ?? '');
  return sha256 && a.size > 0 && url.startsWith(home) ? { version, url, size: a.size, sha256 } : null;
}
