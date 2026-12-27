// [custom] backend path: same rules as the server (custom_backend_path.go).

/** Stored form: undefined for none, otherwise without a trailing slash. */
export function normalizeBackendPath(path?: string): string | undefined {
  const p = (path ?? "").trim();
  if (p === "" || p === "/") return undefined;
  return p.endsWith("/") ? p.slice(0, -1) : p;
}

export function validateBackendPath(path?: string): string | undefined {
  const p = normalizeBackendPath(path);
  if (!p) return undefined;
  if (!p.startsWith("/")) return "The path must start with /";
  if (p.length > 512) return "The path is too long";
  if (/[\s?#%\\;\x00-\x1f\x7f]/.test(p))
    return "Spaces and ? # % ; \\ are not allowed";
  if (p.slice(1).split("/").some((s) => s === "" || s === "." || s === ".."))
    return 'Empty, "." and ".." segments are not allowed';
  return undefined;
}

/** What the backend gets for a request to `location`/page. */
export function backendPathExample(
  backendPath?: string,
  opts: { location?: string; preserve?: boolean } = {},
): string {
  const kept = opts.preserve ? (normalizeBackendPath(opts.location) ?? "") : "";
  return `${normalizeBackendPath(backendPath) ?? ""}${kept}/page`;
}
