import { API_CONFIG } from '../domain/config';
import type { NewsItem, NewsListResponse, NewsType, ReleaseChannel } from '../domain/news';
import { getCurrentLocale } from '../i18n';

export interface FetchNewsOptions {
  page?: number;
  limit?: number;
  locale?: string;
  type?: NewsType;
  channel?: ReleaseChannel;
}

export interface NewsResult {
  data: NewsListResponse | null;
  isRateLimited: boolean;
  isUnavailable?: boolean;
  error?: string;
}

export interface PatchNotesResult {
  data: NewsItem | null;
  isRateLimited: boolean;
  isUnavailable?: boolean;
  error?: string;
}

export const SAMPLE_NEWS_ITEMS_EN: NewsItem[] = [
  {
    id: 'demo-release-1',
    slug: 'terminus-v0-0-1-canary-7',
    type: 'RELEASE',
    version: '0.0.1-canary.7',
    channel: 'canary',
    publishedAt: new Date().toISOString(),
    author: {
      id: 'core-team',
      name: 'Terminus Core Team',
      avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=100&auto=format&fit=crop&q=80'
    },
    title: 'Terminus v0.0.1-canary.7 — Swarm Runtime & R2 Integration',
    summary: 'New release bringing Cloudflare R2 binary distribution, automated updater, and refined multi-terminal orchestration.',
    imageUrl: 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=1200&auto=format&fit=crop&q=80', // High-res JPG
    content: `### What's New in v0.0.1-canary.7

#### Highlights
- **Cloudflare R2 Binary Distribution**: Global CDN edge distribution with automated manifest verification.
- **In-App Auto-Update Notification**: Instant banner alert and download triggers for Canary and Stable channels.
- **News & Patch Notes Center**: Rich interactive changelog supporting media graphics (PNG, JPG, GIF).

#### Bug Fixes & Refinements
- Fixed redirect caching issue on Windows installer downloads.
- Streamlined terminal multiplexer memory footprint during long-running orchestrations.
- Removed legacy Agent naming convention across packages and CI pipelines.

#### Installation
Run the installer or click **Download Update** below to upgrade your local instance.`
  },
  {
    id: 'demo-article-1',
    slug: 'autonomous-swarm-orchestration-engine',
    type: 'ANNOUNCEMENT',
    publishedAt: new Date(Date.now() - 86400000 * 2).toISOString(),
    author: {
      id: 'architect',
      name: 'Systems Architect',
      avatar: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=100&auto=format&fit=crop&q=80'
    },
    title: 'Introducing the Autonomous Multi-Agent Canvas',
    summary: 'A deep dive into node-based reactive workspaces, bidirectional terminal sessions, and automated webview pilots.',
    imageUrl: 'https://media.giphy.com/media/v1.Y2lkPTc5MGI3NjExM3NteG5hZDVzZWdsaDdpdWprN2JvaTlhZnVubnR0dzBhbGNyN3QxZiZlcD12MV9naWZzX3NlYXJjaCZjdD1n/LmNwrBhejkK9EFP504/giphy.gif', // Animated GIF
    content: `The modern developer workflow requires more than disconnected terminal windows.

With Terminus Canvas, every terminal, webview instance, and background LLM process is an interconnected node.

#### Core Capabilities:
1. **Bidirectional RPC**: Agents can trigger commands, inspect process output buffers, and steer headless browser sessions.
2. **Deterministic State Persistence**: Workspace state is stored within local app data without polluting source repositories.
3. **Low-latency PTY Streaming**: Native PTY bindings guarantee native shell execution speeds without browser emulation overhead.`
  },
  {
    id: 'demo-article-2',
    slug: 'security-and-sandboxing-overview',
    type: 'ARTICLE',
    publishedAt: new Date(Date.now() - 86400000 * 5).toISOString(),
    author: {
      id: 'secops',
      name: 'Security & Operations',
      avatar: 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=100&auto=format&fit=crop&q=80'
    },
    title: 'Security Architecture: Workspace Isolation & Local Data Guarantees',
    summary: 'Understanding how Terminus isolates environment credentials, terminal privileges, and network telemetry.',
    imageUrl: 'https://images.unsplash.com/photo-1526374965328-7f61d4dc18c5?w=1200&auto=format&fit=crop&q=80', // PNG / JPG cybersecurity art
    content: `Security by default is the foundational principle of Terminus.

### Key Guarantees
- **Local-First Processing**: Project files and command histories never leave your device unless explicitly routed.
- **Isolated Browser Sessions**: In-app webviews utilize sandboxed partitions preventing cookie and credential leakage.
- **Granular Agent Permissions**: Autonomous agents run under strict subprocess policies.`
  }
];

export const SAMPLE_NEWS_ITEMS_PT: NewsItem[] = [
  {
    id: 'demo-release-1-pt',
    slug: 'terminus-v0-0-1-canary-7',
    type: 'RELEASE',
    version: '0.0.1-canary.7',
    channel: 'canary',
    publishedAt: new Date().toISOString(),
    author: {
      id: 'core-team',
      name: 'Time Central Terminus',
      avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=100&auto=format&fit=crop&q=80'
    },
    title: 'Terminus v0.0.1-canary.7 — Swarm Runtime & Integração R2',
    summary: 'Nova versão trazendo distribuição binária via Cloudflare R2, atualizador automático e orquestração aprimorada de múltiplos terminais.',
    imageUrl: 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=1200&auto=format&fit=crop&q=80',
    content: `### Novidades no v0.0.1-canary.7

#### Destaques
- **Distribuição Binária Cloudflare R2**: Distribuição global na borda (edge CDN) com validação automatizada de integridade.
- **Notificação de Atualização no App**: Alerta instantâneo no banner e gatilhos de download para os canais Canary e Stable.
- **Central de Notícias e Patch Notes**: Changelog interativo com suporte completo a mídias visuais (PNG, JPG, GIF).

#### Correções e Melhorias
- Correção de redirecionamento de cache no instalador Windows.
- Otimização do consumo de memória do multiplexador de terminal em sessões prolongadas.
- Padronização de arquitetura e convenções em todo o ecossistema Terminus.

#### Instalação
Execute o instalador ou clique em **Baixar Atualização** abaixo para atualizar sua instância local.`
  },
  {
    id: 'demo-article-1-pt',
    slug: 'autonomous-swarm-orchestration-engine',
    type: 'ANNOUNCEMENT',
    publishedAt: new Date(Date.now() - 86400000 * 2).toISOString(),
    author: {
      id: 'architect',
      name: 'Arquiteto de Sistemas',
      avatar: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=100&auto=format&fit=crop&q=80'
    },
    title: 'Apresentando o Canvas Multi-Agente Autônomo',
    summary: 'Um mergulho profundo em workspaces reativos baseados em nós, sessões bidirecionais de terminal e pilotos automatizados de navegador.',
    imageUrl: 'https://media.giphy.com/media/v1.Y2lkPTc5MGI3NjExM3NteG5hZDVzZWdsaDdpdWprN2JvaTlhZnVubnR0dzBhbGNyN3QxZiZlcD12MV9naWZzX3NlYXJjaCZjdD1n/LmNwrBhejkK9EFP504/giphy.gif',
    content: `O fluxo de desenvolvimento moderno exige muito mais do que janelas de terminal desconectadas.

Com o Terminus Canvas, cada terminal, instância de navegador e processo de IA em segundo plano é um nó interconectado.

#### Recursos Principais:
1. **RPC Bidirecional**: Agentes podem disparar comandos, inspecionar buffers de saída e pilotar sessões de navegador headless.
2. **Persistência Determinística de Estado**: O estado do workspace é armazenado localmente nos dados da aplicação, sem poluir os repositórios de código.
3. **Streaming PTY de Baixa Latência**: Integração PTY nativa garantindo velocidade de execução sem sobrecarga de emulação de navegador.`
  },
  {
    id: 'demo-article-2-pt',
    slug: 'security-and-sandboxing-overview',
    type: 'ARTICLE',
    publishedAt: new Date(Date.now() - 86400000 * 5).toISOString(),
    author: {
      id: 'secops',
      name: 'Segurança & Operações',
      avatar: 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=100&auto=format&fit=crop&q=80'
    },
    title: 'Arquitetura de Segurança: Isolamento de Workspace & Garantias Locais',
    summary: 'Entenda como o Terminus isola credenciais de ambiente, privilégios de terminal e telemetria de rede.',
    imageUrl: 'https://images.unsplash.com/photo-1526374965328-7f61d4dc18c5?w=1200&auto=format&fit=crop&q=80',
    content: `Segurança por padrão é o princípio fundamental do Terminus.

### Garantias Essenciais
- **Processamento Local (Local-First)**: Arquivos de projeto e histórico de comandos nunca saem da sua máquina a menos que explicitamente roteados.
- **Sessões Isoladas de Navegador**: Webviews internas utilizam partições em sandbox, evitando vazamento de cookies e credenciais.
- **Políticas Granulares de Agentes**: Agentes autônomos operam sob diretrizes estritas de subprocessos locais.`
  }
];

export function getSampleNewsItems(locale: string = getCurrentLocale()): NewsItem[] {
  if (locale.toLowerCase().startsWith('pt')) return SAMPLE_NEWS_ITEMS_PT;
  return SAMPLE_NEWS_ITEMS_EN;
}

export const SAMPLE_NEWS_ITEMS: NewsItem[] = SAMPLE_NEWS_ITEMS_EN;

/**
 * Fetches the paginated list of public news items.
 * Returns an empty list (`isUnavailable: true`) if the API cannot be reached.
 */
export async function fetchNews(options: FetchNewsOptions = {}): Promise<NewsResult> {
  if (!API_CONFIG.enableInAppNews) {
    return {
      data: { items: [], page: 1, limit: options.limit || 10, total: 0, totalPages: 0 },
      isRateLimited: false,
      isUnavailable: true
    };
  }
  const page = options.page || 1;
  const limit = options.limit || 10;
  const locale = options.locale || getCurrentLocale();

  const queryParams = new URLSearchParams({
    page: String(page),
    limit: String(limit),
    locale
  });

  if (options.type) queryParams.append('type', options.type);
  if (options.channel) queryParams.append('channel', options.channel.toUpperCase());

  const url = `${API_CONFIG.baseUrl}/news?${queryParams.toString()}`;

  try {
    const response = await fetch(url);

    if (response.status === 429) {
      return {
        data: null,
        isRateLimited: true,
        error: 'Rate limit reached on News API. Please wait a moment before retrying.'
      };
    }

    if (!response.ok) {
      return {
        data: {
          items: [],
          page: 1,
          limit,
          total: 0,
          totalPages: 0
        },
        isRateLimited: false,
        isUnavailable: true,
        error: `News API returned HTTP ${response.status}`
      };
    }

    const json = (await response.json()) as NewsListResponse;
    return { data: json, isRateLimited: false, isUnavailable: false };
  } catch (error) {
    return {
      data: {
        items: [],
        page: 1,
        limit,
        total: 0,
        totalPages: 0
      },
      isRateLimited: false,
      isUnavailable: true,
      error: error instanceof Error ? error.message : 'Network error'
    };
  }
}

/**
 * Fetches a single news item by its unique slug.
 */
export async function fetchNewsBySlug(slug: string, locale?: string): Promise<PatchNotesResult> {
  const effectiveLocale = locale || getCurrentLocale();
  const url = `${API_CONFIG.baseUrl}/news/${encodeURIComponent(slug)}?locale=${encodeURIComponent(effectiveLocale)}`;

  try {
    const response = await fetch(url);

    if (response.status === 429) {
      return {
        data: null,
        isRateLimited: true,
        isUnavailable: false,
        error: 'Rate limit reached. Please wait.'
      };
    }

    if (response.ok) {
      const data = (await response.json()) as NewsItem;
      return { data, isRateLimited: false, isUnavailable: false };
    }

    return {
      data: null,
      isRateLimited: false,
      isUnavailable: true,
      error: `News item not found (HTTP ${response.status})`
    };
  } catch (error) {
    return {
      data: null,
      isRateLimited: false,
      isUnavailable: true,
      error: error instanceof Error ? error.message : 'Network error'
    };
  }
}

/**
 * Fetches latest patch notes for the current release channel.
 */
export async function fetchLatestPatchNotes(channel: ReleaseChannel = 'stable', locale?: string): Promise<PatchNotesResult> {
  const effectiveLocale = locale || getCurrentLocale();
  const url = `${API_CONFIG.baseUrl}/releases/patch-notes/latest?channel=${channel}&locale=${effectiveLocale}`;

  try {
    const response = await fetch(url);

    if (response.status === 429) {
      return {
        data: null,
        isRateLimited: true,
        isUnavailable: false,
        error: 'Rate limit reached on releases service.'
      };
    }

    if (response.ok) {
      const data = (await response.json()) as NewsItem;
      return { data, isRateLimited: false, isUnavailable: false };
    }

    return {
      data: null,
      isRateLimited: false,
      isUnavailable: true,
      error: `Patch notes not available (HTTP ${response.status})`
    };
  } catch (error) {
    return {
      data: null,
      isRateLimited: false,
      isUnavailable: true,
      error: error instanceof Error ? error.message : 'Could not fetch latest patch notes'
    };
  }
}
