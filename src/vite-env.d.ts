/// <reference types="vite/client" />
declare const __TERMINUS_BUILD__: {
  channel: 'stable' | 'canary';
  productName: string;
  packageName: string;
  appId: string;
  iconFile: string;
};

declare namespace JSX {
  interface IntrinsicElements {
    webview: React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement> & {
      src?: string;
      partition?: string;
      useragent?: string;
      preload?: string;
      allowpopups?: string;
      webpreferences?: string;
      style?: React.CSSProperties;
    }, HTMLElement>;
  }
}
