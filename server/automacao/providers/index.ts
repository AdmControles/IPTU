import { CITIES } from '../../../src/data/cities.ts';
import type { ConsultaMunicipioResponse } from '../../../src/types/tributos.ts';
import { consultarAgiliCloudIptu } from './agiliCloudClient.ts';
import { consultarBethaCloudIptu } from './bethaCloudClient.ts';
import {
  ProviderConfigError,
  ProviderUpstreamError,
  findProviderForCity,
  getCityProviderCapability,
  getProvidersConfigStatus,
  type ProviderCapability,
  type ProviderId,
  type ProviderStatusView,
} from './config.ts';
import { consultarCoplanIptu } from './coplanClient.ts';
import { consultarInfosimples } from './infosimplesClient.ts';

export {
  ProviderConfigError,
  ProviderUpstreamError,
  findProviderForCity,
  getCityProviderCapability,
  getProvidersConfigStatus,
  type ProviderCapability,
  type ProviderId,
  type ProviderStatusView,
};

export interface OfficialApiQueryInput {
  cityId: string;
  identificador: string;
  ano?: number;
  parcela?: number;
  numeroNotificacao?: string;
}

export async function consultarViaApiOficial(
  input: OfficialApiQueryInput,
): Promise<ConsultaMunicipioResponse> {
  const city = CITIES.find((c) => c.id === input.cityId);
  if (!city) {
    throw new ProviderUpstreamError('infosimples', 'Município não encontrado no catálogo.', 404);
  }

  const mapping = getCityProviderCapability(input.cityId);
  if (!mapping) {
    throw new ProviderUpstreamError(
      'infosimples',
      `O município ${city.nome}/${city.uf} ainda não possui API oficial ou provedor autorizado mapeado.`,
      404,
    );
  }

  const cityNomeUf = `${city.nome}/${city.uf}`;

  switch (mapping.providerId) {
    case 'coplan':
      return consultarCoplanIptu({
        cityId: city.id,
        cityNomeUf,
        identificador: input.identificador,
        ano: input.ano,
      });
    case 'betha-cloud':
      return consultarBethaCloudIptu({
        cityId: city.id,
        cityNomeUf,
        identificador: input.identificador,
      });
    case 'agili-cloud':
      return consultarAgiliCloudIptu({
        cityId: city.id,
        cityNomeUf,
        identificador: input.identificador,
      });
    case 'infosimples':
      return consultarInfosimples({
        cityId: city.id,
        cityNomeUf,
        identificador: input.identificador,
        ano: input.ano,
        parcela: input.parcela,
        numeroNotificacao: input.numeroNotificacao,
      });
  }
}

export interface ProvedoresCatalogResponse {
  provedores: ProviderStatusView[];
  cidadesMapeadas: Record<
    string,
    {
      providerId: ProviderId;
      providerNome: string;
      capability: ProviderCapability;
      configurado: boolean;
      docsUrl: string;
      faltandoEnvVars: string[];
    }
  >;
  semApiPublica: Array<{
    plataforma: string;
    qtdCidades: number;
    motivo: string;
  }>;
}

export function getProvedoresOverview(): ProvedoresCatalogResponse {
  const provedores = getProvidersConfigStatus();
  const byId = new Map(provedores.map((p) => [p.id, p]));
  const cidadesMapeadas: ProvedoresCatalogResponse['cidadesMapeadas'] = {};

  for (const prov of provedores) {
    for (const cityId of prov.cityIds) {
      const cap = getCityProviderCapability(cityId);
      if (!cap) continue;
      const st = byId.get(prov.id)!;
      cidadesMapeadas[cityId] = {
        providerId: prov.id,
        providerNome: prov.nome,
        capability: cap.capability,
        configurado: st.configurado,
        docsUrl: st.docsUrl,
        faltandoEnvVars: st.faltandoEnvVars,
      };
    }
  }

  return {
    provedores,
    cidadesMapeadas,
    semApiPublica: [
      {
        plataforma: 'IPM Atende.Net',
        qtdCidades: 7,
        motivo: 'Web service público disponível apenas para NFS-e; IPTU exige autorização formal da prefeitura/IPM.',
      },
      {
        plataforma: 'Megasoft / MegaAdmWeb',
        qtdCidades: 6,
        motivo: 'API pública documentada apenas para NFS-e; consulta de IPTU exige convênio municipal.',
      },
      {
        plataforma: 'Equiplano',
        qtdCidades: 3,
        motivo: 'Sem API pública autoatendimento para IPTU; requer credenciais emitidas pela prefeitura.',
      },
      {
        plataforma: 'Multi24',
        qtdCidades: 2,
        motivo: 'Sem documentação pública de API REST para IPTU.',
      },
      {
        plataforma: 'e-Pública',
        qtdCidades: 1,
        motivo: 'API REST pública cobre apenas dados de transparência, não guias individuais de IPTU.',
      },
      {
        plataforma: 'Elotech Oxy (Ponta Grossa/PR)',
        qtdCidades: 1,
        motivo: 'API requer Client ID/Token municipal e o módulo público Tributos retorna HTTP 403.',
      },
    ],
  };
}
