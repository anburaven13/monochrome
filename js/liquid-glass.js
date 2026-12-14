import { closeModal, topModal } from './modal.js';

const LIQUID_GLASS_STORAGE_KEY = 'liquid-glass-ui';
const SPRING_STIFFNESS = 400;
const SPRING_DAMPING = 25;
const ROUTE_SCROLL_IGNORE_MS = 600;
const KEYBOARD_VIEWPORT_RATIO = 0.78;

const DOCK_ROUTE_MAP = [
    { prefix: '/library', href: '/library' },
    { prefix: '/recent', href: '/recent' },
    { prefix: '/unreleased', href: '/unreleased' },
    { prefix: '/settings', href: '/settings' },
];

export function isLiquidGlassEnabled() {
    try {
        return localStorage.getItem(LIQUID_GLASS_STORAGE_KEY) === 'true';
    } catch {
        return false;
    }
}

let refreshLiquidGlassHook = null;

export function setLiquidGlassEnabled(enabled) {
    const next = Boolean(enabled);
    try {
        localStorage.setItem(LIQUID_GLASS_STORAGE_KEY, next ? 'true' : 'false');
    } catch {
        // ignore storage errors
    }
    if (typeof document !== 'undefined') {
        document.documentElement.classList.toggle('liquid-glass-enabled', next);
        if (!next) {
            document.body?.classList.remove('dock-is-hidden');
            document.getElementById('mobile-bottom-dock')?.classList.remove('dock--hidden');
        }
    }
    refreshLiquidGlassHook?.(next);
}

export function parseRgbLuminance(colorStr) {
    const match = String(colorStr || '').match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
    if (match) {
        const [r, g, b] = [Number(match[1]), Number(match[2]), Number(match[3])].map((v) => v / 255);
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
    const hex = String(colorStr || '').trim();
    const hexMatch = hex.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
    if (hexMatch) {
        let digits = hexMatch[1];
        if (digits.length === 3) {
            digits = digits
                .split('')
                .map((c) => c + c)
                .join('');
        }
        const r = parseInt(digits.slice(0, 2), 16) / 255;
        const g = parseInt(digits.slice(2, 4), 16) / 255;
        const b = parseInt(digits.slice(4, 6), 16) / 255;
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
    return null;
}

function syncColorSchemeAttribute() {
    const root = document.documentElement;
    const theme = root.getAttribute('data-theme');
    if (theme === 'white' || theme === 'latte') {
        root.setAttribute('data-color-scheme', 'light');
        return;
    }
    if (theme === 'custom') {
        const bg = getComputedStyle(root).getPropertyValue('--background');
        const luminance = parseRgbLuminance(bg);
        if (luminance !== null && luminance > 0.55) {
            root.setAttribute('data-color-scheme', 'light');
            return;
        }
    }
    root.removeAttribute('data-color-scheme');
}

export function resolveActiveDockHref(pathname) {
    const normalized = String(pathname || '/').replace(/\/+$/, '') || '/';
    for (const entry of DOCK_ROUTE_MAP) {
        if (normalized === entry.prefix || normalized.startsWith(`${entry.prefix}/`)) {
            return entry.href;
        }
    }
    if (normalized === '/' || normalized === '/home' || normalized === '/index.html') {
        return '/';
    }
    return null;
}

export class SpringValue {
    constructor(initial = 0) {
        this.value = initial;
        this.target = initial;
        this.velocity = 0;
    }

    snap(val) {
        this.value = val;
        this.target = val;
        this.velocity = 0;
    }

    step(dt) {
        const force = -SPRING_STIFFNESS * (this.value - this.target);
        const damping = -SPRING_DAMPING * this.velocity;
        const accel = force + damping;
        this.velocity += accel * dt;
        this.value += this.velocity * dt;
        return Math.abs(this.value - this.target) > 0.15 || Math.abs(this.velocity) > 0.5;
    }
}

export function initLiquidGlass() {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    document.documentElement.classList.toggle('liquid-glass-enabled', isLiquidGlassEnabled());
    syncColorSchemeAttribute();

    const themeObserver = new MutationObserver(() => syncColorSchemeAttribute());
    themeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-theme', 'style'],
    });

    const dock = document.getElementById('mobile-bottom-dock');
    const drop = dock?.querySelector('.liquid-drop');
    const dockItems = dock ? [...dock.querySelectorAll('.dock-item')] : [];

    const xSpring = new SpringValue(0);
    const wSpring = new SpringValue(0);
    let springRaf = 0;
    let hasInitializedDrop = false;
    let lastTimestamp = 0;

    const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const applyDropGeometry = (x, width) => {
        if (!drop) return;
        drop.style.transform = `translate3d(${x.toFixed(2)}px, 0, 0)`;
        drop.style.width = `${Math.max(0, width).toFixed(2)}px`;
    };

    const runSpringLoop = (now) => {
        if (!lastTimestamp) lastTimestamp = now;
        const dt = Math.min(0.032, Math.max(0.001, (now - lastTimestamp) / 1000));
        lastTimestamp = now;

        const xActive = xSpring.step(dt);
        const wActive = wSpring.step(dt);
        applyDropGeometry(xSpring.value, wSpring.value);

        if (xActive || wActive) {
            springRaf = requestAnimationFrame(runSpringLoop);
        } else {
            xSpring.snap(xSpring.target);
            wSpring.snap(wSpring.target);
            applyDropGeometry(xSpring.value, wSpring.value);
            drop?.classList.remove('liquid-drop--spring');
            springRaf = 0;
            lastTimestamp = 0;
        }
    };

    const updateLiquidDrop = (immediate = false) => {
        if (!isLiquidGlassEnabled() || !dock || !drop) return;
        const activeHref = resolveActiveDockHref(window.location.pathname);
        let activeItem = null;
        for (const item of dockItems) {
            const href = item.getAttribute('href');
            const isMatch = activeHref !== null && href === activeHref;
            item.classList.toggle('active', isMatch);
            if (isMatch) activeItem = item;
        }

        if (!activeItem) {
            drop.style.opacity = '0';
            return;
        }
        drop.style.opacity = '1';

        const targetX = activeItem.offsetLeft;
        const targetW = activeItem.offsetWidth;
        if (targetW <= 0) return;

        if (immediate || !hasInitializedDrop || prefersReducedMotion()) {
            if (springRaf) {
                cancelAnimationFrame(springRaf);
                springRaf = 0;
                lastTimestamp = 0;
            }
            drop.classList.remove('liquid-drop--spring');
            xSpring.snap(targetX);
            wSpring.snap(targetW);
            applyDropGeometry(targetX, targetW);
            hasInitializedDrop = true;
            return;
        }

        xSpring.target = targetX;
        wSpring.target = targetW;
        drop.classList.add('liquid-drop--spring');
        if (!springRaf) {
            lastTimestamp = 0;
            springRaf = requestAnimationFrame(runSpringLoop);
        }
    };

    let isScrollHidden = false;
    let isKeyboardHidden = false;
    let routeChangedAt = 0;
    let lastScrollY = 0;

    const applyDockVisibility = () => {
        if (!dock || !isLiquidGlassEnabled()) return;
        const hidden = isScrollHidden || isKeyboardHidden;
        dock.classList.toggle('dock--hidden', hidden);
        document.body.classList.toggle('dock-is-hidden', hidden);
    };

    const handleScroll = (rawY) => {
        if (!dock || !isLiquidGlassEnabled()) return;
        const now = performance.now();
        const y = Math.max(0, rawY);
        if (now - routeChangedAt < ROUTE_SCROLL_IGNORE_MS) {
            lastScrollY = y;
            return;
        }

        const delta = y - lastScrollY;
        lastScrollY = y;

        if (y <= 16 || delta < -10) {
            if (isScrollHidden) {
                isScrollHidden = false;
                applyDockVisibility();
            }
        } else if (delta > 10) {
            if (!isScrollHidden) {
                isScrollHidden = true;
                applyDockVisibility();
            }
        }
    };

    window.addEventListener('scroll', () => handleScroll(window.scrollY), { passive: true });
    const mainContent = document.querySelector('.main-content');
    mainContent?.addEventListener('scroll', () => handleScroll(mainContent.scrollTop), { passive: true });

    if (window.visualViewport) {
        let initialViewportHeight = window.visualViewport.height;
        const onViewportResize = () => {
            if (!isLiquidGlassEnabled()) return;
            const currentHeight = window.visualViewport.height;
            if (currentHeight > initialViewportHeight) {
                initialViewportHeight = currentHeight;
            }
            const keyboardOpen =
                initialViewportHeight > 0 && currentHeight / initialViewportHeight < KEYBOARD_VIEWPORT_RATIO;
            if (keyboardOpen !== isKeyboardHidden) {
                isKeyboardHidden = keyboardOpen;
                applyDockVisibility();
            }
        };
        window.visualViewport.addEventListener('resize', onViewportResize);
        window.addEventListener('orientationchange', () => {
            setTimeout(() => {
                if (window.visualViewport) {
                    initialViewportHeight = window.visualViewport.height;
                    onViewportResize();
                }
            }, 250);
        });
    } else {
        const isTextInput = (el) =>
            el instanceof HTMLElement && (el.matches('input, textarea, select') || el.isContentEditable);

        document.addEventListener('focusin', (e) => {
            if (!isLiquidGlassEnabled()) return;
            if (isTextInput(e.target)) {
                isKeyboardHidden = true;
                applyDockVisibility();
            }
        });
        document.addEventListener('focusout', () => {
            if (!isLiquidGlassEnabled()) return;
            setTimeout(() => {
                if (!isTextInput(document.activeElement)) {
                    isKeyboardHidden = false;
                    applyDockVisibility();
                }
            }, 80);
        });
    }

    const onRouteChanged = () => {
        if (!isLiquidGlassEnabled()) return;
        routeChangedAt = performance.now();
        lastScrollY = Math.max(0, window.scrollY);
        isScrollHidden = false;
        isKeyboardHidden = false;
        applyDockVisibility();
        updateLiquidDrop(false);

        const activeModal = topModal();
        if (activeModal) closeModal(activeModal);
    };

    window.addEventListener('monochrome:route-changed', onRouteChanged);
    window.addEventListener('popstate', () => {
        requestAnimationFrame(() => onRouteChanged());
    });

    document.addEventListener('click', (e) => {
        if (!isLiquidGlassEnabled()) return;
        const target = e.target;
        if (!(target instanceof HTMLElement)) return;
        if (target.classList.contains('modal') && target.classList.contains('active')) {
            closeModal(target);
        }
    });

    let resizeTimer = 0;
    window.addEventListener('resize', () => {
        clearTimeout(resizeTimer);
        resizeTimer = window.setTimeout(() => updateLiquidDrop(true), 60);
    });

    if (dock && typeof ResizeObserver !== 'undefined') {
        const ro = new ResizeObserver(() => updateLiquidDrop(true));
        ro.observe(dock);
    }

    refreshLiquidGlassHook = (enabled) => {
        hasInitializedDrop = false;
        isScrollHidden = false;
        isKeyboardHidden = false;
        if (enabled) {
            requestAnimationFrame(() => updateLiquidDrop(true));
        }
    };

    if (isLiquidGlassEnabled()) {
        requestAnimationFrame(() => updateLiquidDrop(true));
    }
}
