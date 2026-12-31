/**
 * Agent 长链路任务完成 / 需审批桌面提醒与柔和 WebAudio 提示音（零外部依赖）。
 */

import { localizeRuntimeText, tr } from './i18n';

const NOTIFY_STORAGE_KEY = 'rh:agent:notify_enabled';
export const NOTIFY_PREF_EVENT = 'rh:notify-pref-changed';

export function loadAgentNotifyPref(): boolean {
  try {
    return window.localStorage.getItem(NOTIFY_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveAgentNotifyPref(enabled: boolean): void {
  try {
    window.localStorage.setItem(NOTIFY_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // ignore quota / privacy mode errors
  }
  try {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent<boolean>(NOTIFY_PREF_EVENT, { detail: enabled }));
    }
  } catch {
    // ignore CustomEvent errors
  }
}

export function playSoftChime(kind: 'done' | 'attention' = 'done'): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes = kind === 'done' ? [523.25, 659.25] : [440, 392];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.11);
      gain.gain.setValueAtTime(0.0001, now + idx * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.06, now + idx * 0.11 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.11 + 0.18);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.11);
      osc.stop(now + idx * 0.11 + 0.2);
    });
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 500);
  } catch {
    // ignore autoplay / audio context restrictions
  }
}

export async function requestDesktopNotifyPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  if (Notification.permission === 'granted' || Notification.permission === 'denied') {
    return Notification.permission;
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return 'default';
  }
}

export interface NotifyAgentEventOptions {
  allowWhenVisible?: boolean;
}

export function notifyAgentEvent(
  title: string,
  body: string,
  kind: 'done' | 'attention' = 'done',
  tag?: string,
  options?: NotifyAgentEventOptions
): void {
  playSoftChime(kind);
  try {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (Notification.permission !== 'granted') return;
    if (!options?.allowWhenVisible && document.visibilityState === 'visible') return;
    const resolvedTitle = localizeRuntimeText(title) || tr('Agent 任务提醒', 'Agent Notification');
    const resolvedBody = localizeRuntimeText(body);
    const n = new Notification(resolvedTitle, {
      body: resolvedBody,
      silent: true,
      tag: tag || `registerhub-agent-${kind}`,
    });
    n.onclick = () => {
      window.focus();
      n.close();
    };
  } catch {
    // ignore notification errors
  }
}
