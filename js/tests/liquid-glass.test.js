import { beforeEach, describe, expect, test } from 'vitest';
import {
    SpringValue,
    isLiquidGlassEnabled,
    parseRgbLuminance,
    resolveActiveDockHref,
    setLiquidGlassEnabled,
} from '../liquid-glass.js';

describe('liquid-glass.js', () => {
    beforeEach(() => {
        const store = new Map();
        globalThis.localStorage = {
            getItem: (k) => (store.has(k) ? store.get(k) : null),
            setItem: (k, v) => store.set(k, String(v)),
            removeItem: (k) => store.delete(k),
            clear: () => store.clear(),
        };
    });

    describe('toggle persistence', () => {
        test('defaults to false (default Monochrome UI) and toggles cleanly', () => {
            expect(isLiquidGlassEnabled()).toBe(false);
            setLiquidGlassEnabled(true);
            expect(isLiquidGlassEnabled()).toBe(true);
            setLiquidGlassEnabled(false);
            expect(isLiquidGlassEnabled()).toBe(false);
        });
    });

    describe('resolveActiveDockHref', () => {
        test('maps root and home paths to /', () => {
            expect(resolveActiveDockHref('/')).toBe('/');
            expect(resolveActiveDockHref('/home')).toBe('/');
            expect(resolveActiveDockHref('/index.html')).toBe('/');
        });

        test('maps nested dock routes to their tab href', () => {
            expect(resolveActiveDockHref('/library')).toBe('/library');
            expect(resolveActiveDockHref('/library/playlists')).toBe('/library');
            expect(resolveActiveDockHref('/recent/')).toBe('/recent');
            expect(resolveActiveDockHref('/unreleased/123')).toBe('/unreleased');
            expect(resolveActiveDockHref('/settings')).toBe('/settings');
        });

        test('returns null for non-dock routes', () => {
            expect(resolveActiveDockHref('/album/123')).toBeNull();
            expect(resolveActiveDockHref('/search/daft%20punk')).toBeNull();
        });
    });

    describe('parseRgbLuminance', () => {
        test('computes relative luminance for hex and rgb colors', () => {
            expect(parseRgbLuminance('#ffffff')).toBeCloseTo(1, 2);
            expect(parseRgbLuminance('#000000')).toBeCloseTo(0, 2);
            expect(parseRgbLuminance('rgb(239, 241, 245)')).toBeGreaterThan(0.8);
            expect(parseRgbLuminance('invalid')).toBeNull();
        });
    });

    describe('SpringValue', () => {
        test('converges toward target with damped spring physics', () => {
            const spring = new SpringValue(0);
            spring.target = 120;

            let active = true;
            for (let i = 0; i < 120 && active; i += 1) {
                active = spring.step(1 / 60);
            }

            expect(active).toBe(false);
            expect(spring.value).toBeCloseTo(120, 0);
        });
    });
});
