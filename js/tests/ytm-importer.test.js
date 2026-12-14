import { describe, expect, test, vi } from 'vitest';

vi.mock('@capacitor/core', () => ({
    Capacitor: { isNativePlatform: () => false },
    CapacitorHttp: { post: vi.fn() },
}));

vi.mock('../playlist-importer.js', () => ({
    findBestMatch: (items) => items?.[0] || null,
}));

import { cleanYtmMetadata, extractYtmPlaylistId, parseYtmBrowseResponse } from '../ytm-importer.js';

describe('ytm-importer.js', () => {
    describe('extractYtmPlaylistId', () => {
        test('extracts playlist ID from music.youtube.com and youtube.com URLs', () => {
            expect(extractYtmPlaylistId('https://music.youtube.com/playlist?list=PL1234567890abcdef')).toBe(
                'PL1234567890abcdef'
            );
            expect(extractYtmPlaylistId('https://www.youtube.com/watch?v=abc123&list=OLAK5uy_1234567890')).toBe(
                'OLAK5uy_1234567890'
            );
            expect(extractYtmPlaylistId('PL1234567890abcdef')).toBe('PL1234567890abcdef');
            expect(extractYtmPlaylistId('VLPL1234567890abcdef')).toBe('PL1234567890abcdef');
        });

        test('rejects invalid or non-YouTube URLs', () => {
            expect(extractYtmPlaylistId('')).toBeNull();
            expect(extractYtmPlaylistId('https://open.spotify.com/playlist/1234567890')).toBeNull();
            expect(extractYtmPlaylistId('https://music.youtube.com/watch?v=abc123')).toBeNull();
        });
    });

    describe('cleanYtmMetadata', () => {
        test('strips YouTube noise from title and artist', () => {
            expect(cleanYtmMetadata('Midnight City (Official Video)', 'M83 - Topic')).toEqual({
                title: 'Midnight City',
                artist: 'M83',
            });
            expect(cleanYtmMetadata('Blinding Lights [Official Audio]', 'TheWeekndVEVO')).toEqual({
                title: 'Blinding Lights',
                artist: 'TheWeeknd',
            });
        });
    });

    describe('parseYtmBrowseResponse', () => {
        test('parses header metadata, tracks, and continuation token', () => {
            const sample = {
                contents: {
                    twoColumnBrowseResultsRenderer: {
                        tabs: [
                            {
                                tabRenderer: {
                                    content: {
                                        sectionListRenderer: {
                                            contents: [
                                                {
                                                    musicResponsiveHeaderRenderer: {
                                                        title: { runs: [{ text: 'My YTM Mix' }] },
                                                        description: { runs: [{ text: 'Late night vibes' }] },
                                                        thumbnail: {
                                                            musicThumbnailRenderer: {
                                                                thumbnail: {
                                                                    thumbnails: [{ url: 'https://example.com/cover.jpg' }],
                                                                },
                                                            },
                                                        },
                                                    },
                                                },
                                            ],
                                        },
                                    },
                                },
                            },
                        ],
                        secondaryContents: {
                            sectionListRenderer: {
                                contents: [
                                    {
                                        musicPlaylistShelfRenderer: {
                                            contents: [
                                                {
                                                    musicResponsiveListItemRenderer: {
                                                        flexColumns: [
                                                            {
                                                                musicResponsiveListItemFlexColumnRenderer: {
                                                                    text: { runs: [{ text: 'Dracula (feat. JENNIE)' }] },
                                                                },
                                                            },
                                                            {
                                                                musicResponsiveListItemFlexColumnRenderer: {
                                                                    text: {
                                                                        runs: [
                                                                            {
                                                                                text: 'Tame Impala',
                                                                                navigationEndpoint: {
                                                                                    browseEndpoint: {
                                                                                        browseEndpointContextSupportedConfigs: {
                                                                                            browseEndpointContextMusicConfig: {
                                                                                                pageType: 'MUSIC_PAGE_TYPE_ARTIST',
                                                                                            },
                                                                                        },
                                                                                    },
                                                                                },
                                                                            },
                                                                        ],
                                                                    },
                                                                },
                                                            },
                                                            {
                                                                musicResponsiveListItemFlexColumnRenderer: {
                                                                    text: {
                                                                        runs: [
                                                                            {
                                                                                text: 'Dracula',
                                                                                navigationEndpoint: {
                                                                                    browseEndpoint: {
                                                                                        browseEndpointContextSupportedConfigs: {
                                                                                            browseEndpointContextMusicConfig: {
                                                                                                pageType: 'MUSIC_PAGE_TYPE_ALBUM',
                                                                                            },
                                                                                        },
                                                                                    },
                                                                                },
                                                                            },
                                                                        ],
                                                                    },
                                                                },
                                                            },
                                                        ],
                                                    },
                                                },
                                            ],
                                            continuations: [{ nextContinuationData: { continuation: 'CONT_TOKEN_1' } }],
                                        },
                                    },
                                ],
                            },
                        },
                    },
                },
            };

            const parsed = parseYtmBrowseResponse(sample);
            expect(parsed.title).toBe('My YTM Mix');
            expect(parsed.description).toBe('Late night vibes');
            expect(parsed.cover).toBe('https://example.com/cover.jpg');
            expect(parsed.continuation).toBe('CONT_TOKEN_1');
            expect(parsed.items).toEqual([
                { title: 'Dracula (feat. JENNIE)', artist: 'Tame Impala', album: 'Dracula' },
            ]);
        });
    });
});
