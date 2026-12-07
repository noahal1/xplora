/** Media database API client with auth support */

import type { MediaImport, WishlistItem, MediaDetail, DBSession, DBSessionDetail, Recommendation, MediaSearchResult, ExternalDetail, StatsData } from "../types";

export const API_BASE = "/api";

/**
 * The interface to the deep HTTP core. Callers describe intent (path, method,
 * body, signal); the core owns base URL, token, headers, HTML detection,
 * 401 redirect and error parsing. `token` and `redirectOn401` exist only for
 * the flows where a 401 is not a session expiry (first-run setup, login).
 */
export interface ApiOptions {
  method?: string;
  body?: BodyInit | null;
  signal?: AbortSignal | null;
  /** Explicit token for first-run flows (before localStorage is populated). */
  token?: string | null;
  /** false → public endpoint, no Bearer header. */
  auth?: boolean;
  /** false → 401 is a legitimate answer; do not redirect. */
  redirectOn401?: boolean;
  headers?: Record<string, string>;
  /** Notified once response headers arrive (callers may clear their own timer). */
  onResponse?: () => void;
}

/** Legacy header helper for the 83 exported wrappers; kept so their behaviour is exact. */
function getAuthHeaders(): Record<string, string> {
  const token = localStorage.getItem("xplora-token");
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token) headers["Authorization"] = `Bearer ${token}`;
  return headers;
}

function apiUrl(path: string): string {
  if (path === API_BASE || path.startsWith(`${API_BASE}/`) || path.startsWith(`${API_BASE}?`)) return path;
  return path.startsWith("/") ? `${API_BASE}${path}` : path;
}

function buildHeaders(opts: ApiOptions): Record<string, string> {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  // An explicit Authorization (first-run setup / freshly-issued token before
  // localStorage is populated) always wins over the stored token.
  if (!headers["Authorization"]) {
    const token = opts.token !== undefined
      ? opts.token
      : opts.auth === false ? null : localStorage.getItem("xplora-token");
    if (token) headers["Authorization"] = `Bearer ${token}`;
  }
  // FormData carries its own multipart boundary; JSON bodies need a type.
  if (opts.body != null && !(opts.body instanceof FormData) && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }
  return headers;
}

/**
 * The deep core: ONE owner of base URL, token, HTML detection and the
 * session-expiry 401 redirect. Returns the raw Response so heterogeneous
 * consumers (blob export, login, fire-and-forget pollers) keep their own
 * `.ok` / `.json()` / `.blob()` control flow.
 */
async function coreFetch(path: string, init: RequestInit, redirectOn401 = true): Promise<Response> {
  const res = await fetch(path, init);
  const contentType = res.headers.get("content-type") || "";
  if (contentType.includes("text/html")) {
    throw new Error("服务器返回了 HTML 页面，请检查后端服务是否已启动并包含最新路由");
  }
  if (res.status === 401 && redirectOn401) {
    localStorage.removeItem("xplora-token");
    window.location.href = "/login";
    throw new Error("登录已过期，请重新登录");
  }
  return res;
}

/** Centralized non-ok error parsing, used by the JSON helpers and SSE. */
async function assertOk(res: Response): Promise<Response> {
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: "服务器错误" }));
    throw new Error(err.detail || `请求失败 (${res.status})`);
  }
  return res;
}

/** Thin adapter so the 83 exported wrappers keep their exact behaviour. */
async function fetchJSON<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await coreFetch(apiUrl(url), options ?? {});
  await assertOk(res);
  return res.json();
}

async function perform(path: string, opts: ApiOptions): Promise<Response> {
  const res = await coreFetch(apiUrl(path), {
    method: opts.method,
    headers: buildHeaders(opts),
    body: opts.body ?? undefined,
    signal: opts.signal ?? undefined,
  }, opts.redirectOn401 !== false);
  opts.onResponse?.();
  return res;
}

/** JSON request for migrated call sites — small interface, deep implementation. */
export async function apiFetch<T = unknown>(path: string, opts: ApiOptions = {}): Promise<T> {
  const res = await assertOk(await perform(path, opts));
  return res.json();
}

/** Validated raw Response for fire-and-forget / blob / login consumers. */
export function apiFetchResponse(path: string, opts: ApiOptions = {}): Promise<Response> {
  return perform(path, opts);
}

/** SSE — owns fetch + framing; yields one { event, data } per complete frame. */
export async function* streamEvents(
  path: string,
  opts: ApiOptions = {},
): AsyncGenerator<{ event: string; data: any }> {
  const res = await assertOk(await perform(path, opts));
  if (!res.body) return;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split("\n\n");
    buffer = frames.pop() || "";
    for (const frame of frames) {
      let event = "message";
      let raw = "";
      for (const line of frame.split("\n")) {
        if (line.startsWith("event: ")) event = line.slice(7).trim();
        else if (line.startsWith("data: ")) raw = line.slice(6).trim();
      }
      if (!raw) continue;
      let data: any;
      try { data = JSON.parse(raw); }
      catch { console.warn("SSE parse warning: invalid event data", raw); continue; }
      yield { event, data };
    }
  }
}

/** Add a single watched media item */
export async function addWatchedMedia(
  item: {
    title: string;
    year?: number | null;
    genre?: string | null;
    tmdb_id?: string | null;
    original_title?: string | null;
  }
): Promise<MediaDetail & { converted_from_wishlist?: boolean }> {
  return fetchJSON(`${API_BASE}/media`, {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify(item),
  });
}

/** Replace all watched media items */
export async function replaceMedia(items: MediaImport[]): Promise<void> {
  await fetchJSON(`${API_BASE}/media/replace`, {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify({ movies: items }),
  });
}

/** Lightweight endpoint: get just media titles for duplicate detection */
export async function listMediaTitles(): Promise<string[]> {
  const data = await fetchJSON<{ titles: string[] }>(`${API_BASE}/media/titles`, { headers: getAuthHeaders() });
  return data.titles;
}

/** List media items with search & pagination & optional status filter */
export async function listMedia(params: {
  search?: string;
  page?: number;
  page_size?: number;
  status?: string;
  sort_field?: string;
  sort_dir?: string;
  rating_min?: number;
  rating_max?: number;
  has_error?: boolean;
  media_type?: string;
  genre?: string;
  country?: string;
  /** "light" — only title/rating/year/genre/media_type/tmdb_id/status/poster; much smaller payload */
  fields?: string;
  signal?: AbortSignal;
}): Promise<{ media: MediaDetail[]; total: number }> {
  const qs = new URLSearchParams();
  if (params.search) qs.set("search", params.search);
  if (params.page !== undefined) qs.set("page", String(params.page));
  if (params.page_size) qs.set("page_size", String(params.page_size));
  if (params.status) qs.set("status", params.status);
  if (params.sort_field) qs.set("sort_field", params.sort_field);
  if (params.sort_dir) qs.set("sort_dir", params.sort_dir);
  if (params.rating_min !== undefined) qs.set("rating_min", String(params.rating_min));
  if (params.rating_max !== undefined) qs.set("rating_max", String(params.rating_max));
  if (params.has_error) qs.set("has_error", "true");
  if (params.media_type) qs.set("media_type", params.media_type);
  if (params.genre) qs.set("genre", params.genre);
  if (params.country) qs.set("country", params.country);
  if (params.fields) qs.set("fields", params.fields);
  return fetchJSON(`${API_BASE}/media?${qs.toString()}`, { headers: getAuthHeaders(), signal: params.signal });
}

/** Update a single media item — supports all metadata fields */
export async function updateMedia(
  id: number,
  data: {
    title: string;
    rating: number;
    year?: number | null;
    genre?: string | null;
    overview?: string | null;

    runtime?: number | null;
    imdb_id?: string | null;
    tmdb_id?: string | null;
    country?: string | null;
    tagline?: string | null;
    poster_url?: string | null;
    status?: string;
    media_type?: string;
    tv_series_id?: string | null;
    season_number?: number | null;
    episode_count?: number | null;
    series_poster_url?: string | null;
    created_at?: string;
  }
): Promise<MediaDetail> {
  return fetchJSON(`${API_BASE}/media/${id}`, {
    method: "PUT",
    headers: getAuthHeaders(),
    body: JSON.stringify(data),
  });
}

/** Mark a wishlist item as watched */
export async function markMediaAsWatched(
  id: number,
  rating: number
): Promise<MediaDetail> {
  return fetchJSON(`${API_BASE}/media/${id}/mark-watched`, {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify({ rating }),
  });
}

/** Replace all wishlist items */
export async function replaceWishlist(items: WishlistItem[]): Promise<void> {
  await fetchJSON(`${API_BASE}/wishlist/replace`, {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify({ movies: items }),
  });
}

/** Append items to the wishlist (no clearing of existing items) */
export async function importWishlist(items: WishlistItem[]): Promise<void> {
  await fetchJSON(`${API_BASE}/wishlist/import`, {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify({ movies: items }),
  });
}

/** Add a single item to wishlist */
export async function addToWishlist(
  item: WishlistItem
): Promise<MediaDetail> {
  return fetchJSON(`${API_BASE}/wishlist`, {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify(item),
  });
}

/** Clear all wishlist items */
export async function clearWishlist(): Promise<void> {
  await fetchJSON(`${API_BASE}/wishlist`, { method: "DELETE", headers: getAuthHeaders() });
}

/** Enrich a media item's metadata by scraping TMDB or TVmaze */
export async function enrichMedia(mediaId: number, source: string = "tmdb"): Promise<MediaDetail> {
  return fetchJSON(`${API_BASE}/media/${mediaId}/enrich?source=${source}`, {
    method: "POST",
    headers: getAuthHeaders(),
  });
}

/** Launch background metadata enrichment for all items without posters */
export async function enrichAllMedia(): Promise<{ enqueued: number }> {
  return fetchJSON(`${API_BASE}/media/enrich-all`, {
    method: "POST",
    headers: getAuthHeaders(),
  });
}

/** Download and cache posters for items that already have TMDB CDN URLs */
export async function cachePosters(): Promise<{ enqueued: number }> {
  return fetchJSON(`${API_BASE}/media/cache-posters`, {
    method: "POST",
    headers: getAuthHeaders(),
  });
}

/** Get the status of background metadata enrichment */
export async function getEnrichStatus(): Promise<{
  total: number;
  enriched: number;
  failed: number;
  processed: number;
  pending: number;
}> {
  return fetchJSON(`${API_BASE}/media/enrich-status`, { headers: getAuthHeaders() });
}

/** Delete a single media item */
export async function deleteMedia(id: number): Promise<void> {
  await fetchJSON(`${API_BASE}/media/${id}`, { method: "DELETE", headers: getAuthHeaders() });
}

/** Batch delete media items by IDs */
export async function batchDeleteMedia(ids: number[]): Promise<{ count: number }> {
  return fetchJSON(`${API_BASE}/media/batch-delete`, {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify({ ids }),
  });
}

/** Delete all media items */
export async function deleteAllMedia(): Promise<{ count: number }> {
  return fetchJSON(`${API_BASE}/media`, { method: "DELETE", headers: getAuthHeaders() });
}

/** List sessions */
export async function listSessions(params: {
  page?: number;
  page_size?: number;
}): Promise<{ sessions: DBSession[]; total: number }> {
  const qs = new URLSearchParams();
  if (params.page !== undefined) qs.set("page", String(params.page));
  if (params.page_size) qs.set("page_size", String(params.page_size));
  return fetchJSON(`${API_BASE}/sessions?${qs.toString()}`, { headers: getAuthHeaders() });
}

/** Get session detail */
export async function getSessionDetail(id: number): Promise<DBSessionDetail> {
  return fetchJSON(`${API_BASE}/sessions/${id}`, { headers: getAuthHeaders() });
}

/** Delete a session */
export async function deleteSession(id: number): Promise<void> {
  await fetchJSON(`${API_BASE}/sessions/${id}`, { method: "DELETE", headers: getAuthHeaders() });
}

/** Manually rematch a media item to a specific search result */
export async function rematchMedia(
  mediaId: number,
  source: string,
  sourceId: string,
  mediaType: string = "movie"
): Promise<MediaDetail> {
  return fetchJSON(`${API_BASE}/media/${mediaId}/rematch`, {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify({ source, source_id: sourceId, media_type: mediaType }),
  });
}

/** Search movies/TV via external sources (TMDB / TVmaze) */
export async function searchMedia(
  q: string,
  source: string = "auto",
  media_type?: string
): Promise<{ results: MediaSearchResult[] }> {
  const qs = new URLSearchParams({ q, source });
  if (media_type) qs.set("media_type", media_type);
  return fetchJSON(`${API_BASE}/media/search?${qs.toString()}`, { headers: getAuthHeaders() });
}

/** Get full media details from external source by ID.
 *
 * Pass ``media_type`` ("movie" | "tv") when known — the backend routes to
 * TMDB ``/movie/{id}`` vs ``/tv/{id}`` based on it. Without it TV shows
 * would be looked up in the movie namespace and fail (404 → 502).
 */
export async function getExternalDetail(
  source: string,
  source_id: string,
  media_type?: string
): Promise<ExternalDetail> {
  const qs = new URLSearchParams({ source, source_id });
  if (media_type === "movie" || media_type === "tv") qs.set("media_type", media_type);
  return fetchJSON(`${API_BASE}/media/detail?${qs.toString()}`, { headers: getAuthHeaders() });
}

/** Admin: delete a user */
export async function adminDeleteUser(userId: number): Promise<void> {
  await fetchJSON(`${API_BASE}/auth/users/${userId}`, {
    method: "DELETE",
    headers: getAuthHeaders(),
  });
}

/** Admin: reset a user's password */
export async function adminResetPassword(userId: number, newPassword: string): Promise<void> {
  await fetchJSON(`${API_BASE}/auth/users/${userId}/reset-password`, {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify({ new_password: newPassword }),
  });
}

/** List operation logs (admin only) */
export async function listOperationLogs(params: {
  user_id?: number;
  action?: string;
  page?: number;
  page_size?: number;
}): Promise<{
  logs: Array<{ id: number; user_id: number; username: string; action: string; detail: string | null; created_at: string }>;
  total: number;
}> {
  const qs = new URLSearchParams();
  if (params.user_id !== undefined) qs.set("user_id", String(params.user_id));
  if (params.action) qs.set("action", params.action);
  if (params.page !== undefined) qs.set("page", String(params.page));
  if (params.page_size) qs.set("page_size", String(params.page_size));
  return fetchJSON(`${API_BASE}/logs?${qs.toString()}`, { headers: getAuthHeaders() });
}

/** Check for app updates via GitHub Releases */
export async function checkUpdate(force?: boolean): Promise<{
  current_version: string;
  latest_version: string | null;
  update_available: boolean;
  release_url: string | null;
  release_notes: string | null;
  published_at: string | null;
  /** False when the Docker socket is not mounted (manual trigger unavailable). */
  manual_update_available?: boolean;
  error: string | null;
}> {
  const qs = force ? "?force=true" : "";
  return fetchJSON(`${API_BASE}/update/check${qs}`);
}

/** Manually trigger watchtower to check for updates immediately */
export async function triggerUpdate(): Promise<{ status: string; message: string }> {
  return fetchJSON(`${API_BASE}/update/trigger`, {
    method: "POST",
    headers: getAuthHeaders(),
  });
}

/** Get movie recommendations (non-streaming, bypasses Cloudflare SSE issues) */
export async function getRecommendations(params: {
  movies: { title: string; rating: number; year?: number | null; genre?: string | null; media_type?: string | null }[];
  model: string;
  count: number;
  strategy: string;
  strategy_params?: Record<string, unknown>;
  lang?: string;
  signal?: AbortSignal;
}): Promise<{
  recommendations: Recommendation[];
  model_used: string;
  source_count: number;
}> {
  return fetchJSON(`${API_BASE}/recommend`, {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify({
      movies: params.movies,
      model: params.model,
      count: params.count,
      strategy: params.strategy,
      strategy_params: params.strategy_params,
      lang: params.lang,
    }),
    signal: params.signal,
  });
}

/** Launch AI-powered data repair (background) */
export async function aiRepairMedia(): Promise<{ status: string; message: string }> {
  return fetchJSON(`${API_BASE}/media/ai-repair`, {
    method: "POST",
    headers: getAuthHeaders(),
  });
}

/** Use AI to infer missing genre/country for a single media item.
 *
 * First call (no ``apply``) runs AI inference. If ``needs_review`` is true,
 * call again with ``apply`` to write the chosen fields.
 */
export async function aiInferMedia(
  mediaId: number,
  apply?: { genre?: string | null; country?: string | null }
): Promise<{
  id: number;
  title: string;
  genre: string | null;
  country: string | null;
  existing_genre: string | null;
  existing_country: string | null;
  ai_genre: string | null;
  ai_country: string | null;
  needs_review: boolean;
  updated: boolean;
  message: string;
}> {
  return fetchJSON(`${API_BASE}/media/${mediaId}/ai-infer`, {
    method: "POST",
    headers: getAuthHeaders(),
    body: apply ? JSON.stringify({ apply }) : undefined,
  });
}

/** Poll the current AI repair progress */
export async function getAiRepairStatus(): Promise<{
  status: string | null;
  step: string;
  message: string;
  total: number;
  current: number;
}> {
  return fetchJSON(`${API_BASE}/media/ai-repair/status`, { headers: getAuthHeaders() });
}

/** Run media diagnostics — checks metadata completeness, scrape errors, etc. */
export async function getMediaDiagnostics(): Promise<{
  summary: {
    total: number;
    healthy: number;
    has_issues: number;
    missing_poster_url: number;
    missing_overview: number;

    missing_runtime: number;
    missing_tmdb_id: number;
    missing_country: number;
    missing_episode_count: number;
    has_scrape_error: number;
  };
  items: Array<{
    id: number;
    title: string;
    year: number | null;
    media_type: string;
    status: string;
    rating: number;
    missing_fields: Array<{ field: string; label: string }>;
    missing_count: number;
    has_scrape_error: boolean;
    scrape_error: string | null;
    poster_url: string | null;
    overview: string | null;
    genre: string | null;
    runtime: number | null;
    imdb_id: string | null;
    tmdb_id: string | null;
    country: string | null;
    tagline: string | null;
    tv_series_id: string | null;
    season_number: number | null;
    episode_count: number | null;
    series_poster_url: string | null;
    created_at: string;
  }>;
}> {
  return fetchJSON(`${API_BASE}/media/diagnostics`, { headers: getAuthHeaders() });
}

/** Get all unique countries and genres for filter dropdowns */
export async function getMediaFilters(): Promise<{
  countries: string[];
  genres: string[];
}> {
  return fetchJSON(`${API_BASE}/media/filters`, { headers: getAuthHeaders() });
}

/** Fetch health status */
export async function getHealth(): Promise<{
  status: string;
  version: string;
  database: string;
  database_status: string;
  api_keys: Record<string, boolean>;
}> {
  return fetchJSON(`${API_BASE}/health`);
}

/** Fetch aggregated statistics for the current user's media library.
 *
 * Sends the browser's UTC offset so the backend buckets the monthly trend
 * by the user's local month instead of UTC.
 */
export async function fetchStats(): Promise<StatsData> {
  const tzOffset = -new Date().getTimezoneOffset(); // minutes east of UTC, e.g. 480 for UTC+8
  return fetchJSON(`${API_BASE}/media/stats?tz_offset=${tzOffset}`, { headers: getAuthHeaders() });
}

/** Fetch top rated movies with pin/hide status */
export async function fetchTopRated(): Promise<MediaDetail[]> {
  return fetchJSON(`${API_BASE}/top-rated`, { headers: getAuthHeaders() });
}

/** Reorder the top rated list */
export async function reorderTopRated(orderedIds: number[]): Promise<{ status: string }> {
  return fetchJSON(`${API_BASE}/top-rated/reorder`, {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify({ ordered_ids: orderedIds }),
  });
}

/** Add a media item to the top-rated list */
export async function addToTopRated(mediaId: number): Promise<{ status: string; item: MediaDetail }> {
  return fetchJSON(`${API_BASE}/top-rated/add`, {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify({ media_id: mediaId }),
  });
}

/** Remove a media item from the top-rated list */
export async function removeFromTopRated(mediaId: number): Promise<{ status: string }> {
  return fetchJSON(`${API_BASE}/top-rated/remove`, {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify({ media_id: mediaId }),
  });
}

import type { Playlist, PlaylistItem, PublicPlaylist } from "../types";

// ── Playlist (片单) API ──────────────────────────────────────────

/** List all playlists for the current user.
 *
 * Optional ``item_*`` params make the backend flag each playlist with
 * ``item_included`` when it already contains that media item — used by the
 * add-to-playlist modal to show "已添加" instead of an add button.
 */
export async function listPlaylists(params?: {
  item_media_id?: number | null;
  item_tmdb_id?: string | null;
  item_title?: string | null;
  item_year?: number | null;
}): Promise<{ playlists: Playlist[]; total: number }> {
  const qs = new URLSearchParams();
  if (params?.item_media_id != null) qs.set("item_media_id", String(params.item_media_id));
  if (params?.item_tmdb_id) qs.set("item_tmdb_id", params.item_tmdb_id);
  if (params?.item_title) qs.set("item_title", params.item_title);
  if (params?.item_year != null) qs.set("item_year", String(params.item_year));
  const query = qs.toString();
  return fetchJSON(`${API_BASE}/playlists${query ? `?${query}` : ""}`, { headers: getAuthHeaders() });
}

/** Create a new playlist */
export async function createPlaylist(data: { name: string; description?: string | null }): Promise<Playlist> {
  return fetchJSON(`${API_BASE}/playlists`, {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify(data),
  });
}

/** Get a single playlist with its items */
export async function getPlaylist(id: number): Promise<Playlist> {
  return fetchJSON(`${API_BASE}/playlists/${id}`, { headers: getAuthHeaders() });
}

/** Rename / update playlist metadata */
export async function updatePlaylist(
  id: number,
  data: { name?: string; description?: string | null }
): Promise<Playlist> {
  return fetchJSON(`${API_BASE}/playlists/${id}`, {
    method: "PUT",
    headers: getAuthHeaders(),
    body: JSON.stringify(data),
  });
}

/** Delete a playlist */
export async function deletePlaylist(id: number): Promise<{ status: string }> {
  return fetchJSON(`${API_BASE}/playlists/${id}`, {
    method: "DELETE",
    headers: getAuthHeaders(),
  });
}

/** Enable sharing; returns the share token */
export async function sharePlaylist(id: number): Promise<{ status: string; share_token: string }> {
  return fetchJSON(`${API_BASE}/playlists/${id}/share`, {
    method: "POST",
    headers: getAuthHeaders(),
  });
}

/** Disable sharing (revokes token) */
export async function unsharePlaylist(id: number): Promise<{ status: string }> {
  return fetchJSON(`${API_BASE}/playlists/${id}/share`, {
    method: "DELETE",
    headers: getAuthHeaders(),
  });
}

/** Get current share state */
export async function getShareState(id: number): Promise<{ shared: boolean; share_token: string | null }> {
  return fetchJSON(`${API_BASE}/playlists/${id}/share`, { headers: getAuthHeaders() });
}

/** Add an item to a playlist (media_id or snapshot fields) */
export async function addPlaylistItem(
  playlistId: number,
  data: {
    media_id?: number | null;
    title?: string | null;
    year?: number | null;
    genre?: string | null;
    media_type?: string | null;
    poster_url?: string | null;
    overview?: string | null;
    tmdb_id?: string | null;
    country?: string | null;
    note?: string | null;
  }
): Promise<PlaylistItem> {
  return fetchJSON(`${API_BASE}/playlists/${playlistId}/items`, {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify(data),
  });
}

/** Reorder playlist items */
export async function reorderPlaylistItems(
  playlistId: number,
  orderedIds: number[]
): Promise<{ status: string; count: number }> {
  return fetchJSON(`${API_BASE}/playlists/${playlistId}/items/reorder`, {
    method: "PUT",
    headers: getAuthHeaders(),
    body: JSON.stringify({ ordered_ids: orderedIds }),
  });
}

/** Update a playlist item (note / metadata) */
export async function updatePlaylistItem(
  playlistId: number,
  itemId: number,
  data: { note?: string | null; title?: string | null; year?: number | null; genre?: string | null; poster_url?: string | null }
): Promise<PlaylistItem> {
  return fetchJSON(`${API_BASE}/playlists/${playlistId}/items/${itemId}`, {
    method: "PUT",
    headers: getAuthHeaders(),
    body: JSON.stringify(data),
  });
}

/** Remove an item from a playlist */
export async function deletePlaylistItem(playlistId: number, itemId: number): Promise<{ status: string }> {
  return fetchJSON(`${API_BASE}/playlists/${playlistId}/items/${itemId}`, {
    method: "DELETE",
    headers: getAuthHeaders(),
  });
}

/** Fetch a shared playlist read-only (no auth) */
export async function getPublicPlaylist(token: string): Promise<PublicPlaylist> {
  return fetchJSON(`${API_BASE}/share/${encodeURIComponent(token)}`, { headers: {} });
}

/** Generate playlist name candidates + famous director/actor suggestions with AI
 * based on a single movie — one combined call. Returns both ``names`` (pick one
 * to name a new playlist) and ``people`` (famous director/actor themed
 * playlists, empty when not applicable). */
export async function generatePlaylistAIName(data: {
  title: string;
  year?: number | null;
  genre?: string | null;
  overview?: string | null;
  media_type?: string | null;
  model?: string;
  lang?: string;
}): Promise<{
  names: string[];
  people: Array<{ name: string; role: string; playlist_name: string }>;
  model_used: string;
}> {
  return fetchJSON(`${API_BASE}/playlists/ai-name`, {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify(data),
  });
}

/** AI: suggest which existing playlist(s) a movie fits best */
export async function aiCategorizePlaylist(data: {
  title: string;
  year?: number | null;
  genre?: string | null;
  overview?: string | null;
  media_type?: string | null;
  model?: string;
  lang?: string;
}): Promise<{
  suggestions: Array<{ playlist_id: number; name: string; reason: string; confidence: number }>;
  model_used: string;
  reason?: string;
}> {
  return fetchJSON(`${API_BASE}/playlists/ai-categorize`, {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify(data),
  });
}

/** AI: generate a completion plan — items a playlist is missing */
export async function aiCompletePlaylist(
  id: number,
  data: { model?: string; lang?: string; count?: number }
): Promise<{
  suggestions: Array<{
    title: string;
    year?: number | null;
    genre?: string | null;
    media_type?: string | null;
    reason: string;
    confidence: number;
    poster_url?: string | null;
    tmdb_id?: string | null;
  }>;
  model_used: string;
}> {
  return fetchJSON(`${API_BASE}/playlists/${id}/ai-complete`, {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify(data),
  });
}

import type { MediaServer, ServerFormData, VerifyResult, MediaLibrary, MediaServerSearchResult, LibraryItemResult } from "../types";

// ── Media Server API ──────────────────────────────────────────

/** List all media servers for the current user */
export async function listMediaServers(): Promise<MediaServer[]> {
  const data = await fetchJSON<{ servers: MediaServer[] }>(`${API_BASE}/media-servers`, { headers: getAuthHeaders() });
  return data.servers;
}

/** Verify a media server connection (without saving) */
export async function verifyMediaServer(
  data: ServerFormData
): Promise<VerifyResult> {
  return fetchJSON(`${API_BASE}/media-servers/verify`, {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify(data),
  });
}

/** Verify a saved media server connection */
export async function verifySavedMediaServer(serverId: number): Promise<VerifyResult> {
  return fetchJSON(`${API_BASE}/media-servers/${serverId}/verify`, { headers: getAuthHeaders() });
}

/** Add a new media server */
export async function addMediaServer(
  data: ServerFormData
): Promise<MediaServer> {
  return fetchJSON(`${API_BASE}/media-servers`, {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify(data),
  });
}

/** Update a media server */
export async function updateMediaServer(
  serverId: number,
  data: Partial<ServerFormData & { is_active: boolean }>
): Promise<MediaServer> {
  return fetchJSON(`${API_BASE}/media-servers/${serverId}`, {
    method: "PUT",
    headers: getAuthHeaders(),
    body: JSON.stringify(data),
  });
}

/** Delete a media server */
export async function deleteMediaServer(serverId: number): Promise<void> {
  await fetchJSON(`${API_BASE}/media-servers/${serverId}`, {
    method: "DELETE",
    headers: getAuthHeaders(),
  });
}

/** Get libraries from a media server */
export async function getMediaServerLibraries(serverId: number): Promise<MediaLibrary[]> {
  const data = await fetchJSON<{ libraries: MediaLibrary[] }>(`${API_BASE}/media-servers/${serverId}/libraries`, { headers: getAuthHeaders() });
  return data.libraries;
}

/** Get items in a specific library */
export async function getMediaServerLibraryItems(
  serverId: number,
  libraryId: string,
  limit: number = 50,
  startIndex: number = 0
): Promise<LibraryItemResult> {
  const qs = new URLSearchParams({ limit: String(limit), start_index: String(startIndex) });
  return fetchJSON(`${API_BASE}/media-servers/${serverId}/libraries/${libraryId}/items?${qs.toString()}`, { headers: getAuthHeaders() });
}

/** Refresh a media server library (or all libraries) */
export async function refreshMediaServer(
  serverId: number,
  libraryId?: string
): Promise<{ status: string; library_id?: string; refreshed?: number; total?: number }> {
  return fetchJSON(`${API_BASE}/media-servers/${serverId}/refresh`, {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify(libraryId ? { library_id: libraryId } : {}),
  });
}

/** Sync media server library items into the DB cache */
export async function syncMediaServerLibrary(
  serverId: number
): Promise<{ status: string; cached: number; message: string }> {
  return fetchJSON(`${API_BASE}/media-servers/${serverId}/sync-library`, {
    method: "POST",
    headers: getAuthHeaders(),
  });
}

/** Import watched items from a media server into Xplora */
export async function importWatchedFromServer(
  serverId: number
): Promise<{ imported: number; moved_from_wishlist: number; skipped: number; message: string }> {
  return fetchJSON(`${API_BASE}/media-servers/${serverId}/import-watched`, {
    method: "POST",
    headers: getAuthHeaders(),
  });
}

/** Batch-search wishlist titles against a media server */
export async function batchSearchMediaServer(
  serverId: number,
  titles: string[]
): Promise<{ results: Record<string, { found: boolean; title?: string; year?: number | null; id?: string }> }> {
  return fetchJSON(`${API_BASE}/media-servers/${serverId}/batch-search`, {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify({ titles }),
  });
}

/** Search media on a media server */
export async function searchMediaServer(
  serverId: number,
  query: string,
  libraryId?: string
): Promise<MediaServerSearchResult[]> {
  const qs = new URLSearchParams({ q: query });
  if (libraryId) qs.set("library_id", libraryId);
  const data = await fetchJSON<{ results: MediaServerSearchResult[] }>(`${API_BASE}/media-servers/${serverId}/search?${qs.toString()}`, { headers: getAuthHeaders() });
  return data.results;
}

import type { MoviePilotConfig, MoviePilotTorrent, MPSearchResult } from "../types";

// ── MoviePilot API ────────────────────────────────────────────

/** Get the current MoviePilot configuration */
export async function getMPConfig(): Promise<MoviePilotConfig> {
  return fetchJSON(`${API_BASE}/moviepilot/config`, { headers: getAuthHeaders() });
}

/** Save MoviePilot configuration */
export async function saveMPConfig(
  data: { host: string; port: number; api_token: string; use_ssl?: boolean; name?: string }
): Promise<{ status: string; config: MoviePilotConfig }> {
  return fetchJSON(`${API_BASE}/moviepilot/config`, {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify(data),
  });
}

/** Delete MoviePilot configuration */
export async function deleteMPConfig(): Promise<void> {
  await fetchJSON(`${API_BASE}/moviepilot/config`, {
    method: "DELETE",
    headers: getAuthHeaders(),
  });
}

/** Test MoviePilot connection (with optional inline config) */
export async function testMPConnection(
  data?: { host: string; port: number; api_token: string; use_ssl?: boolean }
): Promise<{ online: boolean; message: string; torrent_count?: number }> {
  return fetchJSON(`${API_BASE}/moviepilot/test`, {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify(data || {}),
  });
}

/** Search torrents via MoviePilot.
 *
 * Returns ``results`` plus an optional ``error`` message — when MoviePilot is
 * unreachable the backend returns ``{ results: [], error: "..." }`` so the
 * caller can distinguish "no torrents found" from "search failed".
 */
export async function searchMPTorrents(q: string): Promise<{ results: MPSearchResult[]; error?: string | null }> {
  const qs = new URLSearchParams({ q });
  return fetchJSON(`${API_BASE}/moviepilot/search?${qs.toString()}`, { headers: getAuthHeaders() });
}

/** Download a torrent via MoviePilot */
export async function downloadMPTorrent(
  title: string,
  url: string,
  save_path?: string
): Promise<{ success: boolean; hash: string; message: string }> {
  return fetchJSON(`${API_BASE}/moviepilot/download`, {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify({ title, url, save_path }),
  });
}

/** Get download queue from MoviePilot */
export async function getMPTorrents(): Promise<{ torrents: MoviePilotTorrent[] }> {
  return fetchJSON(`${API_BASE}/moviepilot/torrents`, { headers: getAuthHeaders() });
}

/** Pause a download task in MoviePilot */
export async function pauseMPTorrent(hash: string): Promise<{ success: boolean; message: string }> {
  return fetchJSON(`${API_BASE}/moviepilot/torrents/${encodeURIComponent(hash)}/pause`, {
    method: "POST",
    headers: getAuthHeaders(),
  });
}

/** Resume a paused download task in MoviePilot */
export async function resumeMPTorrent(hash: string): Promise<{ success: boolean; message: string }> {
  return fetchJSON(`${API_BASE}/moviepilot/torrents/${encodeURIComponent(hash)}/resume`, {
    method: "POST",
    headers: getAuthHeaders(),
  });
}

/** Remove a download task from MoviePilot (downloaded files are kept) */
export async function deleteMPTorrent(hash: string): Promise<{ success: boolean; message: string }> {
  return fetchJSON(`${API_BASE}/moviepilot/torrents/${encodeURIComponent(hash)}`, {
    method: "DELETE",
    headers: getAuthHeaders(),
  });
}

// ── Discover (TMDB feeds) API ─────────────────────────────

/** Fetch a TMDB discovery feed (trending / now_playing / upcoming / popular / top_rated). */
export async function getDiscover(params: {
  section?: string;
  media_type?: string;
  window?: string;
  page?: number;
  signal?: AbortSignal;
}): Promise<{ section: string; results: MediaSearchResult[] }> {
  const qs = new URLSearchParams();
  if (params.section) qs.set("section", params.section);
  if (params.media_type) qs.set("media_type", params.media_type);
  if (params.window) qs.set("window", params.window);
  if (params.page) qs.set("page", String(params.page));
  return fetchJSON(`${API_BASE}/discover?${qs.toString()}`, { headers: getAuthHeaders(), signal: params.signal });
}

/** Change current user's password */
export async function changePassword(oldPassword: string, newPassword: string): Promise<void> {
  await fetchJSON(`${API_BASE}/auth/password`, {
    method: "PUT",
    headers: getAuthHeaders(),
    body: JSON.stringify({ old_password: oldPassword, new_password: newPassword }),
  });
}

// ── First-run setup (guided onboarding) API ─────────────────────

/** Public: whether the instance still needs first-run setup. */
export async function getSetupStatus(): Promise<{
  needs_setup: boolean;
  api_keys_configured: boolean;
}> {
  return fetchJSON(`${API_BASE}/setup/status`);
}

/** Public (first-run only): create the admin account and save API keys. */
export async function runSetup(data: {
  username: string;
  password: string;
  api_keys?: Record<string, string>;
}): Promise<{ token: string; username: string; is_admin: boolean }> {
  return fetchJSON(`${API_BASE}/setup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}
