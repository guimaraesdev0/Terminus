import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Titlebar } from '../components/layout/Titlebar';
import { AsciiLogo } from '../components/ui/AsciiLogo';
import { DefaultTheme, DarkTheme, WhiteTheme, applyTheme, loadTheme, hexToRgba, type Theme } from '../theme/Default';
import { THEME_ACCENT_COLORS, DEFAULT_TERMINAL_FONT_FAMILY, MIN_TERMINAL_FONT_SIZE, MAX_TERMINAL_FONT_SIZE } from '../theme/preferences';
import { Select } from '../components/ui/Select';
import { TerminalPreview } from '../components/ui/TerminalPreview';
import { finishOnboarding, type OnboardingInfo } from '../utils/onboardingService';
import { useI18n, USFlag, BrazilFlag } from '../i18n';
import './onboarding.css';

interface Props {
  info: OnboardingInfo | null;
  loadError: string | null;
  onRetry: () => void;
  onFinish: () => void;
}

export function OnboardingScreen({ info, loadError, onRetry, onFinish }: Props) {
  const { locale, setLocale, t } = useI18n();
  const [step, setStep] = useState(0);
  const [theme, setTheme] = useState<Theme | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [systemFonts, setSystemFonts] = useState<string[]>([]);
  const [fontError, setFontError] = useState<string | null>(null);
  const [accentChosen, setAccentChosen] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const originalThemeRef = useRef<Theme | null>(null);
  const mainRef = useRef<HTMLElement>(null);
  useEffect(() => {
    let active = true;
    loadTheme().then((value) => {
      if (active) {
        setTheme(value);
        originalThemeRef.current = value;
        setAccentChosen(value.colors.accent !== (value.name === 'White' ? WhiteTheme.colors.accent : value.name === 'Dark' ? DarkTheme.colors.accent : DefaultTheme.colors.accent));
      }
    });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
    headingRef.current?.focus({ preventScroll: true });
  }, [step, info]);
  useEffect(() => {
    let active = true;
    window.ipcRenderer.invoke('get-system-fonts').then((fonts: string[]) => {
      if (active) setSystemFonts(Array.isArray(fonts) ? fonts.filter((font) => typeof font === 'string') : []);
    }).catch(() => { if (active) setFontError('System fonts could not be loaded. The default font is available.'); });
    return () => { active = false; };
  }, []);
  const previewTheme = (preset: Theme) => {
    const next = { ...preset,
      colors: accentChosen && theme ? { ...preset.colors, accent: theme.colors.accent, 'accent-dim': theme.colors['accent-dim'], 'accent-ghost': theme.colors['accent-ghost'] } : preset.colors,
      fonts: theme?.fonts || preset.fonts, settings: { ...theme?.settings, dotGrid: theme?.settings?.dotGrid ?? false }, terminal: theme?.terminal };
    setTheme(next); applyTheme(next); setError(null);
  };
  const previewAccent = (color: string) => {
    if (!theme) return;
    const next = { ...theme, colors: { ...theme.colors, accent: color, 'accent-dim': hexToRgba(color, .55), 'accent-ghost': hexToRgba(color, .12) } };
    setTheme(next); applyTheme(next); setAccentChosen(true); setError(null);
  };
  const previewTerminal = (patch: Partial<NonNullable<Theme['terminal']>>) => {
    if (!theme) return;
    setTheme({ ...theme, terminal: { fontFamily: DEFAULT_TERMINAL_FONT_FAMILY, fontSize: 12, ...theme.terminal, ...patch } });
  };
  const terminalFont = theme?.terminal?.fontFamily || DEFAULT_TERMINAL_FONT_FAMILY;
  const fontOptions = [
    { value: DEFAULT_TERMINAL_FONT_FAMILY, label: 'Default · JetBrains Mono' },
    ...Array.from(new Set(systemFonts)).map((font) => ({ value: `"${font.replace(/"/g, '')}", monospace`, label: font }))
  ];
  if (!fontOptions.some((font) => font.value === terminalFont)) fontOptions.unshift({ value: terminalFont, label: terminalFont.split(',')[0].replace(/"/g, '') + ' · Current' });
  const finish = async (status: 'completed' | 'skipped') => {
    if (!theme || !info || busy) return;
    setBusy(true); setError(null);
    try {
      await finishOnboarding(status, theme);
      if (status === 'skipped' && originalThemeRef.current) applyTheme(originalThemeRef.current);
      onFinish();
    }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not save your setup. Please try again.'); setBusy(false); }
  };
  const ready = Boolean(info && theme && !loadError);
  const steps = [
    t('onboarding.stepWelcome'),
    t('onboarding.stepAppearance'),
    t('onboarding.stepTerminal'),
    t('onboarding.stepGetStarted')
  ];

  return (
    <div className="onboarding-screen">
      <Titlebar />
      <header className="onboarding-topbar">
        <span className="onboarding-wordmark">TERMIN<span>US</span><small> / {t('onboarding.firstRun')}</small></span>
        <button type="button" className="onboarding-skip" disabled={!ready || busy} onClick={() => void finish('skipped')}>{t('onboarding.skipSetup')} <span aria-hidden="true">↗</span></button>
      </header>
      <main ref={mainRef} className="onboarding-main">
        <div className="onboarding-shell">
          {!ready ? <div className="onboarding-loading" role="status">
            <span className="onboarding-eyebrow">TERMINUS / SETUP</span>
            <h1>{loadError ? 'Could not load your preferences.' : 'Preparing your workspace…'}</h1>
            {loadError && <><p>{loadError}</p><button type="button" className="onboarding-primary" onClick={onRetry}>{t('common.retry')}</button></>}
          </div> : <>
            <nav className="onboarding-progress" aria-label="Setup progress">
              {steps.map((label, index) => <button type="button" key={label} disabled={busy || index > step} aria-current={index === step ? 'step' : undefined} onClick={() => setStep(index)}>
                <span className="onboarding-step-number">{index < step ? '✓' : `0${index + 1}`}</span><span>{label}</span>
              </button>)}
            </nav>
            <section key={step} className="onboarding-step" aria-labelledby="onboarding-heading">
              {step === 0 && <>
                <div className="onboarding-ascii"><AsciiLogo /></div>
                <div className="onboarding-intro">
                  <span className="onboarding-eyebrow">{t('onboarding.welcomeEyebrow')}</span>
                  <h1 id="onboarding-heading" ref={headingRef} tabIndex={-1}>{t('onboarding.welcomeTitle')}</h1>
                  <p>{t('onboarding.welcomeSubtitle')}</p>
                </div>

                <div className="onboarding-language-section">
                  <span className="onboarding-language-label">{t('onboarding.selectLanguage')}</span>
                  <div className="onboarding-language-picker" role="radiogroup" aria-label={t('onboarding.selectLanguage')}>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={locale === 'en'}
                      aria-pressed={locale === 'en'}
                      className="onboarding-lang-btn"
                      onClick={() => setLocale('en')}
                    >
                      <USFlag width={28} height={20} />
                      <div className="onboarding-lang-info">
                        <span className="onboarding-lang-title">English</span>
                        <span className="onboarding-lang-sub">United States (Default)</span>
                      </div>
                      {locale === 'en' && <span className="onboarding-lang-check">✓</span>}
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={locale === 'pt-BR'}
                      aria-pressed={locale === 'pt-BR'}
                      className="onboarding-lang-btn"
                      onClick={() => setLocale('pt-BR')}
                    >
                      <BrazilFlag width={28} height={20} />
                      <div className="onboarding-lang-info">
                        <span className="onboarding-lang-title">Português</span>
                        <span className="onboarding-lang-sub">Brasil</span>
                      </div>
                      {locale === 'pt-BR' && <span className="onboarding-lang-check">✓</span>}
                    </button>
                  </div>
                </div>

                <div className="onboarding-guide">
                  {[
                    ['01', t('onboarding.guide1Title'), t('onboarding.guide1Desc')],
                    ['02', t('onboarding.guide2Title'), t('onboarding.guide2Desc')],
                    ['03', t('onboarding.guide3Title'), t('onboarding.guide3Desc')]
                  ].map(([number, title, description]) => <div key={number}><span>{number}</span><div><h2>{title}</h2><p>{description}</p></div></div>)}
                </div>
              </>}
              {step === 1 && <>
                <span className="onboarding-eyebrow">MAKE IT YOURS</span>
                <h1 id="onboarding-heading" ref={headingRef} tabIndex={-1}>Choose your environment.</h1>
                <p className="onboarding-description">Try a theme. The whole app previews your choice immediately.</p>
                <div className="onboarding-themes" role="group" aria-label="Theme">
                  {[DarkTheme, DefaultTheme, WhiteTheme].map((preset) => <button type="button" key={preset.name} aria-pressed={theme?.name === preset.name} disabled={busy} className="onboarding-theme" onClick={() => previewTheme(preset)}>
                    <div className="onboarding-theme-preview" aria-hidden="true" style={{ '--preview-bg': preset.colors.bg, '--preview-panel': preset.colors.panel, '--preview-fg': preset.colors.fg, '--preview-line': preset.colors.line, '--preview-accent': theme && (accentChosen || theme.name === preset.name) ? theme.colors.accent : preset.colors.accent } as CSSProperties}>
                      <div className="onboarding-mini-top">TERMINUS <span>RUNTIME / PROJECTS</span></div>
                      <div className="onboarding-mini-canvas"><div><span>Terminal</span><pre>{'$ agent\n> Ready to build.\n_'} </pre></div><div><span>Browser</span><pre>{'┌──────────┐\n│ TERMINUS │\n└──────────┘'}</pre></div></div>
                    </div>
                    <span className="onboarding-theme-caption"><span>{preset.name}<small>{preset.name === 'Dark' ? 'VS Code dark. Soft surfaces.' : preset.name === 'OLED' ? 'Deep blacks. Quiet contrast.' : 'Light surfaces. Clear detail.'}</small></span><span>{theme?.name === preset.name ? 'Selected ✓' : 'Preview →'}</span></span>
                  </button>)}
                </div>
                <div className="onboarding-accent-row">
                  <div><h2>Accent color</h2><p>Used for focus, actions and Runtime signals.</p></div>
                  <div className="onboarding-swatches" role="group" aria-label="Accent color">
                    {THEME_ACCENT_COLORS.map((color) => <button key={color} type="button" className="onboarding-swatch" aria-label={`Select color ${color}`} aria-pressed={theme?.colors.accent === color} disabled={busy} style={{ backgroundColor: color }} onClick={() => previewAccent(color)} />)}
                    <label className="onboarding-custom-color"><input type="color" aria-label="Custom accent color" value={theme?.colors.accent || '#a78bfa'} disabled={busy} onChange={(event) => previewAccent(event.target.value)} /><span>Custom</span></label>
                  </div>
                </div>
                <label className="onboarding-dot-grid"><input type="checkbox" checked={theme?.settings?.dotGrid === true} disabled={busy} onChange={(event) => {
                  if (!theme) return;
                  const next = { ...theme, settings: { ...theme.settings, dotGrid: event.target.checked } };
                  setTheme(next); applyTheme(next);
                }} /><span>Show background dot grid</span></label>
                <p className="onboarding-note">You can change the theme, accent color and terminal font later in Settings.</p>
              </>}
              {step === 2 && theme && <>
                <span className="onboarding-eyebrow">YOUR TERMINAL, YOUR TYPE</span>
                <h1 id="onboarding-heading" ref={headingRef} tabIndex={-1}>Make yourself at home.</h1>
                <p className="onboarding-description">Your real shell and profile. Choose a font that renders your prompt and icons correctly.</p>
                <div className="onboarding-terminal-layout">
                  <div className="onboarding-terminal-controls">
                    <label htmlFor="onboarding-terminal-font">Font family</label>
                    <Select id="onboarding-terminal-font" value={terminalFont} options={fontOptions} disabled={busy} onChange={(fontFamily) => previewTerminal({ fontFamily })} />
                    <p className="onboarding-note">Fonts installed on your computer. Nerd fonts include extra terminal icons.</p>
                    {fontError && <p role="status" className="onboarding-note">{fontError}</p>}
                    <label htmlFor="onboarding-terminal-size">Font size <span>px</span></label>
                    <div className="onboarding-font-size"><input id="onboarding-terminal-size" aria-label="Terminal font size" type="number" min={MIN_TERMINAL_FONT_SIZE} max={MAX_TERMINAL_FONT_SIZE} value={theme.terminal?.fontSize || 12} disabled={busy} onChange={(event) => previewTerminal({ fontSize: Math.min(MAX_TERMINAL_FONT_SIZE, Math.max(MIN_TERMINAL_FONT_SIZE, parseInt(event.target.value, 10) || 12)) })} /><input type="range" aria-label="Terminal font size slider" min={MIN_TERMINAL_FONT_SIZE} max={MAX_TERMINAL_FONT_SIZE} value={theme.terminal?.fontSize || 12} disabled={busy} onChange={(event) => previewTerminal({ fontSize: Number(event.target.value) })} /></div>
                    <button type="button" className="onboarding-font-reset" disabled={busy} onClick={() => previewTerminal({ fontFamily: DEFAULT_TERMINAL_FONT_FAMILY, fontSize: 12 })}>Restore terminal defaults</button>
                  </div>
                  <div className="onboarding-terminal-window"><header><span>Your terminal</span><span>Live preview</span></header><TerminalPreview theme={theme} /><footer>Temporary session · closes when you leave this step</footer></div>
                </div>
                <p className="onboarding-note">These settings apply to your terminal panels. You can adjust them later in Settings.</p>
              </>}
              {step === 3 && <>
                <pre className="onboarding-flow" aria-hidden="true">{'[ project ] ──→ [ agents ] ──→ [ results ]\n      └──────── your workspace ─────────┘'}</pre>
                <span className="onboarding-eyebrow">YOU'RE READY</span>
                <h1 id="onboarding-heading" ref={headingRef} tabIndex={-1}>Start with your first project.</h1>
                <p className="onboarding-description">Open a directory, add a terminal, and start your agent. Move and resize nodes as your work grows.</p>
                <div className="onboarding-release">
                  <div><h2>Stay up to date.</h2><span className="onboarding-channel">{info?.channel === 'development' ? 'Development build' : `${info?.channel === 'canary' ? 'Canary' : 'Stable'} · v${info?.version}`}</span></div>
                  <p>Stable releases are the regular version. Canary releases preview the latest changes.</p>
                  <p>Install a newer Terminus release to update the app. Your projects and preferences remain in AppData.</p>
                </div>
                <p className="onboarding-note">The Runtime is your canvas. Settings is where you adjust appearance, voice input and notifications.</p>
              </>}
            </section>
          </>}
        </div>
      </main>
      {ready && <div className="onboarding-navigation">
        <div className="onboarding-navigation-inner">
            {error && <p role="alert" className="onboarding-error">{error}</p>}
            <footer className="onboarding-actions">
              <span className="onboarding-note">{step === 1 || step === 2 ? t('onboarding.previewOnly') : t('onboarding.localGuarantee')}</span>
              <div>{step > 0 && <button type="button" className="onboarding-secondary" disabled={busy} onClick={() => setStep(step - 1)}>{t('common.back')}</button>}
                <button type="button" className="onboarding-primary" disabled={busy} onClick={() => step < steps.length - 1 ? setStep(step + 1) : void finish('completed')}>{busy ? t('onboarding.saving') : step === steps.length - 1 ? t('onboarding.openTerminus') : t('common.continue')} <span aria-hidden="true">→</span></button>
              </div>
            </footer>
        </div>
      </div>}
      <footer className="onboarding-statusbar"><span>{t('onboarding.localWorkspace')}</span><span>{ready ? `${step + 1} / ${steps.length}` : t('common.loading')}</span></footer>
    </div>
  );
}
