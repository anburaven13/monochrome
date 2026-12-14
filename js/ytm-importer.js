import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { findBestMatch } from './playlist-importer.js';

const YTM_BROWSE_URL = 'https://music.youtube.com/youtubei/v1/browse?prettyPrint=false';
const YTM_CLIENT_CONTEXT = {
    client: {
        clientName: 'WEB_REMIX',
        clientVersion: '1.20241127.01.00',
        hl: 'en',
        gl: 'US',
    },
};

const MAX_CONTINUATION_PAGES = 20;

/**
 * Extracts a YouTube / YouTube Music playlist ID from a URL or raw ID string.
 * @param {string} input
 * @returns {string | null}
 */
export function extractYtmPlaylistId(input) {
    const raw = String(input || '').trim();
    if (!raw) return null;

    if (/^(?:VL)?(?:PL|OLAK5uy_|RDCLAK5uy_|UU|LL|FL)[A-Za-z0-9_-]{8,}$/.test(raw)) {
        return raw.startsWith('VL') ? raw.slice(2) : raw;
    }

    try {
        const url = new URL(raw);
        const host = url.hostname.toLowerCase();
        if (
            host === 'music.youtube.com' ||
            host === 'youtube.com' ||
            host === 'www.youtube.com' ||
            host === 'm.youtube.com' ||
            host === 'youtu.be'
        ) {
            const listId = url.searchParams.get('list')?.trim();
            if (listId && /^[A-Za-z0-9_-]{8,}$/.test(listId)) {
                return listId.startsWith('VL') ? listId.slice(2) : listId;
            }
        }
    } catch {
        return null;
    }

    return null;
}

function joinRunsText(runs) {
    if (!Array.isArray(runs)) return '';
    return runs
        .map((r) => r?.text || '')
        .join('')
        .trim();
}

function getRunPageType(run) {
    return run?.navigationEndpoint?.browseEndpoint?.browseEndpointContextSupportedConfigs
        ?.browseEndpointContextMusicConfig?.pageType;
}

function isDurationOrCountText(text) {
    const t = String(text || '').trim();
    return /^\d+:\d{2}(?::\d{2})?$/.test(t) || /^\d[\d.,]*\s*(?:views|plays|songs|tracks)$/i.test(t);
}

function parseYtmTrackRenderer(renderer) {
    if (!renderer) return null;
    const cols = renderer.flexColumns || [];
    if (cols.length === 0) return null;

    const titleRuns = cols[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];
    const title = joinRunsText(titleRuns);
    if (!title) return null;

    const artistRuns = cols[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];
    const taggedArtists = artistRuns.filter((r) => getRunPageType(r) === 'MUSIC_PAGE_TYPE_ARTIST').map((r) => r.text);

    let artist = '';
    if (taggedArtists.length > 0) {
        artist = taggedArtists.join(', ');
    } else {
        const fallbackParts = joinRunsText(artistRuns)
            .split('•')
            .map((part) => part.trim())
            .filter((part) => part && !isDurationOrCountText(part));
        artist = fallbackParts[0] || '';
    }

    let album = '';
    for (let i = 1; i < cols.length; i += 1) {
        const colRuns = cols[i]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || [];
        const albumRun = colRuns.find((r) => getRunPageType(r) === 'MUSIC_PAGE_TYPE_ALBUM');
        if (albumRun?.text) {
            album = albumRun.text.trim();
            break;
        }
    }
    if (!album && cols[2]) {
        const col2Text = joinRunsText(cols[2]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs);
        if (col2Text && !isDurationOrCountText(col2Text)) {
            album = col2Text;
        }
    }

    return { title, artist, album };
}

function extractContinuationToken(container) {
    const direct = container?.continuations?.[0]?.nextContinuationData?.continuation;
    if (direct) return direct;

    const items = container?.contents;
    if (Array.isArray(items)) {
        for (const item of items) {
            const token = item?.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token;
            if (token) return token;
        }
    }
    return null;
}

/**
 * Parses a YouTube Music Innertube browse JSON response into metadata, tracks, and continuation token.
 * @param {Record<string, any>} data
 */
export function parseYtmBrowseResponse(data) {
    let title = '';
    let description = '';
    let cover = '';

    const twoCol = data?.contents?.twoColumnBrowseResultsRenderer;
    const headerRenderer =
        twoCol?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents?.[0]?.musicResponsiveHeaderRenderer ||
        data?.header?.musicDetailHeaderRenderer;

    if (headerRenderer) {
        title = joinRunsText(headerRenderer.title?.runs);
        description = joinRunsText(headerRenderer.description?.musicDescriptionShelfRenderer?.description?.runs) ||
            joinRunsText(headerRenderer.description?.runs);
        const thumbs =
            headerRenderer.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails ||
            headerRenderer.thumbnail?.croppedSquareThumbnailRenderer?.thumbnail?.thumbnails ||
            [];
        if (thumbs.length > 0) {
            cover = thumbs[thumbs.length - 1]?.url || '';
        }
    }

    const shelf =
        twoCol?.secondaryContents?.sectionListRenderer?.contents?.[0]?.musicPlaylistShelfRenderer ||
        data?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer
            ?.contents?.[0]?.musicPlaylistShelfRenderer ||
        data?.continuationContents?.musicPlaylistShelfContinuation;

    const rawItems =
        shelf?.contents || data?.onResponseReceivedActions?.[0]?.appendContinuationItemsAction?.continuationItems || [];

    const items = [];
    for (const entry of rawItems) {
        const renderer = entry?.musicResponsiveListItemRenderer;
        const parsed = parseYtmTrackRenderer(renderer);
        if (parsed) items.push(parsed);
    }

    const continuation = extractContinuationToken(shelf) || extractContinuationToken({ contents: rawItems });

    return { title, description, cover, items, continuation };
}

/**
 * Strips common YouTube video/topic noise from titles and channel names for better catalog matching.
 */
export function cleanYtmMetadata(title, artist) {
    const cleanedTitle = String(title || '')
        .replace(/\s*[([]\s*(?:official\s+)?(?:music\s+)?(?:video|audio|lyric\s*video|lyrics|visualizer|hd|4k)\s*[)\]]/gi, '')
        .trim();
    const cleanedArtist = String(artist || '')
        .replace(/\s*-\s*Topic$/i, '')
        .replace(/VEVO$/i, '')
        .trim();
    return {
        title: cleanedTitle || String(title || '').trim(),
        artist: cleanedArtist || String(artist || '').trim(),
    };
}

async function postYtmBrowse(payload) {
    const headers = {
        'Content-Type': 'application/json',
        Origin: 'https://music.youtube.com',
        Referer: 'https://music.youtube.com/',
        'Accept-Language': 'en-US,en;q=0.9',
    };

    if (Capacitor?.isNativePlatform?.()) {
        const res = await CapacitorHttp.post({
            url: YTM_BROWSE_URL,
            headers,
            data: payload,
        });
        if (res.status < 200 || res.status >= 300) {
            throw new Error(`YouTube Music returned HTTP ${res.status}`);
        }
        return typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
    }

    let response;
    try {
        response = await fetch(YTM_BROWSE_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
        });
    } catch {
        throw new Error(
            'Browser CORS blocked direct access to YouTube Music. Use the Android app for direct YTM URL import, or export to CSV/JSPF on web.'
        );
    }

    if (!response.ok) {
        throw new Error(`YouTube Music returned HTTP ${response.status}`);
    }
    return response.json();
}

/**
 * Fetches a public/unlisted YouTube Music playlist by URL or ID and matches tracks against Monochrome's API.
 */
export async function importYtmPlaylist(urlOrId, api, onProgress, importOptions = { strictArtistMatch: true }) {
    const playlistId = extractYtmPlaylistId(urlOrId);
    if (!playlistId) {
        throw new Error('Invalid YouTube Music playlist URL. Expected a link like https://music.youtube.com/playlist?list=...');
    }

    const firstData = await postYtmBrowse({
        context: YTM_CLIENT_CONTEXT,
        browseId: `VL${playlistId}`,
    });

    const firstPage = parseYtmBrowseResponse(firstData);
    const playlistMeta = {
        title: firstPage.title,
        description: firstPage.description,
        cover: firstPage.cover,
    };

    const rawEntries = [...firstPage.items];
    let continuation = firstPage.continuation;
    let pages = 1;

    while (continuation && pages < MAX_CONTINUATION_PAGES) {
        pages += 1;
        const nextData = await postYtmBrowse({
            context: YTM_CLIENT_CONTEXT,
            continuation,
        });
        const nextPage = parseYtmBrowseResponse(nextData);
        rawEntries.push(...nextPage.items);
        continuation = nextPage.continuation;
    }

    if (rawEntries.length === 0) {
        throw new Error('No tracks found. Make sure the playlist is Public or Unlisted (not Private).');
    }

    const tracks = [];
    const missingTracks = [];
    const total = rawEntries.length;

    for (let i = 0; i < total; i += 1) {
        const entry = rawEntries[i];
        const { title, artist } = cleanYtmMetadata(entry.title, entry.artist);

        if (onProgress) {
            onProgress({
                current: i,
                total,
                currentTrack: title || 'Unknown track',
                currentArtist: artist || '',
            });
        }

        if (!title) continue;
        await new Promise((resolve) => setTimeout(resolve, 250));

        try {
            const searchQuery = artist ? `${title} ${artist}` : title;
            const searchResults = await api.searchTracks(searchQuery);
            const matched =
                searchResults?.items?.length > 0
                    ? findBestMatch(searchResults.items, artist, entry.album, importOptions, title, null) ||
                      (!artist ? searchResults.items[0] : null)
                    : null;

            if (matched) {
                tracks.push(matched);
            } else {
                missingTracks.push({ title, artist, album: entry.album || '' });
            }
        } catch {
            missingTracks.push({ title, artist, album: entry.album || '' });
        }
    }

    if (onProgress) {
        onProgress({
            current: total,
            total,
            currentTrack: 'Done',
            currentArtist: '',
        });
    }

    return {
        tracks,
        missingTracks,
        title: playlistMeta.title,
        description: playlistMeta.description,
        cover: playlistMeta.cover,
    };
}
