export type NewsType = 'ARTICLE' | 'ANNOUNCEMENT' | 'RELEASE';
export type ReleaseChannel = 'stable' | 'canary';

export interface NewsAuthor {
  id?: string;
  name?: string | null;
  avatar?: string | null;
}

export interface NewsItem {
  id: string;
  slug: string;
  type: NewsType;
  imageUrl?: string | null;
  version?: string | null;
  channel?: ReleaseChannel | null;
  publishedAt?: string | null;
  author?: NewsAuthor | null;
  locale?: string | null;
  title?: string | null;
  summary?: string | null;
  content?: string | null;
  availableLocales?: string[];
}

export interface NewsListResponse {
  items: NewsItem[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}
