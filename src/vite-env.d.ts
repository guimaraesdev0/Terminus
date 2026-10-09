/// <reference types="vite/client" />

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
