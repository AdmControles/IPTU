import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppSidebar, type NavTabId } from './components/AppSidebar.tsx';
import { AppTopBar } from './components/AppTopBar.tsx';
import type { BoletoEmissaoResult } from './components/BoletosChecklistSection.tsx';
import { ConsultasTabView } from './components/ConsultasTabView.tsx';
import { DownloadTabView } from './components/DownloadTabView.tsx';
import { FloripaWorkspaceView } from './components/FloripaWorkspaceView.tsx';
import { MapaTabView } from './components/MapaTabView.tsx';
import {
  MunicipiosPanel,
  OwnershipSegmentedFilter,
  TaxTypeMultiFilter,
  matchesCityOwnership,
  resolveCityDisplayMetrics,
  type CitySummaryInfo,
  type OwnershipSummaryBucket,
} from './components/MunicipiosPanel.tsx';
import { NovasGuiasPopup } from './components/NovasGuiasPopup.tsx';
import { PortalMunicipioWorkspaceView } from './components/PortalMunicipioWorkspaceView.tsx';
import { VencimentosTabView } from './components/VencimentosTabView.tsx';
import { ALL_TITULARES, CITIES } from './data/cities.ts';
import {
  detectNovasGuias,
  extractCurrentCityKeys,
  loadGuiasSnapshot,
  mergeSnapshots,
  saveGuiasSnapshot,
  type NovasGuiasAlertData,
} from './utils/novasGuiasTracker.ts';
import type {
  ConsultaGuiaResponse,
  ConsultaMunicipioResponse,
} from './types/tributos.ts';
import {
  classifyTaxType,
  computeDueCountdown,
  formatBRL,
  isBrfCnpjOrName,
  matchesTaxTypes,
  resolveUnmaskedContribuinte,
  type OwnershipFilter,
  type TaxTypeId,
} from './utils/formatters.ts';
import {
  getInitialThemeId,
  getThemeOption,
  saveThemeId,
  type ThemeId,
} from './utils/themes.ts';

const DEFAULT_INSCRICAO = '51.67.067.0627.001.047';

const TAB_LABELS: Record<NavTabId, string> = {
  workspace: 'Pagamento de Guias',
  vencimentos: 'Vencimentos',
  mapa: 'Mapa',
  consultas: 'Consultas',
  download: 'Download',
  metricas: 'Métricas',
};

export default function App() {
  const [themeId, setThemeId] = useState<ThemeId>(() => getInitialThemeId());
  const [navCollapsed, setNavCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [panelCollapsed, setPanelCollapsed] = useState(false);
  const [activeTab, setActiveTab] = useState<NavTabId>('workspace');

  const [globalSearch, setGlobalSearch] = useState('');
  const [cityFilter, setCityFilter] = useState('');
  const [ownershipFilter, setOwnershipFilter] = useState<OwnershipFilter>('TODOS');
  const [selectedTaxTypes, setSelectedTaxTypes] = useState<TaxTypeId[]>([]);
  const [selectedCityId, setSelectedCityId] = useState<string | null>(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<ConsultaGuiaResponse | null>(null);

  const [liveMunicipios, setLiveMunicipios] = useState<
    Record<string, ConsultaMunicipioResponse | undefined>
  >({});
  const [liveMunicipioLoading, setLiveMunicipioLoading] = useState<Record<string, boolean>>({});
  const [liveMunicipioErrors, setLiveMunicipioErrors] = useState<
    Record<string, string | undefined>
  >({});
  const [sharedEmittedBoletos, setSharedEmittedBoletos] = useState<
    Record<string, BoletoEmissaoResult>
  >({});

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [hasConsultedOnce, setHasConsultedOnce] = useState(false);
  const [novasGuiasAlert, setNovasGuiasAlert] = useState<NovasGuiasAlertData | null>(null);
  const prevAnyLoadingRef = useRef(false);

  const handleStoreSharedBoleto = useCallback(
    (shareKey: string, result: BoletoEmissaoResult) => {
      setSharedEmittedBoletos((prev) => ({ ...prev, [shareKey]: result }));
    },
    [],
  );

  const currentTheme = useMemo(() => getThemeOption(themeId), [themeId]);

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-theme', currentTheme.id);
    root.setAttribute('data-theme-mode', currentTheme.mode);
    root.classList.toggle('dark', currentTheme.mode === 'dark');
    saveThemeId(currentTheme.id);
  }, [currentTheme]);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = window.setTimeout(() => setToastMessage(null), 3500);
    return () => window.clearTimeout(timer);
  }, [toastMessage]);

  const consultarFloripa = useCallback(async (inscricaoAlvo: string) => {
    const trimmed = inscricaoAlvo.trim();
    if (!trimmed) return;

    setLoading(true);
    setError(null);

    try {
      const response = await fetch('/api/consultar-guia', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ inscricao: trimmed }),
      });

      const payload = (await response.json()) as ConsultaGuiaResponse & { error?: string };
      if (!response.ok) {
        throw new Error(payload.error || 'Erro ao consultar o portal tributário.');
      }

      setData(payload);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Falha de comunicação ao consultar o portal.';
      setError(message);
    } finally {
      setLoading(false);
    }
  }, []);

  const consultarMunicipio = useCallback(
    async (cityId: string, identificador: string, identificadores?: string[]) => {
      const trimmed = identificador.trim();
      if (!cityId || !trimmed) return;

      setLiveMunicipioLoading((prev) => ({ ...prev, [cityId]: true }));
      setLiveMunicipioErrors((prev) => {
        const next = { ...prev };
        delete next[cityId];
        return next;
      });

      const runAttempt = async (): Promise<ConsultaMunicipioResponse> => {
        const response = await fetch('/api/consultar-municipio', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            cityId,
            identificador: trimmed,
            ...(identificadores && identificadores.length > 0 ? { identificadores } : {}),
          }),
        });
        const payload = (await response.json()) as ConsultaMunicipioResponse & { error?: string };
        if (!response.ok) {
          throw new Error(payload.error || 'Falha ao consultar o portal municipal.');
        }
        return payload;
      };

      try {
        let payload: ConsultaMunicipioResponse;
        try {
          payload = await runAttempt();
        } catch {
          await new Promise((resolve) => window.setTimeout(resolve, 600));
          payload = await runAttempt();
        }
        setLiveMunicipios((prev) => ({ ...prev, [cityId]: payload }));
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : 'Falha de comunicação ao consultar o portal municipal.';
        setLiveMunicipioErrors((prev) => ({ ...prev, [cityId]: message }));
      } finally {
        setLiveMunicipioLoading((prev) => ({ ...prev, [cityId]: false }));
      }
    },
    [],
  );

  const getUniqueCadastros = useCallback((cityId: string): string[] => {
    const city = CITIES.find((c) => c.id === cityId);
    if (!city) return [];
    return Array.from(
      new Set(
        city.imoveis
          .map((im) => im.cadastroPrefeitura.trim())
          .filter(Boolean),
      ),
    );
  }, []);

  const consultarTodosConectados = useCallback(() => {
    const paranaguaCads = getUniqueCadastros('paranagua-pr');
    const medianeiraCads = getUniqueCadastros('medianeira-pr');

    const serafinaCads = getUniqueCadastros('serafina-correa-rs');

    void consultarMunicipio(
      'paranagua-pr',
      paranaguaCads[0] || '57846',
      paranaguaCads.length > 0
        ? paranaguaCads
        : ['57846', '57921', '255009', '241156', '241067', '241245'],
    );
    void consultarMunicipio(
      'medianeira-pr',
      '1573999',
      medianeiraCads.length > 0 ? medianeiraCads : ['1573999'],
    );
    void consultarMunicipio(
      'serafina-correa-rs',
      '1377',
      Array.from(
        new Set([
          '1377',
          ...serafinaCads,
          '01.838.723/0238-44',
          '01.838.723/0255-45',
          '01.838.723/0256-26',
        ]),
      ),
    );
    const nazareCads = getUniqueCadastros('nazare-paulista-sp');
    const itaquiCads = getUniqueCadastros('itaqui-rs');
    const seropedicaCads = getUniqueCadastros('seropedica-rj');
    const duqueCads = getUniqueCadastros('duque-de-caxias-rj');
    const chapecoCads = getUniqueCadastros('chapeco-sc');
    const guarulhosCads = getUniqueCadastros('guarulhos-sp');

    void consultarMunicipio('mirassol-d-oeste-mt', '12598');
    void consultarMunicipio('mariopolis-pr', '1628');
    void consultarMunicipio(
      'nazare-paulista-sp',
      nazareCads[0] || '2958',
      nazareCads.length > 0 ? nazareCads : ['2958', '2957'],
    );
    void consultarMunicipio(
      'duque-de-caxias-rj',
      duqueCads[0] || '4961279',
      duqueCads.length > 0 ? duqueCads : ['4961279'],
    );
    void consultarMunicipio('gaurama-rs', '01.838.723/0001-27', [
      '01.838.723/0001-27',
      '01.838.723/0228-72',
    ]);
    void consultarMunicipio('campo-grande-ms', '16100010023');
    void consultarMunicipio('nova-santa-rita-rs', '01.838.723/0053-58');
    void consultarMunicipio('pirai-do-sul-pr', '01.838.723/0502-21');
    void consultarMunicipio('pato-branco-pr', '01.838.723/0108-66', [
      '01.838.723/0108-66',
      '550634000',
    ]);
    void consultarMunicipio('salto-do-lontra-pr', '01.838.723/0497-20');
    void consultarMunicipio(
      'itaqui-rs',
      itaquiCads[0] || '12030',
      itaquiCads.length > 0 ? itaquiCads : ['12030'],
    );
    void consultarMunicipio(
      'seropedica-rj',
      seropedicaCads[0] || '50539',
      seropedicaCads.length > 0 ? seropedicaCads : ['50539'],
    );
    void consultarMunicipio(
      'chapeco-sc',
      chapecoCads[0] || '15204',
      chapecoCads.length > 0 ? chapecoCads : ['15204', '37330', '30113', '119684', '51266'],
    );
    void consultarMunicipio(
      'guarulhos-sp',
      guarulhosCads[0] || '121.43.87.0150.00.000',
      guarulhosCads.length > 0 ? guarulhosCads : ['121.43.87.0150.00.000'],
    );
    const douradosCads = getUniqueCadastros('dourados-ms');
    const bastosCads = getUniqueCadastros('bastos-sp');
    const sorrisoDocs =
      CITIES.find((c) => c.id === 'sorriso-mt')?.titulares.map((t) => t.documento) ?? [];

    void consultarMunicipio(
      'dourados-ms',
      douradosCads[0] || '41481',
      douradosCads.length > 0 ? douradosCads : ['41481'],
    );
    void consultarMunicipio(
      'sorriso-mt',
      sorrisoDocs[0] || '01.838.723/0397-67',
      sorrisoDocs.length > 0 ? sorrisoDocs : ['01.838.723/0397-67'],
    );
    void consultarMunicipio(
      'bastos-sp',
      bastosCads[0] || '321850',
      Array.from(
        new Set([
          '321850',
          ...bastosCads,
          '45.710.423/0044-73',
          '45.710.423/0001-33',
        ]),
      ),
    );
  }, [consultarMunicipio, getUniqueCadastros]);

  const taxTypeCounts = useMemo((): Record<TaxTypeId, number> => {
    const counts: Record<TaxTypeId, number> = {
      IPTU: 0,
      LIXO: 0,
      ISS: 0,
      PARCELAMENTO: 0,
      OUTRAS: 0,
    };

    const matchesActiveOwnership = (isBrf: boolean): boolean => {
      if (ownershipFilter === 'TODOS') return true;
      return ownershipFilter === 'PROPRIO' ? isBrf : !isBrf;
    };

    if (data) {
      const floripaCity = CITIES.find((c) => c.id === 'florianopolis');
      const resolvedFloripa = resolveUnmaskedContribuinte({
        rawName: data.imovel.nomeContribuinte,
        rawDoc: data.imovel.cpfCnpjContribuinte,
        cityTitulares: floripaCity?.titulares,
        allTitulares: ALL_TITULARES,
      });
      const isBrf = isBrfCnpjOrName(
        resolvedFloripa.documento || data.imovel.cpfCnpjContribuinte,
        resolvedFloripa.nome || data.imovel.nomeContribuinte,
      );
      if (matchesActiveOwnership(isBrf)) {
        if (data.guiaIptu && (data.guiaIptu.valorFinal ?? 0) > 0) {
          const type = classifyTaxType(
            data.guiaIptu.descricaoCredito || data.guiaIptu.abreviatura || 'IPTU',
            'IPTU',
          );
          counts[type] += 1;
        }
        if (data.guiaTcrs && (data.guiaTcrs.valorFinal ?? 0) > 0) {
          const type = classifyTaxType(
            data.guiaTcrs.descricaoCredito || data.guiaTcrs.abreviatura || 'TCRS',
            'Taxas',
          );
          counts[type] += 1;
        }
      }
    }

    for (const [cityId, res] of Object.entries(liveMunicipios)) {
      if (!res) continue;
      const city = CITIES.find((c) => c.id === cityId);
      const isParcial = res.status === 'BLOQUEIO_EMISSAO' && res.valorDevidoTotal > 0;
      const fallbackValor =
        res.valorAPagar > 0 ? res.valorAPagar : isParcial ? res.valorDevidoTotal : 0;

      if (res.guias.length === 0) {
        if (fallbackValor > 0) {
          const fallbackResolved = resolveUnmaskedContribuinte({
            rawName: res.contribuinte,
            rawDoc: city?.titulares[0]?.documento,
            cityTitulares: city?.titulares,
            allTitulares: ALL_TITULARES,
          });
          const isBrf = isBrfCnpjOrName(
            fallbackResolved.documento || city?.titulares[0]?.documento,
            fallbackResolved.nome || res.contribuinte,
          );
          if (matchesActiveOwnership(isBrf)) {
            counts.OUTRAS += Math.max(1, res.qtdGuias);
          }
        }
        continue;
      }

      for (const g of res.guias) {
        const gValor = g.valor > 0 ? g.valor : (g.valorLancado ?? 0);
        if (gValor <= 0) continue;
        const resolved = resolveUnmaskedContribuinte({
          rawName: g.contribuinte || res.contribuinte,
          rawDoc: g.cpfCnpj,
          cityTitulares: city?.titulares,
          allTitulares: ALL_TITULARES,
        });
        const isBrf = isBrfCnpjOrName(
          resolved.documento || g.cpfCnpj,
          resolved.nome || g.contribuinte || res.contribuinte,
        );
        if (!matchesActiveOwnership(isBrf)) continue;
        const type = classifyTaxType(g.tributo, g.categoria);
        counts[type] += 1;
      }
    }

    return counts;
  }, [data, liveMunicipios, ownershipFilter]);

  const citySummaries = useMemo((): Record<string, CitySummaryInfo> => {
    const emptyBucket = (): OwnershipSummaryBucket => ({
      hasMatch: false,
      valorTotal: 0,
      qtdGuias: 0,
      titular: null,
      hasOverdue: false,
      overdueCount: 0,
    });

    const map: Record<string, CitySummaryInfo> = {};
    const hasTaxFilter = selectedTaxTypes.length > 0;

    if (data) {
      const floripaCity = CITIES.find((c) => c.id === 'florianopolis');
      const allFloripaGuias = [
        data.guiaIptu
          ? {
              item: data.guiaIptu,
              taxType: classifyTaxType(
                data.guiaIptu.descricaoCredito || data.guiaIptu.abreviatura || 'IPTU',
                'IPTU',
              ),
            }
          : null,
        data.guiaTcrs
          ? {
              item: data.guiaTcrs,
              taxType: classifyTaxType(
                data.guiaTcrs.descricaoCredito || data.guiaTcrs.abreviatura || 'TCRS',
                'Taxas',
              ),
            }
          : null,
      ].filter((g): g is NonNullable<typeof g> => Boolean(g));

      const floripaGuias = allFloripaGuias.filter((g) =>
        matchesTaxTypes(g.taxType, selectedTaxTypes),
      );
      const qtdGuias = floripaGuias.length;
      const filteredValorTotal = hasTaxFilter
        ? Math.round(
            floripaGuias.reduce((acc, g) => acc + Math.max(0, g.item.valorFinal ?? 0), 0) * 100,
          ) / 100
        : data.valorTotal;
      const resolvedFloripa = resolveUnmaskedContribuinte({
        rawName: data.imovel.nomeContribuinte,
        rawDoc: data.imovel.cpfCnpjContribuinte,
        cityTitulares: floripaCity?.titulares,
        allTitulares: ALL_TITULARES,
      });
      const isBrf = isBrfCnpjOrName(
        resolvedFloripa.documento || data.imovel.cpfCnpjContribuinte,
        resolvedFloripa.nome || data.imovel.nomeContribuinte,
      );
      const overdueCount = floripaGuias.filter((g) => {
        if (g.item.statusVencimento === 'VENCIDO') return true;
        const countdown = computeDueCountdown([g.item.dataVencimento]);
        return countdown !== null && countdown.diffDays < 0;
      }).length;
      const hasOverdue = overdueCount > 0;
      const titularName = resolvedFloripa.nome || data.imovel.nomeContribuinte || null;

      const bucket: OwnershipSummaryBucket = {
        hasMatch: filteredValorTotal > 0 && qtdGuias > 0,
        valorTotal: filteredValorTotal,
        qtdGuias,
        titular: titularName,
        hasOverdue,
        overdueCount,
      };

      map.florianopolis = {
        valorTotal: filteredValorTotal,
        qtdGuias,
        titular: titularName,
        hasOverdue,
        overdueCount,
        proprio: isBrf ? bucket : emptyBucket(),
        locado: isBrf ? emptyBucket() : bucket,
        taxTypes: Array.from(new Set(allFloripaGuias.map((g) => g.taxType))),
      };
    }

    for (const [cityId, res] of Object.entries(liveMunicipios)) {
      if (!res) continue;
      const city = CITIES.find((c) => c.id === cityId);
      const isParcial = res.status === 'BLOQUEIO_EMISSAO' && res.valorDevidoTotal > 0;
      const rawEffectiveValor =
        res.valorAPagar > 0 ? res.valorAPagar : isParcial ? res.valorDevidoTotal : 0;
      const rawEffectiveQtd =
        rawEffectiveValor > 0 ? Math.max(res.qtdGuias, res.guias.length) : 0;

      const proprio = emptyBucket();
      const locado = emptyBucket();
      let totalOverdueCount = 0;
      let filteredValorSum = 0;
      let filteredQtdSum = 0;
      const cityTaxTypes = new Set<TaxTypeId>();

      for (const g of res.guias) {
        const gValor = g.valor > 0 ? g.valor : (g.valorLancado ?? 0);
        const taxType = classifyTaxType(g.tributo, g.categoria);
        if (gValor > 0) cityTaxTypes.add(taxType);
        if (!matchesTaxTypes(taxType, selectedTaxTypes)) continue;

        const resolved = resolveUnmaskedContribuinte({
          rawName: g.contribuinte || res.contribuinte,
          rawDoc: g.cpfCnpj,
          cityTitulares: city?.titulares,
          allTitulares: ALL_TITULARES,
        });
        const isBrf = isBrfCnpjOrName(
          resolved.documento || g.cpfCnpj,
          resolved.nome || g.contribuinte || res.contribuinte,
        );
        const countdown = computeDueCountdown([g.vencimentoIso || g.vencimento]);
        const isOverdue =
          (countdown !== null && countdown.diffDays < 0) ||
          /vencid|atraso/i.test(g.situacao || '') ||
          (g.jurosMultaCorrecao ?? 0) > 0 ||
          (g.valorMulta ?? 0) > 0 ||
          (g.valorJuros ?? 0) > 0;
        if (isOverdue) totalOverdueCount += 1;

        filteredValorSum += gValor;
        filteredQtdSum += 1;

        const target = isBrf ? proprio : locado;
        target.hasMatch = true;
        target.qtdGuias += 1;
        target.valorTotal += gValor;
        if (isOverdue) {
          target.hasOverdue = true;
          target.overdueCount += 1;
        }
        if (!target.titular) {
          target.titular = resolved.nome || g.contribuinte || res.contribuinte || null;
        }
      }

      let effectiveValor = rawEffectiveValor;
      let effectiveQtd = rawEffectiveQtd;

      if (res.guias.length === 0) {
        if (rawEffectiveValor > 0) {
          cityTaxTypes.add('OUTRAS');
          if (matchesTaxTypes('OUTRAS', selectedTaxTypes)) {
            const fallbackResolved = resolveUnmaskedContribuinte({
              rawName: res.contribuinte,
              rawDoc: city?.titulares[0]?.documento,
              cityTitulares: city?.titulares,
              allTitulares: ALL_TITULARES,
            });
            const isBrf = isBrfCnpjOrName(
              fallbackResolved.documento || city?.titulares[0]?.documento,
              fallbackResolved.nome || res.contribuinte,
            );
            const target = isBrf ? proprio : locado;
            target.hasMatch = true;
            target.valorTotal = rawEffectiveValor;
            target.qtdGuias = rawEffectiveQtd;
            target.titular = fallbackResolved.nome || res.contribuinte || null;
          } else {
            effectiveValor = 0;
            effectiveQtd = 0;
          }
        }
      } else if (hasTaxFilter) {
        effectiveValor = Math.round(filteredValorSum * 100) / 100;
        effectiveQtd = filteredQtdSum;
        proprio.valorTotal = Math.round(proprio.valorTotal * 100) / 100;
        locado.valorTotal = Math.round(locado.valorTotal * 100) / 100;
      } else if (effectiveValor > 0) {
        if (proprio.hasMatch && !locado.hasMatch) {
          proprio.valorTotal = effectiveValor;
          proprio.qtdGuias = effectiveQtd;
        } else if (locado.hasMatch && !proprio.hasMatch) {
          locado.valorTotal = effectiveValor;
          locado.qtdGuias = effectiveQtd;
        }
      }

      map[cityId] = {
        valorTotal: effectiveValor,
        qtdGuias: effectiveQtd,
        titular: effectiveValor > 0 ? res.contribuinte : null,
        parcial: isParcial,
        hasOverdue: totalOverdueCount > 0,
        overdueCount: totalOverdueCount,
        proprio,
        locado,
        taxTypes: Array.from(cityTaxTypes),
      };
    }

    return map;
  }, [data, liveMunicipios, selectedTaxTypes]);

  const openGuideCities = useMemo(() => {
    return CITIES.filter((city) => {
      const summary = citySummaries[city.id];
      return Boolean(summary && summary.valorTotal > 0 && summary.qtdGuias > 0);
    });
  }, [citySummaries]);

  const filteredOpenGuideCities = useMemo(() => {
    return openGuideCities.filter((city) =>
      matchesCityOwnership(city, citySummaries[city.id], ownershipFilter),
    );
  }, [openGuideCities, citySummaries, ownershipFilter]);

  const anyOpenGuidesLoading =
    loading || Object.values(liveMunicipioLoading).some(Boolean);

  useEffect(() => {
    const wasLoading = prevAnyLoadingRef.current;
    prevAnyLoadingRef.current = anyOpenGuidesLoading;

    if (!wasLoading || anyOpenGuidesLoading) return;

    const currentKeysByCity = extractCurrentCityKeys(data, liveMunicipios);
    const loadedCities = Object.keys(currentKeysByCity);
    if (loadedCities.length === 0) return;

    const previousSnapshot = loadGuiasSnapshot();
    if (!previousSnapshot) {
      saveGuiasSnapshot(currentKeysByCity);
      const totalGuias = Object.values(currentKeysByCity).reduce(
        (acc, list) => acc + list.length,
        0,
      );
      const cidadesComGuia = Object.values(currentKeysByCity).filter(
        (list) => list.length > 0,
      ).length;
      if (hasConsultedOnce) {
        setToastMessage(
          `Referência salva (${totalGuias} guias em ${cidadesComGuia} cidades). Avisaremos quando entrar nova guia.`,
        );
      }
      return;
    }

    const alert = detectNovasGuias(previousSnapshot, currentKeysByCity, (cityId) => {
      const city = CITIES.find((c) => c.id === cityId);
      return city ? `${city.nome}/${city.uf}` : cityId;
    });

    if (alert) {
      setNovasGuiasAlert(alert);
    } else {
      saveGuiasSnapshot(mergeSnapshots(previousSnapshot, currentKeysByCity));
    }
  }, [anyOpenGuidesLoading, data, liveMunicipios, hasConsultedOnce]);

  function acknowledgeNovasGuias() {
    if (novasGuiasAlert) {
      const previousSnapshot = loadGuiasSnapshot();
      saveGuiasSnapshot(mergeSnapshots(previousSnapshot, novasGuiasAlert.pendingKeysByCity));
    }
    setNovasGuiasAlert(null);
  }

  useEffect(() => {
    if (
      (activeTab !== 'workspace' &&
        activeTab !== 'download' &&
        activeTab !== 'vencimentos') ||
      !selectedCityId
    )
      return;
    const isVisible = filteredOpenGuideCities.some((c) => c.id === selectedCityId);
    if (isVisible) return;
    const isStillOpenButFilteredOut =
      (ownershipFilter !== 'TODOS' || selectedTaxTypes.length > 0) &&
      openGuideCities.some((c) => c.id === selectedCityId);
    if (isStillOpenButFilteredOut) {
      setSelectedCityId(null);
      return;
    }
    const stillLoadingSelected =
      selectedCityId === 'florianopolis'
        ? loading
        : Boolean(liveMunicipioLoading[selectedCityId]);
    if (!stillLoadingSelected) {
      setSelectedCityId(null);
    }
  }, [
    activeTab,
    selectedCityId,
    filteredOpenGuideCities,
    openGuideCities,
    ownershipFilter,
    selectedTaxTypes,
    loading,
    liveMunicipioLoading,
  ]);

  function handleSelectCity(cityId: string) {
    if (activeTab === 'download' || activeTab === 'vencimentos') {
      setSelectedCityId((prev) => (prev === cityId ? null : cityId));
      return;
    }
    setActiveTab('workspace');
    setSelectedCityId(cityId);
  }

  function handleSelectTab(tab: NavTabId) {
    setActiveTab(tab);
    if (
      tab !== 'workspace' &&
      tab !== 'vencimentos' &&
      tab !== 'consultas' &&
      tab !== 'mapa' &&
      tab !== 'download'
    ) {
      setToastMessage(`${TAB_LABELS[tab]} selecionado. Esta aba será configurada na próxima etapa.`);
    }
  }

  function handlePrimaryAction() {
    setHasConsultedOnce(true);
    void consultarFloripa(DEFAULT_INSCRICAO);
    consultarTodosConectados();
  }

  const sidebarCities =
    activeTab === 'workspace' || activeTab === 'download' || activeTab === 'vencimentos'
      ? openGuideCities
      : CITIES;
  const selectedCity = selectedCityId ? CITIES.find((c) => c.id === selectedCityId) ?? null : null;
  const hasCityPanel =
    activeTab === 'workspace' || activeTab === 'download' || activeTab === 'vencimentos';
  const selectedCityLabel =
    hasCityPanel && selectedCity ? `${selectedCity.nome}/${selectedCity.uf}` : null;

  return (
    <div className="portal-canvas flex h-dvh flex-col overflow-hidden md:flex-row">
      {/* Menu 1 Lateral */}
      <AppSidebar
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        collapsed={navCollapsed}
        onToggleCollapse={() => setNavCollapsed((prev) => !prev)}
        onExpand={() => setNavCollapsed(false)}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      {/* Coluna principal: Header + (Menu 2 + Viewport) */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <AppTopBar
          activeSectionLabel={TAB_LABELS[activeTab]}
          selectedCityLabel={selectedCityLabel}
          searchQuery={globalSearch}
          onSearchChange={(val) => {
            setGlobalSearch(val);
            setCityFilter(val);
          }}
          themeId={themeId}
          onSelectTheme={setThemeId}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          onPrimaryAction={handlePrimaryAction}
          loading={anyOpenGuidesLoading}
        />

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
          {/* Menu 2 Lateral (Cidades) */}
          {hasCityPanel && (
            <MunicipiosPanel
              cities={sidebarCities}
              selectedCityId={selectedCityId}
              onSelectCity={handleSelectCity}
              filterText={cityFilter}
              onFilterChange={setCityFilter}
              ownershipFilter={ownershipFilter}
              onOwnershipFilterChange={setOwnershipFilter}
              selectedTaxTypes={selectedTaxTypes}
              onSelectedTaxTypesChange={setSelectedTaxTypes}
              taxTypeCounts={taxTypeCounts}
              collapsed={panelCollapsed}
              onToggleCollapse={() => setPanelCollapsed((prev) => !prev)}
              onExpand={() => setPanelCollapsed(false)}
              citySummaries={citySummaries}
              loadingCity={loading}
              loadingCities={liveMunicipioLoading}
              onlyOpenGuides={activeTab === 'workspace' || activeTab === 'download'}
              isCheckingOpenGuides={anyOpenGuidesLoading}
            />
          )}

          {/* Conteúdo principal */}
          <main className="portal-canvas @container relative min-h-0 min-w-0 flex-1 overflow-hidden">
            <div key={activeTab} className="animate-view-enter h-full min-h-0">
              {activeTab === 'vencimentos' ? (
                <VencimentosTabView
                  cities={CITIES}
                  floripaData={data}
                  liveMunicipios={liveMunicipios}
                  ownershipFilter={ownershipFilter}
                  selectedTaxTypes={selectedTaxTypes}
                  selectedCityId={selectedCityId}
                  loading={anyOpenGuidesLoading}
                  hasConsultedOnce={hasConsultedOnce}
                  onToggleCity={(cityId) =>
                    setSelectedCityId((prev) => (prev === cityId ? null : cityId))
                  }
                  onClearCity={() => setSelectedCityId(null)}
                  onOpenCityInPagamento={(cityId) => {
                    setActiveTab('workspace');
                    setSelectedCityId(cityId);
                  }}
                  onConsultar={handlePrimaryAction}
                />
              ) : activeTab === 'mapa' ? (
                <MapaTabView
                  cities={CITIES}
                  floripaData={data}
                  liveMunicipios={liveMunicipios}
                  globalSearch={globalSearch}
                />
              ) : activeTab === 'consultas' ? (
                <ConsultasTabView
                  cities={CITIES}
                  floripaData={data}
                  floripaLoading={loading}
                  floripaLiveError={error}
                  liveMunicipios={liveMunicipios}
                  liveMunicipioErrors={liveMunicipioErrors}
                  globalSearch={globalSearch}
                  onOpenCityInPagamento={(cityId) => {
                    setActiveTab('workspace');
                    setSelectedCityId(cityId);
                    if (cityId === 'florianopolis' && !data && !loading) {
                      void consultarFloripa(DEFAULT_INSCRICAO);
                    } else if (cityId !== 'florianopolis' && !liveMunicipios[cityId] && !liveMunicipioLoading[cityId]) {
                      const cityObj = CITIES.find((c) => c.id === cityId);
                      const cads = getUniqueCadastros(cityId);
                      const docs = cityObj?.titulares.map((t) => t.documento) ?? [];
                      const allTargets = Array.from(new Set([...docs, ...cads]));
                      const ident =
                        cityId === 'pato-branco-pr' || cityId === 'gaurama-rs'
                          ? docs[0] || cads[0] || cityObj?.inscricaoPadrao || ''
                          : cads[0] ||
                            cityObj?.inscricaoPadrao ||
                            docs[0] ||
                            '';
                      if (ident) {
                        void consultarMunicipio(cityId, ident, allTargets.length > 1 ? allTargets : undefined);
                      }
                    }
                  }}
                />
              ) : activeTab === 'download' ? (
                <DownloadTabView
                  data={data}
                  liveMunicipios={liveMunicipios}
                  loading={loading}
                  error={error}
                  globalSearch={globalSearch}
                  selectedCity={selectedCity}
                  openCities={filteredOpenGuideCities}
                  onSelectCity={handleSelectCity}
                  onClearCity={() => setSelectedCityId(null)}
                  sharedEmittedByShareKey={sharedEmittedBoletos}
                  onEmittedShare={handleStoreSharedBoleto}
                  onRefresh={handlePrimaryAction}
                />
              ) : activeTab !== 'workspace' ? (
                <div className="grid h-full place-items-center p-6">
                  <section className="max-w-[460px] space-y-3 text-center">
                    <h2 className="text-[15px] font-semibold text-[var(--text)]">
                      {TAB_LABELS[activeTab]}
                    </h2>
                    <p className="text-[12px] leading-relaxed text-[var(--muted)]">
                      Esta aba será configurada na próxima etapa. Utilize{' '}
                      <strong className="text-[var(--text)]">Pagamento de Guias</strong> para
                      consultar os municípios.
                    </p>
                    <div className="pt-1">
                      <button
                        type="button"
                        onClick={() => setActiveTab('workspace')}
                        className="inline-flex h-8 items-center justify-center rounded-lg bg-[var(--accent-primary)] px-4 text-[12px] font-semibold text-white transition-colors hover:bg-[var(--accent-hover)]"
                      >
                        Voltar para Pagamento de Guias
                      </button>
                    </div>
                  </section>
                </div>
              ) : selectedCity ? (
                <div className="flex h-full flex-col">
                  {/* Mobile back-to-cities header */}
                  <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 md:hidden">
                    <button
                      type="button"
                      onClick={() => setSelectedCityId(null)}
                      className="text-[12px] font-medium text-[var(--blue)] whitespace-nowrap shrink-0"
                    >
                      ← Voltar
                    </button>
                    <span className="min-w-0 truncate text-[12px] font-semibold text-[var(--text)]">
                      {selectedCity.nome}/{selectedCity.uf}
                    </span>
                  </div>

                  {selectedCity.id === 'florianopolis' ? (
                    <div className="min-h-0 flex-1">
                      <FloripaWorkspaceView
                        loading={loading}
                        error={error}
                        data={data}
                        titulares={selectedCity.titulares}
                        imoveis={selectedCity.imoveis}
                        sharedEmittedByShareKey={sharedEmittedBoletos}
                        onEmittedShare={handleStoreSharedBoleto}
                        onRetry={() => void consultarFloripa(DEFAULT_INSCRICAO)}
                      />
                    </div>
                  ) : (
                    <div className="min-h-0 flex-1">
                      <PortalMunicipioWorkspaceView
                        key={selectedCity.id}
                        city={selectedCity}
                        liveData={liveMunicipios[selectedCity.id] ?? null}
                        loading={Boolean(liveMunicipioLoading[selectedCity.id])}
                        error={liveMunicipioErrors[selectedCity.id] ?? null}
                        sharedEmittedByShareKey={sharedEmittedBoletos}
                        onEmittedShare={handleStoreSharedBoleto}
                        onRetry={() => {
                          const cads = getUniqueCadastros(selectedCity.id);
                          const docs = selectedCity.titulares.map((t) => t.documento);
                          const allTargets = Array.from(new Set([...docs, ...cads]));
                          const ident =
                            selectedCity.id === 'pato-branco-pr' || selectedCity.id === 'gaurama-rs'
                              ? docs[0] || cads[0] || selectedCity.inscricaoPadrao || ''
                              : cads[0] ||
                                selectedCity.inscricaoPadrao ||
                                docs[0] ||
                                '';
                          if (ident) {
                            void consultarMunicipio(
                              selectedCity.id,
                              ident,
                              allTargets.length > 1 ? allTargets : undefined,
                            );
                          }
                        }}
                      />
                    </div>
                  )}
                </div>
              ) : (
                <div className="grid h-full place-items-center overflow-y-auto p-6">
                  {/* Desktop empty state until Consultar / a city is clicked */}
                  <section
                    aria-live="polite"
                    className="hidden max-w-[480px] space-y-3 text-center md:block"
                  >
                    <h2 className="text-[16px] font-semibold text-[var(--text)]">
                      {!hasConsultedOnce && !anyOpenGuidesLoading && openGuideCities.length === 0
                        ? 'Clique em Consultar para carregar as guias'
                        : openGuideCities.length === 0 && anyOpenGuidesLoading
                          ? 'Verificando guias nos portais...'
                          : openGuideCities.length === 0
                            ? 'Nenhuma guia encontrada'
                            : 'Selecione uma cidade'}
                    </h2>
                    <p className="text-[13px] leading-relaxed text-[var(--muted)]">
                      {!hasConsultedOnce && !anyOpenGuidesLoading && openGuideCities.length === 0
                        ? 'A página não executa consultas automáticas ao abrir. Clique no botão Consultar quando desejar buscar as guias nos portais.'
                        : openGuideCities.length === 0 && anyOpenGuidesLoading
                          ? 'Consultando os portais municipais para carregar as guias disponíveis para pagamento.'
                          : openGuideCities.length === 0
                            ? 'Nenhuma cidade com guias disponíveis foi encontrada na consulta.'
                            : 'Clique em uma cidade no Menu 2 ao lado para visualizar o Resumo, as Guias e a Leitura da Guia.'}
                    </p>
                    {!hasConsultedOnce && !anyOpenGuidesLoading && openGuideCities.length === 0 && (
                      <div className="pt-1">
                        <button
                          type="button"
                          onClick={handlePrimaryAction}
                          className="inline-flex h-9 items-center rounded-lg bg-[var(--accent-primary)] px-4 text-[12px] font-semibold text-white transition-colors hover:bg-[var(--accent-hover)]"
                        >
                          Consultar agora
                        </button>
                      </div>
                    )}
                    {panelCollapsed && (
                      <div className="pt-1">
                        <button
                          type="button"
                          onClick={() => setPanelCollapsed(false)}
                          className="inline-flex h-8 items-center rounded-lg border border-[var(--border-primary)] bg-[var(--surface)] px-3.5 text-[12px] font-medium text-[var(--text)] hover:bg-[var(--surface-hover)]"
                        >
                          Exibir painel de cidades
                        </button>
                      </div>
                    )}
                  </section>

                  {/* Mobile city list */}
                  <div className="w-full max-w-md space-y-2.5 self-start md:hidden">
                    <div className="flex items-center justify-between">
                      <p className="text-[12px] font-semibold tracking-[0.04em] text-[var(--muted)] uppercase">
                        Cidades ({filteredOpenGuideCities.length})
                      </p>
                    </div>

                    {(openGuideCities.length > 0 || Object.values(taxTypeCounts).some((n) => n > 0)) && (
                      <div className="space-y-2.5">
                        <OwnershipSegmentedFilter
                          value={ownershipFilter}
                          onChange={setOwnershipFilter}
                          counts={{
                            todos: openGuideCities.length,
                            proprio: openGuideCities.filter((c) =>
                              matchesCityOwnership(c, citySummaries[c.id], 'PROPRIO'),
                            ).length,
                            locado: openGuideCities.filter((c) =>
                              matchesCityOwnership(c, citySummaries[c.id], 'LOCADO'),
                            ).length,
                          }}
                        />
                        <TaxTypeMultiFilter
                          selected={selectedTaxTypes}
                          onChange={setSelectedTaxTypes}
                          counts={taxTypeCounts}
                        />
                      </div>
                    )}

                    {filteredOpenGuideCities.length === 0 ? (
                      <div className="space-y-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-4 text-[13px] text-[var(--muted)]">
                        <p>
                          {!hasConsultedOnce && !anyOpenGuidesLoading && openGuideCities.length === 0
                            ? 'Clique em Consultar para carregar as guias nos portais.'
                            : anyOpenGuidesLoading && openGuideCities.length === 0
                              ? 'Verificando guias nos portais...'
                              : selectedTaxTypes.length > 0
                                ? 'Nenhuma cidade possui guias para os tipos selecionados.'
                                : ownershipFilter === 'PROPRIO'
                                  ? 'Nenhuma cidade própria (CNPJ BRF) encontrada.'
                                  : ownershipFilter === 'LOCADO'
                                    ? 'Nenhuma cidade locada (outros CNPJs) encontrada.'
                                    : 'Nenhuma cidade encontrada no momento.'}
                        </p>
                        {!hasConsultedOnce && !anyOpenGuidesLoading && openGuideCities.length === 0 && (
                          <button
                            type="button"
                            onClick={handlePrimaryAction}
                            className="inline-flex h-8 items-center rounded-lg bg-[var(--accent-primary)] px-3.5 text-[12px] font-semibold text-white transition-colors hover:bg-[var(--accent-hover)]"
                          >
                            Consultar agora
                          </button>
                        )}
                      </div>
                    ) : (
                      filteredOpenGuideCities.map((city) => {
                        const summary = citySummaries[city.id];
                        const metrics = resolveCityDisplayMetrics(summary, ownershipFilter);
                        const valorTotal = metrics.valorTotal;
                        const qtdGuias = metrics.qtdGuias;
                        const titular = metrics.titular;
                        const isParcial = metrics.parcial;
                        const hasOverdue = metrics.hasOverdue;
                        const guiasLabel = isParcial
                          ? `${qtdGuias} ${qtdGuias === 1 ? 'lançamento' : 'lançamentos'} · valor parcial`
                          : `${qtdGuias} ${qtdGuias === 1 ? 'guia' : 'guias'}`;

                        return (
                          <button
                            key={city.id}
                            type="button"
                            onClick={() => handleSelectCity(city.id)}
                            className="flex w-full items-center justify-between gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-left hover:bg-[var(--surface-hover)]"
                          >
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <p className="truncate text-[14px] font-medium text-[var(--text)]">
                                {city.nome}/{city.uf}
                              </p>
                              <p className="flex flex-wrap items-center gap-x-1.5 text-[12px] text-[var(--muted)]">
                                <span className="whitespace-nowrap">
                                  {isParcial ? 'Parcial:' : 'Total:'}{' '}
                                  <span
                                    className={`font-mono tabular-nums ${
                                      hasOverdue
                                        ? 'font-semibold text-[var(--danger)]'
                                        : isParcial
                                          ? 'font-medium text-[var(--orange)]'
                                          : 'font-medium text-[var(--text)]'
                                    }`}
                                  >
                                    {formatBRL(valorTotal)}
                                  </span>
                                </span>
                                <span aria-hidden="true" className="opacity-60">·</span>
                                <span
                                  className={`font-mono whitespace-nowrap tabular-nums ${
                                    isParcial ? 'text-[var(--orange)]' : ''
                                  }`}
                                >
                                  {guiasLabel}
                                </span>
                                {hasOverdue && (
                                  <>
                                    <span aria-hidden="true" className="opacity-60">·</span>
                                    <span className="font-semibold whitespace-nowrap text-[var(--danger)]">
                                      vencida
                                    </span>
                                  </>
                                )}
                              </p>
                              {valorTotal > 0 && titular && (
                                <p className="truncate text-[11px] text-[var(--muted)]">
                                  Titular: <span className="text-[var(--text)]">{titular}</span>
                                </p>
                              )}
                            </div>
                            <span className="shrink-0 text-[12px] font-semibold text-[var(--blue)]">
                              Abrir →
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>
          </main>
        </div>
      </div>

      <NovasGuiasPopup
        alert={novasGuiasAlert}
        onAcknowledge={acknowledgeNovasGuias}
        onOpenCity={(cityId) => {
          acknowledgeNovasGuias();
          setActiveTab('workspace');
          setSelectedCityId(cityId);
        }}
        onOpenPagamento={() => {
          const firstCityId = novasGuiasAlert?.cidades[0]?.cityId ?? null;
          acknowledgeNovasGuias();
          setActiveTab('workspace');
          if (firstCityId) setSelectedCityId(firstCityId);
        }}
      />

      {toastMessage && (
        <div
          role="status"
          className="fixed right-5 bottom-5 z-50 max-w-[min(420px,calc(100vw-40px))] rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-[13px] text-[var(--text)] shadow-[var(--shadow)]"
        >
          {toastMessage}
        </div>
      )}
    </div>
  );
}
