/**
 * Agente Coletor em Rede Brasileira (100% legítimo — sem bypass de CAPTCHA/WAF).
 *
 * Uso em um computador na rede brasileira (Node 20+):
 *   APP_URL="https://seu-app.run.app" COLETOR_API_KEY="sua-chave" npx tsx scripts/coletor-local-br.ts
 *
 * Modo offline (usando arquivo baixado pelo botão "Baixar fila p/ rede BR"):
 *   npx tsx scripts/coletor-local-br.ts --file=./fila-coletor-br.json
 */
import fs from 'node:fs';

interface QueueTask {
  cityId: string;
  nomeUf: string;
  primaryUrl: string;
  fallbackUrls: string[];
  executionMode: string;
}

interface CollectorResult {
  cityId: string;
  portalUrl: string;
  httpStatus: number | null;
  durationMs: number;
  challengeType: string;
  outcome:
    | 'ACESSIVEL_SEM_CAPTCHA'
    | 'REQUER_INTERVENCAO_HUMANA'
    | 'REQUER_AUTENTICACAO'
    | 'BLOQUEADO_WAF'
    | 'INDISPONIVEL_MANUTENCAO'
    | 'TIMEOUT_OU_REDE';
  summary: string;
}

function classifyHtml(status: number, html: string): {
  challengeType: string;
  outcome: CollectorResult['outcome'];
  summary: string;
} {
  const lower = html.toLowerCase();
  if (status === 403) {
    return {
      challengeType: 'WAF_BLOCK',
      outcome: 'BLOQUEADO_WAF',
      summary: 'Portal retornou HTTP 403 mesmo a partir da rede brasileira.',
    };
  }
  if (/encerramento de exerc|servi(?:ç|c|&ccedil;)o indispon|p(?:á|a|&aacute;)gina em constru/i.test(lower)) {
    return {
      challengeType: 'MAINTENANCE_OR_UNAVAILABLE',
      outcome: 'INDISPONIVEL_MANUTENCAO',
      summary: 'Portal respondeu com aviso oficial de manutenção / indisponibilidade.',
    };
  }
  if (/g-recaptcha|recaptcha\/api\.js|grecaptcha/i.test(lower)) {
    return {
      challengeType: 'RECAPTCHA_V2',
      outcome: 'REQUER_INTERVENCAO_HUMANA',
      summary: 'Portal acessível via rede brasileira; exige validação humana reCAPTCHA.',
    };
  }
  if (/cf-turnstile|turnstile\/v0/i.test(lower)) {
    return {
      challengeType: 'CLOUDFLARE_TURNSTILE',
      outcome: 'REQUER_INTERVENCAO_HUMANA',
      summary: 'Portal acessível via rede brasileira; exige verificação Turnstile.',
    };
  }
  if (/type=["']password["']/i.test(lower)) {
    return {
      challengeType: 'AUTH_REQUIRED',
      outcome: 'REQUER_AUTENTICACAO',
      summary: 'Portal acessível via rede brasileira; exige login / Gov.br.',
    };
  }
  return {
    challengeType: 'NONE',
    outcome: 'ACESSIVEL_SEM_CAPTCHA',
    summary: `Portal acessível via rede brasileira (HTTP ${status}) sem CAPTCHA ou WAF detectado.`,
  };
}

async function probeTask(task: QueueTask): Promise<CollectorResult> {
  const urls = [task.primaryUrl, ...(task.fallbackUrls ?? [])];
  const t0 = Date.now();
  let lastError = 'sem resposta';

  for (const url of urls) {
    try {
      const res = await fetch(url, {
        method: 'GET',
        redirect: 'follow',
        signal: AbortSignal.timeout(8000),
        headers: {
          Accept: 'text/html,application/xhtml+xml',
        },
      });
      const html = (await res.text()).slice(0, 128_000);
      const cls = classifyHtml(res.status, html);
      if ((res.status === 403 || res.status === 404) && url !== urls[urls.length - 1]) {
        continue;
      }
      return {
        cityId: task.cityId,
        portalUrl: url,
        httpStatus: res.status,
        durationMs: Date.now() - t0,
        ...cls,
      };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  return {
    cityId: task.cityId,
    portalUrl: task.primaryUrl,
    httpStatus: null,
    durationMs: Date.now() - t0,
    challengeType: 'NONE',
    outcome: 'TIMEOUT_OU_REDE',
    summary: `Falha ao acessar ${urls.length} rota(s) oficial(is) via rede brasileira: ${lastError}`,
  };
}

async function main() {
  const fileArg = process.argv.find((a) => a.startsWith('--file='));
  const appUrl = (process.env.APP_URL || '').replace(/\/+$/, '');
  const apiKey = (process.env.COLETOR_API_KEY || '').trim();

  let tarefas: QueueTask[] = [];
  if (fileArg) {
    const filePath = fileArg.slice('--file='.length);
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as { tarefas?: QueueTask[] };
    tarefas = parsed.tarefas ?? [];
  } else if (appUrl) {
    const resp = await fetch(`${appUrl}/api/automacao/coletor/fila`);
    if (!resp.ok) throw new Error(`Falha ao obter fila: HTTP ${resp.status}`);
    const data = (await resp.json()) as { tarefas?: QueueTask[] };
    tarefas = data.tarefas ?? [];
  } else {
    console.error('Informe APP_URL=... ou --file=./fila-coletor-br.json');
    process.exit(1);
  }

  console.log(`Testando ${tarefas.length} município(s) a partir desta rede...`);
  const resultados: CollectorResult[] = [];
  for (const task of tarefas) {
    const r = await probeTask(task);
    resultados.push(r);
    console.log(`[${r.outcome}] ${task.nomeUf} -> HTTP ${r.httpStatus ?? 'ERR'} (${r.durationMs}ms) ${r.summary}`);
  }

  if (appUrl && apiKey) {
    const send = await fetch(`${appUrl}/api/automacao/coletor/resultado`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ resultados }),
    });
    console.log('Envio ao servidor:', send.status, await send.text());
  } else {
    fs.writeFileSync('resultado-coletor-br.json', JSON.stringify({ resultados }, null, 2));
    console.log('Resultado salvo em resultado-coletor-br.json (defina APP_URL e COLETOR_API_KEY para enviar automaticamente).');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
