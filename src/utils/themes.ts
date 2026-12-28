export type ThemeMode = 'light' | 'dark';

export type ThemeId =
  | 'claro-gelo'
  | 'claro-marfim'
  | 'claro-azulado'
  | 'escuro-grafite'
  | 'escuro-noite'
  | 'escuro-carbono';

export interface ThemeOption {
  id: ThemeId;
  mode: ThemeMode;
  label: string;
  shortLabel: string;
  previewBg: string;
  previewMenu1: string;
  previewAccent: string;
}

export const THEME_OPTIONS: ThemeOption[] = [
  {
    id: 'claro-gelo',
    mode: 'light',
    label: 'Gelo Corporativo',
    shortLabel: 'Claro · Gelo',
    previewBg: '#f8fafc',
    previewMenu1: '#ffffff',
    previewAccent: '#0f2b5b',
  },
  {
    id: 'claro-marfim',
    mode: 'light',
    label: 'Marfim Suave',
    shortLabel: 'Claro · Marfim',
    previewBg: '#f5f2ea',
    previewMenu1: '#fffdf7',
    previewAccent: '#163669',
  },
  {
    id: 'claro-azulado',
    mode: 'light',
    label: 'Cinza Azulado',
    shortLabel: 'Claro · Azulado',
    previewBg: '#e9eff6',
    previewMenu1: '#ffffff',
    previewAccent: '#0d2854',
  },
  {
    id: 'escuro-grafite',
    mode: 'dark',
    label: 'Ardósia Moderna',
    shortLabel: 'Escuro · Ardósia',
    previewBg: '#0f1115',
    previewMenu1: '#161920',
    previewAccent: '#3b82f6',
  },
  {
    id: 'escuro-noite',
    mode: 'dark',
    label: 'Azul Profundo',
    shortLabel: 'Escuro · Azul Profundo',
    previewBg: '#0d1117',
    previewMenu1: '#161b22',
    previewAccent: '#2f81f7',
  },
  {
    id: 'escuro-carbono',
    mode: 'dark',
    label: 'Obsidiana Suave',
    shortLabel: 'Escuro · Obsidiana',
    previewBg: '#141312',
    previewMenu1: '#1c1b19',
    previewAccent: '#6366f1',
  },
];

const THEME_STORAGE_KEY = 'portal_tributos_theme_v1';

export function getInitialThemeId(): ThemeId {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved && THEME_OPTIONS.some((t) => t.id === saved)) {
      return saved as ThemeId;
    }
  } catch {
    // Ignore storage errors in restricted iframes
  }
  return 'claro-gelo';
}

export function saveThemeId(themeId: ThemeId): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, themeId);
  } catch {
    // Ignore storage errors in restricted iframes
  }
}

export function getThemeOption(themeId: ThemeId): ThemeOption {
  return THEME_OPTIONS.find((t) => t.id === themeId) ?? THEME_OPTIONS[0];
}
