/** Two things a phone does to a box at the bottom of the screen, put right. */
import { useEffect, type RefObject } from 'react';
import { isApplePhone } from './ear';

/**
 * An iPhone lays its keyboard over the page instead of making room, then scrolls the page to find the box.
 * Here the box rises to sit on the keyboard and the page behind it stays where it was. `--lift` tells what is around it how far.
 */
export function useKeyboard(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = ref.current, v = window.visualViewport; if (!el || !v) return;
    let lift = 0, moved = false;
    const fit = () => {
      const typing = el.contains(document.activeElement) && document.activeElement!.matches('textarea'), need = typing ? el.getBoundingClientRect().bottom + lift + 10 - (v.offsetTop + v.height) : 0;
      lift = need > 40 ? Math.round(need) : 0; el.style.transform = lift ? `translateY(${-lift}px)` : ''; el.toggleAttribute('data-lifted', lift > 0); el.parentElement?.style.setProperty('--lift', `${lift}px`);
    };
    // Focused while it seems to be far up the page, the box gives the phone no reason to scroll.
    const focus = (box: HTMLElement) => { box.style.transform = 'translateY(-2000px)'; box.focus({ preventScroll: true }); requestAnimationFrame(() => { box.style.transform = ''; }); };
    const start = () => { moved = false; }, move = () => { moved = true; }, end = (e: TouchEvent) => { const box = (e.target as Element).closest?.('textarea'); if (box && !moved && box !== document.activeElement && isApplePhone()) { e.preventDefault(); focus(box); } };
    const later = () => setTimeout(fit, 60);
    v.addEventListener('resize', fit); v.addEventListener('scroll', fit); el.addEventListener('focusin', later); el.addEventListener('focusout', later);
    el.addEventListener('touchstart', start, { passive: true }); el.addEventListener('touchmove', move, { passive: true }); el.addEventListener('touchend', end);
    return () => { v.removeEventListener('resize', fit); v.removeEventListener('scroll', fit); el.removeEventListener('focusin', later); el.removeEventListener('focusout', later); el.removeEventListener('touchstart', start); el.removeEventListener('touchmove', move); el.removeEventListener('touchend', end); el.style.transform = ''; };
  }, [ref]);
}

/** Lets a panel be thrown down and away. It follows the finger, and goes if it was let go far enough or fast enough. */
export function useThrow(ref: RefObject<HTMLElement | null>, gone: () => void) {
  useEffect(() => {
    const el = ref.current; if (!el) return;
    let from = { x: 0, y: 0 }, at = 0, speed = 0, last = { y: 0, t: 0 }, mine: boolean | null = null;
    const start = (e: TouchEvent) => { const t = e.touches[0]!; if (e.touches.length > 1) { mine = false; return; } from = { x: t.clientX, y: t.clientY }; last = { y: t.clientY, t: e.timeStamp }; mine = null; speed = at = 0; };
    const move = (e: TouchEvent) => {
      const t = e.touches[0]!, dy = t.clientY - from.y;
      // Decided at the first movement, before the phone begins to scroll: down from the top is a throw, anything else is reading.
      if (mine === null) { if (!dy && t.clientX === from.x) return; mine = dy > Math.abs(t.clientX - from.x) && !scrolled(e.target as Element, el); if (mine) el.style.transition = 'none'; }
      if (!mine) return; if (e.cancelable) e.preventDefault();
      speed = 0.6 * ((t.clientY - last.y) / Math.max(1, e.timeStamp - last.t)) + 0.4 * speed; last = { y: t.clientY, t: e.timeStamp }; at = dy > 0 ? dy : dy * 0.15; el.style.transform = `translateY(${at}px)`;
    };
    const end = (e: TouchEvent) => {
      // A finger that rested before it left was only looking.
      if (!mine) return; mine = null; if (e.timeStamp - last.t > 90) speed = 0; const height = el.offsetHeight, away = speed > 0.2 || (at > height * 0.35 && speed > -0.1), left = height - at + 24, ms = away ? Math.max(110, Math.min(260, left / Math.max(speed, 0.9))) : 240;
      el.style.transition = `transform ${ms}ms cubic-bezier(.23, 1, .32, 1), opacity ${ms}ms linear`; el.style.transform = away ? `translateY(${height + 24}px)` : ''; if (away) { el.style.opacity = '0'; setTimeout(gone, ms); }
    };
    el.addEventListener('touchstart', start, { passive: true }); el.addEventListener('touchmove', move, { passive: false }); el.addEventListener('touchend', end); el.addEventListener('touchcancel', end);
    return () => { el.removeEventListener('touchstart', start); el.removeEventListener('touchmove', move); el.removeEventListener('touchend', end); el.removeEventListener('touchcancel', end); };
  }, [ref, gone]);
}
/** Whether anything between a touch and the panel has been scrolled down. */
const scrolled = (from: Element, to: Element) => { for (let el: Element | null = from; el; el = el.parentElement) { if (el.scrollTop > 0) return true; if (el === to) return false; } return false; };
export const scrollerOf = (el: Element | null): HTMLElement | null => { for (let it = el?.parentElement ?? null; it; it = it.parentElement) if (/auto|scroll/.test(getComputedStyle(it).overflowY)) return it; return null; };
