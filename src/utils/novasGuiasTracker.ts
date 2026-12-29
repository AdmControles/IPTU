import type {
  ConsultaGuiaResponse,
  ConsultaMunicipioResponse,
  GuiaMunicipioItem,
  LancamentoItem,
} from '../types/tributos.ts';

export const GUIAS_SNAPSHOT_STORAGE_KEY = 'iptu_guias_snapshot_v1';

export interface GuiasSnapshot {
  savedAt: string;
  cityKeys: Record<string, string[]>;
}

export interface NovaGuiaCidadeDiff {
  cityId: string;
  cityNomeUf: string;
  novasCount: number;
  totalAtuais: number;
}

export interface NovasGuiasAlertData {
  detectedAt: string;
  totalNovas: number;
  totalCidades: number;
  cidades: NovaGuiaCidadeDiff[];
  pendingKeysByCity: Record<string, string[]>;
}

function buildFloripaKey(item: LancamentoItem): string {
  return [
    'floripa',
    String(item.id),
    String(item.ano),
    (item.parcela || item.codigoReferente || '').trim().toLowerCase(),
  ].join(':');
}

function buildMunicipioGuiaKey(cityId: string, item: GuiaMunicipioItem): string {
  if (typeof item.idDebito === 'number' && Number.isFinite(item.idDebito)) {
    return `${cityId}:id:${item.idDebito}`;
  }
  const parts = [
    cityId,
    (item.cadastro || '').trim().toLowerCase(),
    (item.tributo || '').trim().toLowerCase(),
    (item.parcela || '').trim().toLowerCase(),
    (item.vencimentoIso || item.vencimento || '').trim().toLowerCase(),
    (item.guiaRecolhimento || '').trim().toLowerCase(),
  ];
  return parts.join('|');
}

export function extractCurrentCityKeys(
  floripaData: ConsultaGuiaResponse | null,
  liveMunicipios: Record<string, ConsultaMunicipioResponse | undefined>,
): Record<string, string[]> {
  const result: Record<string, string[]> = {};

  if (floripaData) {
    const floripaGuias = [floripaData.guiaIptu, floripaData.guiaTcrs].filter(
      (g): g is LancamentoItem => Boolean(g),
    );
    result.florianopolis = Array.from(new Set(floripaGuias.map(buildFloripaKey)));
  }

  for (const [cityId, resp] of Object.entries(liveMunicipios)) {
    if (!resp) continue;
    const keys = (resp.guias ?? [])
      .filter((g) => !g.parcialBloqueado)
      .map((g) => buildMunicipioGuiaKey(cityId, g));
    result[cityId] = Array.from(new Set(keys));
  }

  return result;
}

export function loadGuiasSnapshot(): GuiasSnapshot | null {
  try {
    const raw = localStorage.getItem(GUIAS_SNAPSHOT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const obj = parsed as { savedAt?: unknown; cityKeys?: unknown };
    if (
      typeof obj.savedAt !== 'string' ||
      !obj.cityKeys ||
      typeof obj.cityKeys !== 'object' ||
      Array.isArray(obj.cityKeys)
    ) {
      return null;
    }
    const cleanCityKeys: Record<string, string[]> = {};
    for (const [cityId, value] of Object.entries(obj.cityKeys as Record<string, unknown>)) {
      if (Array.isArray(value)) {
        cleanCityKeys[cityId] = value.filter((v): v is string => typeof v === 'string');
      }
    }
    return {
      savedAt: obj.savedAt,
      cityKeys: cleanCityKeys,
    };
  } catch {
    return null;
  }
}

export function saveGuiasSnapshot(cityKeys: Record<string, string[]>): GuiasSnapshot {
  const snapshot: GuiasSnapshot = {
    savedAt: new Date().toISOString(),
    cityKeys,
  };
  try {
    localStorage.setItem(GUIAS_SNAPSHOT_STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignora erro de cota do localStorage
  }
  return snapshot;
}

export function mergeSnapshots(
  previous: GuiasSnapshot | null,
  updates: Record<string, string[]>,
): Record<string, string[]> {
  return {
    ...(previous?.cityKeys ?? {}),
    ...updates,
  };
}

export function detectNovasGuias(
  previous: GuiasSnapshot,
  currentKeysByCity: Record<string, string[]>,
  cityLabelLookup: (cityId: string) => string,
): NovasGuiasAlertData | null {
  const cidades: NovaGuiaCidadeDiff[] = [];
  let totalNovas = 0;

  for (const [cityId, currentKeys] of Object.entries(currentKeysByCity)) {
    if (!Object.prototype.hasOwnProperty.call(previous.cityKeys, cityId)) {
      continue;
    }
    const prevSet = new Set(previous.cityKeys[cityId]);
    const unseen = currentKeys.filter((k) => !prevSet.has(k));
    if (unseen.length > 0) {
      totalNovas += unseen.length;
      cidades.push({
        cityId,
        cityNomeUf: cityLabelLookup(cityId),
        novasCount: unseen.length,
        totalAtuais: currentKeys.length,
      });
    }
  }

  if (totalNovas === 0 || cidades.length === 0) return null;

  cidades.sort((a, b) => {
    if (b.novasCount !== a.novasCount) return b.novasCount - a.novasCount;
    return a.cityNomeUf.localeCompare(b.cityNomeUf, 'pt-BR');
  });

  return {
    detectedAt: new Date().toISOString(),
    totalNovas,
    totalCidades: cidades.length,
    cidades,
    pendingKeysByCity: currentKeysByCity,
  };
}

export function formatNovasGuiasHeadline(totalNovas: number, totalCidades: number): string {
  const verbo = totalNovas === 1 ? 'Entrou' : 'Entraram';
  const guiaTxt = totalNovas === 1 ? 'nova guia' : 'novas guias';
  const cidadeTxt = totalCidades === 1 ? 'cidade' : 'cidades';
  return `${verbo} ${totalNovas} ${guiaTxt} em ${totalCidades} ${cidadeTxt}`;
}
