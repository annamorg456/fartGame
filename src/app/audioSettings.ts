// Editor sound settings (SPEC §24, P3; not saved in projects): link sounds to new fart markers, mute previews, and
// (SND1, §24.2) the Fart controls' default sound or group, remembered in localStorage like other editor preferences.
import { create } from 'zustand';
import type { SoundChoice } from '../audio/groups.ts';

const KEY = 'scene-studio:fart-sound';

function loadDefault(): SoundChoice | null {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY);
    const v = raw ? (JSON.parse(raw) as SoundChoice) : null;
    return v && (v.kind === 'sound' || v.kind === 'group') && typeof v.id === 'string' ? v : null;
  } catch {
    return null;
  }
}

interface SoundSettings {
  linkEvents: boolean;
  muted: boolean;
  /** SND1: the default sound or group of new farts (null = each particle preset's sound, as in P3). */
  fartSound: SoundChoice | null;
}

export const useSoundSettings = create<SoundSettings>()(() => ({ linkEvents: true, muted: false, fartSound: loadDefault() }));

/** Sets the Fart controls' default sound or group (remembered). */
export function setDefaultFartSound(choice: SoundChoice | null): void {
  useSoundSettings.setState({ fartSound: choice });
  try {
    if (choice) localStorage.setItem(KEY, JSON.stringify(choice));
    else localStorage.removeItem(KEY);
  } catch {
    // Storage blocked: the setting lasts for this session.
  }
}
